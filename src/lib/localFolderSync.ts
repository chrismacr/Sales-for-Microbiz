export interface LocalDbfFileInfo {
  name: string;
  size: number;
  modifiedTime: string;
}

export interface LocalDbfPayload {
  name: string;
  size: number;
  modifiedTime: string;
  buffer: ArrayBuffer;
}

export interface LocalFolderScanResult {
  folderPath: string;
  folderName: string;
  dbfFiles: LocalDbfFileInfo[];
}

export interface LocalFolderReadResult {
  folderPath: string;
  folderName: string;
  product?: LocalDbfPayload;
  invoice?: LocalDbfPayload;
  poHi?: LocalDbfPayload;
}

interface DesktopDbfBytes {
  name: string;
  size: number;
  modifiedTime: string;
  bytes: Uint8Array;
}

interface TauriDbfPayloadB64 {
  name: string;
  size: number;
  modifiedTime: string;
  bytesBase64: string;
}

interface TauriDbfReadResult {
  folderPath: string;
  folderName: string;
  product: TauriDbfPayloadB64 | null;
  invoice: TauriDbfPayloadB64 | null;
  poHi: TauriDbfPayloadB64 | null;
}

export interface DesktopAppInfo {
  version: string;
  defaultGithubRepo: string;
  platform: string;
}

export interface GithubReleaseAssetInfo {
  name: string;
  size: number;
  downloadUrl: string;
}

export interface GithubUpdateCheckResult {
  repo: string;
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  tagName: string;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  releaseUrl: string;
  installerAsset: GithubReleaseAssetInfo | null;
}

export interface UpdateDownloadProgress {
  phase: 'downloading' | 'launching';
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

interface TauriEvent<T> {
  event: string;
  id: number;
  payload: T;
}

interface TauriGlobalBridge {
  core?: {
    invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  event?: {
    listen: <T = unknown>(
      event: string,
      handler: (event: TauriEvent<T>) => void
    ) => Promise<() => void>;
  };
}

interface MicrobizDesktopBridge {
  isDesktop: boolean;
  pickFolder: () => Promise<LocalFolderScanResult | null>;
  scanFolder: (folderPath: string) => Promise<LocalFolderScanResult>;
  readDbfFiles: (folderPath: string) => Promise<{
    folderPath: string;
    folderName: string;
    product: DesktopDbfBytes | null;
    invoice: DesktopDbfBytes | null;
    poHi: DesktopDbfBytes | null;
  }>;
  getAppInfo?: () => Promise<DesktopAppInfo>;
  checkGithubUpdate?: (repoSlug: string) => Promise<GithubUpdateCheckResult>;
  downloadAndInstallUpdate?: (payload: {
    downloadUrl: string;
    fileName: string;
  }) => Promise<{ launched: boolean; filePath: string }>;
  onUpdateProgress?: (callback: (progress: UpdateDownloadProgress) => void) => () => void;
}

interface BrowserDirectoryHandle {
  name: string;
  entries(): AsyncIterable<[string, { kind: 'file' | 'directory'; getFile?: () => Promise<File> }]>;
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobalBridge;
    microbizDesktop?: MicrobizDesktopBridge;
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<BrowserDirectoryHandle>;
  }
}

export function isTauriApp(): boolean {
  return Boolean(typeof window !== 'undefined' && typeof window.__TAURI__?.core?.invoke === 'function');
}

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = typeof window !== 'undefined' ? window.__TAURI__?.core?.invoke : undefined;
  if (!invoke) {
    throw new Error('Desktop command is only available inside the installed Windows app.');
  }
  return invoke<T>(cmd, args);
}

export function tauriListen<T>(
  eventName: string,
  callback: (payload: T) => void
): () => void {
  const listen = typeof window !== 'undefined' ? window.__TAURI__?.event?.listen : undefined;
  if (!listen) return () => {};

  let disposed = false;
  let unlistenFn: (() => void) | null = null;

  void listen<T>(eventName, (event) => {
    if (!disposed) {
      callback(event.payload);
    }
  }).then((unlisten) => {
    if (disposed) {
      unlisten();
    } else {
      unlistenFn = unlisten;
    }
  });

  return () => {
    disposed = true;
    if (unlistenFn) {
      unlistenFn();
      unlistenFn = null;
    }
  };
}

export function isDesktopApp(): boolean {
  return Boolean(isTauriApp() || (typeof window !== 'undefined' && window.microbizDesktop?.isDesktop));
}

export function supportsBrowserFolderPicker(): boolean {
  return Boolean(typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function');
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function pickDesktopFolder(): Promise<LocalFolderScanResult | null> {
  if (isTauriApp()) {
    return tauriInvoke<LocalFolderScanResult | null>('pick_folder');
  }
  if (!window.microbizDesktop) return null;
  return window.microbizDesktop.pickFolder();
}

export async function scanDesktopFolder(folderPath: string): Promise<LocalFolderScanResult> {
  if (isTauriApp()) {
    return tauriInvoke<LocalFolderScanResult>('scan_folder', { folderPath });
  }
  if (!window.microbizDesktop) {
    throw new Error('Desktop folder sync is only available inside the installed desktop app.');
  }
  return window.microbizDesktop.scanFolder(folderPath);
}

export async function readDesktopDbfFiles(folderPath: string): Promise<LocalFolderReadResult> {
  if (isTauriApp()) {
    const raw = await tauriInvoke<TauriDbfReadResult>('read_dbf_files', { folderPath });
    const wrapB64 = (item: TauriDbfPayloadB64 | null): LocalDbfPayload | undefined => {
      if (!item) return undefined;
      return {
        name: item.name,
        size: item.size,
        modifiedTime: item.modifiedTime,
        buffer: bytesToArrayBuffer(base64ToUint8Array(item.bytesBase64)),
      };
    };
    return {
      folderPath: raw.folderPath,
      folderName: raw.folderName,
      product: wrapB64(raw.product),
      invoice: wrapB64(raw.invoice),
      poHi: wrapB64(raw.poHi),
    };
  }
  if (!window.microbizDesktop) {
    throw new Error('Desktop folder sync is only available inside the installed desktop app.');
  }
  const raw = await window.microbizDesktop.readDbfFiles(folderPath);
  const wrap = (item: DesktopDbfBytes | null): LocalDbfPayload | undefined => {
    if (!item) return undefined;
    return {
      name: item.name,
      size: item.size,
      modifiedTime: item.modifiedTime,
      buffer: bytesToArrayBuffer(item.bytes),
    };
  };
  return {
    folderPath: raw.folderPath,
    folderName: raw.folderName,
    product: wrap(raw.product),
    invoice: wrap(raw.invoice),
    poHi: wrap(raw.poHi),
  };
}

export type BrowserFolderHandle = BrowserDirectoryHandle;

export async function pickBrowserFolder(): Promise<BrowserFolderHandle | null> {
  if (!window.showDirectoryPicker) return null;
  try {
    return await window.showDirectoryPicker({ mode: 'read' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

function matchNamedFile<T extends { name: string }>(
  files: T[],
  exactNames: string[],
  partialFallback?: string
): T | undefined {
  for (const exact of exactNames) {
    const hit = files.find((f) => f.name.toLowerCase() === exact);
    if (hit) return hit;
  }
  if (partialFallback) {
    return files.find((f) => f.name.toLowerCase().includes(partialFallback));
  }
  return undefined;
}

export async function readBrowserFolderDbfs(
  dirHandle: BrowserFolderHandle
): Promise<{ result: LocalFolderReadResult; dbfFiles: LocalDbfFileInfo[] }> {
  const files: File[] = [];
  for await (const [, handle] of dirHandle.entries()) {
    if (handle.kind === 'file' && handle.getFile) {
      const file = await handle.getFile();
      if (file.name.toLowerCase().endsWith('.dbf')) {
        files.push(file);
      }
    }
  }
  files.sort((a, b) => b.lastModified - a.lastModified);

  const productFile = matchNamedFile(files, ['product.dbf', 'products.dbf'], 'product');
  const invoiceFile = matchNamedFile(files, ['invoice.dbf', 'invoices.dbf'], 'invoice');
  const poHiFile =
    matchNamedFile(files, ['po_hi.dbf', 'pohi.dbf', 'po-hi.dbf'], 'po_hi') ??
    matchNamedFile(files, [], 'pohi');

  const toPayload = async (f?: File): Promise<LocalDbfPayload | undefined> => {
    if (!f) return undefined;
    return {
      name: f.name,
      size: f.size,
      modifiedTime: new Date(f.lastModified).toISOString(),
      buffer: await f.arrayBuffer(),
    };
  };

  const [product, invoice, poHi] = await Promise.all([
    toPayload(productFile),
    toPayload(invoiceFile),
    toPayload(poHiFile),
  ]);

  return {
    result: {
      folderPath: dirHandle.name,
      folderName: dirHandle.name,
      product,
      invoice,
      poHi,
    },
    dbfFiles: files.map((f) => ({
      name: f.name,
      size: f.size,
      modifiedTime: new Date(f.lastModified).toISOString(),
    })),
  };
}
