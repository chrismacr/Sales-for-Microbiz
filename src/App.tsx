import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  BarChart3,
  Layers,
  RefreshCw,
  Settings,
  ShoppingCart,
  Tag,
  TrendingUp,
  X,
} from 'lucide-react';
import { AbcAnalysisView } from './components/AbcAnalysisView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OrderingSuggestionsView } from './components/OrderingSuggestionsView';
import { PriceStrategiesView } from './components/PriceStrategiesView';
import { ProductDetailDrawer } from './components/ProductDetailDrawer';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SalesReportsView } from './components/SalesReportsView';
import { SettingsView } from './components/SettingsView';
import { StockLevelsView } from './components/StockLevelsView';
import { TransfersVendorsView } from './components/TransfersVendorsView';
import {
  applyProductOverrides,
  buildEnrichedInventory,
  filterByDateRange,
  filterSalesByDateFilter,
  formatItemName,
  getSaleShift,
  normalizeSkuKey,
  normalizeVendorKey,
  resolveCanonicalSkuKey,
  resolveDateBounds,
  resolveSales24hWindowLabel,
  resolveVendorName,
} from './lib/analytics';
import {
  autoMapEodFields,
  autoMapInvoiceFields,
  autoMapPoHiFields,
  autoMapProductFields,
  normalizeEodRecords,
  normalizeMovements,
  normalizeProducts,
  normalizeSales,
  parseDbfBuffer,
  parseDbfTailBuffer,
} from './lib/dbfParser';
import {
  isDesktopApp,
  pickBrowserFolder,
  pickDesktopFolder,
  readBrowserFileIncremental,
  readBrowserFolderDbfsIncremental,
  readDesktopDbfFilesIncremental,
  scanDesktopFolder,
  type BrowserFolderHandle,
  type DbfIncrementalReadHints,
  type LocalDbfFileInfo,
  type LocalDbfIncrementalPayload,
} from './lib/localFolderSync';
import {
  appendLocalSyncLog,
  buildDefaultPreferences,
  deleteLocalProductPhoto,
  loadLocalCostHistory,
  loadLocalDataset,
  loadLocalPreferences,
  loadLocalProductPhotos,
  loadLocalSyncLogs,
  LOCAL_WORKSPACE_ID,
  mergeTrackedCostUpdates,
  migrateLegacyLocalWorkspace,
  saveLocalCostHistory,
  saveLocalDataset,
  saveLocalPreferences,
  saveLocalProductPhoto,
} from './lib/localStore';
import {
  DBF_MAPPING_NONE,
  EMPTY_FILE_META,
  LIQUOR_TYPES,
  type ActiveTab,
  type CostHistoryEntry,
  type DateRangeFilter,
  type DbfFileMeta,
  type DealPromotion,
  type EodFieldMapping,
  type EodRecord,
  type InventorySnapshotMeta,
  type InvoiceFieldMapping,
  type MovementRecord,
  type ParsedDbfTable,
  type PoHiFieldMapping,
  type PriceStrategy,
  type ProductFieldMapping,
  type ProductOverride,
  type ProductRecord,
  type SalesRecord,
  type SettingsSubTab,
  type SyncLogEntry,
  type SyncTrigger,
  type UserPreferences,
  type VendorType,
} from './types/inventory';

const NAV_ITEMS: { id: ActiveTab; label: string; icon: typeof Layers }[] = [
  { id: 'stock', label: 'Stock Levels', icon: Layers },
  { id: 'ordering', label: 'Order Suggestions', icon: ShoppingCart },
  { id: 'sales', label: 'Sales Reports', icon: TrendingUp },
  { id: 'pricing', label: 'Price Strategies', icon: Tag },
  { id: 'abc', label: 'ABC & Turnover', icon: BarChart3 },
  { id: 'transfers', label: 'Receiving & Vendors', icon: ArrowLeftRight },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function WorkspaceApp() {
  const desktopMode = isDesktopApp();
  const browserFolderRef = useRef<BrowserFolderHandle | null>(null);
  const [hasBrowserFolderHandle, setHasBrowserFolderHandle] = useState(false);
  const [folderDbfPreview, setFolderDbfPreview] = useState<LocalDbfFileInfo[]>([]);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<ActiveTab>('stock');
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>('local-sync');
  const [inspectedSkuKey, setInspectedSkuKey] = useState<string | null>(null);
  const [pendingEditSkuKey, setPendingEditSkuKey] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [syncBannerError, setSyncBannerError] = useState<string | null>(null);

  const openSettingsTab = useCallback((subTab: SettingsSubTab) => {
    setSettingsSubTab(subTab);
    setActiveTab('settings');
  }, []);

  // Local device-persisted state (localStorage + IndexedDB)
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [snapshot, setSnapshot] = useState<InventorySnapshotMeta | null>(null);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [sales, setSales] = useState<SalesRecord[]>([]);
  const [movements, setMovements] = useState<MovementRecord[]>([]);
  const [eodRecords, setEodRecords] = useState<EodRecord[]>([]);
  const [productPhotos, setProductPhotos] = useState<Record<string, string>>({});
  const [costHistory, setCostHistory] = useState<Record<string, CostHistoryEntry[]>>({});
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(false);

  // Sync status & in-memory raw tables (for instant column remapping)
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgressMsg, setSyncProgressMsg] = useState<string | null>(null);
  const rawTablesRef = useRef<{
    product?: ParsedDbfTable;
    invoice?: ParsedDbfTable;
    poHi?: ParsedDbfTable;
    eod?: ParsedDbfTable;
  }>({});

  // Shared reporting date range & Sales Reports shift filter
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>({
    preset: 'all',
    startDate: '',
    endDate: '',
  });
  const [salesShiftFilter, setSalesShiftFilter] = useState<'all' | 'day' | 'night'>('all');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Scroll to top when navigating between workspace pages
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeTab]);

  // Lock background page scrolling whenever any popup/modal is open (and compensate scrollbar width)
  useEffect(() => {
    let locked = false;

    const unlockScroll = () => {
      document.documentElement.style.removeProperty('overflow');
      document.body.style.removeProperty('overflow');
      document.body.style.removeProperty('padding-right');
      locked = false;
    };

    const syncScrollLock = () => {
      const hasModal = document.querySelector('[aria-modal="true"]') !== null;
      if (hasModal && !locked) {
        const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        if (scrollbarWidth > 0) {
          document.body.style.paddingRight = `${scrollbarWidth}px`;
        }
        locked = true;
      } else if (!hasModal && (locked || document.body.style.overflow === 'hidden' || document.documentElement.style.overflow === 'hidden')) {
        unlockScroll();
      }
    };

    syncScrollLock();
    const observer = new MutationObserver(syncScrollLock);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal'] });

    return () => {
      observer.disconnect();
      unlockScroll();
    };
  }, []);

  // Load saved local preferences, logs, and IndexedDB dataset immediately on boot
  useEffect(() => {
    let cancelled = false;
    setIsLoadingData(true);

    (async () => {
      await migrateLegacyLocalWorkspace(LOCAL_WORKSPACE_ID);
      if (cancelled) return;

      const loadedPrefs = loadLocalPreferences(LOCAL_WORKSPACE_ID);
      setPreferences(loadedPrefs);
      setSyncLogs(loadLocalSyncLogs(LOCAL_WORKSPACE_ID));

      const [bundle, photos, loadedCostHistory] = await Promise.all([
        loadLocalDataset(LOCAL_WORKSPACE_ID),
        loadLocalProductPhotos(LOCAL_WORKSPACE_ID),
        loadLocalCostHistory(LOCAL_WORKSPACE_ID),
      ]);
      if (cancelled) return;

      setProductPhotos(photos);
      setCostHistory(loadedCostHistory);
      if (bundle) {
        setSnapshot(bundle.snapshot);
        setProducts(bundle.products);
        setSales(bundle.sales);
        setMovements(bundle.movements);
        setEodRecords(bundle.eodRecords ?? []);
      } else {
        setSnapshot(null);
        setProducts([]);
        setSales([]);
        setMovements([]);
        setEodRecords([]);
      }

      if (desktopMode && loadedPrefs.driveFolderId) {
        try {
          const scan = await scanDesktopFolder(loadedPrefs.driveFolderId);
          if (!cancelled) setFolderDbfPreview(scan.dbfFiles);
        } catch {
          // Folder may have been moved or unplugged; user can pick a new folder in Local Sync
        }
      }
    })().finally(() => {
      if (!cancelled) setIsLoadingData(false);
    });

    return () => {
      cancelled = true;
    };
  }, [desktopMode]);

  const activePrefs = useMemo(
    () => preferences ?? buildDefaultPreferences(LOCAL_WORKSPACE_ID),
    [preferences]
  );

  const persistPreferences = useCallback(async (next: UserPreferences) => {
    setPreferences(next);
    saveLocalPreferences(LOCAL_WORKSPACE_ID, next);
  }, []);

  // Core parser + normalizer + local IndexedDB saver shared by local folder sync & manual DBF import.
  // Supports incremental tail-only appends for invoice.dbf (sales) and po_hi.dbf (purchase orders).
  const processAndPersistTables = useCallback(
    async (params: {
      trigger: SyncTrigger;
      folderId: string;
      folderName: string;
      productPayload?: LocalDbfIncrementalPayload;
      invoicePayload?: LocalDbfIncrementalPayload;
      poHiPayload?: LocalDbfIncrementalPayload;
      eodPayload?: LocalDbfIncrementalPayload;
      prefsSnapshot: UserPreferences;
      silentIfUnchanged?: boolean;
    }) => {
      const startTime = performance.now();
      const uid = LOCAL_WORKSPACE_ID;

      const prodP = params.productPayload;
      const invP = params.invoicePayload;
      const poP = params.poHiPayload;
      const eodP = params.eodPayload;

      const prodChanged = Boolean(prodP && prodP.mode !== 'unchanged');
      const invChanged = Boolean(invP && invP.mode !== 'unchanged');
      const poChanged = Boolean(poP && poP.mode !== 'unchanged');
      const eodChanged = Boolean(eodP && eodP.mode !== 'unchanged');

      // Fast exit when nothing changed on disk
      if (!prodChanged && !invChanged && !poChanged && !eodChanged) {
        if (!params.silentIfUnchanged) {
          showToast('Already up to date — no new sales, POs, EOD, or product changes since last sync.');
        }
        return;
      }

      let nextProducts = products;
      let nextSales = sales;
      let nextMovements = movements;
      let nextEodRecords = eodRecords;

      let prodMeta: DbfFileMeta = snapshot?.productFileMeta ?? EMPTY_FILE_META;
      let invMeta: DbfFileMeta = snapshot?.invoiceFileMeta ?? EMPTY_FILE_META;
      let poMeta: DbfFileMeta = snapshot?.poHiFileMeta ?? EMPTY_FILE_META;
      let eodMeta: DbfFileMeta = snapshot?.eodFileMeta ?? EMPTY_FILE_META;

      let updatedProdMap = params.prefsSnapshot.productMapping;
      let updatedInvMap = params.prefsSnapshot.invoiceMapping;
      let updatedPoMap = params.prefsSnapshot.poHiMapping;
      let updatedEodMap = params.prefsSnapshot.eodMapping;

      let addedSalesCount: number | null = null;
      let addedMovementsCount: number | null = null;
      let addedEodCount: number | null = null;
      let invModeUsed: 'unchanged' | 'incremental' | 'full' | 'none' = invP ? invP.mode : 'none';
      let poModeUsed: 'unchanged' | 'incremental' | 'full' | 'none' = poP ? poP.mode : 'none';
      let eodModeUsed: 'unchanged' | 'incremental' | 'full' | 'none' = eodP ? eodP.mode : 'none';

      if (prodP && prodP.mode === 'full' && prodP.buffer) {
        setSyncProgressMsg(`Parsing ${prodP.name}...`);
        const table = parseDbfBuffer(prodP.buffer, prodP.name);
        rawTablesRef.current.product = table;
        updatedProdMap = autoMapProductFields(table.columns, updatedProdMap);
        nextProducts = normalizeProducts(table, updatedProdMap);
        prodMeta = {
          name: prodP.name,
          modifiedTime: prodP.modifiedTime,
          size: prodP.size,
          rowCount: nextProducts.length,
          columns: table.columns,
        };
      }

      const productLookup = new Map<string, ProductRecord>();
      for (const p of nextProducts) {
        productLookup.set(p.sku.toUpperCase(), p);
      }

      if (invP && invP.mode === 'incremental' && invP.headerBuffer && invP.tailBuffer) {
        setSyncProgressMsg(`Reading new sales from ${invP.name}...`);
        const tailTable = parseDbfTailBuffer({
          headerBuffer: invP.headerBuffer,
          tailBuffer: invP.tailBuffer,
          fileName: invP.name,
          startRecordIndex: invP.startRecordIndex ?? 0,
          firstRecordFingerprint: invP.firstRecordFingerprint ?? '',
          prevLastRecordFingerprint: invMeta.watermark?.lastRecordFingerprint,
        });
        updatedInvMap = autoMapInvoiceFields(tailTable.columns, updatedInvMap);
        const deltaSales = normalizeSales(
          tailTable,
          updatedInvMap,
          productLookup,
          invP.startRecordIndex ?? sales.length
        );
        nextSales = deltaSales.length > 0 ? sales.concat(deltaSales) : sales;
        addedSalesCount = deltaSales.length;
        // Clear full raw table cache if it was stale so remapping knows to resync cleanly
        if (rawTablesRef.current.invoice) {
          rawTablesRef.current.invoice = {
            ...rawTablesRef.current.invoice,
            rows: rawTablesRef.current.invoice.rows.concat(tailTable.rows),
            deletedSkipped: rawTablesRef.current.invoice.deletedSkipped + tailTable.deletedSkipped,
          };
        }
        invMeta = {
          name: invP.name,
          modifiedTime: invP.modifiedTime,
          size: invP.size,
          rowCount: nextSales.length,
          columns: tailTable.columns,
          ...(tailTable.watermark ? { watermark: tailTable.watermark } : {}),
        };
        invModeUsed = 'incremental';
      } else if (invP && invP.mode === 'full' && invP.buffer) {
        setSyncProgressMsg(`Parsing full ${invP.name}...`);
        const table = parseDbfBuffer(invP.buffer, invP.name);
        rawTablesRef.current.invoice = table;
        updatedInvMap = autoMapInvoiceFields(table.columns, updatedInvMap);
        nextSales = normalizeSales(table, updatedInvMap, productLookup, 0);
        invMeta = {
          name: invP.name,
          modifiedTime: invP.modifiedTime,
          size: invP.size,
          rowCount: nextSales.length,
          columns: table.columns,
          ...(table.watermark ? { watermark: table.watermark } : {}),
        };
        invModeUsed = 'full';
      }

      if (poP && poP.mode === 'incremental' && poP.headerBuffer && poP.tailBuffer) {
        setSyncProgressMsg(`Reading new purchase orders from ${poP.name}...`);
        const tailTable = parseDbfTailBuffer({
          headerBuffer: poP.headerBuffer,
          tailBuffer: poP.tailBuffer,
          fileName: poP.name,
          startRecordIndex: poP.startRecordIndex ?? 0,
          firstRecordFingerprint: poP.firstRecordFingerprint ?? '',
          prevLastRecordFingerprint: poMeta.watermark?.lastRecordFingerprint,
        });
        updatedPoMap = autoMapPoHiFields(tailTable.columns, updatedPoMap);
        const deltaMovements = normalizeMovements(
          tailTable,
          updatedPoMap,
          productLookup,
          poP.startRecordIndex ?? movements.length
        );
        nextMovements = deltaMovements.length > 0 ? movements.concat(deltaMovements) : movements;
        addedMovementsCount = deltaMovements.length;
        if (rawTablesRef.current.poHi) {
          rawTablesRef.current.poHi = {
            ...rawTablesRef.current.poHi,
            rows: rawTablesRef.current.poHi.rows.concat(tailTable.rows),
            deletedSkipped: rawTablesRef.current.poHi.deletedSkipped + tailTable.deletedSkipped,
          };
        }
        poMeta = {
          name: poP.name,
          modifiedTime: poP.modifiedTime,
          size: poP.size,
          rowCount: nextMovements.length,
          columns: tailTable.columns,
          ...(tailTable.watermark ? { watermark: tailTable.watermark } : {}),
        };
        poModeUsed = 'incremental';
      } else if (poP && poP.mode === 'full' && poP.buffer) {
        setSyncProgressMsg(`Parsing full ${poP.name}...`);
        const table = parseDbfBuffer(poP.buffer, poP.name);
        rawTablesRef.current.poHi = table;
        updatedPoMap = autoMapPoHiFields(table.columns, updatedPoMap);
        nextMovements = normalizeMovements(table, updatedPoMap, productLookup, 0);
        poMeta = {
          name: poP.name,
          modifiedTime: poP.modifiedTime,
          size: poP.size,
          rowCount: nextMovements.length,
          columns: table.columns,
          ...(table.watermark ? { watermark: table.watermark } : {}),
        };
        poModeUsed = 'full';
      }

      if (eodP && eodP.mode === 'incremental' && eodP.headerBuffer && eodP.tailBuffer) {
        setSyncProgressMsg(`Reading new End of Day closeouts from ${eodP.name}...`);
        const tailTable = parseDbfTailBuffer({
          headerBuffer: eodP.headerBuffer,
          tailBuffer: eodP.tailBuffer,
          fileName: eodP.name,
          startRecordIndex: eodP.startRecordIndex ?? 0,
          firstRecordFingerprint: eodP.firstRecordFingerprint ?? '',
          prevLastRecordFingerprint: eodMeta.watermark?.lastRecordFingerprint,
        });
        updatedEodMap = autoMapEodFields(tailTable.columns, updatedEodMap);
        const deltaEod = normalizeEodRecords(
          tailTable,
          updatedEodMap,
          eodP.startRecordIndex ?? eodRecords.length
        );
        nextEodRecords = deltaEod.length > 0 ? eodRecords.concat(deltaEod) : eodRecords;
        addedEodCount = deltaEod.length;
        if (rawTablesRef.current.eod) {
          rawTablesRef.current.eod = {
            ...rawTablesRef.current.eod,
            rows: rawTablesRef.current.eod.rows.concat(tailTable.rows),
            deletedSkipped: rawTablesRef.current.eod.deletedSkipped + tailTable.deletedSkipped,
          };
        }
        eodMeta = {
          name: eodP.name,
          modifiedTime: eodP.modifiedTime,
          size: eodP.size,
          rowCount: nextEodRecords.length,
          columns: tailTable.columns,
          ...(tailTable.watermark ? { watermark: tailTable.watermark } : {}),
        };
        eodModeUsed = 'incremental';
      } else if (eodP && eodP.mode === 'full' && eodP.buffer) {
        setSyncProgressMsg(`Parsing full ${eodP.name}...`);
        const table = parseDbfBuffer(eodP.buffer, eodP.name);
        rawTablesRef.current.eod = table;
        updatedEodMap = autoMapEodFields(table.columns, updatedEodMap);
        nextEodRecords = normalizeEodRecords(table, updatedEodMap, 0);
        eodMeta = {
          name: eodP.name,
          modifiedTime: eodP.modifiedTime,
          size: eodP.size,
          rowCount: nextEodRecords.length,
          columns: table.columns,
          ...(table.watermark ? { watermark: table.watermark } : {}),
        };
        eodModeUsed = 'full';
      }

      setSyncProgressMsg('Saving updated snapshot to local storage...');

      // When fresh product.dbf is synced, let synced on-hand quantities take over
      // while preserving all other user customizations (case size, liquor type, category, etc.)
      let nextProductOverrides = params.prefsSnapshot.productOverrides;
      if (prodChanged && Object.keys(nextProductOverrides).length > 0) {
        const refreshedOverrides: Record<string, ProductOverride> = {};
        for (const [k, ov] of Object.entries(nextProductOverrides)) {
          if (ov.onHand === undefined) {
            refreshedOverrides[k] = ov;
          } else {
            const { onHand: _staleOnHand, ...rest } = ov;
            if (Object.keys(rest).length > 0) {
              refreshedOverrides[k] = rest;
            }
          }
        }
        nextProductOverrides = refreshedOverrides;
      }

      const nextPrefs: UserPreferences = {
        ...params.prefsSnapshot,
        driveFolderId: params.folderId || params.prefsSnapshot.driveFolderId,
        driveFolderName: params.folderName || params.prefsSnapshot.driveFolderName,
        productMapping: updatedProdMap,
        invoiceMapping: updatedInvMap,
        poHiMapping: updatedPoMap,
        eodMapping: updatedEodMap,
        productOverrides: nextProductOverrides,
      };
      await persistPreferences(nextPrefs);

      const savedSnapshot = await saveLocalDataset({
        uid,
        trigger: params.trigger,
        folderId: nextPrefs.driveFolderId,
        folderName: nextPrefs.driveFolderName || 'Local Import',
        productFileMeta: prodMeta,
        invoiceFileMeta: invMeta,
        poHiFileMeta: poMeta,
        eodFileMeta: eodMeta,
        products: nextProducts,
        sales: nextSales,
        movements: nextMovements,
        eodRecords: nextEodRecords,
      });

      setSnapshot(savedSnapshot);
      if (prodChanged) setProducts(nextProducts);
      if (invChanged) setSales(nextSales);
      if (poChanged) setMovements(nextMovements);
      if (eodChanged) setEodRecords(nextEodRecords);

      if (prodChanged && nextProducts.length > 0) {
        const syncDateIso = (prodMeta.modifiedTime || new Date().toISOString()).slice(0, 10);
        const { next: nextHistory, changed } = mergeTrackedCostUpdates(
          costHistory,
          nextProducts.map((p) => ({
            sku: p.sku,
            unitCost: p.unitCost,
            date: syncDateIso,
            source: 'dbf_sync' as const,
            vendor: resolveVendorName(p.vendorId ?? '', p.vendor, nextPrefs.vendorNames) || undefined,
            ref: prodMeta.name || 'product.dbf',
          }))
        );
        if (changed) {
          setCostHistory(nextHistory);
          void saveLocalCostHistory(uid, nextHistory);
        }
      }

      const durationMs = Math.round(performance.now() - startTime);
      const coreCount = [prodP, invP, poP].filter(Boolean).length;
      const parts: string[] = [];
      if (prodChanged) {
        parts.push(`${nextProducts.length.toLocaleString()} products`);
      }
      if (invModeUsed === 'incremental' && addedSalesCount !== null) {
        parts.push(
          `+${addedSalesCount.toLocaleString()} new sales (${nextSales.length.toLocaleString()} total)`
        );
      } else if (invModeUsed === 'full') {
        parts.push(`${nextSales.length.toLocaleString()} sales (full)`);
      }
      if (poModeUsed === 'incremental' && addedMovementsCount !== null) {
        parts.push(
          `+${addedMovementsCount.toLocaleString()} new PO rows (${nextMovements.length.toLocaleString()} total)`
        );
      } else if (poModeUsed === 'full') {
        parts.push(`${nextMovements.length.toLocaleString()} PO rows (full)`);
      }
      if (eodModeUsed === 'incremental' && addedEodCount !== null) {
        parts.push(
          `+${addedEodCount.toLocaleString()} new EOD (${nextEodRecords.length.toLocaleString()} total)`
        );
      } else if (eodModeUsed === 'full') {
        parts.push(`${nextEodRecords.length.toLocaleString()} EOD closeouts`);
      }

      const summaryMsg =
        parts.length > 0
          ? `Synced: ${parts.join(', ')}.`
          : `Synced ${coreCount} DBF file(s): ${nextProducts.length} products, ${nextSales.length} sales lines, ${nextMovements.length} PO rows.`;

      const logs = appendLocalSyncLog({
        uid,
        trigger: params.trigger,
        status: coreCount === 3 ? 'success' : 'partial',
        folderName: params.folderName || 'Local Import',
        productRows: nextProducts.length,
        invoiceRows: nextSales.length,
        poHiRows: nextMovements.length,
        eodRows: nextEodRecords.length,
        durationMs,
        message: summaryMsg,
      });

      setSyncLogs(logs);
      showToast(summaryMsg);
    },
    [products, sales, movements, eodRecords, snapshot, costHistory, persistPreferences, showToast]
  );

  // Sync from linked local folder (Windows Desktop native folder or browser File System Access folder).
  // Incrementally reads only newly appended sales (invoice.dbf) and PO (po_hi.dbf) rows unless forceFull is true.
  const syncFromLocalFolder = useCallback(
    async (
      trigger: 'drive_manual' | 'drive_auto' = 'drive_manual',
      overrideFolderPath?: string,
      onlyIfModified = false,
      forceFull = false
    ) => {
      const targetDesktopPath = overrideFolderPath ?? activePrefs.driveFolderId;

      if (desktopMode) {
        if (!targetDesktopPath) {
          openSettingsTab('local-sync');
          showToast('Choose a local Microbiz folder first.');
          return;
        }
      } else if (!browserFolderRef.current) {
        openSettingsTab('local-sync');
        showToast('Choose a local folder or select .dbf files first.');
        return;
      }

      setIsSyncing(true);
      setSyncBannerError(null);
      setSyncProgressMsg(
        forceFull
          ? 'Scanning local folder for full DBF resync...'
          : 'Checking local folder for new sales, POs, and product updates...'
      );

      try {
        let folderId = targetDesktopPath;
        let folderName = activePrefs.driveFolderName || 'Local Folder';
        let productPayload: LocalDbfIncrementalPayload | undefined;
        let invoicePayload: LocalDbfIncrementalPayload | undefined;
        let poHiPayload: LocalDbfIncrementalPayload | undefined;
        let eodPayload: LocalDbfIncrementalPayload | undefined;

        const buildHintsForFolder = (resolvedFolderId: string): DbfIncrementalReadHints => {
          const sameFolder =
            !forceFull &&
            Boolean(snapshot) &&
            (!snapshot!.folderId || snapshot!.folderId === resolvedFolderId);
          if (!sameFolder || !snapshot) {
            return { forceFull: true };
          }
          return {
            forceFull: false,
            product: products.length > 0 ? snapshot.productFileMeta : undefined,
            invoice: sales.length > 0 ? snapshot.invoiceFileMeta : undefined,
            poHi: movements.length > 0 ? snapshot.poHiFileMeta : undefined,
            eod: eodRecords.length > 0 ? snapshot.eodFileMeta : undefined,
          };
        };

        if (desktopMode) {
          const scan = await scanDesktopFolder(targetDesktopPath);
          setFolderDbfPreview(scan.dbfFiles);
          folderId = scan.folderPath;
          folderName = scan.folderName;

          const hints = buildHintsForFolder(folderId);

          if (onlyIfModified && !forceFull && snapshot && !hints.forceFull) {
            const findMeta = (exact: string[], fallback?: string) => {
              for (const e of exact) {
                const hit = scan.dbfFiles.find((f) => f.name.toLowerCase() === e);
                if (hit) return hit;
              }
              return fallback
                ? scan.dbfFiles.find((f) => f.name.toLowerCase().includes(fallback))
                : undefined;
            };
            const pInfo = findMeta(['product.dbf', 'products.dbf'], 'product');
            const iInfo = findMeta(['invoice.dbf', 'invoices.dbf'], 'invoice');
            const mInfo =
              findMeta(['po_hi.dbf', 'pohi.dbf', 'po-hi.dbf'], 'po_hi') ??
              findMeta([], 'pohi');
            const eInfo = findMeta(['eod.dbf', 'eod_hi.dbf', 'closeout.dbf']);
            const sameFile = (
              info: LocalDbfFileInfo | undefined,
              meta: DbfFileMeta | undefined
            ) => !info || (Boolean(meta) && info.modifiedTime === meta!.modifiedTime && info.size === meta!.size);

            if (
              sameFile(pInfo, hints.product) &&
              sameFile(iInfo, hints.invoice) &&
              sameFile(mInfo, hints.poHi) &&
              sameFile(eInfo, hints.eod)
            ) {
              return;
            }
          }

          setSyncProgressMsg(
            forceFull
              ? `Reading all DBF files from ${scan.folderName}...`
              : `Checking for new sales, POs & EOD in ${scan.folderName}...`
          );
          const read = await readDesktopDbfFilesIncremental(targetDesktopPath, hints);
          productPayload = read.product;
          invoicePayload = read.invoice;
          poHiPayload = read.poHi;
          eodPayload = read.eod;
        } else if (browserFolderRef.current) {
          const browserFolderId = browserFolderRef.current.name;
          const hints = buildHintsForFolder(browserFolderId);

          setSyncProgressMsg(
            forceFull
              ? `Reading all DBF files from "${browserFolderId}"...`
              : `Checking for new sales, POs & EOD in "${browserFolderId}"...`
          );
          const { result, dbfFiles } = await readBrowserFolderDbfsIncremental(
            browserFolderRef.current,
            hints
          );
          setFolderDbfPreview(dbfFiles);
          folderId = result.folderPath;
          folderName = result.folderName;

          productPayload = result.product;
          invoicePayload = result.invoice;
          poHiPayload = result.poHi;
          eodPayload = result.eod;
        }

        if (!productPayload && !invoicePayload && !poHiPayload && !eodPayload) {
          throw new Error(
            `No product.dbf, invoice.dbf, po_hi.dbf, or eod.dbf files were found inside "${folderName}".`
          );
        }

        await processAndPersistTables({
          trigger,
          folderId,
          folderName,
          productPayload,
          invoicePayload,
          poHiPayload,
          eodPayload,
          prefsSnapshot: {
            ...activePrefs,
            driveFolderId: folderId,
            driveFolderName: folderName,
          },
          silentIfUnchanged: onlyIfModified,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Local folder sync failed.';
        setSyncBannerError(msg);
        const logs = appendLocalSyncLog({
          uid: LOCAL_WORKSPACE_ID,
          trigger,
          status: 'error',
          folderName: activePrefs.driveFolderName || 'Local Folder',
          productRows: 0,
          invoiceRows: 0,
          poHiRows: 0,
          durationMs: 0,
          message: msg,
        });
        setSyncLogs(logs);
      } finally {
        setIsSyncing(false);
        setSyncProgressMsg(null);
      }
    },
    [
      desktopMode,
      activePrefs,
      snapshot,
      products.length,
      sales.length,
      movements.length,
      eodRecords.length,
      processAndPersistTables,
      showToast,
      openSettingsTab,
    ]
  );

  const handleChooseLocalFolder = useCallback(async () => {
    setSyncBannerError(null);
    try {
      if (desktopMode) {
        const picked = await pickDesktopFolder();
        if (!picked) return;
        setFolderDbfPreview(picked.dbfFiles);
        await persistPreferences({
          ...activePrefs,
          driveFolderId: picked.folderPath,
          driveFolderName: picked.folderName,
        });
        await syncFromLocalFolder('drive_manual', picked.folderPath);
      } else {
        const handle = await pickBrowserFolder();
        if (!handle) return;
        browserFolderRef.current = handle;
        setHasBrowserFolderHandle(true);
        await persistPreferences({
          ...activePrefs,
          driveFolderId: handle.name,
          driveFolderName: handle.name,
        });
        await syncFromLocalFolder('drive_manual', handle.name);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not open folder picker. Use the file selector below to pick your .dbf files directly.';
      setSyncBannerError(msg);
    }
  }, [desktopMode, activePrefs, persistPreferences, syncFromLocalFolder]);

  // Automatic scheduled local folder polling while app is open
  const canAutoSyncFolder = desktopMode
    ? Boolean(activePrefs.driveFolderId)
    : hasBrowserFolderHandle;

  useEffect(() => {
    if (!canAutoSyncFolder || activePrefs.autoSyncMinutes <= 0) {
      return;
    }
    const intervalMs = Math.max(1, activePrefs.autoSyncMinutes) * 60 * 1000;
    const id = window.setInterval(() => {
      if (!isSyncing) {
        void syncFromLocalFolder('drive_auto', undefined, true);
      }
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [canAutoSyncFolder, activePrefs.autoSyncMinutes, isSyncing, syncFromLocalFolder]);

  const handleUploadLocalDbfs = async (fileList: FileList) => {
    setIsSyncing(true);
    setSyncBannerError(null);
    try {
      const files = Array.from(fileList);
      const findMatch = (target: string, fallback: string) =>
        files.find((f) => f.name.toLowerCase() === target) ??
        files.find((f) => f.name.toLowerCase().includes(fallback));

      const pFile = findMatch('product.dbf', 'product');
      const iFile = findMatch('invoice.dbf', 'invoice');
      const mFile = findMatch('po_hi.dbf', 'po_hi') ?? findMatch('pohi.dbf', 'pohi');
      const eFile =
        files.find((f) => f.name.toLowerCase() === 'eod.dbf') ??
        files.find((f) => f.name.toLowerCase() === 'eod_hi.dbf') ??
        files.find((f) => f.name.toLowerCase() === 'closeout.dbf');

      if (!pFile && !iFile && !mFile && !eFile) {
        throw new Error('Please choose product.dbf, invoice.dbf, po_hi.dbf, or eod.dbf files.');
      }

      const [productPayload, invoicePayload, poHiPayload, eodPayload] = await Promise.all([
        pFile
          ? readBrowserFileIncremental(
              pFile,
              products.length > 0 ? snapshot?.productFileMeta : undefined,
              false,
              false
            )
          : Promise.resolve(undefined),
        iFile
          ? readBrowserFileIncremental(
              iFile,
              sales.length > 0 ? snapshot?.invoiceFileMeta : undefined,
              true,
              false
            )
          : Promise.resolve(undefined),
        mFile
          ? readBrowserFileIncremental(
              mFile,
              movements.length > 0 ? snapshot?.poHiFileMeta : undefined,
              true,
              false
            )
          : Promise.resolve(undefined),
        eFile
          ? readBrowserFileIncremental(
              eFile,
              eodRecords.length > 0 ? snapshot?.eodFileMeta : undefined,
              true,
              false
            )
          : Promise.resolve(undefined),
      ]);

      await processAndPersistTables({
        trigger: 'local_upload',
        folderId: activePrefs.driveFolderId,
        folderName: activePrefs.driveFolderName || 'Local Upload',
        productPayload,
        invoicePayload,
        poHiPayload,
        eodPayload,
        prefsSnapshot: activePrefs,
      });
    } catch (err) {
      setSyncBannerError(err instanceof Error ? err.message : 'Local DBF parse failed.');
    } finally {
      setIsSyncing(false);
      setSyncProgressMsg(null);
    }
  };

  const handleChangeVendorType = useCallback(
    async (vendorIdOrKey: string, nextType: VendorType) => {
      const normalizedKey = normalizeVendorKey(vendorIdOrKey);
      if (!normalizedKey) return;
      const nextPrefs: UserPreferences = {
        ...activePrefs,
        vendorTypes: {
          ...activePrefs.vendorTypes,
          [normalizedKey]: nextType,
        },
      };
      await persistPreferences(nextPrefs);
      showToast(`Vendor ${normalizedKey} classification updated.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleChangeVendorName = useCallback(
    async (vendorIdOrKey: string, nextName: string) => {
      const normalizedKey = normalizeVendorKey(vendorIdOrKey);
      if (!normalizedKey) return;
      const nextNames = { ...activePrefs.vendorNames };
      if (nextName.trim()) {
        nextNames[normalizedKey] = nextName.trim();
      } else {
        delete nextNames[normalizedKey];
      }
      await persistPreferences({
        ...activePrefs,
        vendorNames: nextNames,
      });
      showToast(
        nextName.trim()
          ? `Vendor ${normalizedKey} named "${nextName.trim()}".`
          : `Cleared custom name for ${normalizedKey}.`
      );
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleAddVendor = useCallback(
    async (vendorId: string, vendorName: string, vendorType: VendorType) => {
      const normalizedKey = normalizeVendorKey(vendorId);
      if (!normalizedKey) return;
      const nextNames = { ...activePrefs.vendorNames };
      if (vendorName.trim()) {
        nextNames[normalizedKey] = vendorName.trim();
      }
      await persistPreferences({
        ...activePrefs,
        vendorTypes: {
          ...activePrefs.vendorTypes,
          [normalizedKey]: vendorType,
        },
        vendorNames: nextNames,
      });
      showToast(
        `Added vendor ${normalizedKey}${vendorName.trim() ? ` (${vendorName.trim()})` : ''}.`
      );
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleSaveProductOverride = useCallback(
    async (
      sku: string,
      override: ProductOverride,
      vendorUpdates?: { vendorKey: string; vendorName?: string; vendorType?: VendorType }
    ) => {
      const skuKey = sku.trim().toUpperCase();
      if (!skuKey) return;

      const nextVendorNames = { ...activePrefs.vendorNames };
      const nextVendorTypes = { ...activePrefs.vendorTypes };

      if (vendorUpdates?.vendorKey) {
        const vKey = normalizeVendorKey(vendorUpdates.vendorKey);
        if (vKey) {
          if (vendorUpdates.vendorName !== undefined) {
            if (vendorUpdates.vendorName.trim()) {
              nextVendorNames[vKey] = vendorUpdates.vendorName.trim();
            } else {
              delete nextVendorNames[vKey];
            }
          }
          if (vendorUpdates.vendorType) {
            nextVendorTypes[vKey] = vendorUpdates.vendorType;
          }
        }
      }

      const customLiquor = (override.liquorType ?? '').trim().slice(0, 60);
      const nextLiquorTypes =
        customLiquor &&
        !activePrefs.liquorTypes.some((lt) => lt.toUpperCase() === customLiquor.toUpperCase())
          ? [...activePrefs.liquorTypes, customLiquor]
          : activePrefs.liquorTypes;

      const formattedOverride: ProductOverride = { ...override };
      if (override.name !== undefined) {
        formattedOverride.name = formatItemName(override.name) || override.name;
      }

      const mergedOverride: ProductOverride = {
        ...activePrefs.productOverrides[skuKey],
        ...formattedOverride,
      };
      for (const k of Object.keys(mergedOverride) as (keyof ProductOverride)[]) {
        if (mergedOverride[k] === undefined) {
          delete mergedOverride[k];
        }
      }

      const nextOverrides = { ...activePrefs.productOverrides };
      if (Object.keys(mergedOverride).length > 0) {
        nextOverrides[skuKey] = mergedOverride;
      } else {
        delete nextOverrides[skuKey];
      }

      await persistPreferences({
        ...activePrefs,
        vendorNames: nextVendorNames,
        vendorTypes: nextVendorTypes,
        liquorTypes: nextLiquorTypes,
        productOverrides: nextOverrides,
      });

      if (typeof formattedOverride.unitCost === 'number' && formattedOverride.unitCost > 0) {
        const todayIso = new Date().toISOString().slice(0, 10);
        const { next: nextHistory, changed } = mergeTrackedCostUpdates(costHistory, [
          {
            sku: skuKey,
            unitCost: formattedOverride.unitCost,
            date: todayIso,
            source: 'manual_edit',
            vendor: vendorUpdates?.vendorName || formattedOverride.vendor || undefined,
            ref: 'Manual cost update',
          },
        ]);
        if (changed) {
          setCostHistory(nextHistory);
          void saveLocalCostHistory(LOCAL_WORKSPACE_ID, nextHistory);
        }
      }

      showToast(`Saved changes for SKU ${sku}.`);
    },
    [activePrefs, costHistory, persistPreferences, showToast]
  );

  const handleSaveProductPhoto = useCallback(
    async (sku: string, dataUrl: string | null) => {
      const skuKey = normalizeSkuKey(sku);
      if (!skuKey) return;

      if (dataUrl) {
        await saveLocalProductPhoto(LOCAL_WORKSPACE_ID, skuKey, dataUrl);
        setProductPhotos((prev) => ({ ...prev, [skuKey]: dataUrl }));
      } else {
        await deleteLocalProductPhoto(LOCAL_WORKSPACE_ID, skuKey);
        setProductPhotos((prev) => {
          if (!(skuKey in prev)) return prev;
          const next = { ...prev };
          delete next[skuKey];
          return next;
        });
      }
    },
    []
  );

  const handleResetProductOverride = useCallback(
    async (sku: string) => {
      const skuKey = sku.trim().toUpperCase();
      if (!skuKey || !activePrefs.productOverrides[skuKey]) return;
      const nextOverrides = { ...activePrefs.productOverrides };
      delete nextOverrides[skuKey];
      await persistPreferences({
        ...activePrefs,
        productOverrides: nextOverrides,
      });
      showToast(`Restored SKU ${sku} to synced DBF values.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleDeleteProduct = useCallback(
    async (sku: string) => {
      const skuKey = normalizeSkuKey(sku);
      if (!skuKey) return;

      const nextDeleted = activePrefs.deletedSkus.includes(skuKey)
        ? activePrefs.deletedSkus
        : [...activePrefs.deletedSkus, skuKey];

      const nextOverrides = { ...activePrefs.productOverrides };
      delete nextOverrides[skuKey];

      const nextLinks: Record<string, string> = {};
      for (const [oldK, targetK] of Object.entries(activePrefs.skuLinks)) {
        if (normalizeSkuKey(oldK) === skuKey || normalizeSkuKey(targetK) === skuKey) continue;
        nextLinks[oldK] = targetK;
      }

      await persistPreferences({
        ...activePrefs,
        deletedSkus: nextDeleted,
        archivedSkus: activePrefs.archivedSkus.filter((k) => normalizeSkuKey(k) !== skuKey),
        productOverrides: nextOverrides,
        skuLinks: nextLinks,
      });
      showToast(`Deleted SKU ${sku}. You can restore it anytime in Settings.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleDeleteProducts = useCallback(
    async (skus: string[]) => {
      const targetKeys = Array.from(
        new Set(skus.map((s) => normalizeSkuKey(s)).filter(Boolean))
      );
      if (targetKeys.length === 0) return;

      const targetSet = new Set(targetKeys);
      const existingSet = new Set(activePrefs.deletedSkus.map((s) => normalizeSkuKey(s)));
      const nextDeleted = [...activePrefs.deletedSkus];
      for (const k of targetKeys) {
        if (!existingSet.has(k)) {
          existingSet.add(k);
          nextDeleted.push(k);
        }
      }

      const nextOverrides = { ...activePrefs.productOverrides };
      for (const k of targetKeys) {
        delete nextOverrides[k];
      }

      const nextLinks: Record<string, string> = {};
      for (const [oldK, targetK] of Object.entries(activePrefs.skuLinks)) {
        if (targetSet.has(normalizeSkuKey(oldK)) || targetSet.has(normalizeSkuKey(targetK))) {
          continue;
        }
        nextLinks[oldK] = targetK;
      }

      await persistPreferences({
        ...activePrefs,
        deletedSkus: nextDeleted,
        archivedSkus: activePrefs.archivedSkus.filter((k) => !targetSet.has(normalizeSkuKey(k))),
        productOverrides: nextOverrides,
        skuLinks: nextLinks,
      });

      showToast(
        targetKeys.length === 1
          ? `Deleted SKU ${skus[0]}. You can restore it anytime in Settings.`
          : `Deleted ${targetKeys.length} products. You can restore them anytime in Settings.`
      );
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleArchiveProduct = useCallback(
    async (sku: string) => {
      const skuKey = normalizeSkuKey(sku);
      if (!skuKey) return;
      if (activePrefs.archivedSkus.some((k) => normalizeSkuKey(k) === skuKey)) return;

      await persistPreferences({
        ...activePrefs,
        archivedSkus: [...activePrefs.archivedSkus, skuKey],
      });
      showToast(`Archived SKU ${sku} — sales history kept. Unarchive anytime in Settings.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleArchiveProducts = useCallback(
    async (skus: string[]) => {
      const targetKeys = Array.from(
        new Set(skus.map((s) => normalizeSkuKey(s)).filter(Boolean))
      );
      if (targetKeys.length === 0) return;

      const existingSet = new Set(activePrefs.archivedSkus.map((k) => normalizeSkuKey(k)));
      const nextArchived = [...activePrefs.archivedSkus];
      let added = 0;
      for (const k of targetKeys) {
        if (!existingSet.has(k)) {
          existingSet.add(k);
          nextArchived.push(k);
          added++;
        }
      }
      if (added === 0) return;

      await persistPreferences({
        ...activePrefs,
        archivedSkus: nextArchived,
      });
      showToast(
        added === 1
          ? `Archived SKU ${skus[0]} — sales history kept. Unarchive anytime in Settings.`
          : `Archived ${added} products — sales history kept. Unarchive anytime in Settings.`
      );
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleUnarchiveProduct = useCallback(
    async (sku: string) => {
      const skuKey = normalizeSkuKey(sku);
      if (!skuKey) return;
      await persistPreferences({
        ...activePrefs,
        archivedSkus: activePrefs.archivedSkus.filter((k) => normalizeSkuKey(k) !== skuKey),
      });
      showToast(`Unarchived SKU ${skuKey}.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleUnarchiveAllProducts = useCallback(async () => {
    if (activePrefs.archivedSkus.length === 0) return;
    await persistPreferences({
      ...activePrefs,
      archivedSkus: [],
    });
    showToast('Unarchived all products.');
  }, [activePrefs, persistPreferences, showToast]);

  const handleRestoreDeletedSku = useCallback(
    async (sku: string) => {
      const skuKey = normalizeSkuKey(sku);
      if (!skuKey) return;
      await persistPreferences({
        ...activePrefs,
        deletedSkus: activePrefs.deletedSkus.filter((k) => normalizeSkuKey(k) !== skuKey),
      });
      showToast(`Restored SKU ${skuKey}.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleRestoreAllDeletedSkus = useCallback(async () => {
    if (activePrefs.deletedSkus.length === 0) return;
    await persistPreferences({
      ...activePrefs,
      deletedSkus: [],
    });
    showToast('Restored all deleted products.');
  }, [activePrefs, persistPreferences, showToast]);

  const handleLinkSku = useCallback(
    async (oldSku: string, primarySku: string) => {
      const oldKey = normalizeSkuKey(oldSku);
      const targetPrimary = resolveCanonicalSkuKey(primarySku, activePrefs.skuLinks);
      if (!oldKey || !targetPrimary || oldKey === targetPrimary) return;

      const nextLinks: Record<string, string> = { ...activePrefs.skuLinks };
      // If anything was previously linked to oldKey, re-point it to targetPrimary
      for (const [k, v] of Object.entries(nextLinks)) {
        if (normalizeSkuKey(v) === oldKey) {
          nextLinks[k] = targetPrimary;
        }
      }
      // Ensure targetPrimary itself does not point back to oldKey
      if (nextLinks[targetPrimary] === oldKey) {
        delete nextLinks[targetPrimary];
      }
      nextLinks[oldKey] = targetPrimary;

      await persistPreferences({
        ...activePrefs,
        skuLinks: nextLinks,
      });
      showToast(`Linked SKU ${oldSku} into ${primarySku}.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleUnlinkSku = useCallback(
    async (oldSku: string) => {
      const oldKey = normalizeSkuKey(oldSku);
      if (!oldKey || !activePrefs.skuLinks[oldKey]) return;
      const nextLinks = { ...activePrefs.skuLinks };
      delete nextLinks[oldKey];
      await persistPreferences({
        ...activePrefs,
        skuLinks: nextLinks,
      });
      showToast(`Unlinked SKU ${oldSku}.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleSaveAbcCutoffs = async (classAMaxPct: number, classBMaxPct: number) => {
    await persistPreferences({
      ...activePrefs,
      classAMaxPct,
      classBMaxPct,
    });
  };

  const handleSaveSettings = async (updates: Partial<UserPreferences>) => {
    await persistPreferences({
      ...activePrefs,
      ...updates,
    });
    showToast('Settings saved on this device.');
  };

  const handleAddLiquorType = useCallback(
    async (name: string) => {
      const clean = name.trim().slice(0, 60);
      if (!clean) return;
      const upper = clean.toUpperCase();
      if (activePrefs.liquorTypes.some((lt) => lt.toUpperCase() === upper)) return;
      await persistPreferences({
        ...activePrefs,
        liquorTypes: [...activePrefs.liquorTypes, clean],
      });
      showToast(`Added liquor type "${clean}".`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleRenameLiquorType = useCallback(
    async (oldName: string, newName: string) => {
      const cleanNew = newName.trim().slice(0, 60);
      const oldUpper = oldName.trim().toUpperCase();
      if (!cleanNew || !oldUpper) return;

      const nextList = activePrefs.liquorTypes.map((lt) =>
        lt.toUpperCase() === oldUpper ? cleanNew : lt
      );

      // Update any synced products or existing overrides currently using the old liquor type
      const nextOverrides: Record<string, ProductOverride> = { ...activePrefs.productOverrides };
      let updatedCount = 0;

      for (const p of products) {
        const key = normalizeSkuKey(p.sku);
        const existingOv = nextOverrides[key];
        const currentLiquor =
          existingOv?.liquorType !== undefined ? existingOv.liquorType : p.liquorType;
        if ((currentLiquor || '').trim().toUpperCase() === oldUpper) {
          nextOverrides[key] = { ...existingOv, liquorType: cleanNew };
          updatedCount += 1;
        }
      }

      for (const [key, ov] of Object.entries(nextOverrides)) {
        if (ov.liquorType && ov.liquorType.trim().toUpperCase() === oldUpper) {
          nextOverrides[key] = { ...ov, liquorType: cleanNew };
        }
      }

      await persistPreferences({
        ...activePrefs,
        liquorTypes: nextList,
        productOverrides: nextOverrides,
      });

      showToast(
        updatedCount > 0
          ? `Renamed "${oldName}" to "${cleanNew}" (${updatedCount} ${updatedCount === 1 ? 'SKU' : 'SKUs'} updated).`
          : `Renamed "${oldName}" to "${cleanNew}".`
      );
    },
    [activePrefs, products, persistPreferences, showToast]
  );

  const handleDeleteLiquorType = useCallback(
    async (name: string, clearAssignedProducts: boolean) => {
      const targetUpper = name.trim().toUpperCase();
      if (!targetUpper) return;

      const nextList = activePrefs.liquorTypes.filter((lt) => lt.toUpperCase() !== targetUpper);
      const nextOverrides: Record<string, ProductOverride> = { ...activePrefs.productOverrides };
      let clearedCount = 0;

      if (clearAssignedProducts) {
        for (const p of products) {
          const key = normalizeSkuKey(p.sku);
          const existingOv = nextOverrides[key];
          const currentLiquor =
            existingOv?.liquorType !== undefined ? existingOv.liquorType : p.liquorType;
          if ((currentLiquor || '').trim().toUpperCase() === targetUpper) {
            nextOverrides[key] = { ...existingOv, liquorType: '' };
            clearedCount += 1;
          }
        }
        for (const [key, ov] of Object.entries(nextOverrides)) {
          if (ov.liquorType && ov.liquorType.trim().toUpperCase() === targetUpper) {
            nextOverrides[key] = { ...ov, liquorType: '' };
          }
        }
      }

      await persistPreferences({
        ...activePrefs,
        liquorTypes: nextList,
        productOverrides: nextOverrides,
      });

      showToast(
        clearAssignedProducts && clearedCount > 0
          ? `Deleted "${name}" and cleared it from ${clearedCount} ${clearedCount === 1 ? 'SKU' : 'SKUs'}.`
          : `Removed "${name}" from liquor types.`
      );
    },
    [activePrefs, products, persistPreferences, showToast]
  );

  const handleRestoreDefaultLiquorTypes = useCallback(async () => {
    const seen = new Set<string>(LIQUOR_TYPES.map((lt) => lt.toUpperCase()));
    const customExtras = activePrefs.liquorTypes.filter((lt) => !seen.has(lt.toUpperCase()));
    await persistPreferences({
      ...activePrefs,
      liquorTypes: [...LIQUOR_TYPES, ...customExtras],
    });
    showToast('Default liquor types restored.');
  }, [activePrefs, persistPreferences, showToast]);

  const handleSavePromotion = useCallback(
    async (promo: DealPromotion) => {
      const existingIdx = activePrefs.promotions.findIndex((p) => p.id === promo.id);
      const nextPromotions =
        existingIdx >= 0
          ? activePrefs.promotions.map((p, idx) => (idx === existingIdx ? promo : p))
          : [promo, ...activePrefs.promotions];
      await persistPreferences({
        ...activePrefs,
        promotions: nextPromotions,
      });
      showToast(
        existingIdx >= 0
          ? `Updated deal "${promo.name}".`
          : `Saved deal "${promo.name}".`
      );
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleDeletePromotion = useCallback(
    async (promoId: string) => {
      const target = activePrefs.promotions.find((p) => p.id === promoId);
      const nextPromotions = activePrefs.promotions.filter((p) => p.id !== promoId);
      await persistPreferences({
        ...activePrefs,
        promotions: nextPromotions,
      });
      showToast(target ? `Removed deal "${target.name}".` : 'Removed saved deal.');
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleSavePriceStrategy = useCallback(
    async (strategy: PriceStrategy) => {
      const current = activePrefs.priceStrategies ?? [];
      const existingIdx = current.findIndex((s) => s.id === strategy.id);
      const nextStrategies =
        existingIdx >= 0
          ? current.map((s, idx) => (idx === existingIdx ? strategy : s))
          : [strategy, ...current];
      await persistPreferences({
        ...activePrefs,
        priceStrategies: nextStrategies,
      });
      showToast(
        existingIdx >= 0
          ? `Updated price strategy "${strategy.name}".`
          : `Saved price strategy "${strategy.name}".`
      );
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleDeletePriceStrategy = useCallback(
    async (strategyId: string) => {
      const current = activePrefs.priceStrategies ?? [];
      const target = current.find((s) => s.id === strategyId);
      const nextStrategies = current.filter((s) => s.id !== strategyId);
      await persistPreferences({
        ...activePrefs,
        priceStrategies: nextStrategies,
      });
      showToast(
        target
          ? `Removed price strategy "${target.name}".`
          : 'Removed price strategy.'
      );
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleRemapColumns = async (
    productMapping: ProductFieldMapping,
    invoiceMapping: InvoiceFieldMapping,
    poHiMapping: PoHiFieldMapping,
    eodMapping?: EodFieldMapping
  ) => {
    const raw = rawTablesRef.current;
    const resolvedProdMap = raw.product
      ? autoMapProductFields(raw.product.columns, productMapping)
      : productMapping;
    const resolvedInvMap = raw.invoice
      ? autoMapInvoiceFields(raw.invoice.columns, invoiceMapping)
      : invoiceMapping;
    const resolvedPoMap = raw.poHi
      ? autoMapPoHiFields(raw.poHi.columns, poHiMapping)
      : poHiMapping;
    const nextEodMappingInput = eodMapping ?? activePrefs.eodMapping;
    const resolvedEodMap = raw.eod
      ? autoMapEodFields(raw.eod.columns, nextEodMappingInput)
      : nextEodMappingInput;

    const nextPrefs: UserPreferences = {
      ...activePrefs,
      productMapping: resolvedProdMap,
      invoiceMapping: resolvedInvMap,
      poHiMapping: resolvedPoMap,
      eodMapping: resolvedEodMap,
    };
    await persistPreferences(nextPrefs);

    if (raw.product || raw.invoice || raw.poHi || raw.eod) {
      const nextProducts = raw.product ? normalizeProducts(raw.product, resolvedProdMap) : products;
      const lookup = new Map<string, ProductRecord>();
      for (const p of nextProducts) lookup.set(p.sku.toUpperCase(), p);
      const nextSales = raw.invoice ? normalizeSales(raw.invoice, resolvedInvMap, lookup) : sales;
      const nextMovements = raw.poHi ? normalizeMovements(raw.poHi, resolvedPoMap, lookup) : movements;
      const nextEod = raw.eod ? normalizeEodRecords(raw.eod, resolvedEodMap) : eodRecords;

      const updatedSnapshot = await saveLocalDataset({
        uid: LOCAL_WORKSPACE_ID,
        trigger: snapshot?.syncTrigger ?? 'local_upload',
        folderId: nextPrefs.driveFolderId,
        folderName: nextPrefs.driveFolderName || 'Remapped Dataset',
        productFileMeta: snapshot?.productFileMeta ?? EMPTY_FILE_META,
        invoiceFileMeta: snapshot?.invoiceFileMeta ?? EMPTY_FILE_META,
        poHiFileMeta: snapshot?.poHiFileMeta ?? EMPTY_FILE_META,
        eodFileMeta: snapshot?.eodFileMeta ?? EMPTY_FILE_META,
        products: nextProducts,
        sales: nextSales,
        movements: nextMovements,
        eodRecords: nextEod,
      });
      setSnapshot(updatedSnapshot);
      setProducts(nextProducts);
      setSales(nextSales);
      setMovements(nextMovements);
      setEodRecords(nextEod);
      showToast('Column mappings saved and records re-normalized.');
    } else if (
      (productMapping.liquorType === DBF_MAPPING_NONE && products.some((p) => p.liquorType)) ||
      (productMapping.retailPrice === DBF_MAPPING_NONE && products.some((p) => p.retailPrice > 0)) ||
      (productMapping.nightPrice === DBF_MAPPING_NONE && products.some((p) => (p.nightPrice || 0) > 0)) ||
      (invoiceMapping.unitPrice === DBF_MAPPING_NONE && sales.some((s) => s.unitPrice > 0)) ||
      (invoiceMapping.custNum === DBF_MAPPING_NONE && sales.some((s) => Boolean(s.custNum) || s.saleShift === 'day')) ||
      (invoiceMapping.time === DBF_MAPPING_NONE && sales.some((s) => Boolean(s.time)))
    ) {
      const clearLiquor = productMapping.liquorType === DBF_MAPPING_NONE;
      const clearProdDay = productMapping.retailPrice === DBF_MAPPING_NONE;
      const clearProdNight = productMapping.nightPrice === DBF_MAPPING_NONE;
      const clearInvPrice = invoiceMapping.unitPrice === DBF_MAPPING_NONE;
      const clearInvCust = invoiceMapping.custNum === DBF_MAPPING_NONE;
      const clearInvTime = invoiceMapping.time === DBF_MAPPING_NONE;

      const nextProducts = products.map((p) => ({
        ...p,
        liquorType: clearLiquor ? '' : p.liquorType,
        retailPrice: clearProdDay ? 0 : p.retailPrice,
        nightPrice: clearProdNight ? 0 : (p.nightPrice || 0),
      }));
      const nextSales = sales.map((s) => ({
        ...s,
        unitPrice: clearInvPrice ? 0 : s.unitPrice,
        nightPrice: clearInvPrice ? 0 : s.nightPrice,
        custNum: clearInvCust ? '' : s.custNum,
        saleShift: clearInvCust ? ('night' as const) : s.saleShift,
        ...(clearInvTime ? { time: undefined } : {}),
      }));
      const updatedSnapshot = await saveLocalDataset({
        uid: LOCAL_WORKSPACE_ID,
        trigger: snapshot?.syncTrigger ?? 'local_upload',
        folderId: nextPrefs.driveFolderId,
        folderName: nextPrefs.driveFolderName || 'Remapped Dataset',
        productFileMeta: snapshot?.productFileMeta ?? EMPTY_FILE_META,
        invoiceFileMeta: snapshot?.invoiceFileMeta ?? EMPTY_FILE_META,
        poHiFileMeta: snapshot?.poHiFileMeta ?? EMPTY_FILE_META,
        eodFileMeta: snapshot?.eodFileMeta ?? EMPTY_FILE_META,
        products: nextProducts,
        sales: nextSales,
        movements,
        eodRecords,
      });
      setSnapshot(updatedSnapshot);
      setProducts(nextProducts);
      setSales(nextSales);
      showToast('Column mappings saved and disabled DBF fields cleared.');
    } else {
      // Clear saved incremental watermarks so next sync re-parses cleanly with the updated column mapping
      if (snapshot) {
        const stripWm = (m: DbfFileMeta | undefined): DbfFileMeta => {
          const base = m ?? EMPTY_FILE_META;
          const { watermark: _wm, ...rest } = base;
          return { ...rest, modifiedTime: '', size: 0 };
        };
        const updatedSnapshot = await saveLocalDataset({
          uid: LOCAL_WORKSPACE_ID,
          trigger: snapshot.syncTrigger,
          folderId: nextPrefs.driveFolderId,
          folderName: nextPrefs.driveFolderName || 'Remapped Dataset',
          productFileMeta: stripWm(snapshot.productFileMeta),
          invoiceFileMeta: stripWm(snapshot.invoiceFileMeta),
          poHiFileMeta: stripWm(snapshot.poHiFileMeta),
          eodFileMeta: stripWm(snapshot.eodFileMeta),
          products,
          sales,
          movements,
          eodRecords,
        });
        setSnapshot(updatedSnapshot);
      }
      showToast('Column mappings saved. Click Sync Now to re-parse files with new mappings.');
    }
  };

  // Date-bounded analytics calculations
  const dateBounds = useMemo(() => {
    const salesDates = sales.map((s) => s.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    if (dateFilter.preset === '24h' && salesDates.length > 0) {
      return resolveDateBounds(dateFilter, salesDates);
    }
    const allDates = [
      ...salesDates,
      ...movements.map((m) => m.date),
    ];
    return resolveDateBounds(dateFilter, allDates);
  }, [dateFilter, sales, movements]);

  const formattedSales = useMemo(
    () => sales.map((s) => ({ ...s, name: formatItemName(s.name) || s.name })),
    [sales]
  );

  const formattedMovements = useMemo(
    () => movements.map((m) => ({ ...m, name: formatItemName(m.name) || m.name })),
    [movements]
  );

  const filteredSales = useMemo(
    () => filterSalesByDateFilter(formattedSales, dateFilter, dateBounds),
    [formattedSales, dateFilter, dateBounds]
  );

  const filteredMovements = useMemo(
    () => filterByDateRange(formattedMovements, dateBounds.start, dateBounds.end),
    [formattedMovements, dateBounds]
  );

  const effectiveProducts = useMemo(() => {
    const overridden = applyProductOverrides(products, activePrefs.productOverrides);
    if (activePrefs.deletedSkus.length === 0) return overridden;
    const deletedSet = new Set(activePrefs.deletedSkus.map((s) => normalizeSkuKey(s)));
    return overridden.filter((p) => !deletedSet.has(normalizeSkuKey(p.sku)));
  }, [products, activePrefs.productOverrides, activePrefs.deletedSkus]);

  const enrichedItems = useMemo(
    () =>
      buildEnrichedInventory({
        products: effectiveProducts,
        sales: filteredSales,
        trendSales: formattedSales,
        movements: filteredMovements,
        vendorLookupMovements: formattedMovements,
        vendorTypes: activePrefs.vendorTypes,
        vendorNames: activePrefs.vendorNames,
        classAMaxPct: activePrefs.classAMaxPct,
        classBMaxPct: activePrefs.classBMaxPct,
        lowStockThreshold: activePrefs.lowStockThreshold,
        periodDays: dateBounds.spanDays,
        skuLinks: activePrefs.skuLinks,
        deletedSkus: activePrefs.deletedSkus,
        archivedSkus: activePrefs.archivedSkus,
      }),
    [
      effectiveProducts,
      filteredSales,
      formattedSales,
      filteredMovements,
      formattedMovements,
      activePrefs,
      dateBounds.spanDays,
    ]
  );

  const activeStockItems = useMemo(
    () => enrichedItems.filter((item) => !item.archived),
    [enrichedItems]
  );

  // Lookup map allowing any report item name (primary, alternate, or linked old SKU) to open the Product Information Card
  const enrichedItemLookup = useMemo(() => {
    const map = new Map<string, (typeof enrichedItems)[number]>();
    for (const item of enrichedItems) {
      const primaryKey = normalizeSkuKey(item.sku);
      if (primaryKey) map.set(primaryKey, item);
      for (const alt of item.alternateSkus ?? []) {
        const altKey = normalizeSkuKey(alt);
        if (altKey && !map.has(altKey)) map.set(altKey, item);
      }
      for (const linked of item.linkedItems ?? []) {
        const linkedKey = normalizeSkuKey(linked.sku);
        if (linkedKey && !map.has(linkedKey)) map.set(linkedKey, item);
      }
    }
    return map;
  }, [enrichedItems]);

  const inspectedProduct = useMemo(() => {
    if (!inspectedSkuKey) return null;
    return enrichedItemLookup.get(inspectedSkuKey) ?? null;
  }, [inspectedSkuKey, enrichedItemLookup]);

  const handleSelectProductSku = useCallback(
    (rawSku: string) => {
      const cleanKey = normalizeSkuKey(rawSku);
      if (!cleanKey) return;
      const canonical = resolveCanonicalSkuKey(cleanKey, activePrefs.skuLinks);
      const found = enrichedItemLookup.get(canonical) ?? enrichedItemLookup.get(cleanKey);
      if (found) {
        setInspectedSkuKey(normalizeSkuKey(found.sku));
      } else {
        showToast(`No product record found for SKU ${rawSku}.`);
      }
    },
    [activePrefs.skuLinks, enrichedItemLookup, showToast]
  );

  const handleEditFromProductCard = useCallback((item: { sku: string }) => {
    setInspectedSkuKey(null);
    setPendingEditSkuKey(normalizeSkuKey(item.sku));
    setActiveTab('stock');
  }, []);

  const shiftFilteredSales = useMemo(() => {
    if (salesShiftFilter === 'all') return filteredSales;
    return filteredSales.filter((s) => getSaleShift(s) === salesShiftFilter);
  }, [filteredSales, salesShiftFilter]);

  const salesEnrichedItems = useMemo(() => {
    if (salesShiftFilter === 'all') return enrichedItems;
    return buildEnrichedInventory({
      products: effectiveProducts,
      sales: shiftFilteredSales,
      trendSales: formattedSales,
      movements: filteredMovements,
      vendorLookupMovements: formattedMovements,
      vendorTypes: activePrefs.vendorTypes,
      vendorNames: activePrefs.vendorNames,
      classAMaxPct: activePrefs.classAMaxPct,
      classBMaxPct: activePrefs.classBMaxPct,
      lowStockThreshold: activePrefs.lowStockThreshold,
      periodDays: dateBounds.spanDays,
      skuLinks: activePrefs.skuLinks,
      deletedSkus: activePrefs.deletedSkus,
      archivedSkus: activePrefs.archivedSkus,
    });
  }, [
    salesShiftFilter,
    enrichedItems,
    effectiveProducts,
    shiftFilteredSales,
    formattedSales,
    filteredMovements,
    formattedMovements,
    activePrefs,
    dateBounds.spanDays,
  ]);

  const periodLabel = useMemo(() => {
    if (dateFilter.preset === 'all') return 'All Synced Dates';
    if (dateFilter.preset === '24h') return resolveSales24hWindowLabel(formattedSales, dateBounds);
    if (dateBounds.start && dateBounds.end) return `${dateBounds.start} to ${dateBounds.end}`;
    return dateFilter.preset.toUpperCase();
  }, [dateFilter.preset, dateBounds, formattedSales]);

  const syncedTimeLabel = snapshot?.syncedAtIso
    ? `Synced ${new Date(snapshot.syncedAtIso).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
      })}`
    : null;

  return (
    <div className="min-h-screen bg-slate-200/75 flex flex-col text-slate-900">
      {/* Sticky Top Header + Navigation Tabs */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 shadow-2xs">
        {/* Top Utility Row */}
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              Sales for Microbiz
            </span>
            {(activePrefs.driveFolderName || syncedTimeLabel) && (
              <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 min-w-0">
                <span className="text-slate-300">|</span>
                {activePrefs.driveFolderName && (
                  <span className="truncate max-w-[240px]" title={activePrefs.driveFolderId || activePrefs.driveFolderName}>
                    {activePrefs.driveFolderName}
                  </span>
                )}
                {activePrefs.driveFolderName && syncedTimeLabel && (
                  <span className="text-slate-300">·</span>
                )}
                {syncedTimeLabel && (
                  <span className="whitespace-nowrap text-slate-400">{syncedTimeLabel}</span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {!desktopMode && (
              <PWAInstallButton
                variant="header"
                onInstalled={() => showToast('Sales for Microbiz installed on this device.')}
              />
            )}

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => {
                if (canAutoSyncFolder) {
                  void syncFromLocalFolder('drive_manual');
                } else {
                  openSettingsTab('local-sync');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>
                {isSyncing ? 'Syncing...' : canAutoSyncFolder ? 'Sync Now' : 'Load DBF Files'}
              </span>
            </button>
          </div>
        </div>

        {/* Horizontal Primary Tab Bar */}
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6">
          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-1 overflow-x-auto -mb-px"
          >
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-blue-700 text-blue-800 font-semibold bg-blue-50/40'
                      : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300 hover:bg-slate-50/70'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Inline Sync Error Banner */}
        {syncBannerError && (
          <div className="max-w-[1600px] w-full mx-auto px-4 sm:px-6 mt-4">
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
              <div className="flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{syncBannerError}</span>
              </div>
              <button
                type="button"
                onClick={() => setSyncBannerError(null)}
                className="p-1 text-red-600 hover:text-red-900"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {activeTab === 'stock' && (
            <StockLevelsView
              items={activeStockItems}
              allEnrichedItems={enrichedItems}
              archivedCount={activePrefs.archivedSkus.length}
              allProducts={effectiveProducts}
              syncedProducts={products}
              vendorTypes={activePrefs.vendorTypes}
              vendorNames={activePrefs.vendorNames}
              productOverrides={activePrefs.productOverrides}
              productPhotos={productPhotos}
              skuLinks={activePrefs.skuLinks}
              liquorTypes={activePrefs.liquorTypes}
              pendingEditSkuKey={pendingEditSkuKey}
              onClearPendingEditSku={() => setPendingEditSkuKey(null)}
              onSelectProductSku={handleSelectProductSku}
              onSaveProductOverride={handleSaveProductOverride}
              onSaveProductPhoto={handleSaveProductPhoto}
              onResetProductOverride={handleResetProductOverride}
              onArchiveProduct={handleArchiveProduct}
              onArchiveProducts={handleArchiveProducts}
              onDeleteProduct={handleDeleteProduct}
              onDeleteProducts={handleDeleteProducts}
              onLinkSku={handleLinkSku}
              onUnlinkSku={handleUnlinkSku}
              onGoToSync={() => openSettingsTab('local-sync')}
              onGoToSettings={() => openSettingsTab('archived')}
              isLoading={isLoadingData}
            />
          )}

          {activeTab === 'ordering' && (
            <OrderingSuggestionsView
              items={enrichedItems}
              periodDays={dateBounds.spanDays}
              periodLabel={periodLabel}
              vendorTypes={activePrefs.vendorTypes}
              vendorNames={activePrefs.vendorNames}
              liquorTypes={activePrefs.liquorTypes}
              onSaveProductOverride={handleSaveProductOverride}
              onSelectProductSku={handleSelectProductSku}
              onGoToSync={() => openSettingsTab('local-sync')}
              onNotify={showToast}
            />
          )}

          {activeTab === 'sales' && (
            <SalesReportsView
              allPeriodSales={filteredSales}
              allPeriodEnrichedItems={enrichedItems}
              filteredSales={shiftFilteredSales}
              enrichedItems={salesEnrichedItems}
              allSales={formattedSales}
              allMovements={formattedMovements}
              allProducts={effectiveProducts}
              eodRecords={eodRecords}
              skuLinks={activePrefs.skuLinks}
              promotions={activePrefs.promotions}
              dateRangeStart={dateFilter.preset === 'all' ? '' : (dateBounds.start ?? '')}
              dateRangeEnd={dateFilter.preset === 'all' ? '' : (dateBounds.end ?? '')}
              shiftFilter={salesShiftFilter}
              onChangeShiftFilter={setSalesShiftFilter}
              vendorNames={activePrefs.vendorNames}
              vendorTypes={activePrefs.vendorTypes}
              dateFilter={dateFilter}
              onChangeDateFilter={setDateFilter}
              periodLabel={periodLabel}
              onSavePromotion={handleSavePromotion}
              onDeletePromotion={handleDeletePromotion}
              onSelectProductSku={handleSelectProductSku}
              onGoToSync={() => openSettingsTab('local-sync')}
              onNotify={showToast}
            />
          )}

          {activeTab === 'pricing' && (
            <PriceStrategiesView
              strategies={activePrefs.priceStrategies ?? []}
              items={enrichedItems}
              allSales={formattedSales}
              skuLinks={activePrefs.skuLinks}
              liquorTypes={activePrefs.liquorTypes}
              onSaveStrategy={handleSavePriceStrategy}
              onDeleteStrategy={handleDeletePriceStrategy}
              onSelectProductSku={handleSelectProductSku}
              onGoToSync={() => openSettingsTab('local-sync')}
              onNotify={showToast}
            />
          )}

          {activeTab === 'abc' && (
            <AbcAnalysisView
              items={enrichedItems}
              classAMaxPct={activePrefs.classAMaxPct}
              classBMaxPct={activePrefs.classBMaxPct}
              liquorTypes={activePrefs.liquorTypes}
              periodDays={dateBounds.spanDays}
              periodLabel={periodLabel}
              onSaveCutoffs={handleSaveAbcCutoffs}
              onSelectProductSku={handleSelectProductSku}
              onGoToSync={() => openSettingsTab('local-sync')}
              onNotify={showToast}
            />
          )}

          {activeTab === 'transfers' && (
            <TransfersVendorsView
              products={effectiveProducts}
              movements={filteredMovements}
              vendorTypes={activePrefs.vendorTypes}
              vendorNames={activePrefs.vendorNames}
              periodLabel={periodLabel}
              onChangeVendorType={handleChangeVendorType}
              onChangeVendorName={handleChangeVendorName}
              onAddVendor={handleAddVendor}
              onSelectProductSku={handleSelectProductSku}
              onGoToSync={() => openSettingsTab('local-sync')}
              onNotify={showToast}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              activeSubTab={settingsSubTab}
              onChangeSubTab={setSettingsSubTab}
              isDesktopApp={desktopMode}
              canSyncLinkedFolder={canAutoSyncFolder}
              folderDbfFiles={folderDbfPreview}
              snapshot={snapshot}
              syncLogs={syncLogs}
              isSyncing={isSyncing}
              syncProgressMsg={syncProgressMsg}
              onChooseLocalFolder={handleChooseLocalFolder}
              onSyncNow={() => syncFromLocalFolder('drive_manual')}
              onFullResync={() => syncFromLocalFolder('drive_manual', undefined, false, true)}
              onUploadLocalDbfs={handleUploadLocalDbfs}
              onRemapColumns={handleRemapColumns}
              preferences={activePrefs}
              items={enrichedItems}
              allProducts={products}
              onAddLiquorType={handleAddLiquorType}
              onRenameLiquorType={handleRenameLiquorType}
              onDeleteLiquorType={handleDeleteLiquorType}
              onRestoreDefaultLiquorTypes={handleRestoreDefaultLiquorTypes}
              onUnarchiveProduct={handleUnarchiveProduct}
              onUnarchiveAllProducts={handleUnarchiveAllProducts}
              onRestoreDeletedSku={handleRestoreDeletedSku}
              onRestoreAllDeletedSkus={handleRestoreAllDeletedSkus}
              onSaveWorkspaceSettings={handleSaveSettings}
            />
          )}
        </main>
      </div>

      {/* Global Product Information Card (opened by clicking any item name in any report or stock view) */}
      {inspectedProduct && (
        <ProductDetailDrawer
          item={inspectedProduct}
          movements={filteredMovements}
          allMovements={movements}
          allSales={sales}
          costHistory={costHistory}
          vendorTypes={activePrefs.vendorTypes}
          vendorNames={activePrefs.vendorNames}
          productPhotos={productPhotos}
          onClose={() => setInspectedSkuKey(null)}
          onEdit={handleEditFromProductCard}
          onSaveProductOverride={handleSaveProductOverride}
          onArchiveProduct={handleArchiveProduct}
          onUnarchiveProduct={handleUnarchiveProduct}
          onUnlinkSku={handleUnlinkSku}
          onChangeVendorType={handleChangeVendorType}
          onChangeVendorName={handleChangeVendorName}
        />
      )}

      {/* Non-blocking Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-[70] bg-slate-900 text-white text-xs font-medium px-4 py-3 rounded-lg shadow-lg flex items-center gap-3 max-w-md"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-white"
            aria-label="Close notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
      <OfflineIndicator />
    </ErrorBoundary>
  );
}
