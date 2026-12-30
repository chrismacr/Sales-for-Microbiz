import { useEffect, useState } from 'react';
import {
  AlertCircle,
  FolderOpen,
  RefreshCw,
  Save,
  Upload,
} from 'lucide-react';
import {
  supportsBrowserFolderPicker,
  type LocalDbfFileInfo,
} from '../lib/localFolderSync';
import {
  DBF_MAPPING_NONE,
  type EodFieldMapping,
  type InventorySnapshotMeta,
  type InvoiceFieldMapping,
  type PoHiFieldMapping,
  type ProductFieldMapping,
  type SyncLogEntry,
  type UserPreferences,
} from '../types/inventory';

interface DriveSyncViewProps {
  isDesktopApp: boolean;
  canSyncLinkedFolder: boolean;
  folderDbfFiles: LocalDbfFileInfo[];
  preferences: UserPreferences;
  snapshot: InventorySnapshotMeta | null;
  syncLogs: SyncLogEntry[];
  isSyncing: boolean;
  syncProgressMsg: string | null;
  onChooseLocalFolder: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onFullResync: () => Promise<void>;
  onUploadLocalDbfs: (files: FileList) => Promise<void>;
  onSaveSettings: (updates: Partial<UserPreferences>) => Promise<void>;
  onRemapColumns: (
    productMapping: ProductFieldMapping,
    invoiceMapping: InvoiceFieldMapping,
    poHiMapping: PoHiFieldMapping,
    eodMapping?: EodFieldMapping
  ) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DriveSyncView({
  isDesktopApp,
  canSyncLinkedFolder,
  folderDbfFiles,
  preferences,
  snapshot,
  syncLogs,
  isSyncing,
  syncProgressMsg,
  onChooseLocalFolder,
  onSyncNow,
  onFullResync,
  onUploadLocalDbfs,
  onSaveSettings,
  onRemapColumns,
}: DriveSyncViewProps) {
  const canPickFolder = isDesktopApp || supportsBrowserFolderPicker();

  // Sync schedule & threshold settings
  const [autoSyncMinutes, setAutoSyncMinutes] = useState(preferences.autoSyncMinutes);
  const [lowStockThreshold, setLowStockThreshold] = useState(preferences.lowStockThreshold);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Field mapper tab & draft state
  const [mapperTab, setMapperTab] = useState<'product' | 'invoice' | 'po_hi' | 'eod'>('product');
  const [prodMap, setProdMap] = useState<ProductFieldMapping>(preferences.productMapping);
  const [invMap, setInvMap] = useState<InvoiceFieldMapping>(preferences.invoiceMapping);
  const [poMap, setPoMap] = useState<PoHiFieldMapping>(preferences.poHiMapping);
  const [eodMap, setEodMap] = useState<EodFieldMapping>(preferences.eodMapping);
  const [isSavingMap, setIsSavingMap] = useState(false);

  useEffect(() => {
    setAutoSyncMinutes(preferences.autoSyncMinutes);
    setLowStockThreshold(preferences.lowStockThreshold);
    setProdMap(preferences.productMapping);
    setInvMap(preferences.invoiceMapping);
    setPoMap(preferences.poHiMapping);
    setEodMap(preferences.eodMapping);
  }, [preferences]);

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
      await onRemapColumns(prodMap, invMap, poMap, eodMap);
    } finally {
      setIsSavingMap(false);
    }
  };

  const detectedColumns =
    mapperTab === 'product'
      ? snapshot?.productFileMeta.columns ?? []
      : mapperTab === 'invoice'
        ? snapshot?.invoiceFileMeta.columns ?? []
        : mapperTab === 'po_hi'
          ? snapshot?.poHiFileMeta.columns ?? []
          : snapshot?.eodFileMeta?.columns ?? [];

  return (
    <div className="space-y-6">
      {/* Linked Local Microbiz Folder Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-500">
              {isDesktopApp ? 'Linked Windows Microbiz Folder' : 'Linked Local Microbiz Folder'}
            </p>
            <h2 className="text-lg font-bold text-slate-900 mt-1 flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-blue-700 shrink-0" />
              <span className="truncate">
                {preferences.driveFolderName || 'No folder selected yet'}
              </span>
            </h2>
            {isDesktopApp && preferences.driveFolderId && (
              <p className="text-xs font-mono text-slate-500 mt-0.5 truncate">
                {preferences.driveFolderId}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-1">
              {snapshot?.syncedAtIso
                ? `Last synced ${new Date(snapshot.syncedAtIso).toLocaleString('en-US')} · ${snapshot.totalSkus.toLocaleString()} SKUs · Sync Now pulls only new sales & POs since last sync`
                : 'Point to your local Microbiz folder (e.g. C:\\Microbiz or a Google Drive for Desktop folder) containing product.dbf, invoice.dbf, and po_hi.dbf.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {canPickFolder && (
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void onChooseLocalFolder()}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-blue-700" />
                {preferences.driveFolderId ? 'Change Folder' : 'Choose Local Folder'}
              </button>
            )}
            {canSyncLinkedFolder && snapshot?.syncedAtIso && (
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void onFullResync()}
                title="Re-read all rows from product.dbf, invoice.dbf, and po_hi.dbf from scratch"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                Full Resync
              </button>
            )}
            <button
              type="button"
              disabled={!canSyncLinkedFolder || isSyncing}
              onClick={() => void onSyncNow()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing...' : 'Sync Folder Now'}
            </button>
          </div>
        </div>

        {syncProgressMsg && (
          <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
            {syncProgressMsg}
          </div>
        )}

        {folderDbfFiles.length > 0 && (
          <div className="mt-5 pt-4 border-t border-slate-200">
            <p className="text-xs font-semibold text-slate-700 mb-2.5">
              DBF Files Detected in Folder ({folderDbfFiles.length})
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {folderDbfFiles.slice(0, 12).map((f) => (
                <div
                  key={`${f.name}-${f.modifiedTime}`}
                  className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded px-3 py-2"
                >
                  <span className="font-mono font-medium text-slate-800 truncate">{f.name}</span>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0 ml-2">
                    {formatBytes(f.size)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Synced DBF File Status Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
            role: 'Receipts (+), Transfers (-) & Losses',
            meta: snapshot?.poHiFileMeta,
          },
          {
            title: 'eod.dbf',
            role: 'End of Day Closeouts & Tender Totals',
            meta: snapshot?.eodFileMeta,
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
                {meta && meta.rowCount > 0
                  ? meta.watermark
                    ? 'Synced (Incremental)'
                    : 'Synced'
                  : 'Not loaded'}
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
              Auto-Sync Cadence &amp; Stock Alerts
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatically checks your linked local folder for updated DBF files while the app is open.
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

        {/* Direct Local DBF File Import */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Select Local DBF Files Directly
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Pick one or more <span className="font-mono">.dbf</span> files (
              <span className="font-mono">product.dbf</span>,{' '}
              <span className="font-mono">invoice.dbf</span>,{' '}
              <span className="font-mono">po_hi.dbf</span>,{' '}
              <span className="font-mono">eod.dbf</span>) from your computer to parse and save
              them locally on this device.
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
                ['eod', 'eod.dbf'],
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

          {mapperTab === 'eod' &&
            (
              [
                ['date', 'Closeout Date (DATE)'],
                ['firstInvoiceNo', 'First Invoice # (FIRSTINV)'],
                ['invoiceCount', 'Invoice Count (NO_INV)'],
                ['sales', 'Net Sales (SALES)'],
                ['total', 'Gross Total (TOTAL)'],
                ['cogs', 'Cost of Goods (COG)'],
                ['units', 'Units Sold (UNITS)'],
                ['cash', 'Cash Tender (CASH)'],
                ['mcVisa', 'Visa / MC (MC_VISA)'],
                ['debit', 'Debit Card (DEBIT_CAR)'],
                ['amex', 'Amex (AM_EXP)'],
                ['discover', 'Discover (DISCOVER)'],
                ['check', 'Check (CHECK)'],
                ['workers', 'Workers / Clerks (WORKERS)'],
                ['notes', 'Notes (NOTES)'],
              ] as const
            ).map(([fieldKey, label]) => (
              <div key={fieldKey}>
                <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
                {detectedColumns.length > 0 ? (
                  <select
                    value={eodMap[fieldKey]}
                    onChange={(e) => setEodMap({ ...eodMap, [fieldKey]: e.target.value })}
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
                    value={eodMap[fieldKey]}
                    onChange={(e) => setEodMap({ ...eodMap, [fieldKey]: e.target.value })}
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
