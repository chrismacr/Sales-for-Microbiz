'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

const MAX_QUERY_LENGTH = 160;
const MAX_RESULTS = 18;
const FETCH_TIMEOUT_MS = 8000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_REDIRECTS = 3;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

// Simple in-memory LRU cache for search results (avoids repeat hits during Back/Next navigation)
const SEARCH_CACHE = new Map();
const SEARCH_CACHE_MAX = 80;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIpv6(ip) {
  const lower = ip.toLowerCase().split('%')[0];
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice('::ffff:'.length);
    if (net.isIP(mapped) === 4) {
      return isPrivateIpv4(mapped);
    }
  }
  if (/^f[cd][0-9a-f]{2}:/.test(lower) || lower === 'fc00::' || lower === 'fd00::') return true; // fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(lower)) return true; // fe80::/10 link-local
  if (lower.startsWith('ff')) return true; // ff00::/8 multicast
  return false;
}

function isBlockedIp(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) return isPrivateIpv6(ip);
  return true;
}

function isBlockedHostname(hostname) {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata'
  ) {
    return true;
  }
  return false;
}

async function assertSafePublicUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Image URL is required.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid image URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS image links are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) {
    throw new Error('Private or local network URLs are not allowed.');
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('Private or local IP addresses are not allowed.');
    }
    return parsed.toString();
  }

  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Could not resolve the image host.');
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error('Could not resolve the image host.');
  }
  for (const entry of addresses) {
    if (!entry || !entry.address || isBlockedIp(entry.address)) {
      throw new Error('Image host resolves to a restricted network address.');
    }
  }

  return parsed.toString();
}

function decodeHtmlEntities(input) {
  return String(input || '')
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function extractDomain(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function isSafeHttpUrlSyntax(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !isBlockedHostname(parsed.hostname);
  } catch {
    return false;
  }
}

function normalizeCandidates(rawList) {
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    if (!item || !isSafeHttpUrlSyntax(item.imageUrl)) continue;
    const imageUrl = item.imageUrl.trim();
    const thumbnailUrl = isSafeHttpUrlSyntax(item.thumbnailUrl) ? item.thumbnailUrl.trim() : imageUrl;
    const dedupeKey = imageUrl.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const width = Number.isFinite(item.width) && item.width > 0 ? Math.round(item.width) : 0;
    const height = Number.isFinite(item.height) && item.height > 0 ? Math.round(item.height) : 0;

    out.push({
      id: `img_${out.length + 1}_${Math.abs(hashString(imageUrl)).toString(36)}`,
      title: String(item.title || '').trim().slice(0, 140),
      thumbnailUrl,
      imageUrl,
      width,
      height,
      sourceDomain: String(item.sourceDomain || extractDomain(item.pageUrl || imageUrl)).slice(0, 80),
    });

    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  }
  return h;
}

async function searchBingImages(query) {
  const endpoint = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=28&mmasync=1&adlt=moderate`;
  const response = await fetch(endpoint, {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Bing search returned HTTP ${response.status}`);
  }

  const html = await response.text();
  const candidates = [];

  // Bing encodes per-card JSON metadata inside m="{...}" attributes on <a class="iusc">
  const attrRegex = /\bm="([^"]*murl[^"]*)"/gi;
  let match;
  while ((match = attrRegex.exec(html)) !== null) {
    try {
      const decoded = decodeHtmlEntities(match[1]);
      const data = JSON.parse(decoded);
      if (!data || typeof data.murl !== 'string') continue;

      // Try to read optional pixel dimensions nearby in the snippet (e.g. w="800" h="800")
      let width = Number(data.w) || 0;
      let height = Number(data.h) || 0;
      if ((!width || !height) && typeof data.desc === 'string') {
        const dimMatch = data.desc.match(/(\d{2,4})\s*[x×]\s*(\d{2,4})/i);
        if (dimMatch) {
          width = Number.parseInt(dimMatch[1], 10) || 0;
          height = Number.parseInt(dimMatch[2], 10) || 0;
        }
      }

      candidates.push({
        title: data.t || data.desc || '',
        imageUrl: data.murl,
        thumbnailUrl: data.turl || data.murl,
        pageUrl: data.purl || data.murl,
        width,
        height,
      });
    } catch {
      // skip malformed metadata block
    }
    if (candidates.length >= 30) break;
  }

  return normalizeCandidates(candidates);
}

async function searchDuckDuckGoImages(query) {
  const tokenRes = await fetch(
    `https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`,
    {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }
  );
  if (!tokenRes.ok) {
    throw new Error(`DuckDuckGo token returned HTTP ${tokenRes.status}`);
  }

  const html = await tokenRes.text();
  const vqdMatch =
    html.match(/vqd=["']?([0-9-]+)["']?/i) ||
    html.match(/vqd=([^&"'\s]+)/i);
  if (!vqdMatch || !vqdMatch[1]) {
    throw new Error('DuckDuckGo search token unavailable');
  }

  const vqd = vqdMatch[1];
  const apiUrl = `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${encodeURIComponent(vqd)}&f=,,,&p=1`;
  const dataRes = await fetch(apiUrl, {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'application/json, text/javascript, */*; q=0.01',
      Referer: 'https://duckduckgo.com/',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!dataRes.ok) {
    throw new Error(`DuckDuckGo image query returned HTTP ${dataRes.status}`);
  }

  const json = await dataRes.json();
  const results = Array.isArray(json?.results) ? json.results : [];
  return normalizeCandidates(
    results.map((r) => ({
      title: r.title || '',
      imageUrl: r.image,
      thumbnailUrl: r.thumbnail || r.image,
      pageUrl: r.url || r.image,
      width: Number(r.width) || 0,
      height: Number(r.height) || 0,
    }))
  );
}

async function searchOpenFoodFactsImages(query) {
  const url =
    `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}` +
    '&search_simple=1&action=process&json=1&page_size=24&fields=product_name,brands,image_url,image_front_url,image_front_small_url';
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'SalesForMicrobiz/1.0 (Local Inventory Desktop)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`OpenFoodFacts returned HTTP ${res.status}`);
  }
  const json = await res.json();
  const products = Array.isArray(json?.products) ? json.products : [];
  return normalizeCandidates(
    products
      .filter((p) => p && (p.image_front_url || p.image_url))
      .map((p) => ({
        title: [p.brands, p.product_name].filter(Boolean).join(' ') || 'Product image',
        imageUrl: p.image_front_url || p.image_url,
        thumbnailUrl: p.image_front_small_url || p.image_front_url || p.image_url,
        sourceDomain: 'openfoodfacts.org',
        width: 0,
        height: 0,
      }))
  );
}

async function searchWikimediaImages(query) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
    `&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=6&gsrlimit=20` +
    `&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=400&format=json`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'SalesForMicrobiz/1.0 (Local Inventory Desktop)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Wikimedia returned HTTP ${res.status}`);
  }
  const json = await res.json();
  const pages = json?.query?.pages ? Object.values(json.query.pages) : [];
  const raw = [];
  for (const page of pages) {
    const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
    if (!info || !info.url) continue;
    if (!ALLOWED_IMAGE_MIME_TYPES.has(String(info.mime || '').toLowerCase())) continue;
    raw.push({
      title: String(page.title || '').replace(/^File:/i, '').replace(/\.[^.]+$/, ''),
      imageUrl: info.url,
      thumbnailUrl: info.thumburl || info.url,
      sourceDomain: 'commons.wikimedia.org',
      width: Number(info.width) || 0,
      height: Number(info.height) || 0,
    });
  }
  return normalizeCandidates(raw);
}

function getCachedSearch(cacheKey) {
  const entry = SEARCH_CACHE.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.ts > SEARCH_CACHE_TTL_MS) {
    SEARCH_CACHE.delete(cacheKey);
    return null;
  }
  return entry.data;
}

function setCachedSearch(cacheKey, data) {
  if (SEARCH_CACHE.size >= SEARCH_CACHE_MAX) {
    const oldestKey = SEARCH_CACHE.keys().next().value;
    if (oldestKey !== undefined) SEARCH_CACHE.delete(oldestKey);
  }
  SEARCH_CACHE.set(cacheKey, { ts: Date.now(), data });
}

async function searchProductImages(rawQuery) {
  const query = String(rawQuery || '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH);
  if (!query) {
    return { query: '', provider: 'none', results: [] };
  }

  const cacheKey = query.toLowerCase();
  const cached = getCachedSearch(cacheKey);
  if (cached) {
    return cached;
  }

  const providers = [
    { name: 'bing', fn: searchBingImages },
    { name: 'duckduckgo', fn: searchDuckDuckGoImages },
    { name: 'openfoodfacts', fn: searchOpenFoodFactsImages },
    { name: 'wikimedia', fn: searchWikimediaImages },
  ];

  let lastError = null;
  for (const provider of providers) {
    try {
      const results = await provider.fn(query);
      if (results.length > 0) {
        const payload = { query, provider: provider.name, results };
        setCachedSearch(cacheKey, payload);
        return payload;
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError) {
    // Return empty results cleanly if providers yielded nothing, or surface error only if all failed
    return {
      query,
      provider: 'none',
      results: [],
      warning: 'Could not reach image search providers right now. You can paste an image or URL instead.',
    };
  }

  return { query, provider: 'none', results: [] };
}

function sniffImageMime(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) return 'image/gif';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp';
  const boxType = buffer.subarray(4, 12).toString('ascii');
  if (boxType.startsWith('ftypavif') || boxType.startsWith('ftypavis')) return 'image/avif';
  return null;
}

async function readBoundedBuffer(response, maxBytes) {
  const declaredLen = Number.parseInt(response.headers.get('content-length') || '', 10);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new Error('Image exceeds the 10 MB size limit.');
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error('Image exceeds the 10 MB size limit.');
    }
    return Buffer.from(ab);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel error
      }
      throw new Error('Image exceeds the 10 MB size limit.');
    }
    chunks.push(Buffer.from(value));
  }

  return Buffer.concat(chunks, total);
}

async function fetchImageSafely(rawUrl) {
  let currentUrl = await assertSafePublicUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'image/avif,image/webp,image/apng,image/jpeg,image/png,image/*;q=0.8',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error('Image link redirected too many times.');
      }
      const resolvedNext = new URL(location, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(resolvedNext);
      continue;
    }

    if (!response.ok) {
      throw new Error(`Could not download image (HTTP ${response.status}).`);
    }

    const rawMime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const buffer = await readBoundedBuffer(response, MAX_IMAGE_BYTES);
    if (buffer.length === 0) {
      throw new Error('Downloaded image was empty.');
    }

    let contentType = ALLOWED_IMAGE_MIME_TYPES.has(rawMime) ? rawMime : null;
    if (!contentType) {
      contentType = sniffImageMime(buffer);
    }
    if (!contentType) {
      throw new Error('The link did not return a supported image file (JPG, PNG, or WebP).');
    }

    return { buffer, contentType };
  }

  throw new Error('Could not download image.');
}

module.exports = {
  searchProductImages,
  fetchImageSafely,
};
