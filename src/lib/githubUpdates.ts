import {
  isDesktopApp,
  isTauriApp,
  tauriInvoke,
  tauriListen,
  type DesktopAppInfo,
  type GithubUpdateCheckResult,
  type UpdateDownloadProgress,
} from './localFolderSync';

const GITHUB_REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

export function normalizeGithubRepoInput(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return cleaned;
}

export function isValidGithubRepoSlug(slug: string): boolean {
  return GITHUB_REPO_RE.test(slug.trim());
}

function parseSemverParts(raw: string): [number, number, number] {
  const m = String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function loadAppUpdateInfo(): Promise<DesktopAppInfo & { isDesktop: boolean }> {
  if (isTauriApp()) {
    try {
      const info = await tauriInvoke<DesktopAppInfo>('get_app_info');
      return { ...info, isDesktop: true };
    } catch {
      return { version: '1.0.0', defaultGithubRepo: '', platform: 'windows', isDesktop: true };
    }
  }
  if (isDesktopApp() && window.microbizDesktop?.getAppInfo) {
    try {
      const info = await window.microbizDesktop.getAppInfo();
      return { ...info, isDesktop: true };
    } catch {
      return { version: '1.0.0', defaultGithubRepo: '', platform: 'win32', isDesktop: true };
    }
  }
  return { version: 'Web', defaultGithubRepo: '', platform: 'web', isDesktop: false };
}

export async function checkGithubForUpdates(repoInput: string): Promise<GithubUpdateCheckResult> {
  const slug = normalizeGithubRepoInput(repoInput);
  if (!isValidGithubRepoSlug(slug)) {
    throw new Error('Enter a valid GitHub repository (for example, username/sales-for-microbiz).');
  }

  if (isTauriApp()) {
    return tauriInvoke<GithubUpdateCheckResult>('check_github_update', { repoSlug: slug });
  }

  if (isDesktopApp() && window.microbizDesktop?.checkGithubUpdate) {
    return window.microbizDesktop.checkGithubUpdate(slug);
  }

  // Browser / web fallback: call GitHub Releases API directly (supports CORS for public repos)
  const response = await fetch(`https://api.github.com/repos/${slug}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  });

  if (response.status === 404) {
    throw new Error(`No published GitHub Releases found for ${slug}.`);
  }
  if (response.status === 403) {
    throw new Error('GitHub API rate limit reached. Please try again in a few minutes.');
  }
  if (!response.ok) {
    throw new Error(`GitHub returned HTTP ${response.status} while checking for updates.`);
  }

  const release = (await response.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    published_at?: string;
    html_url?: string;
    assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
  };

  const tagName = String(release.tag_name || '').trim();
  const latestVersion = tagName.replace(/^v/i, '') || '1.0.0';
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const exeAsset = assets.find((a) => typeof a?.name === 'string' && /\.exe$/i.test(a.name)) ?? null;

  const isSafeHttpsUrl = (u?: string): u is string => {
    if (!u) return false;
    try {
      const parsed = new URL(u);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  };

  return {
    repo: slug,
    currentVersion: 'Web',
    latestVersion,
    updateAvailable: true,
    tagName: tagName || `v${latestVersion}`,
    releaseName: String(release.name || tagName || `v${latestVersion}`),
    releaseNotes: String(release.body || '').trim(),
    publishedAt: String(release.published_at || ''),
    releaseUrl: isSafeHttpsUrl(release.html_url)
      ? release.html_url
      : `https://github.com/${slug}/releases`,
    installerAsset:
      exeAsset && exeAsset.name && isSafeHttpsUrl(exeAsset.browser_download_url)
        ? {
            name: exeAsset.name,
            size: Number(exeAsset.size) || 0,
            downloadUrl: exeAsset.browser_download_url,
          }
        : null,
  };
}

export async function downloadAndInstallDesktopUpdate(payload: {
  downloadUrl: string;
  fileName: string;
}): Promise<{ launched: boolean; filePath: string }> {
  if (isTauriApp()) {
    return tauriInvoke<{ launched: boolean; filePath: string }>('download_and_install_update', {
      downloadUrl: payload.downloadUrl,
      fileName: payload.fileName,
    });
  }
  if (!isDesktopApp() || !window.microbizDesktop?.downloadAndInstallUpdate) {
    throw new Error('Automatic download & install is available inside the Windows desktop app.');
  }
  return window.microbizDesktop.downloadAndInstallUpdate(payload);
}

export function subscribeDesktopUpdateProgress(
  callback: (progress: UpdateDownloadProgress) => void
): () => void {
  if (isTauriApp()) {
    return tauriListen<UpdateDownloadProgress>('desktop:update-progress', callback);
  }
  if (!isDesktopApp() || !window.microbizDesktop?.onUpdateProgress) {
    return () => {};
  }
  return window.microbizDesktop.onUpdateProgress(callback);
}
