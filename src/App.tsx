import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeftRight,
  BarChart3,
  FolderSync,
  Layers,
  LogOut,
  RefreshCw,
  Settings,
  ShoppingCart,
  TrendingUp,
  X,
} from 'lucide-react';
import { AbcAnalysisView } from './components/AbcAnalysisView';
import { DriveSyncView } from './components/DriveSyncView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OrderingSuggestionsView } from './components/OrderingSuggestionsView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SalesReportsView } from './components/SalesReportsView';
import { SettingsView } from './components/SettingsView';
import { SignedOutLanding } from './components/SignedOutLanding';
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
} from './lib/analytics';
import {
  autoMapInvoiceFields,
  autoMapPoHiFields,
  autoMapProductFields,
  normalizeMovements,
  normalizeProducts,
  normalizeSales,
  parseDbfBuffer,
} from './lib/dbfParser';
import {
  clearCachedAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './lib/firebase';
import {
  downloadDriveFileBuffer,
  DriveAuthExpiredError,
  listDbfFilesInFolder,
  matchScanCountFiles,
} from './lib/googleDrive';
import {
  appendLocalSyncLog,
  buildDefaultPreferences,
  deleteLocalProductPhoto,
  loadLocalDataset,
  loadLocalPreferences,
  loadLocalProductPhotos,
  loadLocalSyncLogs,
  saveLocalDataset,
  saveLocalPreferences,
  saveLocalProductPhoto,
} from './lib/localStore';
import {
  DBF_MAPPING_NONE,
  EMPTY_FILE_META,
  LIQUOR_TYPES,
  type ActiveTab,
  type DateRangeFilter,
  type DbfFileMeta,
  type InventorySnapshotMeta,
  type InvoiceFieldMapping,
  type MovementRecord,
  type ParsedDbfTable,
  type PoHiFieldMapping,
  type ProductFieldMapping,
  type ProductOverride,
  type ProductRecord,
  type SalesRecord,
  type SyncLogEntry,
  type SyncTrigger,
  type UserPreferences,
  type VendorType,
} from './types/inventory';

const NAV_ITEMS: { id: ActiveTab; label: string; icon: typeof Layers }[] = [
  { id: 'stock', label: 'Stock Levels', icon: Layers },
  { id: 'ordering', label: 'Order Suggestions', icon: ShoppingCart },
  { id: 'sales', label: 'Sales Reports', icon: TrendingUp },
  { id: 'abc', label: 'ABC & Turnover', icon: BarChart3 },
  { id: 'transfers', label: 'Receiving & Vendors', icon: ArrowLeftRight },
  { id: 'sync', label: 'Drive Sync', icon: FolderSync },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function WorkspaceApp() {
  // Auth gate state (Google Sign-In for read-only Drive access)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<ActiveTab>('stock');
  const [toast, setToast] = useState<string | null>(null);
  const [driveBannerError, setDriveBannerError] = useState<string | null>(null);

  // Local device-persisted state (localStorage + IndexedDB)
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [snapshot, setSnapshot] = useState<InventorySnapshotMeta | null>(null);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [sales, setSales] = useState<SalesRecord[]>([]);
  const [movements, setMovements] = useState<MovementRecord[]>([]);
  const [productPhotos, setProductPhotos] = useState<Record<string, string>>({});
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(false);

  // Sync status & in-memory raw tables (for instant column remapping)
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgressMsg, setSyncProgressMsg] = useState<string | null>(null);
  const rawTablesRef = useRef<{
    product?: ParsedDbfTable;
    invoice?: ParsedDbfTable;
    poHi?: ParsedDbfTable;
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
    let prevHtmlOverflow = '';
    let prevBodyOverflow = '';
    let prevBodyPaddingRight = '';

    const syncScrollLock = () => {
      const hasModal = document.querySelector('[aria-modal="true"]') !== null;
      if (hasModal && !locked) {
        const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
        prevHtmlOverflow = document.documentElement.style.overflow;
        prevBodyOverflow = document.body.style.overflow;
        prevBodyPaddingRight = document.body.style.paddingRight;
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        if (scrollbarWidth > 0) {
          document.body.style.paddingRight = `${scrollbarWidth}px`;
        }
        locked = true;
      } else if (!hasModal && locked) {
        document.documentElement.style.overflow = prevHtmlOverflow;
        document.body.style.overflow = prevBodyOverflow;
        document.body.style.paddingRight = prevBodyPaddingRight;
        locked = false;
      }
    };

    syncScrollLock();
    const observer = new MutationObserver(syncScrollLock);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal'] });

    return () => {
      observer.disconnect();
      if (locked) {
        document.documentElement.style.overflow = prevHtmlOverflow;
        document.body.style.overflow = prevBodyOverflow;
        document.body.style.paddingRight = prevBodyPaddingRight;
      }
    };
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = initAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsub;
  }, []);

  const describeAuthError = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'Sign-in window was closed before completing. Please try again.';
    }
    if (code === 'auth/popup-blocked') {
      return 'Sign-in pop-up was blocked. Please allow pop-ups and try again.';
    }
    if (code === 'auth/unauthorized-domain') {
      return `This app origin (${window.location.hostname}) is not authorized in Firebase Authentication. Add it under Firebase Console → Authentication → Settings → Authorized domains.`;
    }
    if (code === 'auth/network-request-failed') {
      return 'Network error while contacting Google Sign-In. Check your internet connection and try again.';
    }
    const msg = err instanceof Error ? err.message : '';
    return msg
      ? `Sign-in failed (${code || 'error'}): ${msg}`
      : 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.';
  };

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setUser(result.user);
        setToken(result.accessToken);
        setNeedsAuth(false);
        setDriveBannerError(null);
      }
    } catch (err) {
      console.error('Sign in failed:', err);
      setAuthNotice(describeAuthError(err));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleReconnectDrive = async () => {
    try {
      const result = await googleSignIn(user?.email ?? undefined);
      if (result) {
        setToken(result.accessToken);
        setDriveBannerError(null);
        showToast('Google Drive connection refreshed.');
      }
    } catch (err) {
      setDriveBannerError(describeAuthError(err));
    }
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    setToken(null);
    setNeedsAuth(true);
    setPreferences(null);
    setSnapshot(null);
    setProducts([]);
    setSales([]);
    setMovements([]);
    setProductPhotos({});
    setSyncLogs([]);
  };

  // Load saved preferences, logs, and IndexedDB dataset for this device on sign-in
  useEffect(() => {
    if (needsAuth || !user?.uid) return;
    const uid = user.uid;
    let cancelled = false;
    setIsLoadingData(true);

    setPreferences(loadLocalPreferences(uid));
    setSyncLogs(loadLocalSyncLogs(uid));

    Promise.all([loadLocalDataset(uid), loadLocalProductPhotos(uid)])
      .then(([bundle, photos]) => {
        if (cancelled) return;
        setProductPhotos(photos);
        if (bundle) {
          setSnapshot(bundle.snapshot);
          setProducts(bundle.products);
          setSales(bundle.sales);
          setMovements(bundle.movements);
        } else {
          setSnapshot(null);
          setProducts([]);
          setSales([]);
          setMovements([]);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingData(false);
      });

    return () => {
      cancelled = true;
    };
  }, [needsAuth, user?.uid]);

  const activePrefs = useMemo(
    () => preferences ?? buildDefaultPreferences(user?.uid ?? 'local'),
    [preferences, user?.uid]
  );

  const persistPreferences = useCallback(
    async (next: UserPreferences) => {
      if (!user?.uid) return;
      setPreferences(next);
      saveLocalPreferences(user.uid, next);
    },
    [user?.uid]
  );

  // Core parser + normalizer + local IndexedDB saver shared by Drive sync & local DBF import
  const processAndPersistTables = useCallback(
    async (params: {
      trigger: SyncTrigger;
      folderId: string;
      folderName: string;
      productBuf?: { buffer: ArrayBuffer; name: string; modifiedTime: string };
      invoiceBuf?: { buffer: ArrayBuffer; name: string; modifiedTime: string };
      poHiBuf?: { buffer: ArrayBuffer; name: string; modifiedTime: string };
      prefsSnapshot: UserPreferences;
    }) => {
      if (!user?.uid) return;
      const startTime = performance.now();
      const uid = user.uid;

      let nextProducts = products;
      let nextSales = sales;
      let nextMovements = movements;

      let prodMeta: DbfFileMeta = snapshot?.productFileMeta ?? EMPTY_FILE_META;
      let invMeta: DbfFileMeta = snapshot?.invoiceFileMeta ?? EMPTY_FILE_META;
      let poMeta: DbfFileMeta = snapshot?.poHiFileMeta ?? EMPTY_FILE_META;

      let updatedProdMap = params.prefsSnapshot.productMapping;
      let updatedInvMap = params.prefsSnapshot.invoiceMapping;
      let updatedPoMap = params.prefsSnapshot.poHiMapping;

      if (params.productBuf) {
        setSyncProgressMsg(`Parsing ${params.productBuf.name}...`);
        const table = parseDbfBuffer(params.productBuf.buffer, params.productBuf.name);
        rawTablesRef.current.product = table;
        updatedProdMap = autoMapProductFields(table.columns, updatedProdMap);
        nextProducts = normalizeProducts(table, updatedProdMap);
        prodMeta = {
          name: params.productBuf.name,
          modifiedTime: params.productBuf.modifiedTime,
          size: params.productBuf.buffer.byteLength,
          rowCount: nextProducts.length,
          columns: table.columns,
        };
      }

      const productLookup = new Map<string, ProductRecord>();
      for (const p of nextProducts) {
        productLookup.set(p.sku.toUpperCase(), p);
      }

      if (params.invoiceBuf) {
        setSyncProgressMsg(`Parsing ${params.invoiceBuf.name}...`);
        const table = parseDbfBuffer(params.invoiceBuf.buffer, params.invoiceBuf.name);
        rawTablesRef.current.invoice = table;
        updatedInvMap = autoMapInvoiceFields(table.columns, updatedInvMap);
        nextSales = normalizeSales(table, updatedInvMap, productLookup);
        invMeta = {
          name: params.invoiceBuf.name,
          modifiedTime: params.invoiceBuf.modifiedTime,
          size: params.invoiceBuf.buffer.byteLength,
          rowCount: nextSales.length,
          columns: table.columns,
        };
      }

      if (params.poHiBuf) {
        setSyncProgressMsg(`Parsing ${params.poHiBuf.name}...`);
        const table = parseDbfBuffer(params.poHiBuf.buffer, params.poHiBuf.name);
        rawTablesRef.current.poHi = table;
        updatedPoMap = autoMapPoHiFields(table.columns, updatedPoMap);
        nextMovements = normalizeMovements(table, updatedPoMap, productLookup);
        poMeta = {
          name: params.poHiBuf.name,
          modifiedTime: params.poHiBuf.modifiedTime,
          size: params.poHiBuf.buffer.byteLength,
          rowCount: nextMovements.length,
          columns: table.columns,
        };
      }

      setSyncProgressMsg('Saving normalized snapshot to local browser storage...');

      // When fresh product.dbf is synced, let synced on-hand quantities take over
      // while preserving all other user customizations (case size, liquor type, category, etc.)
      let nextProductOverrides = params.prefsSnapshot.productOverrides;
      if (params.productBuf && Object.keys(nextProductOverrides).length > 0) {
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
        products: nextProducts,
        sales: nextSales,
        movements: nextMovements,
      });

      setSnapshot(savedSnapshot);
      setProducts(nextProducts);
      setSales(nextSales);
      setMovements(nextMovements);

      const durationMs = Math.round(performance.now() - startTime);
      const parsedCount = [params.productBuf, params.invoiceBuf, params.poHiBuf].filter(Boolean).length;
      const summaryMsg = `Synced ${parsedCount} DBF file(s): ${nextProducts.length} products, ${nextSales.length} sales lines, ${nextMovements.length} PO/outflow rows.`;

      const logs = appendLocalSyncLog({
        uid,
        trigger: params.trigger,
        status: parsedCount === 3 ? 'success' : 'partial',
        folderName: params.folderName || 'Local Import',
        productRows: nextProducts.length,
        invoiceRows: nextSales.length,
        poHiRows: nextMovements.length,
        durationMs,
        message: summaryMsg,
      });

      setSyncLogs(logs);
      showToast(summaryMsg);
    },
    [user?.uid, products, sales, movements, snapshot, persistPreferences, showToast]
  );

  // Sync from Google Drive folder
  const syncFromDrive = useCallback(
    async (
      trigger: 'drive_manual' | 'drive_auto' = 'drive_manual',
      overrideFolder?: { id: string; name: string },
      onlyIfModified = false
    ) => {
      if (!user?.uid) return;
      const folderId = overrideFolder?.id ?? activePrefs.driveFolderId;
      const folderName = overrideFolder?.name ?? activePrefs.driveFolderName;

      if (!folderId) {
        setActiveTab('sync');
        showToast('Select a Google Drive folder first.');
        return;
      }

      let activeToken = token;
      if (!activeToken) {
        if (trigger === 'drive_auto') {
          return;
        }
        try {
          setSyncProgressMsg('Refreshing Google Drive access...');
          const authResult = await googleSignIn(user.email ?? undefined);
          if (!authResult?.accessToken) {
            return;
          }
          activeToken = authResult.accessToken;
          setToken(activeToken);
          setDriveBannerError(null);
        } catch {
          setSyncProgressMsg(null);
          setDriveBannerError('Google Drive sign-in was cancelled or blocked. Please allow pop-ups and try again.');
          return;
        }
      }

      setIsSyncing(true);
      setDriveBannerError(null);
      setSyncProgressMsg(`Scanning "${folderName}" in Google Drive...`);

      try {
        const dbfFiles = await listDbfFilesInFolder(activeToken, folderId);
        const { productFile, invoiceFile, poHiFile } = matchScanCountFiles(dbfFiles);

        if (!productFile && !invoiceFile && !poHiFile) {
          throw new Error(
            `No product.dbf, invoice.dbf, or po_hi.dbf files were found inside "${folderName}".`
          );
        }

        if (onlyIfModified && snapshot) {
          const sameFile = (file: { modifiedTime?: string; size?: string } | null, meta: DbfFileMeta) =>
            !file ||
            (file.modifiedTime === meta.modifiedTime &&
              (file.size === undefined || Number(file.size) === meta.size));
          const prodSame = sameFile(productFile, snapshot.productFileMeta);
          const invSame = sameFile(invoiceFile, snapshot.invoiceFileMeta);
          const poSame = sameFile(poHiFile, snapshot.poHiFileMeta);
          if (prodSame && invSame && poSame) {
            return;
          }
        }

        setSyncProgressMsg('Downloading DBF files from Google Drive...');
        const [productBuf, invoiceBuf, poHiBuf] = await Promise.all([
          productFile
            ? downloadDriveFileBuffer(activeToken, productFile.id).then((buffer) => ({
                buffer,
                name: productFile.name,
                modifiedTime: productFile.modifiedTime ?? '',
              }))
            : Promise.resolve(undefined),
          invoiceFile
            ? downloadDriveFileBuffer(activeToken, invoiceFile.id).then((buffer) => ({
                buffer,
                name: invoiceFile.name,
                modifiedTime: invoiceFile.modifiedTime ?? '',
              }))
            : Promise.resolve(undefined),
          poHiFile
            ? downloadDriveFileBuffer(activeToken, poHiFile.id).then((buffer) => ({
                buffer,
                name: poHiFile.name,
                modifiedTime: poHiFile.modifiedTime ?? '',
              }))
            : Promise.resolve(undefined),
        ]);

        await processAndPersistTables({
          trigger,
          folderId,
          folderName,
          productBuf,
          invoiceBuf,
          poHiBuf,
          prefsSnapshot: {
            ...activePrefs,
            driveFolderId: folderId,
            driveFolderName: folderName,
          },
        });
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          clearCachedAccessToken();
          setToken(null);
          setDriveBannerError(err.message);
        } else {
          const msg = err instanceof Error ? err.message : 'Drive sync failed.';
          setDriveBannerError(msg);
          const logs = appendLocalSyncLog({
            uid: user.uid,
            trigger,
            status: 'error',
            folderName: folderName || 'Google Drive',
            productRows: 0,
            invoiceRows: 0,
            poHiRows: 0,
            durationMs: 0,
            message: msg,
          });
          setSyncLogs(logs);
        }
      } finally {
        setIsSyncing(false);
        setSyncProgressMsg(null);
      }
    },
    [user?.uid, activePrefs, token, snapshot, processAndPersistTables, showToast]
  );

  // Automatic scheduled Google Drive polling while tab is open
  useEffect(() => {
    if (needsAuth || !token || !activePrefs.driveFolderId || activePrefs.autoSyncMinutes <= 0) {
      return;
    }
    const intervalMs = Math.max(1, activePrefs.autoSyncMinutes) * 60 * 1000;
    const id = window.setInterval(() => {
      if (!isSyncing) {
        void syncFromDrive('drive_auto', undefined, true);
      }
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [needsAuth, token, activePrefs.driveFolderId, activePrefs.autoSyncMinutes, isSyncing, syncFromDrive]);

  const handleUploadLocalDbfs = async (fileList: FileList) => {
    setIsSyncing(true);
    setDriveBannerError(null);
    try {
      const files = Array.from(fileList);
      const findMatch = (target: string, fallback: string) =>
        files.find((f) => f.name.toLowerCase() === target) ??
        files.find((f) => f.name.toLowerCase().includes(fallback));

      const pFile = findMatch('product.dbf', 'product');
      const iFile = findMatch('invoice.dbf', 'invoice');
      const mFile = findMatch('po_hi.dbf', 'po_hi') ?? findMatch('pohi.dbf', 'pohi');

      if (!pFile && !iFile && !mFile) {
        throw new Error('Please choose product.dbf, invoice.dbf, or po_hi.dbf files.');
      }

      const [productBuf, invoiceBuf, poHiBuf] = await Promise.all([
        pFile
          ? pFile.arrayBuffer().then((buffer) => ({
              buffer,
              name: pFile.name,
              modifiedTime: new Date(pFile.lastModified).toISOString(),
            }))
          : Promise.resolve(undefined),
        iFile
          ? iFile.arrayBuffer().then((buffer) => ({
              buffer,
              name: iFile.name,
              modifiedTime: new Date(iFile.lastModified).toISOString(),
            }))
          : Promise.resolve(undefined),
        mFile
          ? mFile.arrayBuffer().then((buffer) => ({
              buffer,
              name: mFile.name,
              modifiedTime: new Date(mFile.lastModified).toISOString(),
            }))
          : Promise.resolve(undefined),
      ]);

      await processAndPersistTables({
        trigger: 'local_upload',
        folderId: activePrefs.driveFolderId,
        folderName: activePrefs.driveFolderName || 'Local Upload',
        productBuf,
        invoiceBuf,
        poHiBuf,
        prefsSnapshot: activePrefs,
      });
    } catch (err) {
      setDriveBannerError(err instanceof Error ? err.message : 'Local DBF parse failed.');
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
      showToast(`Saved changes for SKU ${sku}.`);
    },
    [activePrefs, persistPreferences, showToast]
  );

  const handleSaveProductPhoto = useCallback(
    async (sku: string, dataUrl: string | null) => {
      if (!user?.uid) return;
      const skuKey = normalizeSkuKey(sku);
      if (!skuKey) return;

      if (dataUrl) {
        await saveLocalProductPhoto(user.uid, skuKey, dataUrl);
        setProductPhotos((prev) => ({ ...prev, [skuKey]: dataUrl }));
      } else {
        await deleteLocalProductPhoto(user.uid, skuKey);
        setProductPhotos((prev) => {
          if (!(skuKey in prev)) return prev;
          const next = { ...prev };
          delete next[skuKey];
          return next;
        });
      }
    },
    [user?.uid]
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

  const handleRemapColumns = async (
    productMapping: ProductFieldMapping,
    invoiceMapping: InvoiceFieldMapping,
    poHiMapping: PoHiFieldMapping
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

    const nextPrefs: UserPreferences = {
      ...activePrefs,
      productMapping: resolvedProdMap,
      invoiceMapping: resolvedInvMap,
      poHiMapping: resolvedPoMap,
    };
    await persistPreferences(nextPrefs);

    if (user?.uid && (raw.product || raw.invoice || raw.poHi)) {
      const nextProducts = raw.product ? normalizeProducts(raw.product, resolvedProdMap) : products;
      const lookup = new Map<string, ProductRecord>();
      for (const p of nextProducts) lookup.set(p.sku.toUpperCase(), p);
      const nextSales = raw.invoice ? normalizeSales(raw.invoice, resolvedInvMap, lookup) : sales;
      const nextMovements = raw.poHi ? normalizeMovements(raw.poHi, resolvedPoMap, lookup) : movements;

      const updatedSnapshot = await saveLocalDataset({
        uid: user.uid,
        trigger: snapshot?.syncTrigger ?? 'drive_manual',
        folderId: nextPrefs.driveFolderId,
        folderName: nextPrefs.driveFolderName || 'Remapped Dataset',
        productFileMeta: snapshot?.productFileMeta ?? EMPTY_FILE_META,
        invoiceFileMeta: snapshot?.invoiceFileMeta ?? EMPTY_FILE_META,
        poHiFileMeta: snapshot?.poHiFileMeta ?? EMPTY_FILE_META,
        products: nextProducts,
        sales: nextSales,
        movements: nextMovements,
      });
      setSnapshot(updatedSnapshot);
      setProducts(nextProducts);
      setSales(nextSales);
      setMovements(nextMovements);
      showToast('Column mappings saved and records re-normalized.');
    } else if (
      user?.uid &&
      ((productMapping.liquorType === DBF_MAPPING_NONE && products.some((p) => p.liquorType)) ||
        (productMapping.retailPrice === DBF_MAPPING_NONE && products.some((p) => p.retailPrice > 0)) ||
        (productMapping.nightPrice === DBF_MAPPING_NONE && products.some((p) => (p.nightPrice || 0) > 0)) ||
        (invoiceMapping.unitPrice === DBF_MAPPING_NONE && sales.some((s) => s.unitPrice > 0)) ||
        (invoiceMapping.custNum === DBF_MAPPING_NONE && sales.some((s) => Boolean(s.custNum) || s.saleShift === 'day')) ||
        (invoiceMapping.time === DBF_MAPPING_NONE && sales.some((s) => Boolean(s.time))))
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
        uid: user.uid,
        trigger: snapshot?.syncTrigger ?? 'drive_manual',
        folderId: nextPrefs.driveFolderId,
        folderName: nextPrefs.driveFolderName || 'Remapped Dataset',
        productFileMeta: snapshot?.productFileMeta ?? EMPTY_FILE_META,
        invoiceFileMeta: snapshot?.invoiceFileMeta ?? EMPTY_FILE_META,
        poHiFileMeta: snapshot?.poHiFileMeta ?? EMPTY_FILE_META,
        products: nextProducts,
        sales: nextSales,
        movements,
      });
      setSnapshot(updatedSnapshot);
      setProducts(nextProducts);
      setSales(nextSales);
      showToast('Column mappings saved and disabled DBF fields cleared.');
    } else {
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
      }),
    [
      effectiveProducts,
      filteredSales,
      filteredMovements,
      formattedMovements,
      activePrefs,
      dateBounds.spanDays,
    ]
  );

  const shiftFilteredSales = useMemo(() => {
    if (salesShiftFilter === 'all') return filteredSales;
    return filteredSales.filter((s) => getSaleShift(s) === salesShiftFilter);
  }, [filteredSales, salesShiftFilter]);

  const salesEnrichedItems = useMemo(() => {
    if (salesShiftFilter === 'all') return enrichedItems;
    return buildEnrichedInventory({
      products: effectiveProducts,
      sales: shiftFilteredSales,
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
    });
  }, [
    salesShiftFilter,
    enrichedItems,
    effectiveProducts,
    shiftFilteredSales,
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

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-slate-200/75 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-7 h-7 border-2 border-slate-300 border-t-blue-700 rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-slate-500">Checking Google session...</p>
        </div>
      </div>
    );
  }

  if (needsAuth) {
    return (
      <SignedOutLanding
        onSignIn={handleLogin}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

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
                  <span className="truncate max-w-[200px]" title={activePrefs.driveFolderName}>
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
            <PWAInstallButton
              variant="header"
              onInstalled={() => showToast('Sales for Microbiz installed on this device.')}
            />

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => {
                if (!activePrefs.driveFolderId) {
                  setActiveTab('sync');
                } else {
                  void syncFromDrive('drive_manual');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>
                {isSyncing ? 'Syncing...' : activePrefs.driveFolderId ? 'Sync Now' : 'Connect Drive'}
              </span>
            </button>

            <div className="hidden xl:flex flex-col items-end text-[11px] leading-tight pl-2 border-l border-slate-200 max-w-[180px]">
              <span className="font-semibold text-slate-700 truncate max-w-full">
                {user?.displayName || 'Workspace Owner'}
              </span>
              <span className="text-slate-400 truncate max-w-full">{user?.email}</span>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              title={`Sign out (${user?.email || 'Workspace Owner'})`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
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
        {/* Inline Drive Error / Token Expiry Recovery Banner */}
        {driveBannerError && (
          <div className="max-w-[1600px] w-full mx-auto px-4 sm:px-6 mt-4">
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
              <div className="flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{driveBannerError}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!token && (
                  <button
                    type="button"
                    onClick={handleReconnectDrive}
                    className="px-3 py-1.5 font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md whitespace-nowrap"
                  >
                    Reconnect Google Drive
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDriveBannerError(null)}
                  className="p-1 text-red-600 hover:text-red-900"
                  aria-label="Dismiss error"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {activeTab === 'stock' && (
            <StockLevelsView
              items={enrichedItems}
              allProducts={effectiveProducts}
              syncedProducts={products}
              movements={filteredMovements}
              vendorTypes={activePrefs.vendorTypes}
              vendorNames={activePrefs.vendorNames}
              productOverrides={activePrefs.productOverrides}
              productPhotos={productPhotos}
              skuLinks={activePrefs.skuLinks}
              liquorTypes={activePrefs.liquorTypes}
              onSaveProductOverride={handleSaveProductOverride}
              onSaveProductPhoto={handleSaveProductPhoto}
              onResetProductOverride={handleResetProductOverride}
              onDeleteProduct={handleDeleteProduct}
              onDeleteProducts={handleDeleteProducts}
              onLinkSku={handleLinkSku}
              onUnlinkSku={handleUnlinkSku}
              onChangeVendorType={handleChangeVendorType}
              onChangeVendorName={handleChangeVendorName}
              onGoToSync={() => setActiveTab('sync')}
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
              onGoToSync={() => setActiveTab('sync')}
              onNotify={showToast}
            />
          )}

          {activeTab === 'sales' && (
            <SalesReportsView
              allPeriodSales={filteredSales}
              allPeriodEnrichedItems={enrichedItems}
              filteredSales={shiftFilteredSales}
              enrichedItems={salesEnrichedItems}
              shiftFilter={salesShiftFilter}
              onChangeShiftFilter={setSalesShiftFilter}
              vendorNames={activePrefs.vendorNames}
              vendorTypes={activePrefs.vendorTypes}
              dateFilter={dateFilter}
              onChangeDateFilter={setDateFilter}
              periodLabel={periodLabel}
              onGoToSync={() => setActiveTab('sync')}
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
              onGoToSync={() => setActiveTab('sync')}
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
              onGoToSync={() => setActiveTab('sync')}
              onNotify={showToast}
            />
          )}

          {activeTab === 'sync' && (
            <DriveSyncView
              accessToken={token}
              preferences={activePrefs}
              snapshot={snapshot}
              syncLogs={syncLogs}
              isSyncing={isSyncing}
              syncProgressMsg={syncProgressMsg}
              onReconnectDrive={handleReconnectDrive}
              onSelectDriveFolder={async (folderId, folderName) => {
                await persistPreferences({
                  ...activePrefs,
                  driveFolderId: folderId,
                  driveFolderName: folderName,
                });
                await syncFromDrive('drive_manual', { id: folderId, name: folderName });
              }}
              onSyncNow={() => syncFromDrive('drive_manual')}
              onUploadLocalDbfs={handleUploadLocalDbfs}
              onSaveSettings={handleSaveSettings}
              onRemapColumns={handleRemapColumns}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              preferences={activePrefs}
              items={enrichedItems}
              allProducts={products}
              onAddLiquorType={handleAddLiquorType}
              onRenameLiquorType={handleRenameLiquorType}
              onDeleteLiquorType={handleDeleteLiquorType}
              onRestoreDefaultLiquorTypes={handleRestoreDefaultLiquorTypes}
              onRestoreDeletedSku={handleRestoreDeletedSku}
              onRestoreAllDeletedSkus={handleRestoreAllDeletedSkus}
              onSaveWorkspaceSettings={handleSaveSettings}
            />
          )}
        </main>
      </div>

      {/* Non-blocking Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white text-xs font-medium px-4 py-3 rounded-lg shadow-lg flex items-center gap-3 max-w-md"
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
