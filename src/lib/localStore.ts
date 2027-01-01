import {
  DEFAULT_EOD_MAPPING,
  DEFAULT_INVOICE_MAPPING,
  DEFAULT_POHI_MAPPING,
  DEFAULT_PRODUCT_MAPPING,
  EMPTY_FILE_META,
  LIQUOR_TYPES,
  type CostHistoryEntry,
  type DbfFileMeta,
  type DbfIncrementalWatermark,
  type DealPromotion,
  type EodRecord,
  type InventorySnapshotMeta,
  type MovementRecord,
  type PriceStrategy,
  type PriceStrategyScope,
  type PriceStrategyStatus,
  type PriceStrategyType,
  type ProductOverride,
  type ProductRecord,
  type SalesRecord,
  type SyncLogEntry,
  type SyncStatus,
  type SyncTrigger,
  type UserPreferences,
  type VendorType,
} from '../types/inventory';

const PREFS_KEY_PREFIX = 'scancount_prefs_v1_';
const LOGS_KEY_PREFIX = 'scancount_logs_v1_';
const IDB_NAME = 'scancount_companion_local_v1';
const IDB_STORE = 'datasets';
const IDB_PHOTOS_STORE = 'product_photos';
const IDB_COST_HISTORY_STORE = 'cost_history';
const IDB_VERSION = 3;

const VALID_VENDOR_TYPES = new Set<VendorType>(['supplier', 'department', 'breakage', 'theft']);

export interface LocalDatasetBundle {
  snapshot: InventorySnapshotMeta;
  products: ProductRecord[];
  sales: SalesRecord[];
  movements: MovementRecord[];
  eodRecords?: EodRecord[];
}

function clampStr(val: string | undefined, maxLen: number): string {
  return (val ?? '').slice(0, maxLen);
}

function sanitizeWatermark(
  wm: DbfIncrementalWatermark | undefined
): DbfIncrementalWatermark | undefined {
  if (!wm || typeof wm !== 'object') return undefined;
  const headerLength = Math.round(Number(wm.headerLength) || 0);
  const recordLength = Math.round(Number(wm.recordLength) || 0);
  const rawRecordCount = Math.round(Number(wm.rawRecordCount) || 0);
  const firstRecordFingerprint =
    typeof wm.firstRecordFingerprint === 'string' ? wm.firstRecordFingerprint.trim() : '';
  const lastRecordFingerprint =
    typeof wm.lastRecordFingerprint === 'string' ? wm.lastRecordFingerprint.trim() : '';
  if (
    headerLength < 33 ||
    recordLength < 2 ||
    rawRecordCount < 1 ||
    !firstRecordFingerprint ||
    !lastRecordFingerprint
  ) {
    return undefined;
  }
  return {
    headerLength,
    recordLength,
    rawRecordCount,
    firstRecordFingerprint,
    lastRecordFingerprint,
  };
}

function sanitizeFileMeta(meta: DbfFileMeta | undefined): DbfFileMeta {
  const src = meta ?? EMPTY_FILE_META;
  const watermark = sanitizeWatermark(src.watermark);
  return {
    name: clampStr(src.name, 200),
    modifiedTime: clampStr(src.modifiedTime, 64),
    size: Math.max(0, Math.round(Number(src.size) || 0)),
    rowCount: Math.max(0, Math.round(Number(src.rowCount) || 0)),
    columns: (src.columns ?? []).slice(0, 150).map((c) => clampStr(c, 64)),
    ...(watermark ? { watermark } : {}),
  };
}

function sanitizeMapping<T extends { [K in keyof T]: string }>(mapping: T | undefined, defaults: T): T {
  const out = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    out[key] = clampStr(mapping?.[key], 64) as T[keyof T];
  }
  return out;
}

function sanitizeVendorTypes(
  raw: Record<string, VendorType> | undefined
): Record<string, VendorType> {
  const out: Record<string, VendorType> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = k.trim().slice(0, 100);
    if (cleanKey && VALID_VENDOR_TYPES.has(v)) {
      out[cleanKey] = v;
    }
  }
  return out;
}

function sanitizeVendorNames(
  raw: Record<string, string> | undefined
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = k.trim().slice(0, 100);
    const cleanVal = typeof v === 'string' ? v.trim().slice(0, 120) : '';
    if (cleanKey && cleanVal) {
      out[cleanKey] = cleanVal;
    }
  }
  return out;
}

function sanitizeProductOverrides(
  raw: Record<string, ProductOverride> | undefined
): Record<string, ProductOverride> {
  const out: Record<string, ProductOverride> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = k.trim().toUpperCase().slice(0, 80);
    if (!cleanKey || !v || typeof v !== 'object') continue;
    const item: ProductOverride = {};
    if (typeof v.name === 'string' && v.name.trim()) item.name = v.name.trim().slice(0, 140);
    if (typeof v.liquorType === 'string') item.liquorType = v.liquorType.trim().slice(0, 60);
    if (typeof v.category === 'string' && v.category.trim()) item.category = v.category.trim().slice(0, 80);
    if (typeof v.vendorId === 'string') item.vendorId = v.vendorId.trim().slice(0, 48);
    if (typeof v.vendor === 'string' && v.vendor.trim()) item.vendor = v.vendor.trim().slice(0, 80);
    if (typeof v.upc === 'string') item.upc = v.upc.trim().slice(0, 48);
    if (typeof v.onHand === 'number' && Number.isFinite(v.onHand)) {
      item.onHand = Number(v.onHand.toFixed(3));
    }
    if (typeof v.unitCost === 'number' && Number.isFinite(v.unitCost) && v.unitCost >= 0) {
      item.unitCost = Number(v.unitCost.toFixed(4));
    }
    if (typeof v.retailPrice === 'number' && Number.isFinite(v.retailPrice) && v.retailPrice >= 0) {
      item.retailPrice = Number(v.retailPrice.toFixed(4));
    }
    if (typeof v.nightPrice === 'number' && Number.isFinite(v.nightPrice) && v.nightPrice >= 0) {
      item.nightPrice = Number(v.nightPrice.toFixed(4));
    }
    if (typeof v.reorderPoint === 'number' && Number.isFinite(v.reorderPoint) && v.reorderPoint >= 0) {
      item.reorderPoint = Number(v.reorderPoint.toFixed(2));
    }
    if (typeof v.minStock === 'number' && Number.isFinite(v.minStock) && v.minStock >= 0) {
      item.minStock = Number(v.minStock.toFixed(2));
    }
    if (typeof v.shelfCapacity === 'number' && Number.isFinite(v.shelfCapacity) && v.shelfCapacity >= 0) {
      item.shelfCapacity = Number(v.shelfCapacity.toFixed(2));
    }
    if (typeof v.caseSize === 'number' && Number.isFinite(v.caseSize) && v.caseSize >= 1) {
      item.caseSize = Math.max(1, Math.round(v.caseSize));
    }
    if (Array.isArray(v.alternateSkus)) {
      const seen = new Set<string>();
      const cleanedAlts: string[] = [];
      for (const rawAlt of v.alternateSkus) {
        if (typeof rawAlt !== 'string') continue;
        const alt = rawAlt.trim().slice(0, 64);
        const altUpper = alt.toUpperCase();
        if (alt && altUpper !== cleanKey && !seen.has(altUpper)) {
          seen.add(altUpper);
          cleanedAlts.push(alt);
        }
        if (cleanedAlts.length >= 30) break;
      }
      item.alternateSkus = cleanedAlts;
    }
    if (typeof v.discontinued === 'boolean') {
      item.discontinued = v.discontinued;
    }
    if (Object.keys(item).length > 0) {
      out[cleanKey] = item;
    }
  }
  return out;
}

function sanitizeSkuLinks(raw: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const src = k.trim().toUpperCase().slice(0, 80);
    const dst = typeof v === 'string' ? v.trim().toUpperCase().slice(0, 80) : '';
    if (src && dst && src !== dst) {
      out[src] = dst;
    }
  }
  return out;
}

function sanitizeLiquorTypes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...LIQUOR_TYPES];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim().slice(0, 60);
    const key = clean.toUpperCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= 120) break;
  }
  return out;
}

function sanitizeSkuKeyList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim().toUpperCase().slice(0, 80);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
    if (out.length >= 5000) break;
  }
  return out;
}

export const LOCAL_WORKSPACE_ID = 'local';

/**
 * If this browser previously stored local preferences/dataset under a Firebase UID,
 * copy them into the single local-only workspace key ('local') so no data is lost.
 */
export async function migrateLegacyLocalWorkspace(targetUid = LOCAL_WORKSPACE_ID): Promise<void> {
  try {
    const targetPrefsKey = `${PREFS_KEY_PREFIX}${targetUid}`;
    if (window.localStorage.getItem(targetPrefsKey)) return;

    let legacyUid: string | null = null;
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(PREFS_KEY_PREFIX) && k !== targetPrefsKey) {
        legacyUid = k.slice(PREFS_KEY_PREFIX.length);
        break;
      }
    }
    if (!legacyUid) return;

    const legacyPrefs = window.localStorage.getItem(`${PREFS_KEY_PREFIX}${legacyUid}`);
    if (legacyPrefs) {
      window.localStorage.setItem(targetPrefsKey, legacyPrefs);
    }
    const legacyLogs = window.localStorage.getItem(`${LOGS_KEY_PREFIX}${legacyUid}`);
    if (legacyLogs && !window.localStorage.getItem(`${LOGS_KEY_PREFIX}${targetUid}`)) {
      window.localStorage.setItem(`${LOGS_KEY_PREFIX}${targetUid}`, legacyLogs);
    }

    const legacyDataset = await loadLocalDataset(legacyUid);
    if (legacyDataset) {
      const existingTarget = await loadLocalDataset(targetUid);
      if (!existingTarget) {
        await saveLocalDataset({
          uid: targetUid,
          trigger: legacyDataset.snapshot.syncTrigger,
          folderId: legacyDataset.snapshot.folderId,
          folderName: legacyDataset.snapshot.folderName,
          productFileMeta: legacyDataset.snapshot.productFileMeta,
          invoiceFileMeta: legacyDataset.snapshot.invoiceFileMeta,
          poHiFileMeta: legacyDataset.snapshot.poHiFileMeta,
          eodFileMeta: legacyDataset.snapshot.eodFileMeta,
          products: legacyDataset.products,
          sales: legacyDataset.sales,
          movements: legacyDataset.movements,
          eodRecords: legacyDataset.eodRecords ?? [],
        });
      }
    }

    const legacyPhotos = await loadLocalProductPhotos(legacyUid);
    for (const [sku, dataUrl] of Object.entries(legacyPhotos)) {
      await saveLocalProductPhoto(targetUid, sku, dataUrl);
    }
  } catch {
    // Non-fatal; workspace starts fresh if storage cannot be migrated
  }
}

function sanitizePromotions(raw: unknown): DealPromotion[] {
  if (!Array.isArray(raw)) return [];
  const out: DealPromotion[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<DealPromotion>;
    const id = clampStr(e.id, 80).trim();
    const sku = clampStr(e.sku, 80).trim();
    const startDate = clampStr(e.startDate, 20).trim();
    if (!id || !sku || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || seenIds.has(id)) continue;
    seenIds.add(id);

    const endDateRaw = clampStr(e.endDate, 20).trim();
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(endDateRaw) ? endDateRaw : undefined;
    const dealQty = Math.max(0, Math.min(1_000_000, Number(e.dealQty) || 0));
    const dealUnitCost = Math.max(0, Math.min(1_000_000, Number(e.dealUnitCost) || 0));
    const regularUnitCost = Math.max(0, Math.min(1_000_000, Number(e.regularUnitCost) || 0));
    const promoPriceRaw = Number(e.promoPrice);
    const promoPrice =
      Number.isFinite(promoPriceRaw) && promoPriceRaw > 0
        ? Math.min(1_000_000, promoPriceRaw)
        : undefined;

    out.push({
      id,
      name: clampStr(e.name, 120).trim() || `${sku} Deal`,
      sku,
      startDate,
      ...(endDate ? { endDate } : {}),
      dealQty,
      dealUnitCost,
      regularUnitCost,
      ...(promoPrice !== undefined ? { promoPrice } : {}),
      ...(clampStr(e.vendor, 120).trim() ? { vendor: clampStr(e.vendor, 120).trim() } : {}),
      ...(clampStr(e.poNo, 60).trim() ? { poNo: clampStr(e.poNo, 60).trim() } : {}),
      ...(clampStr(e.notes, 300).trim() ? { notes: clampStr(e.notes, 300).trim() } : {}),
    });
    if (out.length >= 400) break;
  }
  return out;
}

const VALID_STRATEGY_TYPES = new Set<PriceStrategyType>([
  'price_increase',
  'price_decrease',
  'price_ending',
  'shift_pricing',
  'bundle_promo',
  'margin_target',
  'other',
]);
const VALID_STRATEGY_SCOPES = new Set<PriceStrategyScope>([
  'store',
  'category',
  'liquorType',
  'vendor',
  'sku',
]);
const VALID_STRATEGY_STATUSES = new Set<PriceStrategyStatus>(['active', 'completed', 'reverted']);

function sanitizePriceStrategies(raw: unknown): PriceStrategy[] {
  if (!Array.isArray(raw)) return [];
  const out: PriceStrategy[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<PriceStrategy>;
    const id = clampStr(e.id, 80).trim();
    const startDate = clampStr(e.startDate, 20).trim();
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || seenIds.has(id)) continue;
    seenIds.add(id);

    const strategyType = VALID_STRATEGY_TYPES.has(e.strategyType as PriceStrategyType)
      ? (e.strategyType as PriceStrategyType)
      : 'other';
    const scope = VALID_STRATEGY_SCOPES.has(e.scope as PriceStrategyScope)
      ? (e.scope as PriceStrategyScope)
      : 'store';
    const status = VALID_STRATEGY_STATUSES.has(e.status as PriceStrategyStatus)
      ? (e.status as PriceStrategyStatus)
      : 'active';
    const shift = e.shift === 'day' || e.shift === 'night' ? e.shift : 'all';
    const scopeValue = scope === 'store' ? '' : clampStr(e.scopeValue, 120).trim();
    if (scope !== 'store' && !scopeValue) continue;

    const endDateRaw = clampStr(e.endDate, 20).trim();
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(endDateRaw) ? endDateRaw : undefined;
    const baselineDays = Math.min(180, Math.max(7, Math.round(Number(e.baselineDays) || 30)));
    const scopeLabel = clampStr(e.scopeLabel, 140).trim();
    const notes = clampStr(e.notes, 500).trim();
    const createdAt = clampStr(e.createdAt, 40).trim();

    out.push({
      id,
      name: clampStr(e.name, 140).trim() || 'Pricing Strategy',
      strategyType,
      scope,
      scopeValue,
      ...(scopeLabel ? { scopeLabel } : {}),
      shift,
      startDate,
      ...(endDate ? { endDate } : {}),
      baselineDays,
      status,
      ...(notes ? { notes } : {}),
      ...(createdAt ? { createdAt } : {}),
    });
    if (out.length >= 300) break;
  }
  return out;
}

export function buildDefaultPreferences(uid: string): UserPreferences {
  return {
    ownerId: uid,
    driveFolderId: '',
    driveFolderName: '',
    autoSyncMinutes: 15,
    classAMaxPct: 80,
    classBMaxPct: 95,
    lowStockThreshold: 10,
    productMapping: { ...DEFAULT_PRODUCT_MAPPING },
    invoiceMapping: { ...DEFAULT_INVOICE_MAPPING },
    poHiMapping: { ...DEFAULT_POHI_MAPPING },
    eodMapping: { ...DEFAULT_EOD_MAPPING },
    vendorTypes: {},
    vendorNames: {},
    productOverrides: {},
    skuLinks: {},
    liquorTypes: [...LIQUOR_TYPES],
    deletedSkus: [],
    archivedSkus: [],
    githubRepo: '',
    promotions: [],
    priceStrategies: [],
  };
}

export function loadLocalPreferences(uid: string): UserPreferences {
  const defaults = buildDefaultPreferences(uid);
  try {
    const raw = window.localStorage.getItem(`${PREFS_KEY_PREFIX}${uid}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const classAMaxPct = Math.min(95, Math.max(10, Math.round(Number(parsed.classAMaxPct ?? 80))));
    const classBMaxPct = Math.min(
      99,
      Math.max(classAMaxPct + 1, Math.round(Number(parsed.classBMaxPct ?? 95)))
    );
    return {
      ownerId: uid,
      driveFolderId: clampStr(parsed.driveFolderId, 200),
      driveFolderName: clampStr(parsed.driveFolderName, 200),
      autoSyncMinutes: Math.min(1440, Math.max(0, Math.round(Number(parsed.autoSyncMinutes ?? 15)))),
      classAMaxPct,
      classBMaxPct,
      lowStockThreshold: Math.min(
        100000,
        Math.max(0, Math.round(Number(parsed.lowStockThreshold ?? 10)))
      ),
      productMapping: sanitizeMapping(parsed.productMapping, DEFAULT_PRODUCT_MAPPING),
      invoiceMapping: sanitizeMapping(parsed.invoiceMapping, DEFAULT_INVOICE_MAPPING),
      poHiMapping: sanitizeMapping(parsed.poHiMapping, DEFAULT_POHI_MAPPING),
      eodMapping: sanitizeMapping(parsed.eodMapping, DEFAULT_EOD_MAPPING),
      vendorTypes: sanitizeVendorTypes(parsed.vendorTypes),
      vendorNames: sanitizeVendorNames(parsed.vendorNames),
      productOverrides: sanitizeProductOverrides(parsed.productOverrides),
      skuLinks: sanitizeSkuLinks(parsed.skuLinks),
      liquorTypes: sanitizeLiquorTypes(parsed.liquorTypes),
      deletedSkus: sanitizeSkuKeyList(parsed.deletedSkus),
      archivedSkus: sanitizeSkuKeyList(parsed.archivedSkus),
      githubRepo: clampStr(parsed.githubRepo, 140).trim(),
      promotions: sanitizePromotions(parsed.promotions),
      priceStrategies: sanitizePriceStrategies(parsed.priceStrategies),
    };
  } catch {
    return defaults;
  }
}

export function saveLocalPreferences(uid: string, prefs: UserPreferences): void {
  const classAMaxPct = Math.min(95, Math.max(10, Math.round(prefs.classAMaxPct)));
  const classBMaxPct = Math.min(99, Math.max(classAMaxPct + 1, Math.round(prefs.classBMaxPct)));

  const clean: UserPreferences = {
    ownerId: uid,
    driveFolderId: clampStr(prefs.driveFolderId, 200),
    driveFolderName: clampStr(prefs.driveFolderName, 200),
    autoSyncMinutes: Math.min(1440, Math.max(0, Math.round(prefs.autoSyncMinutes))),
    classAMaxPct,
    classBMaxPct,
    lowStockThreshold: Math.min(100000, Math.max(0, Math.round(prefs.lowStockThreshold))),
    productMapping: sanitizeMapping(prefs.productMapping, DEFAULT_PRODUCT_MAPPING),
    invoiceMapping: sanitizeMapping(prefs.invoiceMapping, DEFAULT_INVOICE_MAPPING),
    poHiMapping: sanitizeMapping(prefs.poHiMapping, DEFAULT_POHI_MAPPING),
    eodMapping: sanitizeMapping(prefs.eodMapping, DEFAULT_EOD_MAPPING),
    vendorTypes: sanitizeVendorTypes(prefs.vendorTypes),
    vendorNames: sanitizeVendorNames(prefs.vendorNames),
    productOverrides: sanitizeProductOverrides(prefs.productOverrides),
    skuLinks: sanitizeSkuLinks(prefs.skuLinks),
    liquorTypes: sanitizeLiquorTypes(prefs.liquorTypes),
    deletedSkus: sanitizeSkuKeyList(prefs.deletedSkus),
    archivedSkus: sanitizeSkuKeyList(prefs.archivedSkus),
    githubRepo: clampStr(prefs.githubRepo, 140).trim(),
    promotions: sanitizePromotions(prefs.promotions),
    priceStrategies: sanitizePriceStrategies(prefs.priceStrategies),
  };

  window.localStorage.setItem(`${PREFS_KEY_PREFIX}${uid}`, JSON.stringify(clean));
}

export function loadLocalSyncLogs(uid: string): SyncLogEntry[] {
  try {
    const raw = window.localStorage.getItem(`${LOGS_KEY_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SyncLogEntry[]) : [];
  } catch {
    return [];
  }
}

export function appendLocalSyncLog(params: {
  uid: string;
  trigger: SyncTrigger;
  status: SyncStatus;
  folderName: string;
  productRows: number;
  invoiceRows: number;
  poHiRows: number;
  eodRows?: number;
  durationMs: number;
  message: string;
}): SyncLogEntry[] {
  const entry: SyncLogEntry = {
    id: `sync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ownerId: params.uid,
    trigger: params.trigger,
    status: params.status,
    folderName: clampStr(params.folderName, 200),
    productRows: Math.max(0, Math.round(params.productRows)),
    invoiceRows: Math.max(0, Math.round(params.invoiceRows)),
    poHiRows: Math.max(0, Math.round(params.poHiRows)),
    ...(params.eodRows !== undefined ? { eodRows: Math.max(0, Math.round(params.eodRows)) } : {}),
    durationMs: Math.max(0, Math.round(params.durationMs)),
    message: clampStr(params.message, 500),
    createdAtIso: new Date().toISOString(),
  };

  const next = [entry, ...loadLocalSyncLogs(params.uid)].slice(0, 50);
  window.localStorage.setItem(`${LOGS_KEY_PREFIX}${params.uid}`, JSON.stringify(next));
  return next;
}

function openLocalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_PHOTOS_STORE)) {
        db.createObjectStore(IDB_PHOTOS_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_COST_HISTORY_STORE)) {
        db.createObjectStore(IDB_COST_HISTORY_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Unable to open browser IndexedDB.'));
  });
}

export async function loadLocalDataset(uid: string): Promise<LocalDatasetBundle | null> {
  try {
    const db = await openLocalDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(uid);
      req.onsuccess = () => resolve((req.result as LocalDatasetBundle | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read local dataset cache.'));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveLocalDataset(params: {
  uid: string;
  trigger: SyncTrigger;
  folderId: string;
  folderName: string;
  productFileMeta: DbfFileMeta;
  invoiceFileMeta: DbfFileMeta;
  poHiFileMeta: DbfFileMeta;
  eodFileMeta?: DbfFileMeta;
  products: ProductRecord[];
  sales: SalesRecord[];
  movements: MovementRecord[];
  eodRecords?: EodRecord[];
}): Promise<InventorySnapshotMeta> {
  const {
    uid,
    trigger,
    folderId,
    folderName,
    productFileMeta,
    invoiceFileMeta,
    poHiFileMeta,
    eodFileMeta,
    products,
    sales,
    movements,
    eodRecords = [],
  } = params;

  const totalInventoryValue = Number(
    products.reduce((acc, p) => acc + p.onHand * p.unitCost, 0).toFixed(2)
  );
  const totalSalesRevenue = Number(
    sales.reduce((acc, s) => acc + s.revenue, 0).toFixed(2)
  );
  const totalReceivedUnits = Number(
    movements.reduce((acc, m) => (m.qty > 0 ? acc + m.qty : acc), 0).toFixed(2)
  );
  const totalTransferOutUnits = Number(
    movements.reduce((acc, m) => (m.qty < 0 ? acc + Math.abs(m.qty) : acc), 0).toFixed(2)
  );

  const snapshot: InventorySnapshotMeta = {
    ownerId: uid,
    syncTrigger: trigger,
    folderId: clampStr(folderId, 200),
    folderName: clampStr(folderName, 200),
    productFileMeta: sanitizeFileMeta(productFileMeta),
    invoiceFileMeta: sanitizeFileMeta(invoiceFileMeta),
    poHiFileMeta: sanitizeFileMeta(poHiFileMeta),
    eodFileMeta: sanitizeFileMeta(eodFileMeta),
    productChunkCount: products.length > 0 ? 1 : 0,
    salesChunkCount: sales.length > 0 ? 1 : 0,
    movementChunkCount: movements.length > 0 ? 1 : 0,
    totalSkus: products.length,
    totalInventoryValue,
    totalSalesRevenue,
    totalReceivedUnits,
    totalTransferOutUnits,
    syncedAtIso: new Date().toISOString(),
  };

  const bundle: LocalDatasetBundle = {
    snapshot,
    products,
    sales,
    movements,
    eodRecords,
  };

  const db = await openLocalDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(bundle, uid);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to write local dataset cache.'));
    };
  });

  return snapshot;
}

export async function clearLocalDataset(uid: string): Promise<void> {
  try {
    const db = await openLocalDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(uid);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to clear local dataset cache.'));
      };
    });
  } catch {
    // ignore if db not created yet
  }
}

export async function loadLocalProductPhotos(uid: string): Promise<Record<string, string>> {
  const prefix = `${uid}::`;
  try {
    const db = await openLocalDb();
    return await new Promise<Record<string, string>>((resolve, reject) => {
      const result: Record<string, string> = {};
      const tx = db.transaction(IDB_PHOTOS_STORE, 'readonly');
      const store = tx.objectStore(IDB_PHOTOS_STORE);
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const fullKey = String(cursor.key);
          const skuKey = fullKey.slice(prefix.length);
          if (skuKey && typeof cursor.value === 'string') {
            result[skuKey] = cursor.value;
          }
          cursor.continue();
        }
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to read local product photos.'));
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to read local product photos.'));
      };
    });
  } catch {
    return {};
  }
}

export async function saveLocalProductPhoto(
  uid: string,
  sku: string,
  dataUrl: string
): Promise<void> {
  const skuKey = sku.trim().toUpperCase();
  if (!skuKey) return;
  const db = await openLocalDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_PHOTOS_STORE, 'readwrite');
    tx.objectStore(IDB_PHOTOS_STORE).put(dataUrl, `${uid}::${skuKey}`);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save product photo.'));
    };
  });
}

export async function deleteLocalProductPhoto(uid: string, sku: string): Promise<void> {
  const skuKey = sku.trim().toUpperCase();
  if (!skuKey) return;
  try {
    const db = await openLocalDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_PHOTOS_STORE, 'readwrite');
      tx.objectStore(IDB_PHOTOS_STORE).delete(`${uid}::${skuKey}`);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to remove product photo.'));
      };
    });
  } catch {
    // ignore if db not created yet
  }
}

export async function compressProductPhotoBlob(blob: Blob, maxDimension = 320): Promise<string> {
  if (blob.type && !blob.type.startsWith('image/')) {
    throw new Error('Please choose a valid image (JPG, PNG, or WebP).');
  }
  if (blob.size === 0) {
    throw new Error('Selected image file is empty.');
  }
  if (blob.size > 15 * 1024 * 1024) {
    throw new Error('Image is too large. Please choose a photo under 15 MB.');
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      throw new Error('Selected image has invalid dimensions.');
    }

    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to process image in this browser.');
    }

    // Preserve transparency for WebP/PNG or fall back cleanly on white for JPEG
    ctx.drawImage(img, 0, 0, dstW, dstH);

    const webp = canvas.toDataURL('image/webp', 0.82);
    if (webp.startsWith('data:image/webp')) {
      return webp;
    }

    // Fallback to JPEG on browsers without WebP canvas encoding
    const jpegCanvas = document.createElement('canvas');
    jpegCanvas.width = dstW;
    jpegCanvas.height = dstH;
    const jCtx = jpegCanvas.getContext('2d');
    if (!jCtx) {
      return canvas.toDataURL('image/jpeg', 0.82);
    }
    jCtx.fillStyle = '#ffffff';
    jCtx.fillRect(0, 0, dstW, dstH);
    jCtx.drawImage(img, 0, 0, dstW, dstH);
    return jpegCanvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressProductPhotoFile(file: File, maxDimension = 320): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please select an image file (JPG, PNG, or WebP).');
  }
  return compressProductPhotoBlob(file, maxDimension);
}

const MAX_TRACKED_COST_ENTRIES_PER_SKU = 100;

export async function loadLocalCostHistory(
  uid: string
): Promise<Record<string, CostHistoryEntry[]>> {
  try {
    const db = await openLocalDb();
    return await new Promise((resolve) => {
      if (!db.objectStoreNames.contains(IDB_COST_HISTORY_STORE)) {
        db.close();
        resolve({});
        return;
      }
      const tx = db.transaction(IDB_COST_HISTORY_STORE, 'readonly');
      const req = tx.objectStore(IDB_COST_HISTORY_STORE).get(uid);
      req.onsuccess = () => {
        const raw = req.result;
        if (!raw || typeof raw !== 'object') {
          resolve({});
          return;
        }
        resolve(raw as Record<string, CostHistoryEntry[]>);
      };
      req.onerror = () => resolve({});
      tx.oncomplete = () => db.close();
    });
  } catch {
    return {};
  }
}

export async function saveLocalCostHistory(
  uid: string,
  historyMap: Record<string, CostHistoryEntry[]>
): Promise<void> {
  try {
    const db = await openLocalDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_COST_HISTORY_STORE, 'readwrite');
      tx.objectStore(IDB_COST_HISTORY_STORE).put(historyMap, uid);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to save cost history.'));
      };
    });
  } catch {
    // ignore storage errors gracefully
  }
}

/**
 * Merges newly observed product unit costs (from a DBF sync or manual edit) into the
 * tracked history map, only appending an entry when the cost actually changed.
 */
export function mergeTrackedCostUpdates(
  existing: Record<string, CostHistoryEntry[]>,
  updates: Array<{
    sku: string;
    unitCost: number;
    date: string;
    source: 'dbf_sync' | 'manual_edit';
    vendor?: string;
    ref?: string;
  }>
): { next: Record<string, CostHistoryEntry[]>; changed: boolean } {
  let changed = false;
  let next = existing;

  for (const upd of updates) {
    const skuKey = String(upd.sku || '').trim().toUpperCase();
    const cost = Number(upd.unitCost);
    if (!skuKey || !Number.isFinite(cost) || cost <= 0) continue;

    const roundedCost = Number(cost.toFixed(4));
    const currentList = next[skuKey] ?? [];
    const lastEntry = currentList[currentList.length - 1];

    // Skip if identical to the latest tracked cost (within half a cent)
    if (lastEntry && Math.abs(lastEntry.unitCost - roundedCost) < 0.005) {
      continue;
    }

    if (!changed) {
      next = { ...existing };
      changed = true;
    }

    const entry: CostHistoryEntry = {
      date: upd.date,
      unitCost: roundedCost,
      source: upd.source,
      vendor: upd.vendor ? clampStr(upd.vendor, 120) : undefined,
      ref: upd.ref ? clampStr(upd.ref, 80) : undefined,
    };

    // If the last entry was on the same date from the same source, update it in place
    if (
      lastEntry &&
      lastEntry.date === entry.date &&
      lastEntry.source === entry.source
    ) {
      const updated = [...currentList];
      updated[updated.length - 1] = entry;
      next[skuKey] = updated;
    } else {
      const appended = [...currentList, entry];
      next[skuKey] =
        appended.length > MAX_TRACKED_COST_ENTRIES_PER_SKU
          ? appended.slice(appended.length - MAX_TRACKED_COST_ENTRIES_PER_SKU)
          : appended;
    }
  }

  return { next, changed };
}


