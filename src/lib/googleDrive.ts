import type { DriveItem } from '../types/inventory';

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Google Drive session expired. Please reconnect your Google account.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

async function driveFetch(url: string, accessToken: string): Promise<Response> {
  const res = await fetch(url, {
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }

  if (!res.ok) {
    let detail = `Google Drive request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error?.message) {
        detail = body.error.message;
      }
    } catch {
      // ignore json parse failure
    }
    throw new Error(detail);
  }

  return res;
}

export async function listDriveFolders(
  accessToken: string,
  searchQuery = '',
  parentId?: string
): Promise<DriveItem[]> {
  const clauses: string[] = [
    "mimeType = 'application/vnd.google-apps.folder'",
    'trashed = false',
  ];

  if (searchQuery.trim()) {
    const escaped = searchQuery.trim().replace(/'/g, "\\'");
    clauses.push(`name contains '${escaped}'`);
  } else if (parentId) {
    const escapedParent = parentId.replace(/'/g, "\\'");
    clauses.push(`'${escapedParent}' in parents`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: 'files(id,name,mimeType,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '60',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );
  const data = await res.json();
  return (data.files ?? []) as DriveItem[];
}

export async function listDbfFilesInFolder(
  accessToken: string,
  folderId: string
): Promise<DriveItem[]> {
  const escapedId = folderId.replace(/'/g, "\\'");
  const q = `'${escapedId}' in parents and trashed = false`;
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,mimeType,modifiedTime,size)',
    orderBy: 'modifiedTime desc',
    pageSize: '200',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );
  const data = await res.json();
  const files = (data.files ?? []) as DriveItem[];
  return files.filter((f) => f.name.toLowerCase().endsWith('.dbf'));
}

export async function downloadDriveFileBuffer(
  accessToken: string,
  fileId: string
): Promise<ArrayBuffer> {
  const params = new URLSearchParams({
    alt: 'media',
    supportsAllDrives: 'true',
  });

  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    accessToken
  );
  return res.arrayBuffer();
}

export function matchScanCountFiles(files: DriveItem[]): {
  productFile: DriveItem | null;
  invoiceFile: DriveItem | null;
  poHiFile: DriveItem | null;
} {
  // Prefer most recently modified file when duplicates with the same name exist in Drive
  const sorted = [...files].sort((a, b) =>
    (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? '')
  );
  const findExact = (target: string) =>
    sorted.find((f) => f.name.toLowerCase() === target) ?? null;
  const findContains = (needle: string) =>
    sorted.find((f) => f.name.toLowerCase().includes(needle)) ?? null;

  return {
    productFile: findExact('product.dbf') ?? findContains('product'),
    invoiceFile: findExact('invoice.dbf') ?? findContains('invoice'),
    poHiFile: findExact('po_hi.dbf') ?? findContains('po_hi') ?? findContains('pohi'),
  };
}
