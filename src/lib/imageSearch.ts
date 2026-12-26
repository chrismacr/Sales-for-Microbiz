import { compressProductPhotoBlob } from './localStore';
import { base64ToUint8Array, isTauriApp, tauriInvoke } from './localFolderSync';

export interface ProductImageCandidate {
  id: string;
  title: string;
  thumbnailUrl: string;
  imageUrl: string;
  width: number;
  height: number;
  sourceDomain: string;
}

export interface ProductImageSearchResponse {
  query: string;
  provider: string;
  results: ProductImageCandidate[];
  warning?: string;
}

interface TauriProxiedImagePayload {
  contentType: string;
  base64: string;
}

const CLIENT_SEARCH_CACHE = new Map<string, ProductImageSearchResponse>();
const CLIENT_CACHE_MAX = 60;

/**
 * Builds the default editable search query from product name + liquor type,
 * skipping duplicate words when the product name already mentions the liquor type.
 */
export function buildDefaultImageQuery(name: string, liquorType?: string): string {
  const cleanName = String(name || '').replace(/\s+/g, ' ').trim();
  const cleanLiquor = String(liquorType || '').replace(/\s+/g, ' ').trim();
  if (!cleanName) return cleanLiquor;
  if (!cleanLiquor) return cleanName;

  const nameLower = cleanName.toLowerCase();
  const liquorTokens = cleanLiquor
    .split(/[\s/,&-]+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);

  // If every meaningful word from liquorType is already in the product name, don't repeat it
  const allPresent =
    liquorTokens.length > 0 && liquorTokens.every((tok) => nameLower.includes(tok));
  if (allPresent || nameLower.includes(cleanLiquor.toLowerCase())) {
    return cleanName;
  }

  return `${cleanName} ${cleanLiquor}`;
}

/**
 * Strips common POS pack/volume noise (e.g., 750ML, 1.75L, 6PK, CS) for a simpler fallback search.
 */
export function buildSimplifiedImageQuery(name: string): string {
  const cleaned = String(name || '')
    .replace(/\b\d+(?:\.\d+)?\s*(?:ml|l|ltr|oz|fl\.?\s*oz|pk|pack|ct|cs|case|btl|can|cans)\b/gi, ' ')
    .replace(/[#*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || String(name || '').trim();
}

export function isHttpImageUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildImageProxyUrl(rawUrl: string): string {
  return `/api/image-proxy?url=${encodeURIComponent(rawUrl)}`;
}

export async function searchProductImages(
  query: string,
  signal?: AbortSignal
): Promise<ProductImageSearchResponse> {
  const normalized = query.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return { query: '', provider: 'none', results: [] };
  }

  const cacheKey = normalized.toLowerCase();
  const cached = CLIENT_SEARCH_CACHE.get(cacheKey);
  if (cached) {
    return cached;
  }

  let data: ProductImageSearchResponse & { error?: string };

  if (isTauriApp()) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    data = await tauriInvoke<ProductImageSearchResponse>('search_product_images', {
      query: normalized,
    });
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
  } else {
    const response = await fetch(`/api/image-search?q=${encodeURIComponent(normalized)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(
        'Image search service is unavailable in this environment. You can still paste an image or upload a file.'
      );
    }

    data = (await response.json()) as ProductImageSearchResponse & { error?: string };
    if (!response.ok) {
      throw new Error(data.error || `Image search failed (HTTP ${response.status}).`);
    }
  }

  const result: ProductImageSearchResponse = {
    query: data.query || normalized,
    provider: data.provider || 'unknown',
    results: Array.isArray(data.results) ? data.results : [],
    warning: data.warning,
  };

  if (result.results.length > 0) {
    if (CLIENT_SEARCH_CACHE.size >= CLIENT_CACHE_MAX) {
      const oldest = CLIENT_SEARCH_CACHE.keys().next().value;
      if (oldest !== undefined) CLIENT_SEARCH_CACHE.delete(oldest);
    }
    CLIENT_SEARCH_CACHE.set(cacheKey, result);
  }

  return result;
}

export async function fetchTauriImageDataUrl(rawUrl: string): Promise<string> {
  const payload = await tauriInvoke<TauriProxiedImagePayload>('fetch_product_image', {
    rawUrl,
  });
  return `data:${payload.contentType};base64,${payload.base64}`;
}

async function fetchImageBlobViaProxy(rawUrl: string): Promise<Blob> {
  if (isTauriApp()) {
    const payload = await tauriInvoke<TauriProxiedImagePayload>('fetch_product_image', {
      rawUrl,
    });
    const bytes = base64ToUint8Array(payload.base64);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new Blob([copy.buffer], { type: payload.contentType || 'image/jpeg' });
  }

  const res = await fetch(buildImageProxyUrl(rawUrl), { method: 'GET' });
  if (!res.ok) {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Could not download image (HTTP ${res.status}).`);
    }
    throw new Error(`Could not download image (HTTP ${res.status}).`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.startsWith('image/')) {
    throw new Error('The selected link did not return a valid image.');
  }

  return await res.blob();
}

/**
 * Downloads a remote image through the local proxy (falling back to the thumbnail URL
 * if the primary host blocks downloads) and compresses it to the standard 320px thumbnail.
 */
export async function fetchAndCompressRemoteImage(
  primaryUrl: string,
  fallbackUrl?: string
): Promise<string> {
  let lastError: unknown = null;
  const urlsToTry = [primaryUrl];
  if (fallbackUrl && fallbackUrl !== primaryUrl) {
    urlsToTry.push(fallbackUrl);
  }

  for (const url of urlsToTry) {
    try {
      const blob = await fetchImageBlobViaProxy(url);
      return await compressProductPhotoBlob(blob);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to download or process the selected image.');
}
