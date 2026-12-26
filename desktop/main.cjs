const { app, BrowserWindow, dialog, ipcMain, shell, Menu } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { searchProductImages, fetchImageSafely } = require('./imageSearchService.cjs');

const APP_DIST_DIR = path.join(__dirname, 'app-dist');
const PREFERRED_PORT = 41731;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

let server = null;
let mainWindow = null;

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function listDbfEntriesInDir(folderPath) {
  if (typeof folderPath !== 'string' || !folderPath.trim()) {
    throw new Error('Folder path is empty.');
  }
  const resolvedDir = path.resolve(folderPath.trim());
  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    throw new Error(`Folder not found: ${resolvedDir}`);
  }

  const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
  const dbfs = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.toLowerCase().endsWith('.dbf')) continue;
    const fullPath = path.resolve(resolvedDir, entry.name);
    if (!fullPath.startsWith(resolvedDir + path.sep)) continue;
    const stat = fs.statSync(fullPath);
    dbfs.push({
      name: entry.name,
      fullPath,
      size: stat.size,
      modifiedTime: stat.mtime.toISOString(),
      mtimeMs: stat.mtimeMs,
    });
  }
  // Sort newest first so duplicate matches prefer the latest file
  dbfs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { resolvedDir, folderName: path.basename(resolvedDir) || resolvedDir, dbfs };
}

function matchDbfEntry(dbfs, exactNames, partialFallback) {
  for (const exact of exactNames) {
    const hit = dbfs.find((f) => f.name.toLowerCase() === exact);
    if (hit) return hit;
  }
  if (partialFallback) {
    return dbfs.find((f) => f.name.toLowerCase().includes(partialFallback)) ?? null;
  }
  return null;
}

function registerDesktopIpc() {
  ipcMain.handle('desktop:pick-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: 'Select Microbiz DBF Folder',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return null;
    }
    const { resolvedDir, folderName, dbfs } = listDbfEntriesInDir(result.filePaths[0]);
    return {
      folderPath: resolvedDir,
      folderName,
      dbfFiles: dbfs.map(({ name, size, modifiedTime }) => ({ name, size, modifiedTime })),
    };
  });

  ipcMain.handle('desktop:scan-folder', async (_event, folderPath) => {
    const { resolvedDir, folderName, dbfs } = listDbfEntriesInDir(folderPath);
    return {
      folderPath: resolvedDir,
      folderName,
      dbfFiles: dbfs.map(({ name, size, modifiedTime }) => ({ name, size, modifiedTime })),
    };
  });

  ipcMain.handle('desktop:read-dbf-files', async (_event, folderPath) => {
    const { resolvedDir, folderName, dbfs } = listDbfEntriesInDir(folderPath);
    const productEntry = matchDbfEntry(dbfs, ['product.dbf', 'products.dbf'], 'product');
    const invoiceEntry = matchDbfEntry(dbfs, ['invoice.dbf', 'invoices.dbf'], 'invoice');
    const poHiEntry = matchDbfEntry(dbfs, ['po_hi.dbf', 'pohi.dbf', 'po-hi.dbf'], 'po_hi') ??
      matchDbfEntry(dbfs, [], 'pohi');

    const readEntry = (entry) => {
      if (!entry) return null;
      const buf = fs.readFileSync(entry.fullPath);
      return {
        name: entry.name,
        size: entry.size,
        modifiedTime: entry.modifiedTime,
        bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      };
    };

    return {
      folderPath: resolvedDir,
      folderName,
      product: readEntry(productEntry),
      invoice: readEntry(invoiceEntry),
      poHi: readEntry(poHiEntry),
    };
  });

  const desktopPkg = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    } catch {
      return {};
    }
  })();

  const GITHUB_REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
  const TRUSTED_RELEASE_HOSTS = new Set([
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'github-releases.githubusercontent.com',
  ]);
  const MAX_INSTALLER_BYTES = 500 * 1024 * 1024; // 500 MB safety ceiling

  function parseSemverParts(raw) {
    const m = String(raw || '')
      .trim()
      .replace(/^v/i, '')
      .match(/^(\d+)\.(\d+)\.(\d+)/);
    if (!m) return [0, 0, 0];
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }

  function compareSemver(a, b) {
    const pa = parseSemverParts(a);
    const pb = parseSemverParts(b);
    for (let i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] - pb[i];
    }
    return 0;
  }

  function assertTrustedGithubDownloadUrl(rawUrl) {
    let parsed;
    try {
      parsed = new URL(String(rawUrl || '').trim());
    } catch {
      throw new Error('Invalid update download link.');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('Update downloads must use HTTPS.');
    }
    const host = parsed.hostname.toLowerCase();
    if (!TRUSTED_RELEASE_HOSTS.has(host)) {
      throw new Error('Update download link is not from a trusted GitHub Releases host.');
    }
    return parsed.toString();
  }

  ipcMain.handle('desktop:get-app-info', async () => {
    const rawRepo = typeof desktopPkg.githubRepo === 'string' ? desktopPkg.githubRepo.trim() : '';
    return {
      version: app.getVersion(),
      defaultGithubRepo: GITHUB_REPO_RE.test(rawRepo) ? rawRepo : '',
      platform: process.platform,
    };
  });

  ipcMain.handle('desktop:check-github-update', async (_event, repoSlug) => {
    const cleanRepo = String(repoSlug || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    if (!GITHUB_REPO_RE.test(cleanRepo)) {
      throw new Error('Enter a valid GitHub repository in owner/repo format.');
    }

    const currentVersion = app.getVersion();
    const res = await fetch(`https://api.github.com/repos/${cleanRepo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Sales-for-Microbiz/${currentVersion}`,
      },
      signal: AbortSignal.timeout(10000),
    });

    if (res.status === 404) {
      throw new Error(`No published GitHub Releases found for ${cleanRepo}.`);
    }
    if (res.status === 403) {
      throw new Error('GitHub API rate limit reached. Please try again in a few minutes.');
    }
    if (!res.ok) {
      throw new Error(`GitHub returned HTTP ${res.status} while checking for updates.`);
    }

    const release = await res.json();
    const tagName = String(release.tag_name || '').trim();
    const latestVersion = tagName.replace(/^v/i, '') || currentVersion;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const exeAsset =
      assets.find((a) => a && typeof a.name === 'string' && /\.exe$/i.test(a.name)) || null;

    return {
      repo: cleanRepo,
      currentVersion,
      latestVersion,
      updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
      tagName: tagName || `v${latestVersion}`,
      releaseName: String(release.name || tagName || `v${latestVersion}`),
      releaseNotes: String(release.body || '').trim(),
      publishedAt: String(release.published_at || ''),
      releaseUrl: isSafeExternalUrl(release.html_url) ? release.html_url : `https://github.com/${cleanRepo}/releases`,
      installerAsset: exeAsset && isSafeExternalUrl(exeAsset.browser_download_url)
        ? {
            name: String(exeAsset.name),
            size: Number(exeAsset.size) || 0,
            downloadUrl: String(exeAsset.browser_download_url),
          }
        : null,
    };
  });

  ipcMain.handle('desktop:download-install-update', async (_event, payload) => {
    const rawUrl = payload && typeof payload.downloadUrl === 'string' ? payload.downloadUrl : '';
    const rawName = payload && typeof payload.fileName === 'string' ? payload.fileName : 'Sales-for-Microbiz-Setup.exe';

    let currentUrl = assertTrustedGithubDownloadUrl(rawUrl);
    const baseName = path.basename(rawName).replace(/[^A-Za-z0-9._-]/g, '_');
    const safeFileName = /\.exe$/i.test(baseName) ? baseName : `${baseName}.exe`;

    const updatesDir = path.resolve(app.getPath('temp'), 'sales-for-microbiz-updates');
    fs.mkdirSync(updatesDir, { recursive: true });
    const destPath = path.resolve(updatesDir, safeFileName);
    if (!destPath.startsWith(updatesDir + path.sep)) {
      throw new Error('Invalid installer destination path.');
    }

    const emitProgress = (data) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('desktop:update-progress', data);
      }
    };

    let response = null;
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': `Sales-for-Microbiz/${app.getVersion()}`,
          Accept: 'application/octet-stream',
        },
        signal: AbortSignal.timeout(120000),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          throw new Error('GitHub download redirect was missing a destination.');
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = assertTrustedGithubDownloadUrl(nextUrl);
        continue;
      }

      if (!res.ok) {
        throw new Error(`Failed to download update installer (HTTP ${res.status}).`);
      }
      response = res;
      break;
    }

    if (!response || !response.body) {
      throw new Error('Could not start installer download from GitHub.');
    }

    const totalBytes = Number.parseInt(response.headers.get('content-length') || '0', 10) || 0;
    if (totalBytes > MAX_INSTALLER_BYTES) {
      throw new Error('Installer file exceeds maximum allowed size.');
    }

    const writeStream = fs.createWriteStream(destPath);
    const reader = response.body.getReader();
    let downloadedBytes = 0;
    let lastEmitTs = 0;

    try {
      emitProgress({ phase: 'downloading', downloadedBytes: 0, totalBytes, percent: 0 });
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        downloadedBytes += value.byteLength;
        if (downloadedBytes > MAX_INSTALLER_BYTES) {
          throw new Error('Installer download exceeded maximum allowed size.');
        }

        if (!writeStream.write(Buffer.from(value))) {
          await new Promise((resolve) => writeStream.once('drain', resolve));
        }

        const now = Date.now();
        if (now - lastEmitTs >= 120) {
          lastEmitTs = now;
          const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
          emitProgress({ phase: 'downloading', downloadedBytes, totalBytes, percent });
        }
      }

      await new Promise((resolve, reject) => {
        writeStream.on('finish', resolve);
        writeStream.on('error', reject);
        writeStream.end();
      });
    } catch (err) {
      writeStream.destroy();
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // ignore cleanup errors
      }
      throw err;
    }

    if (downloadedBytes === 0) {
      throw new Error('Downloaded installer file was empty.');
    }

    emitProgress({ phase: 'launching', downloadedBytes, totalBytes: downloadedBytes, percent: 100 });

    const openErr = await shell.openPath(destPath);
    if (openErr) {
      throw new Error(`Downloaded installer, but Windows could not open it: ${openErr}`);
    }

    // Close the running desktop app shortly after launching NSIS so files can be updated cleanly
    setTimeout(() => {
      app.quit();
    }, 900);

    return { launched: true, filePath: destPath };
  });
}

function startStaticServer() {
  const distRoot = path.resolve(APP_DIST_DIR);

  const requestHandler = async (req, res) => {
    try {
      const requestUrl = new URL(req.url || '/', 'http://localhost');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      if (requestUrl.pathname === '/api/image-search' && req.method === 'GET') {
        const q = (requestUrl.searchParams.get('q') || '').trim();
        if (!q) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Search query is required.' }));
          return;
        }
        try {
          const payload = await searchProductImages(q);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'private, max-age=300',
          });
          res.end(JSON.stringify(payload));
        } catch (err) {
          res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(
            JSON.stringify({
              error: err && err.message ? err.message : 'Unable to search for product images.',
            })
          );
        }
        return;
      }

      if (requestUrl.pathname === '/api/image-proxy' && req.method === 'GET') {
        const rawUrl = (requestUrl.searchParams.get('url') || '').trim();
        if (!rawUrl) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Image URL is required.' }));
          return;
        }
        try {
          const { buffer, contentType } = await fetchImageSafely(rawUrl);
          res.writeHead(200, {
            'Content-Type': contentType,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, max-age=3600',
          });
          res.end(buffer);
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(
            JSON.stringify({
              error: err && err.message ? err.message : 'Unable to download the selected image.',
            })
          );
        }
        return;
      }

      const decodedPath = decodeURIComponent(requestUrl.pathname);
      const normalizedRel = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      let filePath = path.resolve(distRoot, normalizedRel);

      if (!filePath.startsWith(distRoot + path.sep) && filePath !== distRoot) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distRoot, 'index.html');
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const cacheControl =
        ext === '.html' || filePath.endsWith('sw.js')
          ? 'no-cache'
          : 'public, max-age=31536000, immutable';

      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': cacheControl,
      });

      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    } catch {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    }
  };

  return new Promise((resolve, reject) => {
    const httpServer = http.createServer(requestHandler);

    const tryListen = (port) => {
      httpServer.once('error', (err) => {
        if (err && err.code === 'EADDRINUSE' && port !== 0) {
          tryListen(0);
        } else {
          reject(err);
        }
      });
      httpServer.listen(port, 'localhost', () => {
        const address = httpServer.address();
        const activePort = typeof address === 'object' && address ? address.port : port;
        resolve({ httpServer, url: `http://localhost:${activePort}/` });
      });
    };

    tryListen(PREFERRED_PORT);
  });
}

function createWindow(appUrl) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'Sales for Microbiz',
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(appUrl);
}

app.whenReady().then(async () => {
  registerDesktopIpc();
  const { httpServer, url } = await startStaticServer();
  server = httpServer;
  createWindow(url);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(url);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (server) {
    server.close();
    server = null;
  }
});
