import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  RefreshCw,
  Save,
  Search,
  Upload,
} from 'lucide-react';
import { listDbfFilesInFolder, listDriveFolders } from '../lib/googleDrive';
import {
  DBF_MAPPING_NONE,
  type DriveItem,
  type InventorySnapshotMeta,
  type InvoiceFieldMapping,
  type PoHiFieldMapping,
  type ProductFieldMapping,
  type SyncLogEntry,
  type UserPreferences,
} from '../types/inventory';

interface DriveSyncViewProps {
  accessToken: string | null;
  preferences: UserPreferences;
  snapshot: InventorySnapshotMeta | null;
  syncLogs: SyncLogEntry[];
  isSyncing: boolean;
  syncProgressMsg: string | null;
  onReconnectDrive: () => void;
  onSelectDriveFolder: (folderId: string, folderName: string) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onUploadLocalDbfs: (files: FileList) => Promise<void>;
  onSaveSettings: (updates: Partial<UserPreferences>) => Promise<void>;
  onRemapColumns: (
    productMapping: ProductFieldMapping,
    invoiceMapping: InvoiceFieldMapping,
    poHiMapping: PoHiFieldMapping
  ) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DriveSyncView({
  accessToken,
  preferences,
  snapshot,
  syncLogs,
  isSyncing,
  syncProgressMsg,
  onReconnectDrive,
  onSelectDriveFolder,
  onSyncNow,
  onUploadLocalDbfs,
  onSaveSettings,
  onRemapColumns,
}: DriveSyncViewProps) {
  const [folders, setFolders] = useState<DriveItem[]>([]);
  const [folderSearch, setFolderSearch] = useState('');
  const [folderTrail, setFolderTrail] = useState<{ id: string; name: string }[]>([]);
  const [previewFiles, setPreviewFiles] = useState<DriveItem[]>([]);
  const [previewFolder, setPreviewFolder] = useState<DriveItem | null>(null);
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [showBrowser, setShowBrowser] = useState(!preferences.driveFolderId);

  // Sync schedule & threshold settings
  const [autoSyncMinutes, setAutoSyncMinutes] = useState(preferences.autoSyncMinutes);
  const [lowStockThreshold, setLowStockThreshold] = useState(preferences.lowStockThreshold);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Field mapper tab & draft state
  const [mapperTab, setMapperTab] = useState<'product' | 'invoice' | 'po_hi'>('product');
  const [prodMap, setProdMap] = useState<ProductFieldMapping>(preferences.productMapping);
  const [invMap, setInvMap] = useState<InvoiceFieldMapping>(preferences.invoiceMapping);
  const [poMap, setPoMap] = useState<PoHiFieldMapping>(preferences.poHiMapping);
  const [isSavingMap, setIsSavingMap] = useState(false);

  useEffect(() => {
    setAutoSyncMinutes(preferences.autoSyncMinutes);
    setLowStockThreshold(preferences.lowStockThreshold);
    setProdMap(preferences.productMapping);
    setInvMap(preferences.invoiceMapping);
    setPoMap(preferences.poHiMapping);
  }, [preferences]);

  const fetchFolders = async (queryText = '', parentId?: string) => {
    if (!accessToken) return;
    setIsLoadingFolders(true);
    setDriveError(null);
    try {
      const results = await listDriveFolders(accessToken, queryText, parentId);
      setFolders(results);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to load Google Drive folders.');
    } finally {
      setIsLoadingFolders(false);
    }
  };

  useEffect(() => {
    if (showBrowser && accessToken) {
      const currentParent = folderTrail.length > 0 ? folderTrail[folderTrail.length - 1].id : undefined;
      void fetchFolders(folderSearch, currentParent);
    }
  }, [showBrowser, accessToken, folderTrail]);

  const handleInspectFolder = async (folder: DriveItem) => {
    if (!accessToken) return;
    setPreviewFolder(folder);
    setPreviewFiles([]);
    try {
      const dbfs = await listDbfFilesInFolder(accessToken, folder.id);
      setPreviewFiles(dbfs);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Could not inspect folder contents.');
    }
  };

  const handleDrillIntoFolder = (folder: DriveItem) => {
    setFolderSearch('');
    setFolderTrail((prev) => [...prev, { id: folder.id, name: folder.name }]);
    void handleInspectFolder(folder);
  };

  const handleConfirmFolder = async (folder: DriveItem) => {
    await onSelectDriveFolder(folder.id, folder.name);
    setShowBrowser(false);
  };

  const handleSavePrefs = async () => {
    setIsSavingSettings(true);
    try {
      await onSaveSettings({
        autoSyncMinutes,
        lowStockThreshold,
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleSaveMappings = async () => {
    setIsSavingMap(true);
    try {
      await onRemapColumns(prodMap, invMap, poMap);
    } finally {
      setIsSavingMap(false);
    }
  };

  const detectedColumns =
    mapperTab === 'product'
      ? snapshot?.productFileMeta.columns ?? []
      : mapperTab === 'invoice'
        ? snapshot?.invoiceFileMeta.columns ?? []
        : snapshot?.poHiFileMeta.columns ?? [];

  return (
    <div className="space-y-6">
      {/* Connected Google Drive Folder Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-slate-500">Linked Microbiz Google Drive Folder</p>
            <h2 className="text-lg font-bold text-slate-900 mt-1 flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-blue-700 shrink-0" />
              {preferences.driveFolderName || 'No folder selected yet'}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {snapshot?.syncedAtIso
                ? `Last synced ${new Date(snapshot.syncedAtIso).toLocaleString('en-US')} · ${snapshot.totalSkus.toLocaleString()} SKUs`
                : 'Select a Google Drive folder containing product.dbf, invoice.dbf, and po_hi.dbf'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {!accessToken ? (
              <>
                <button
                  type="button"
                  onClick={onReconnectDrive}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                >
                  {preferences.driveFolderId ? 'Reconnect & Browse Folders' : 'Reconnect Google Drive'}
                </button>
                {preferences.driveFolderId && (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={onSyncNow}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    {isSyncing ? 'Syncing...' : 'Sync from Drive Now'}
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setShowBrowser((prev) => !prev)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                >
                  {showBrowser ? 'Hide Folder Browser' : 'Choose Drive Folder'}
                </button>
                <button
                  type="button"
                  disabled={!preferences.driveFolderId || isSyncing}
                  onClick={onSyncNow}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  {isSyncing ? 'Syncing...' : 'Sync from Drive Now'}
                </button>
              </>
            )}
          </div>
        </div>

        {syncProgressMsg && (
          <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
            {syncProgressMsg}
          </div>
        )}

        {/* Drive Folder Browser */}
        {showBrowser && accessToken && (
          <div className="mt-6 pt-6 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={folderSearch}
                    onChange={(e) => setFolderSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setFolderTrail([]);
                        void fetchFolders(folderSearch);
                      }
                    }}
                    placeholder="Search your Google Drive folders by name..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFolderTrail([]);
                    void fetchFolders(folderSearch);
                  }}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                >
                  Search
                </button>
              </div>

              {/* Folder Breadcrumb */}
              <div className="flex items-center gap-1.5 text-xs text-slate-600 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setFolderTrail([]);
                    setFolderSearch('');
                  }}
                  className="hover:text-blue-700 font-medium"
                >
                  All Drive Folders
                </button>
                {folderTrail.map((crumb, idx) => (
                  <span key={crumb.id} className="inline-flex items-center gap-1.5">
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    <button
                      type="button"
                      onClick={() => setFolderTrail(folderTrail.slice(0, idx + 1))}
                      className="hover:text-blue-700 font-medium"
                    >
                      {crumb.name}
                    </button>
                  </span>
                ))}
              </div>

              {driveError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{driveError}</span>
                </div>
              )}

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {isLoadingFolders ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Loading Google Drive folders...
                  </div>
                ) : folders.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No folders found here. Try searching by folder name.
                  </div>
                ) : (
                  folders.map((folder) => {
                    const isSelected = previewFolder?.id === folder.id;
                    return (
                      <div
                        key={folder.id}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs transition-colors ${
                          isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void handleInspectFolder(folder)}
                          onDoubleClick={() => handleDrillIntoFolder(folder)}
                          className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                        >
                          <Folder className="w-4 h-4 text-blue-700 shrink-0" />
                          <span className="font-medium text-slate-900 truncate">
                            {folder.name}
                          </span>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDrillIntoFolder(folder)}
                            className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleConfirmFolder(folder)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
                          >
                            Select
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Folder Preview Panel */}
            <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-800">
                  {previewFolder ? `DBF Files in "${previewFolder.name}"` : 'Folder Contents Preview'}
                </p>
                {!previewFolder ? (
                  <p className="text-xs text-slate-500 mt-2">
                    Click any folder on the left to check whether{' '}
                    <span className="font-mono">product.dbf</span>,{' '}
                    <span className="font-mono">invoice.dbf</span>, and{' '}
                    <span className="font-mono">po_hi.dbf</span> are present.
                  </p>
                ) : previewFiles.length === 0 ? (
                  <p className="text-xs text-slate-500 mt-2">
                    No .dbf files found directly inside this folder. Try clicking Open to check
                    subfolders.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {previewFiles.map((f) => (
                      <li
                        key={f.id}
                        className="flex items-center justify-between text-xs bg-white border border-slate-200 rounded px-3 py-2"
                      >
                        <span className="font-mono font-medium text-slate-800 truncate">
                          {f.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0 ml-2">
                          {formatBytes(Number(f.size ?? 0))}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {previewFolder && (
                <button
                  type="button"
                  onClick={() => void handleConfirmFolder(previewFolder)}
                  className="mt-4 w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  <Check className="w-3.5 h-3.5" />
                  Use &amp; Sync &ldquo;{previewFolder.name}&rdquo;
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Synced DBF File Status Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            title: 'product.dbf',
            role: 'Products, Stock Levels & Costs',
            meta: snapshot?.productFileMeta,
          },
          {
            title: 'invoice.dbf',
            role: 'Sales History & Revenue',
            meta: snapshot?.invoiceFileMeta,
          },
          {
            title: 'po_hi.dbf',
            role: 'Receipts (+), Bar/Rest. Transfers (-) & Losses',
            meta: snapshot?.poHiFileMeta,
          },
        ].map(({ title, role, meta }) => (
          <div key={title} className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-mono text-sm font-semibold text-slate-900">{title}</h3>
              <span
                className={`text-xs font-medium ${
                  meta && meta.rowCount > 0 ? 'text-emerald-700' : 'text-slate-400'
                }`}
              >
                {meta && meta.rowCount > 0 ? 'Synced' : 'Not loaded'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">{role}</p>
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-1 text-xs text-slate-600 font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Rows parsed</span>
                <span>{meta ? meta.rowCount.toLocaleString() : '0'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Columns detected</span>
                <span>{meta ? meta.columns.length : '0'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">File size</span>
                <span>{meta ? formatBytes(meta.size) : '—'}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Schedule, Low-Stock Threshold & Local DBF Upload */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Sync Cadence &amp; Stock Alerts
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatically checks Drive for updated DBF files while the workspace is open.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="auto-sync-select"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Auto-Sync Interval
              </label>
              <select
                id="auto-sync-select"
                value={autoSyncMinutes}
                onChange={(e) => setAutoSyncMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value={0}>Manual only</option>
                <option value={5}>Every 5 minutes</option>
                <option value={15}>Every 15 minutes</option>
                <option value={30}>Every 30 minutes</option>
                <option value={60}>Every 60 minutes</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="low-stock-input"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Default Low-Stock Threshold
              </label>
              <input
                id="low-stock-input"
                type="number"
                min={0}
                max={100000}
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(Math.max(0, Number(e.target.value)))}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-800 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={isSavingSettings}
            onClick={handleSavePrefs}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {isSavingSettings ? 'Saving...' : 'Save Sync Preferences'}
          </button>
        </div>

        {/* Optional local .dbf upload */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Manual Local DBF Import
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Need to inspect a local backup outside Drive? Select one or more{' '}
              <span className="font-mono">.dbf</span> files (
              <span className="font-mono">product.dbf</span>,{' '}
              <span className="font-mono">invoice.dbf</span>,{' '}
              <span className="font-mono">po_hi.dbf</span>) to parse them locally and cache them in
              this browser.
            </p>
          </div>

          <label className="mt-4 flex items-center justify-center gap-2 border border-dashed border-slate-300 hover:border-blue-600 bg-slate-50 hover:bg-blue-50/40 rounded-lg py-5 px-4 cursor-pointer transition-colors text-xs font-medium text-slate-700">
            <Upload className="w-4 h-4 text-blue-700" />
            <span>Select local .dbf files to parse &amp; sync</span>
            <input
              type="file"
              accept=".dbf,.DBF"
              multiple
              disabled={isSyncing}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void onUploadLocalDbfs(e.target.files);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Interactive DBF Column Mapper */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">DBF Column Field Mapping</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Microbiz columns are auto-detected on sync. Override any field mapping here if your
              DBF schema uses custom column names.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            {(
              [
                ['product', 'product.dbf'],
                ['invoice', 'invoice.dbf'],
                ['po_hi', 'po_hi.dbf'],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => setMapperTab(tab)}
                className={`px-3 py-1 text-xs font-mono font-medium rounded-md transition-colors ${
                  mapperTab === tab
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {mapperTab === 'product' &&
            (
              [
                ['sku', 'SKU / Item ID'],
                ['name', 'Description / Name'],
                ['liquorType', 'Liquor Type (optional)'],
                ['category', 'Category / Dept'],
                ['vendorId', 'Vendor ID (po_hi match)'],
                ['vendor', 'Vendor Name'],
                ['onHand', 'On-Hand Quantity'],
                ['unitCost', 'Unit Cost'],
                ['retailPrice', 'Daytime Price'],
                ['nightPrice', 'Nighttime Price (default)'],
                ['reorderPoint', 'Reorder / Par Level'],
                ['caseSize', 'Case Size (optional)'],
                ['upc', 'UPC / Barcode'],
              ] as const
            ).map(([fieldKey, label]) => {
              const supportsNone =
                fieldKey === 'liquorType' ||
                fieldKey === 'retailPrice' ||
                fieldKey === 'nightPrice' ||
                fieldKey === 'caseSize';
              return (
                <div key={fieldKey}>
                  <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
                  {detectedColumns.length > 0 ? (
                    <select
                      value={prodMap[fieldKey]}
                      onChange={(e) => setProdMap({ ...prodMap, [fieldKey]: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800"
                    >
                      <option value="">Auto-detect</option>
                      {supportsNone && <option value={DBF_MAPPING_NONE}>None</option>}
                      {detectedColumns.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  ) : supportsNone ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={prodMap[fieldKey] === DBF_MAPPING_NONE ? '' : prodMap[fieldKey]}
                        disabled={prodMap[fieldKey] === DBF_MAPPING_NONE}
                        onChange={(e) => setProdMap({ ...prodMap, [fieldKey]: e.target.value })}
                        placeholder={
                          prodMap[fieldKey] === DBF_MAPPING_NONE ? 'None (disabled)' : 'Auto-detect'
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800 disabled:bg-slate-50 disabled:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setProdMap({
                            ...prodMap,
                            [fieldKey]:
                              prodMap[fieldKey] === DBF_MAPPING_NONE ? '' : DBF_MAPPING_NONE,
                          })
                        }
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors ${
                          prodMap[fieldKey] === DBF_MAPPING_NONE
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        None
                      </button>
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={prodMap[fieldKey]}
                      onChange={(e) => setProdMap({ ...prodMap, [fieldKey]: e.target.value })}
                      placeholder="Auto-detect"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800"
                    />
                  )}
                </div>
              );
            })}

          {mapperTab === 'invoice' &&
            (
              [
                ['invoiceNo', 'Invoice Number'],
                ['date', 'Sale Date'],
                ['time', 'Sale Time (optional, for 24H filter)'],
                ['custNum', 'Customer # (6 = Day, others = Night)'],
                ['sku', 'SKU / Item ID'],
                ['name', 'Item Description'],
                ['qty', 'Quantity Sold'],
                ['unitPrice', 'Unit Price'],
                ['revenue', 'Extended Revenue / Total'],
                ['unitCost', 'Unit Cost (optional)'],
                ['clerk', 'Clerk / Register'],
              ] as const
            ).map(([fieldKey, label]) => {
              const supportsNone =
                fieldKey === 'unitPrice' || fieldKey === 'custNum' || fieldKey === 'time';
              return (
                <div key={fieldKey}>
                  <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
                  {detectedColumns.length > 0 ? (
                    <select
                      value={invMap[fieldKey]}
                      onChange={(e) => setInvMap({ ...invMap, [fieldKey]: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800"
                    >
                      <option value="">Auto-detect</option>
                      {supportsNone && <option value={DBF_MAPPING_NONE}>None</option>}
                      {detectedColumns.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  ) : supportsNone ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={invMap[fieldKey] === DBF_MAPPING_NONE ? '' : invMap[fieldKey]}
                        disabled={invMap[fieldKey] === DBF_MAPPING_NONE}
                        onChange={(e) => setInvMap({ ...invMap, [fieldKey]: e.target.value })}
                        placeholder={
                          invMap[fieldKey] === DBF_MAPPING_NONE ? 'None (disabled)' : 'Auto-detect'
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800 disabled:bg-slate-50 disabled:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setInvMap({
                            ...invMap,
                            [fieldKey]:
                              invMap[fieldKey] === DBF_MAPPING_NONE ? '' : DBF_MAPPING_NONE,
                          })
                        }
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors ${
                          invMap[fieldKey] === DBF_MAPPING_NONE
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        None
                      </button>
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={invMap[fieldKey]}
                      onChange={(e) => setInvMap({ ...invMap, [fieldKey]: e.target.value })}
                      placeholder="Auto-detect"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800"
                    />
                  )}
                </div>
              );
            })}

          {mapperTab === 'po_hi' &&
            (
              [
                ['poNo', 'PO / Reference #'],
                ['date', 'Transaction Date'],
                ['sku', 'SKU / Item ID'],
                ['name', 'Item Description'],
                ['qty', 'Quantity (+ recv / - out)'],
                ['unitCost', 'Unit Cost'],
                ['extCost', 'Extended Cost'],
                ['vendorId', 'Vendor ID (matched)'],
                ['source', 'Vendor Name / Dest'],
                ['note', 'Memo / Note'],
              ] as const
            ).map(([fieldKey, label]) => (
              <div key={fieldKey}>
                <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
                {detectedColumns.length > 0 ? (
                  <select
                    value={poMap[fieldKey]}
                    onChange={(e) => setPoMap({ ...poMap, [fieldKey]: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800"
                  >
                    <option value="">Auto-detect</option>
                    {detectedColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={poMap[fieldKey]}
                    onChange={(e) => setPoMap({ ...poMap, [fieldKey]: e.target.value })}
                    placeholder="Auto-detect"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800"
                  />
                )}
              </div>
            ))}
        </div>

        {mapperTab === 'product' &&
          prodMap.retailPrice &&
          prodMap.retailPrice !== DBF_MAPPING_NONE &&
          prodMap.retailPrice === prodMap.nightPrice && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>
              Daytime Price and Nighttime Price are currently mapped to the same column. Pick two
              different DBF columns (or set one to None) so both prices stay distinct.
            </span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={isSavingMap}
            onClick={handleSaveMappings}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {isSavingMap ? 'Saving Mapping...' : 'Save Column Mappings'}
          </button>
        </div>
      </div>

      {/* Sync Audit History */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <h3 className="text-sm font-semibold text-slate-900">Recent Sync History</h3>
        </div>
        {syncLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No sync runs recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Source</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Products</th>
                  <th className="py-2.5 px-4 text-right">Sales</th>
                  <th className="py-2.5 px-4 text-right">PO / Out</th>
                  <th className="py-2.5 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {syncLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {new Date(log.createdAtIso).toLocaleString('en-US')}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                      {log.folderName || log.trigger}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-semibold capitalize whitespace-nowrap ${
                        log.status === 'success'
                          ? 'text-emerald-700'
                          : log.status === 'partial'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {log.status}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {log.productRows.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {log.invoiceRows.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {log.poHiRows.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 max-w-[280px] truncate">
                      {log.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
