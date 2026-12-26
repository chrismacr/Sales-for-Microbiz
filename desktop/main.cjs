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
