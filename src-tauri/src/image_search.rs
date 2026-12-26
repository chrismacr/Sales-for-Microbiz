use base64::{engine::general_purpose::STANDARD, Engine as _};
use futures_util::StreamExt;
use regex::Regex;
use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, CONTENT_LENGTH, CONTENT_TYPE, LOCATION, REFERER, USER_AGENT};
use reqwest::redirect::Policy;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use url::Url;

const MAX_QUERY_LENGTH: usize = 160;
const MAX_RESULTS: usize = 18;
const FETCH_TIMEOUT_SECS: u64 = 8;
const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024; // 10 MB
const MAX_REDIRECTS: usize = 3;
const CACHE_TTL_SECS: u64 = 600;
const CACHE_MAX_ENTRIES: usize = 80;

const BROWSER_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImageCandidate {
    pub id: String,
    pub title: String,
    pub thumbnail_url: String,
    pub image_url: String,
    pub width: u32,
    pub height: u32,
    pub source_domain: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImageSearchResponse {
    pub query: String,
    pub provider: String,
    pub results: Vec<ProductImageCandidate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxiedImagePayload {
    pub content_type: String,
    pub base64: String,
}

struct RawCandidate {
    title: String,
    image_url: String,
    thumbnail_url: String,
    page_url: String,
    source_domain: String,
    width: u32,
    height: u32,
}

fn search_cache() -> &'static Mutex<HashMap<String, (Instant, ProductImageSearchResponse)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Instant, ProductImageSearchResponse)>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn is_private_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    if a == 0 || a == 10 || a == 127 || a >= 224 {
        return true;
    }
    if a == 100 && (64..=127).contains(&b) {
        return true;
    }
    if a == 169 && b == 254 {
        return true;
    }
    if a == 172 && (16..=31).contains(&b) {
        return true;
    }
    if a == 192 && b == 0 && c == 0 {
        return true;
    }
    if a == 192 && b == 168 {
        return true;
    }
    if a == 198 && (b == 18 || b == 19) {
        return true;
    }
    false
}

fn is_private_ipv6(ip: Ipv6Addr) -> bool {
    if ip.is_unspecified() || ip.is_loopback() || ip.is_multicast() {
        return true;
    }
    let segs = ip.segments();
    // IPv4-mapped IPv6 ::ffff:a.b.c.d
    if segs[0] == 0
        && segs[1] == 0
        && segs[2] == 0
        && segs[3] == 0
        && segs[4] == 0
        && segs[5] == 0xffff
    {
        let mapped = Ipv4Addr::new(
            (segs[6] >> 8) as u8,
            (segs[6] & 0xff) as u8,
            (segs[7] >> 8) as u8,
            (segs[7] & 0xff) as u8,
        );
        return is_private_ipv4(mapped);
    }
    // Unique local fc00::/7
    if (segs[0] & 0xfe00) == 0xfc00 {
        return true;
    }
    // Link-local fe80::/10
    if (segs[0] & 0xffc0) == 0xfe80 {
        return true;
    }
    false
}

fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_private_ipv4(v4),
        IpAddr::V6(v6) => is_private_ipv6(v6),
    }
}

fn is_blocked_hostname(host: &str) -> bool {
    let lower = host.trim().trim_end_matches('.').to_ascii_lowercase();
    lower.is_empty()
        || lower == "localhost"
        || lower.ends_with(".localhost")
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
        || lower == "metadata.google.internal"
        || lower == "metadata"
}

async fn assert_safe_public_url(raw_url: &str) -> Result<Url, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("Image URL is required.".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "Invalid image URL.".to_string())?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("Only HTTP and HTTPS image links are supported.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URLs with embedded credentials are not allowed.".to_string());
    }

    let host_str = parsed
        .host_str()
        .ok_or_else(|| "Invalid image URL host.".to_string())?
        .trim_start_matches('[')
        .trim_end_matches(']');

    if is_blocked_hostname(host_str) {
        return Err("Private or local network URLs are not allowed.".to_string());
    }

    if let Ok(ip) = host_str.parse::<IpAddr>() {
        if is_blocked_ip(ip) {
            return Err("Private or local IP addresses are not allowed.".to_string());
        }
        return Ok(parsed);
    }

    let port = parsed.port_or_known_default().unwrap_or(443);
    let addrs = tokio::net::lookup_host((host_str, port))
        .await
        .map_err(|_| "Could not resolve the image host.".to_string())?;

    let mut found_any = false;
    for sock in addrs {
        found_any = true;
        if is_blocked_ip(sock.ip()) {
            return Err("Image host resolves to a restricted network address.".to_string());
        }
    }
    if !found_any {
        return Err("Could not resolve the image host.".to_string());
    }

    Ok(parsed)
}

fn is_safe_http_syntax(raw_url: &str) -> bool {
    if let Ok(parsed) = Url::parse(raw_url.trim()) {
        let scheme = parsed.scheme();
        if (scheme == "http" || scheme == "https") && parsed.username().is_empty() {
            if let Some(host) = parsed.host_str() {
                return !is_blocked_hostname(host);
            }
        }
    }
    false
}

fn extract_domain(raw_url: &str) -> String {
    Url::parse(raw_url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
        .unwrap_or_default()
}

fn decode_html_entities(input: &str) -> String {
    let basic = input
        .replace("&quot;", "\"")
        .replace("&#34;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">");

    static HEX_RE: OnceLock<Regex> = OnceLock::new();
    static DEC_RE: OnceLock<Regex> = OnceLock::new();

    let hex_re = HEX_RE.get_or_init(|| Regex::new(r"&#x([0-9a-fA-F]+);").unwrap());
    let dec_re = DEC_RE.get_or_init(|| Regex::new(r"&#([0-9]+);").unwrap());

    let step1 = hex_re.replace_all(&basic, |caps: &regex::Captures| {
        u32::from_str_radix(&caps[1], 16)
            .ok()
            .and_then(char::from_u32)
            .map(|c| c.to_string())
            .unwrap_or_default()
    });
    let step2 = dec_re.replace_all(&step1, |caps: &regex::Captures| {
        caps[1]
            .parse::<u32>()
            .ok()
            .and_then(char::from_u32)
            .map(|c| c.to_string())
            .unwrap_or_default()
    });
    step2.into_owned()
}

fn hash_str(s: &str) -> u32 {
    let mut h: u32 = 2166136261;
    for b in s.as_bytes() {
        h ^= u32::from(*b);
        h = h.wrapping_mul(16777619);
    }
    h
}

fn normalize_candidates(raw_list: Vec<RawCandidate>) -> Vec<ProductImageCandidate> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();

    for item in raw_list {
        if !is_safe_http_syntax(&item.image_url) {
            continue;
        }
        let image_url = item.image_url.trim().to_string();
        let dedupe_key = image_url.to_ascii_lowercase();
        if !seen.insert(dedupe_key) {
            continue;
        }
        let thumbnail_url = if is_safe_http_syntax(&item.thumbnail_url) {
            item.thumbnail_url.trim().to_string()
        } else {
            image_url.clone()
        };
        let domain = if !item.source_domain.is_empty() {
            item.source_domain
        } else if !item.page_url.is_empty() {
            extract_domain(&item.page_url)
        } else {
            extract_domain(&image_url)
        };
        let title: String = item.title.trim().chars().take(140).collect();
        let source_domain: String = domain.chars().take(80).collect();

        out.push(ProductImageCandidate {
            id: format!("img_{}_{:x}", out.len() + 1, hash_str(&image_url)),
            title,
            thumbnail_url,
            image_url,
            width: item.width,
            height: item.height,
            source_domain,
        });
        if out.len() >= MAX_RESULTS {
            break;
        }
    }
    out
}

fn build_search_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))
}

async fn search_bing(client: &reqwest::Client, query: &str) -> Result<Vec<ProductImageCandidate>, String> {
    let mut endpoint = Url::parse("https://www.bing.com/images/async").unwrap();
    endpoint
        .query_pairs_mut()
        .append_pair("q", query)
        .append_pair("first", "1")
        .append_pair("count", "28")
        .append_pair("mmasync", "1")
        .append_pair("adlt", "moderate");

    let res = client
        .get(endpoint)
        .header(USER_AGENT, BROWSER_USER_AGENT)
        .header(ACCEPT, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        .header(ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .send()
        .await
        .map_err(|e| format!("Bing request failed: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("Bing returned HTTP {}", res.status()));
    }

    let html = res
        .text()
        .await
        .map_err(|e| format!("Bing response read failed: {e}"))?;

    static ATTR_RE: OnceLock<Regex> = OnceLock::new();
    static DIM_RE: OnceLock<Regex> = OnceLock::new();
    let attr_re = ATTR_RE.get_or_init(|| Regex::new(r#"\bm="([^"]*murl[^"]*)""#).unwrap());
    let dim_re = DIM_RE.get_or_init(|| Regex::new(r"(\d{2,4})\s*[x×]\s*(\d{2,4})").unwrap());

    let mut raw = Vec::new();
    for caps in attr_re.captures_iter(&html).take(32) {
        let decoded = decode_html_entities(&caps[1]);
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&decoded) {
            let Some(murl) = val.get("murl").and_then(|v| v.as_str()) else {
                continue;
            };
            let turl = val.get("turl").and_then(|v| v.as_str()).unwrap_or(murl);
            let title = val
                .get("t")
                .or_else(|| val.get("desc"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let purl = val.get("purl").and_then(|v| v.as_str()).unwrap_or(murl);

            let mut width = val.get("w").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let mut height = val.get("h").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            if (width == 0 || height == 0) && val.get("desc").and_then(|v| v.as_str()).is_some() {
                if let Some(dc) = dim_re.captures(val["desc"].as_str().unwrap_or("")) {
                    width = dc[1].parse().unwrap_or(0);
                    height = dc[2].parse().unwrap_or(0);
                }
            }

            raw.push(RawCandidate {
                title: title.to_string(),
                image_url: murl.to_string(),
                thumbnail_url: turl.to_string(),
                page_url: purl.to_string(),
                source_domain: String::new(),
                width,
                height,
            });
        }
    }

    Ok(normalize_candidates(raw))
}

async fn search_duckduckgo(
    client: &reqwest::Client,
    query: &str,
) -> Result<Vec<ProductImageCandidate>, String> {
    let mut token_url = Url::parse("https://duckduckgo.com/").unwrap();
    token_url
        .query_pairs_mut()
        .append_pair("q", query)
        .append_pair("iax", "images")
        .append_pair("ia", "images");

    let token_res = client
        .get(token_url)
        .header(USER_AGENT, BROWSER_USER_AGENT)
        .header(ACCEPT, "text/html,application/xhtml+xml")
        .send()
        .await
        .map_err(|e| format!("DuckDuckGo request failed: {e}"))?;

    if !token_res.status().is_success() {
        return Err(format!("DuckDuckGo returned HTTP {}", token_res.status()));
    }

    let html = token_res
        .text()
        .await
        .map_err(|e| format!("DuckDuckGo body failed: {e}"))?;

    static VQD_RE: OnceLock<Regex> = OnceLock::new();
    let vqd_re = VQD_RE.get_or_init(|| Regex::new(r#"vqd=["']?([0-9a-zA-Z_-]+)["']?"#).unwrap());
    let vqd = vqd_re
        .captures(&html)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
        .ok_or_else(|| "DuckDuckGo token unavailable".to_string())?;

    let mut api_url = Url::parse("https://duckduckgo.com/i.js").unwrap();
    api_url
        .query_pairs_mut()
        .append_pair("l", "us-en")
        .append_pair("o", "json")
        .append_pair("q", query)
        .append_pair("vqd", &vqd)
        .append_pair("f", ",,,")
        .append_pair("p", "1");

    let data_res = client
        .get(api_url)
        .header(USER_AGENT, BROWSER_USER_AGENT)
        .header(ACCEPT, "application/json")
        .header(REFERER, "https://duckduckgo.com/")
        .send()
        .await
        .map_err(|e| format!("DuckDuckGo i.js failed: {e}"))?;

    if !data_res.status().is_success() {
        return Err(format!("DuckDuckGo API returned HTTP {}", data_res.status()));
    }

    let json: serde_json::Value = data_res
        .json()
        .await
        .map_err(|e| format!("DuckDuckGo JSON failed: {e}"))?;

    let mut raw = Vec::new();
    if let Some(arr) = json.get("results").and_then(|v| v.as_array()) {
        for r in arr {
            let Some(img) = r.get("image").and_then(|v| v.as_str()) else {
                continue;
            };
            raw.push(RawCandidate {
                title: r.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                image_url: img.to_string(),
                thumbnail_url: r
                    .get("thumbnail")
                    .and_then(|v| v.as_str())
                    .unwrap_or(img)
                    .to_string(),
                page_url: r.get("url").and_then(|v| v.as_str()).unwrap_or(img).to_string(),
                source_domain: String::new(),
                width: r.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                height: r.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
            });
        }
    }

    Ok(normalize_candidates(raw))
}

async fn search_openfoodfacts(
    client: &reqwest::Client,
    query: &str,
) -> Result<Vec<ProductImageCandidate>, String> {
    let mut url = Url::parse("https://world.openfoodfacts.org/cgi/search.pl").unwrap();
    url.query_pairs_mut()
        .append_pair("search_terms", query)
        .append_pair("search_simple", "1")
        .append_pair("action", "process")
        .append_pair("json", "1")
        .append_pair("page_size", "24")
        .append_pair(
            "fields",
            "product_name,brands,image_url,image_front_url,image_front_small_url",
        );

    let res = client
        .get(url)
        .header(USER_AGENT, "SalesForMicrobiz/1.0 (Local Inventory Desktop)")
        .header(ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| format!("OpenFoodFacts request failed: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("OpenFoodFacts returned HTTP {}", res.status()));
    }

    let json: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("OpenFoodFacts JSON failed: {e}"))?;

    let mut raw = Vec::new();
    if let Some(products) = json.get("products").and_then(|v| v.as_array()) {
        for p in products {
            let img = p
                .get("image_front_url")
                .or_else(|| p.get("image_url"))
                .and_then(|v| v.as_str());
            let Some(img_url) = img else { continue };
            let thumb = p
                .get("image_front_small_url")
                .and_then(|v| v.as_str())
                .unwrap_or(img_url);
            let brands = p.get("brands").and_then(|v| v.as_str()).unwrap_or("");
            let name = p.get("product_name").and_then(|v| v.as_str()).unwrap_or("");
            let title = [brands, name]
                .into_iter()
                .filter(|s| !s.trim().is_empty())
                .collect::<Vec<_>>()
                .join(" ");

            raw.push(RawCandidate {
                title: if title.is_empty() {
                    "Product image".to_string()
                } else {
                    title
                },
                image_url: img_url.to_string(),
                thumbnail_url: thumb.to_string(),
                page_url: String::new(),
                source_domain: "openfoodfacts.org".to_string(),
                width: 0,
                height: 0,
            });
        }
    }

    Ok(normalize_candidates(raw))
}

fn allowed_image_mime(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => Some("image/jpeg"),
        "image/png" => Some("image/png"),
        "image/webp" => Some("image/webp"),
        "image/gif" => Some("image/gif"),
        "image/avif" => Some("image/avif"),
        "image/bmp" => Some("image/bmp"),
        _ => None,
    }
}

fn sniff_image_mime(buf: &[u8]) -> Option<&'static str> {
    if buf.len() < 12 {
        return None;
    }
    if buf[0] == 0xff && buf[1] == 0xd8 && buf[2] == 0xff {
        return Some("image/jpeg");
    }
    if buf[0] == 0x89 && buf[1] == 0x50 && buf[2] == 0x4e && buf[3] == 0x47 {
        return Some("image/png");
    }
    if &buf[0..4] == b"RIFF" && &buf[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if &buf[0..4] == b"GIF8" {
        return Some("image/gif");
    }
    if buf[0] == 0x42 && buf[1] == 0x4d {
        return Some("image/bmp");
    }
    if &buf[4..12] == b"ftypavif" || &buf[4..12] == b"ftypavis" {
        return Some("image/avif");
    }
    None
}

#[tauri::command]
pub async fn search_product_images(query: String) -> Result<ProductImageSearchResponse, String> {
    let cleaned: String = query
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_QUERY_LENGTH)
        .collect();

    if cleaned.is_empty() {
        return Ok(ProductImageSearchResponse {
            query: String::new(),
            provider: "none".to_string(),
            results: Vec::new(),
            warning: None,
        });
    }

    let cache_key = cleaned.to_ascii_lowercase();
    if let Ok(mut guard) = search_cache().lock() {
        if let Some((ts, cached)) = guard.get(&cache_key) {
            if ts.elapsed() < Duration::from_secs(CACHE_TTL_SECS) {
                return Ok(cached.clone());
            }
            guard.remove(&cache_key);
        }
    }

    let client = build_search_client()?;
    let mut had_error = false;

    for provider_name in ["bing", "duckduckgo", "openfoodfacts"] {
        let res = match provider_name {
            "bing" => search_bing(&client, &cleaned).await,
            "duckduckgo" => search_duckduckgo(&client, &cleaned).await,
            _ => search_openfoodfacts(&client, &cleaned).await,
        };

        match res {
            Ok(results) if !results.is_empty() => {
                let payload = ProductImageSearchResponse {
                    query: cleaned,
                    provider: provider_name.to_string(),
                    results,
                    warning: None,
                };
                if let Ok(mut guard) = search_cache().lock() {
                    if guard.len() >= CACHE_MAX_ENTRIES {
                        if let Some(first_key) = guard.keys().next().cloned() {
                            guard.remove(&first_key);
                        }
                    }
                    guard.insert(cache_key, (Instant::now(), payload.clone()));
                }
                return Ok(payload);
            }
            Ok(_) => {}
            Err(_) => {
                had_error = true;
            }
        }
    }

    Ok(ProductImageSearchResponse {
        query: cleaned,
        provider: "none".to_string(),
        results: Vec::new(),
        warning: if had_error {
            Some(
                "Could not reach image search providers right now. You can paste an image or URL instead."
                    .to_string(),
            )
        } else {
            None
        },
    })
}

#[tauri::command]
pub async fn fetch_product_image(raw_url: String) -> Result<ProxiedImagePayload, String> {
    let mut current_url = assert_safe_public_url(&raw_url).await?;
    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("Failed to initialize image client: {e}"))?;

    for hop in 0..=MAX_REDIRECTS {
        let res = client
            .get(current_url.clone())
            .header(USER_AGENT, BROWSER_USER_AGENT)
            .header(
                ACCEPT,
                "image/avif,image/webp,image/apng,image/jpeg,image/png,image/*;q=0.8",
            )
            .send()
            .await
            .map_err(|_| "Could not download the selected image.".to_string())?;

        if res.status().is_redirection() {
            if hop == MAX_REDIRECTS {
                return Err("Image link redirected too many times.".to_string());
            }
            let loc = res
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "Image redirect was missing a destination.".to_string())?;
            let next_url = current_url
                .join(loc)
                .map_err(|_| "Invalid redirect image URL.".to_string())?;
            current_url = assert_safe_public_url(next_url.as_str()).await?;
            continue;
        }

        if !res.status().is_success() {
            return Err(format!("Could not download image (HTTP {}).", res.status()));
        }

        if let Some(len_val) = res
            .headers()
            .get(CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<usize>().ok())
        {
            if len_val > MAX_IMAGE_BYTES {
                return Err("Image exceeds the 10 MB size limit.".to_string());
            }
        }

        let raw_mime = res
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();

        let mut bytes: Vec<u8> = Vec::new();
        let mut stream = res.bytes_stream();
        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|_| "Failed while reading image data.".to_string())?;
            if bytes.len() + chunk.len() > MAX_IMAGE_BYTES {
                return Err("Image exceeds the 10 MB size limit.".to_string());
            }
            bytes.extend_from_slice(&chunk);
        }

        if bytes.is_empty() {
            return Err("Downloaded image was empty.".to_string());
        }

        let content_type = allowed_image_mime(&raw_mime)
            .or_else(|| sniff_image_mime(&bytes))
            .ok_or_else(|| {
                "The link did not return a supported image file (JPG, PNG, or WebP).".to_string()
            })?;

        return Ok(ProxiedImagePayload {
            content_type: content_type.to_string(),
            base64: STANDARD.encode(&bytes),
        });
    }

    Err("Could not download image.".to_string())
}
