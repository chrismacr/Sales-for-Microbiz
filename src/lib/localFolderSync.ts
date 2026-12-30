import type { DbfFileMeta } from '../types/inventory';
import { tryExtractIncrementalTailFromBuffer, uint8ArrayToBase64 } from './dbfParser';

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

export interface LocalDbfIncrementalPayload {
  mode: 'unchanged' | 'incremental' | 'full';
  name: string;
  size: number;
  modifiedTime: string;
  buffer?: ArrayBuffer;
  headerBuffer?: ArrayBuffer;
  tailBuffer?: ArrayBuffer;
  startRecordIndex?: number;
  firstRecordFingerprint?: string;
}

export interface DbfIncrementalReadHints {
  forceFull?: boolean;
  product?: DbfFileMeta;
  invoice?: DbfFileMeta;
  poHi?: DbfFileMeta;
  eod?: DbfFileMeta;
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
  eod?: LocalDbfPayload;
}

export interface LocalFolderIncrementalReadResult {
  folderPath: string;
  folderName: string;
  product?: LocalDbfIncrementalPayload;
  invoice?: LocalDbfIncrementalPayload;
  poHi?: LocalDbfIncrementalPayload;
  eod?: LocalDbfIncrementalPayload;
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
  eod?: TauriDbfPayloadB64 | null;
}

interface TauriIncrementalDbfPayloadB64 {
  mode: 'unchanged' | 'incremental' | 'full';
  name: string;
  size: number;
  modifiedTime: string;
  bytesBase64: string | null;
  headerBytesBase64: string | null;
  tailBytesBase64: string | null;
  startRecordIndex: number | null;
  firstRecordFingerprint: string | null;
}

interface TauriIncrementalDbfReadResult {
  folderPath: string;
  folderName: string;
  product: TauriIncrementalDbfPayloadB64 | null;
  invoice: TauriIncrementalDbfPayloadB64 | null;
  poHi: TauriIncrementalDbfPayloadB64 | null;
  eod?: TauriIncrementalDbfPayloadB64 | null;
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
    eod?: DesktopDbfBytes | null;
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
      eod: wrapB64(raw.eod ?? null),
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
    eod: wrap(raw.eod ?? null),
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

function buildRustHint(meta?: DbfFileMeta) {
  if (!meta || !meta.name) return null;
  const wm = meta.watermark;
  return {
    name: meta.name,
    size: meta.size,
    modifiedTime: meta.modifiedTime,
    headerLength: wm?.headerLength ?? null,
    recordLength: wm?.recordLength ?? null,
    rawRecordCount: wm?.rawRecordCount ?? null,
    firstRecordFingerprint: wm?.firstRecordFingerprint ?? null,
    lastRecordFingerprint: wm?.lastRecordFingerprint ?? null,
  };
}

function convertFullToIncrementalPayload(
  payload: LocalDbfPayload | undefined,
  prevMeta: DbfFileMeta | undefined,
  allowTail: boolean,
  forceFull: boolean
): LocalDbfIncrementalPayload | undefined {
  if (!payload) return undefined;
  if (
    !forceFull &&
    prevMeta &&
    prevMeta.name &&
    prevMeta.name.toLowerCase() === payload.name.toLowerCase()
  ) {
    if (prevMeta.size === payload.size && prevMeta.modifiedTime === payload.modifiedTime) {
      return {
        mode: 'unchanged',
        name: payload.name,
        size: payload.size,
        modifiedTime: payload.modifiedTime,
      };
    }
    if (allowTail && prevMeta.watermark) {
      const extracted = tryExtractIncrementalTailFromBuffer(
        payload.buffer,
        payload.name,
        prevMeta.watermark
      );
      if (extracted.mode === 'unchanged') {
        return {
          mode: 'unchanged',
          name: payload.name,
          size: payload.size,
          modifiedTime: payload.modifiedTime,
        };
      }
      if (extracted.mode === 'incremental') {
        return {
          mode: 'incremental',
          name: payload.name,
          size: payload.size,
          modifiedTime: payload.modifiedTime,
          headerBuffer: extracted.headerBuffer,
          tailBuffer: extracted.tailBuffer,
          startRecordIndex: extracted.startRecordIndex,
          firstRecordFingerprint: extracted.firstRecordFingerprint,
        };
      }
    }
  }
  return {
    mode: 'full',
    name: payload.name,
    size: payload.size,
    modifiedTime: payload.modifiedTime,
    buffer: payload.buffer,
  };
}

export async function readDesktopDbfFilesIncremental(
  folderPath: string,
  hints: DbfIncrementalReadHints
): Promise<LocalFolderIncrementalReadResult> {
  const forceFull = Boolean(hints.forceFull);

  if (isTauriApp()) {
    try {
      const raw = await tauriInvoke<TauriIncrementalDbfReadResult>(
        'read_dbf_files_incremental',
        {
          folderPath,
          hints: {
            forceFull,
            product: buildRustHint(hints.product),
            invoice: buildRustHint(hints.invoice),
            poHi: buildRustHint(hints.poHi),
            eod: buildRustHint(hints.eod),
          },
        }
      );

      const wrap = (
        item: TauriIncrementalDbfPayloadB64 | null
      ): LocalDbfIncrementalPayload | undefined => {
        if (!item) return undefined;
        if (item.mode === 'unchanged') {
          return {
            mode: 'unchanged',
            name: item.name,
            size: item.size,
            modifiedTime: item.modifiedTime,
          };
        }
        if (
          item.mode === 'incremental' &&
          item.headerBytesBase64 &&
          item.tailBytesBase64 &&
          item.startRecordIndex !== null &&
          item.firstRecordFingerprint
        ) {
          return {
            mode: 'incremental',
            name: item.name,
            size: item.size,
            modifiedTime: item.modifiedTime,
            headerBuffer: bytesToArrayBuffer(base64ToUint8Array(item.headerBytesBase64)),
            tailBuffer: bytesToArrayBuffer(base64ToUint8Array(item.tailBytesBase64)),
            startRecordIndex: item.startRecordIndex,
            firstRecordFingerprint: item.firstRecordFingerprint,
          };
        }
        return {
          mode: 'full',
          name: item.name,
          size: item.size,
          modifiedTime: item.modifiedTime,
          buffer: item.bytesBase64
            ? bytesToArrayBuffer(base64ToUint8Array(item.bytesBase64))
            : new ArrayBuffer(0),
        };
      };

      return {
        folderPath: raw.folderPath,
        folderName: raw.folderName,
        product: wrap(raw.product),
        invoice: wrap(raw.invoice),
        poHi: wrap(raw.poHi),
        eod: wrap(raw.eod ?? null),
      };
    } catch {
      // Fallback for older Tauri desktop shells without read_dbf_files_incremental:
      // read full files then extract only the appended tail in JS before parsing.
    }
  }

  const full = await readDesktopDbfFiles(folderPath);
  return {
    folderPath: full.folderPath,
    folderName: full.folderName,
    product: convertFullToIncrementalPayload(full.product, hints.product, false, forceFull),
    invoice: convertFullToIncrementalPayload(full.invoice, hints.invoice, true, forceFull),
    poHi: convertFullToIncrementalPayload(full.poHi, hints.poHi, true, forceFull),
    eod: convertFullToIncrementalPayload(full.eod, hints.eod, true, forceFull),
  };
}

/**
 * Reads a browser File incrementally using File.slice() so only the DBF header + newly
 * appended tail bytes are loaded from disk whenever the file is a pure append.
 */
export async function readBrowserFileIncremental(
  file: File,
  prevMeta: DbfFileMeta | undefined,
  allowTail: boolean,
  forceFull = false
): Promise<LocalDbfIncrementalPayload> {
  const modifiedTime = new Date(file.lastModified).toISOString();
  const sameFileName =
    Boolean(prevMeta?.name) && prevMeta!.name.toLowerCase() === file.name.toLowerCase();

  if (!forceFull && sameFileName && prevMeta) {
    if (prevMeta.size === file.size && prevMeta.modifiedTime === modifiedTime) {
      return {
        mode: 'unchanged',
        name: file.name,
        size: file.size,
        modifiedTime,
      };
    }

    const wm = prevMeta.watermark;
    if (allowTail && wm && wm.rawRecordCount >= 1 && file.size >= 34) {
      try {
        const hdr32Buf = await file.slice(0, 32).arrayBuffer();
        const hdrView = new DataView(hdr32Buf);
        const recordCount = hdrView.getUint32(4, true);
        const headerLength = hdrView.getUint16(8, true);
        const recordLength = hdrView.getUint16(10, true);

        if (
          headerLength === wm.headerLength &&
          recordLength === wm.recordLength &&
          headerLength <= file.size
        ) {
          const maxRecordsAvailable = Math.floor((file.size - headerLength) / recordLength);
          const safeRecordCount = Math.min(recordCount, maxRecordsAvailable);

          if (safeRecordCount >= wm.rawRecordCount) {
            const firstOffset = headerLength;
            const prevLastOffset = headerLength + (wm.rawRecordCount - 1) * recordLength;

            const [firstRecBuf, prevLastRecBuf] = await Promise.all([
              file.slice(firstOffset, firstOffset + recordLength).arrayBuffer(),
              file.slice(prevLastOffset, prevLastOffset + recordLength).arrayBuffer(),
            ]);

            const firstFp = uint8ArrayToBase64(new Uint8Array(firstRecBuf));
            const prevLastFp = uint8ArrayToBase64(new Uint8Array(prevLastRecBuf));

            if (firstFp === wm.firstRecordFingerprint && prevLastFp === wm.lastRecordFingerprint) {
              if (safeRecordCount === wm.rawRecordCount) {
                return {
                  mode: 'unchanged',
                  name: file.name,
                  size: file.size,
                  modifiedTime,
                };
              }

              const tailStart = headerLength + wm.rawRecordCount * recordLength;
              const tailEnd = headerLength + safeRecordCount * recordLength;
              const [headerBuffer, tailBuffer] = await Promise.all([
                file.slice(0, headerLength).arrayBuffer(),
                file.slice(tailStart, tailEnd).arrayBuffer(),
              ]);

              return {
                mode: 'incremental',
                name: file.name,
                size: file.size,
                modifiedTime,
                headerBuffer,
                tailBuffer,
                startRecordIndex: wm.rawRecordCount,
                firstRecordFingerprint: wm.firstRecordFingerprint,
              };
            }
          }
        }
      } catch {
        // Fall through cleanly to full read if slice verification fails
      }
    }
  }

  return {
    mode: 'full',
    name: file.name,
    size: file.size,
    modifiedTime,
    buffer: await file.arrayBuffer(),
  };
}

export async function readBrowserFolderDbfsIncremental(
  dirHandle: BrowserFolderHandle,
  hints: DbfIncrementalReadHints
): Promise<{ result: LocalFolderIncrementalReadResult; dbfFiles: LocalDbfFileInfo[] }> {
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
  const eodFile = matchNamedFile(files, ['eod.dbf', 'eod_hi.dbf', 'closeout.dbf']);

  const forceFull = Boolean(hints.forceFull);
  const [product, invoice, poHi, eod] = await Promise.all([
    productFile
      ? readBrowserFileIncremental(productFile, hints.product, false, forceFull)
      : Promise.resolve(undefined),
    invoiceFile
      ? readBrowserFileIncremental(invoiceFile, hints.invoice, true, forceFull)
      : Promise.resolve(undefined),
    poHiFile
      ? readBrowserFileIncremental(poHiFile, hints.poHi, true, forceFull)
      : Promise.resolve(undefined),
    eodFile
      ? readBrowserFileIncremental(eodFile, hints.eod, true, forceFull)
      : Promise.resolve(undefined),
  ]);

  return {
    result: {
      folderPath: dirHandle.name,
      folderName: dirHandle.name,
      product,
      invoice,
      poHi,
      eod,
    },
    dbfFiles: files.map((f) => ({
      name: f.name,
      size: f.size,
      modifiedTime: new Date(f.lastModified).toISOString(),
    })),
  };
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
  const eodFile = matchNamedFile(files, ['eod.dbf', 'eod_hi.dbf', 'closeout.dbf']);

  const toPayload = async (f?: File): Promise<LocalDbfPayload | undefined> => {
    if (!f) return undefined;
    return {
      name: f.name,
      size: f.size,
      modifiedTime: new Date(f.lastModified).toISOString(),
      buffer: await f.arrayBuffer(),
    };
  };

  const [product, invoice, poHi, eod] = await Promise.all([
    toPayload(productFile),
    toPayload(invoiceFile),
    toPayload(poHiFile),
    toPayload(eodFile),
  ]);

  return {
    result: {
      folderPath: dirHandle.name,
      folderName: dirHandle.name,
      product,
      invoice,
      poHi,
      eod,
    },
    dbfFiles: files.map((f) => ({
      name: f.name,
      size: f.size,
      modifiedTime: new Date(f.lastModified).toISOString(),
    })),
  };
}
