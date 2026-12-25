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
}

interface BrowserDirectoryHandle {
  name: string;
  entries(): AsyncIterable<[string, { kind: 'file' | 'directory'; getFile?: () => Promise<File> }]>;
}

declare global {
  interface Window {
    microbizDesktop?: MicrobizDesktopBridge;
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<BrowserDirectoryHandle>;
  }
}

export function isDesktopApp(): boolean {
  return Boolean(typeof window !== 'undefined' && window.microbizDesktop?.isDesktop);
}

export function supportsBrowserFolderPicker(): boolean {
  return Boolean(typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function');
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function pickDesktopFolder(): Promise<LocalFolderScanResult | null> {
  if (!window.microbizDesktop) return null;
  return window.microbizDesktop.pickFolder();
}

export async function scanDesktopFolder(folderPath: string): Promise<LocalFolderScanResult> {
  if (!window.microbizDesktop) {
    throw new Error('Desktop folder sync is only available inside the installed desktop app.');
  }
  return window.microbizDesktop.scanFolder(folderPath);
}

export async function readDesktopDbfFiles(folderPath: string): Promise<LocalFolderReadResult> {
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
