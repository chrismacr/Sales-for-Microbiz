import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderSync,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Wine,
  X,
} from 'lucide-react';
import { DriveSyncView } from './DriveSyncView';
import {
  compareNatural,
  formatCurrency,
  formatItemName,
  formatNumber,
  normalizeSkuKey,
} from '../lib/analytics';
import {
  checkGithubForUpdates,
  downloadAndInstallDesktopUpdate,
  formatBytesCompact,
  isValidGithubRepoSlug,
  loadAppUpdateInfo,
  normalizeGithubRepoInput,
  subscribeDesktopUpdateProgress,
} from '../lib/githubUpdates';
import type {
  GithubUpdateCheckResult,
  LocalDbfFileInfo,
  UpdateDownloadProgress,
} from '../lib/localFolderSync';
import type {
  EnrichedSkuItem,
  EodFieldMapping,
  InventorySnapshotMeta,
  InvoiceFieldMapping,
  PoHiFieldMapping,
  ProductFieldMapping,
  ProductRecord,
  SettingsSubTab,
  SyncLogEntry,
  UserPreferences,
} from '../types/inventory';

interface SettingsViewProps {
  activeSubTab: SettingsSubTab;
  onChangeSubTab: (tab: SettingsSubTab) => void;
  isDesktopApp: boolean;
  canSyncLinkedFolder: boolean;
  folderDbfFiles: LocalDbfFileInfo[];
  snapshot: InventorySnapshotMeta | null;
  syncLogs: SyncLogEntry[];
  isSyncing: boolean;
  syncProgressMsg: string | null;
  onChooseLocalFolder: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onFullResync: () => Promise<void>;
  onUploadLocalDbfs: (files: FileList) => Promise<void>;
  onRemapColumns: (
    productMapping: ProductFieldMapping,
    invoiceMapping: InvoiceFieldMapping,
    poHiMapping: PoHiFieldMapping,
    eodMapping?: EodFieldMapping
  ) => Promise<void>;
  preferences: UserPreferences;
  items: EnrichedSkuItem[];
  allProducts: ProductRecord[];
  onAddLiquorType: (name: string) => Promise<void> | void;
  onRenameLiquorType: (oldName: string, newName: string) => Promise<void> | void;
  onDeleteLiquorType: (name: string, clearAssignedProducts: boolean) => Promise<void> | void;
  onRestoreDefaultLiquorTypes: () => Promise<void> | void;
  onUnarchiveProduct: (sku: string) => Promise<void> | void;
  onUnarchiveAllProducts: () => Promise<void> | void;
  onRestoreDeletedSku: (sku: string) => Promise<void> | void;
  onRestoreAllDeletedSkus: () => Promise<void> | void;
  onSaveWorkspaceSettings: (updates: Partial<UserPreferences>) => Promise<void>;
}

const SETTINGS_TABS: { id: SettingsSubTab; label: string; icon: typeof FolderSync }[] = [
  { id: 'local-sync', label: 'Local Sync', icon: FolderSync },
  { id: 'liquor-types', label: 'Liquor Types', icon: Wine },
  { id: 'defaults', label: 'Inventory & Defaults', icon: SlidersHorizontal },
  { id: 'archived', label: 'Archived & Deleted', icon: Archive },
  { id: 'updates', label: 'App Updates', icon: Download },
];

export function SettingsView({
  activeSubTab,
  onChangeSubTab,
  isDesktopApp,
  canSyncLinkedFolder,
  folderDbfFiles,
  snapshot,
  syncLogs,
  isSyncing,
  syncProgressMsg,
  onChooseLocalFolder,
  onSyncNow,
  onFullResync,
  onUploadLocalDbfs,
  onRemapColumns,
  preferences,
  items,
  allProducts,
  onAddLiquorType,
  onRenameLiquorType,
  onDeleteLiquorType,
  onRestoreDefaultLiquorTypes,
  onUnarchiveProduct,
  onUnarchiveAllProducts,
  onRestoreDeletedSku,
  onRestoreAllDeletedSkus,
  onSaveWorkspaceSettings,
}: SettingsViewProps) {
  // Liquor Type manager state
  const [newTypeName, setNewTypeName] = useState('');
  const [typeSearch, setTypeSearch] = useState('');
  const [archivedSearch, setArchivedSearch] = useState('');
  const [editingType, setEditingType] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [deletingType, setDeletingType] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [typeError, setTypeError] = useState<string | null>(null);

  // General workspace preferences state
  const [autoSyncMinutes, setAutoSyncMinutes] = useState(preferences.autoSyncMinutes);
  const [lowStockThreshold, setLowStockThreshold] = useState(preferences.lowStockThreshold);
  const [classAMaxPct, setClassAMaxPct] = useState(preferences.classAMaxPct);
  const [classBMaxPct, setClassBMaxPct] = useState(preferences.classBMaxPct);
  const [isSavingGeneral, setIsSavingGeneral] = useState(false);

  // GitHub Releases update state
  const [appVersion, setAppVersion] = useState<string>('Web');
  const [isDesktopRuntime, setIsDesktopRuntime] = useState(false);
  const [defaultGithubRepo, setDefaultGithubRepo] = useState('');
  const [githubRepoInput, setGithubRepoInput] = useState(preferences.githubRepo || '');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<GithubUpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);

  useEffect(() => {
    setAutoSyncMinutes(preferences.autoSyncMinutes);
    setLowStockThreshold(preferences.lowStockThreshold);
    setClassAMaxPct(preferences.classAMaxPct);
    setClassBMaxPct(preferences.classBMaxPct);
  }, [
    preferences.autoSyncMinutes,
    preferences.lowStockThreshold,
    preferences.classAMaxPct,
    preferences.classBMaxPct,
  ]);

  useEffect(() => {
    let active = true;
    void loadAppUpdateInfo().then((info) => {
      if (!active) return;
      setAppVersion(info.version);
      setIsDesktopRuntime(info.isDesktop);
      setDefaultGithubRepo(info.defaultGithubRepo);
      setGithubRepoInput((prev) => prev || preferences.githubRepo || info.defaultGithubRepo || '');
    });
    const unsubscribe = subscribeDesktopUpdateProgress((progress) => {
      if (!active) return;
      setDownloadProgress(progress);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [preferences.githubRepo]);

  const handleCheckGithubUpdates = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setUpdateError(null);
    setDownloadProgress(null);

    const normalized = normalizeGithubRepoInput(githubRepoInput || defaultGithubRepo);
    if (!isValidGithubRepoSlug(normalized)) {
      setUpdateError(
        'Enter your GitHub repository in owner/repo format (for example, username/sales-for-microbiz).'
      );
      return;
    }

    setGithubRepoInput(normalized);
    if (normalized !== preferences.githubRepo) {
      await onSaveWorkspaceSettings({ githubRepo: normalized });
    }

    setCheckingUpdate(true);
    try {
      const result = await checkGithubForUpdates(normalized);
      setUpdateResult(result);
    } catch (err) {
      setUpdateResult(null);
      setUpdateError(
        err instanceof Error ? err.message : 'Unable to check GitHub for updates right now.'
      );
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadAndInstall = async () => {
    if (!updateResult?.installerAsset || installingUpdate) return;
    setUpdateError(null);
    setInstallingUpdate(true);
    setDownloadProgress({
      phase: 'downloading',
      downloadedBytes: 0,
      totalBytes: updateResult.installerAsset.size,
      percent: 0,
    });

    try {
      await downloadAndInstallDesktopUpdate({
        downloadUrl: updateResult.installerAsset.downloadUrl,
        fileName: updateResult.installerAsset.name,
      });
    } catch (err) {
      setInstallingUpdate(false);
      setDownloadProgress(null);
      setUpdateError(
        err instanceof Error ? err.message : 'Failed to download or launch the update installer.'
      );
    }
  };

  // Count how many products are currently assigned to each liquor type (case-insensitive)
  const productCountsByUpper = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    for (const item of items) {
      const clean = (item.liquorType || '').trim();
      if (!clean) continue;
      const upper = clean.toUpperCase();
      const prev = map.get(upper);
      if (prev) {
        prev.count += 1;
      } else {
        map.set(upper, { label: clean, count: 1 });
      }
    }
    return map;
  }, [items]);

  const productNameBySkuKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProducts) {
      map.set(normalizeSkuKey(p.sku), formatItemName(p.name) || p.name);
    }
    return map;
  }, [allProducts]);

  const enrichedItemBySkuKey = useMemo(() => {
    const map = new Map<string, EnrichedSkuItem>();
    for (const it of items) {
      map.set(normalizeSkuKey(it.sku), it);
    }
    return map;
  }, [items]);

  const archivedEntries = useMemo(() => {
    const q = archivedSearch.trim().toLowerCase();
    return preferences.archivedSkus
      .map((skuKey) => {
        const enriched = enrichedItemBySkuKey.get(skuKey);
        const name = enriched?.name ?? productNameBySkuKey.get(skuKey) ?? '';
        return {
          skuKey,
          name,
          category: enriched?.category ?? '',
          liquorType: enriched?.liquorType ?? '',
          onHand: enriched?.onHand ?? null,
          salesRevenue: enriched?.salesRevenue ?? 0,
          salesUnits: enriched?.salesUnits ?? 0,
        };
      })
      .filter((entry) => {
        if (!q) return true;
        return `${entry.skuKey} ${entry.name} ${entry.category} ${entry.liquorType}`
          .toLowerCase()
          .includes(q);
      });
  }, [preferences.archivedSkus, enrichedItemBySkuKey, productNameBySkuKey, archivedSearch]);

  const managedUpperSet = useMemo(
    () => new Set(preferences.liquorTypes.map((lt) => lt.trim().toUpperCase())),
    [preferences.liquorTypes]
  );

  // Liquor types present on synced/edited products that aren't in the managed preset list yet
  const detectedUnmanaged = useMemo(() => {
    const out: { label: string; count: number }[] = [];
    for (const [upper, info] of productCountsByUpper.entries()) {
      if (!managedUpperSet.has(upper)) {
        out.push(info);
      }
    }
    return out.sort((a, b) => compareNatural(a.label, b.label));
  }, [productCountsByUpper, managedUpperSet]);

  const filteredLiquorTypes = useMemo(() => {
    const q = typeSearch.trim().toLowerCase();
    const list = q
      ? preferences.liquorTypes.filter((lt) => lt.toLowerCase().includes(q))
      : preferences.liquorTypes;
    return list;
  }, [preferences.liquorTypes, typeSearch]);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTypeName.trim().slice(0, 60);
    if (!clean) return;
    if (managedUpperSet.has(clean.toUpperCase())) {
      setTypeError(`"${clean}" is already in your liquor types list.`);
      return;
    }
    setTypeError(null);
    await onAddLiquorType(clean);
    setNewTypeName('');
  };

  const startEdit = (lt: string) => {
    setDeletingType(null);
    setTypeError(null);
    setEditingType(lt);
    setEditDraft(lt);
  };

  const cancelEdit = () => {
    setEditingType(null);
    setEditDraft('');
    setTypeError(null);
  };

  const saveEdit = async (oldName: string) => {
    const clean = editDraft.trim().slice(0, 60);
    if (!clean) {
      setTypeError('Liquor type name cannot be empty.');
      return;
    }
    const oldUpper = oldName.trim().toUpperCase();
    const newUpper = clean.toUpperCase();
    if (newUpper !== oldUpper && managedUpperSet.has(newUpper)) {
      setTypeError(`"${clean}" already exists. Choose a different name.`);
      return;
    }
    setTypeError(null);
    if (clean !== oldName) {
      await onRenameLiquorType(oldName, clean);
    }
    setEditingType(null);
    setEditDraft('');
  };

  const handleDeleteClick = async (lt: string, assignedCount: number) => {
    setEditingType(null);
    setTypeError(null);
    if (assignedCount === 0) {
      await onDeleteLiquorType(lt, false);
      setDeletingType(null);
    } else {
      setDeletingType(lt);
    }
  };

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    const safeA = Math.min(95, Math.max(10, Math.round(classAMaxPct)));
    const safeB = Math.min(99, Math.max(safeA + 1, Math.round(classBMaxPct)));
    setIsSavingGeneral(true);
    try {
      await onSaveWorkspaceSettings({
        autoSyncMinutes,
        lowStockThreshold: Math.max(0, Math.round(lowStockThreshold)),
        classAMaxPct: safeA,
        classBMaxPct: safeB,
      });
    } finally {
      setIsSavingGeneral(false);
    }
  };

  const hiddenItemCount = preferences.archivedSkus.length + preferences.deletedSkus.length;

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Settings Sub-Navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg px-2 sm:px-3">
        <nav
          aria-label="Settings sections"
          className="flex items-center gap-1 overflow-x-auto -mb-px"
        >
          {SETTINGS_TABS.map(({ id, label, icon: Icon }) => {
            const active = activeSubTab === id;
            const countSuffix =
              id === 'archived' && hiddenItemCount > 0
                ? hiddenItemCount
                : id === 'liquor-types'
                  ? preferences.liquorTypes.length
                  : null;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeSubTab(id)}
                className={`inline-flex items-center gap-2 px-3.5 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-blue-700 text-blue-800 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`}
                />
                <span>{label}</span>
                {countSuffix !== null && (
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      active ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  >
                    {countSuffix}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab 1: Local Sync */}
      {activeSubTab === 'local-sync' && (
        <DriveSyncView
          isDesktopApp={isDesktopApp}
          canSyncLinkedFolder={canSyncLinkedFolder}
          folderDbfFiles={folderDbfFiles}
          preferences={preferences}
          snapshot={snapshot}
          syncLogs={syncLogs}
          isSyncing={isSyncing}
          syncProgressMsg={syncProgressMsg}
          onChooseLocalFolder={onChooseLocalFolder}
          onSyncNow={onSyncNow}
          onFullResync={onFullResync}
          onUploadLocalDbfs={onUploadLocalDbfs}
          onSaveSettings={onSaveWorkspaceSettings}
          onRemapColumns={onRemapColumns}
        />
      )}

      {/* Tab 2: Liquor Types Manager */}
      {activeSubTab === 'liquor-types' && (
        <section className="bg-white border border-slate-200 rounded-lg shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-blue-50 text-blue-700 border border-blue-100 shrink-0 mt-0.5">
              <Wine className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Liquor Types</h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Manage the liquor types available when editing products. Renaming a type automatically
                updates all products currently assigned to it.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-mono tabular-nums text-slate-500 px-2.5 py-1 bg-slate-100 rounded-md">
              {preferences.liquorTypes.length} types
            </span>
            {confirmRestore ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await onRestoreDefaultLiquorTypes();
                    setConfirmRestore(false);
                  }}
                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                >
                  Confirm Restore
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRestore(false)}
                  className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmRestore(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Defaults
              </button>
            )}
          </div>
        </div>

        {/* Add New Liquor Type + Search Bar */}
        <div className="p-5 bg-slate-50/70 border-b border-slate-200 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <form onSubmit={handleAddSubmit} className="flex-1 flex items-center gap-2">
              <input
                type="text"
                value={newTypeName}
                onChange={(e) => {
                  setNewTypeName(e.target.value);
                  if (typeError) setTypeError(null);
                }}
                maxLength={60}
                placeholder="Add new liquor type (e.g., Japanese Whisky, Amaro, Mezcal)..."
                aria-label="New liquor type name"
                className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newTypeName.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Add Type
              </button>
            </form>

            <div className="relative md:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={typeSearch}
                onChange={(e) => setTypeSearch(e.target.value)}
                placeholder="Filter list..."
                aria-label="Filter liquor types"
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {typeError && (
            <p className="text-xs font-medium text-red-700">{typeError}</p>
          )}
        </div>

        {/* Detected from Products Callout (if any custom/DBF liquor types aren't saved yet) */}
        {detectedUnmanaged.length > 0 && (
          <div className="px-5 py-3.5 bg-amber-50/70 border-b border-amber-200 flex flex-col gap-2">
            <p className="text-xs font-medium text-amber-900">
              Found on synced products but not yet in your saved list:
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {detectedUnmanaged.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => void onAddLiquorType(item.label)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100/60 rounded-md transition-colors"
                >
                  <Plus className="w-3 h-3 text-amber-700" />
                  <span>{item.label}</span>
                  <span className="font-mono text-[11px] text-amber-700">({item.count})</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Managed Liquor Types List */}
        {filteredLiquorTypes.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {preferences.liquorTypes.length === 0
              ? 'No liquor types configured yet. Add one above or click Restore Defaults.'
              : `No liquor types match "${typeSearch}".`}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredLiquorTypes.map((lt) => {
              const assignedCount = productCountsByUpper.get(lt.toUpperCase())?.count ?? 0;
              const isEditing = editingType === lt;
              const isConfirmingDelete = deletingType === lt;

              return (
                <div
                  key={lt}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  {isEditing ? (
                    <div className="flex-1 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editDraft}
                        onChange={(e) => {
                          setEditDraft(e.target.value);
                          if (typeError) setTypeError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void saveEdit(lt);
                          } else if (e.key === 'Escape') {
                            cancelEdit();
                          }
                        }}
                        maxLength={60}
                        autoFocus
                        className="flex-1 min-w-[200px] px-3 py-1.5 text-sm bg-white border border-blue-500 rounded-md text-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void saveEdit(lt)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={cancelEdit}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                      >
                        <X className="w-3.5 h-3.5" />
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-sm font-medium text-slate-900 truncate">{lt}</span>
                        <span
                          className={`text-xs font-mono tabular-nums px-2 py-0.5 rounded border whitespace-nowrap ${
                            assignedCount > 0
                              ? 'bg-slate-100 text-slate-700 border-slate-200'
                              : 'bg-white text-slate-400 border-slate-200'
                          }`}
                        >
                          {assignedCount} {assignedCount === 1 ? 'SKU' : 'SKUs'}
                        </span>
                      </div>

                      {isConfirmingDelete ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-slate-600">
                            Assigned to {assignedCount} {assignedCount === 1 ? 'SKU' : 'SKUs'}:
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeleteLiquorType(lt, false);
                              setDeletingType(null);
                            }}
                            className="px-2.5 py-1 font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                          >
                            Remove from List Only
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeleteLiquorType(lt, true);
                              setDeletingType(null);
                            }}
                            className="px-2.5 py-1 font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                          >
                            Remove &amp; Clear SKUs
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingType(null)}
                            className="px-2 py-1 text-slate-500 hover:text-slate-900"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEdit(lt)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteClick(lt, assignedCount)}
                            aria-label={`Delete ${lt}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 rounded-md transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        </section>
      )}

      {/* Tab 3: General Inventory & Sync Defaults */}
      {activeSubTab === 'defaults' && (
        <section className="bg-white border border-slate-200 rounded-lg shadow-xs p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Inventory &amp; Sync Defaults</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Workspace-wide defaults for low-stock alerts, local folder auto-sync, and ABC revenue
            classification cutoffs.
          </p>
        </div>

        <form onSubmit={handleSaveGeneral} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label
                htmlFor="settings-low-stock"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Default Low-Stock Threshold
              </label>
              <input
                id="settings-low-stock"
                type="number"
                min={0}
                max={100000}
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(Math.max(0, Number(e.target.value)))}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-auto-sync"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Auto-Sync Interval
              </label>
              <select
                id="settings-auto-sync"
                value={autoSyncMinutes}
                onChange={(e) => setAutoSyncMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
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
                htmlFor="settings-abc-a"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Class A Revenue Cutoff (%)
              </label>
              <input
                id="settings-abc-a"
                type="number"
                min={10}
                max={95}
                value={classAMaxPct}
                onChange={(e) => setClassAMaxPct(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-abc-b"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Class B Revenue Cutoff (%)
              </label>
              <input
                id="settings-abc-b"
                type="number"
                min={11}
                max={99}
                value={classBMaxPct}
                onChange={(e) => setClassBMaxPct(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSavingGeneral}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              {isSavingGeneral ? 'Saving...' : 'Save Workspace Defaults'}
            </button>
          </div>
        </form>
        </section>
      )}

      {/* Tab 5: App Updates (GitHub Releases) */}
      {activeSubTab === 'updates' && (
        <section className="bg-white border border-slate-200 rounded-lg shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">App Updates (GitHub)</h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Check your GitHub Releases for newer Windows installer builds. Installing an update
              preserves your local inventory, edits, photos, and settings.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
            {isDesktopRuntime ? `Installed v${appVersion}` : 'Web Preview'}
          </span>
        </div>

        <div className="p-5 space-y-4">
          <form
            onSubmit={(e) => void handleCheckGithubUpdates(e)}
            className="flex flex-col sm:flex-row sm:items-end gap-3"
          >
            <div className="flex-1">
              <label
                htmlFor="settings-github-repo"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                GitHub Repository
              </label>
              <input
                id="settings-github-repo"
                type="text"
                value={githubRepoInput}
                onChange={(e) => setGithubRepoInput(e.target.value)}
                placeholder="owner/repo or https://github.com/owner/repo"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={checkingUpdate || installingUpdate}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {checkingUpdate ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {checkingUpdate ? 'Checking GitHub...' : 'Check GitHub for Updates'}
            </button>
          </form>

          {updateError && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span className="leading-relaxed">{updateError}</span>
            </div>
          )}

          {updateResult && (
            <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/70 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                    {isDesktopRuntime && !updateResult.updateAvailable ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>You are up to date ({updateResult.tagName})</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4 text-blue-700 shrink-0" />
                        <span>
                          {isDesktopRuntime
                            ? `Update available: ${updateResult.tagName}`
                            : `Latest GitHub release: ${updateResult.tagName}`}
                        </span>
                      </>
                    )}
                  </div>

                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {updateResult.repo}
                    {updateResult.publishedAt
                      ? ` · Published ${updateResult.publishedAt.slice(0, 10)}`
                      : ''}
                    {updateResult.installerAsset
                      ? ` · ${updateResult.installerAsset.name} (${formatBytesCompact(updateResult.installerAsset.size)})`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {updateResult.installerAsset ? (
                    isDesktopRuntime ? (
                      <button
                        type="button"
                        disabled={installingUpdate}
                        onClick={() => void handleDownloadAndInstall()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {installingUpdate ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        {installingUpdate
                          ? downloadProgress?.phase === 'launching'
                            ? 'Launching Installer...'
                            : 'Downloading...'
                          : updateResult.updateAvailable
                            ? 'Download & Install Update'
                            : 'Reinstall Latest'}
                      </button>
                    ) : (
                      <a
                        href={updateResult.installerAsset.downloadUrl}
                        download={updateResult.installerAsset.name}
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Installer (.exe)
                      </a>
                    )
                  ) : null}

                  <a
                    href={updateResult.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    View Release
                  </a>
                </div>
              </div>

              {downloadProgress && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-xs text-slate-600 font-mono tabular-nums">
                    <span>
                      {downloadProgress.phase === 'launching'
                        ? 'Starting Windows installer — app will close to finish updating...'
                        : `Downloading ${formatBytesCompact(downloadProgress.downloadedBytes)}${
                            downloadProgress.totalBytes > 0
                              ? ` / ${formatBytesCompact(downloadProgress.totalBytes)}`
                              : ''
                          }`}
                    </span>
                    {downloadProgress.totalBytes > 0 && <span>{downloadProgress.percent}%</span>}
                  </div>
                  <progress
                    aria-label="Update download progress"
                    max={100}
                    value={
                      downloadProgress.totalBytes > 0
                        ? Math.max(4, Math.min(100, downloadProgress.percent))
                        : undefined
                    }
                    className="w-full h-2 rounded-full overflow-hidden accent-blue-700"
                  />
                </div>
              )}

              {updateResult.releaseNotes && (
                <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed pt-2 border-t border-slate-200">
                  {updateResult.releaseNotes}
                </p>
              )}

              {!updateResult.installerAsset && (
                <p className="text-xs text-amber-800">
                  No Windows <span className="font-mono">.exe</span> installer asset was attached to
                  this release. Open the release on GitHub to view available files.
                </p>
              )}
            </div>
          )}
        </div>
        </section>
      )}

      {/* Tab 4: Archived & Deleted Products */}
      {activeSubTab === 'archived' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 shrink-0 mt-0.5">
              <Archive className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Archived Products</h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Archived items are hidden from Stock Levels, Order Suggestions, and Slow Movers
                while keeping all of their sales history, edits, and reports intact.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-mono tabular-nums text-slate-500 px-2.5 py-1 bg-slate-100 rounded-md">
              {preferences.archivedSkus.length} archived
            </span>
            {preferences.archivedSkus.length > 0 && (
              <button
                type="button"
                onClick={() => void onUnarchiveAllProducts()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArchiveRestore className="w-3.5 h-3.5" />
                Unarchive All ({preferences.archivedSkus.length})
              </button>
            )}
          </div>
        </div>

        {preferences.archivedSkus.length > 0 && (
          <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200">
            <div className="relative max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={archivedSearch}
                onChange={(e) => setArchivedSearch(e.target.value)}
                placeholder="Search archived SKU, name, category..."
                aria-label="Filter archived products"
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>
        )}

        {preferences.archivedSkus.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No archived products yet. Use the Archive button on any product in Stock Levels to hide
            it from active stock while keeping its sales history.
          </div>
        ) : archivedEntries.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No archived products match &ldquo;{archivedSearch}&rdquo;.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {archivedEntries.map((entry) => (
              <div
                key={entry.skuKey}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    <span className="font-mono text-xs font-semibold text-slate-800">
                      {entry.skuKey}
                    </span>
                    {entry.name && (
                      <span className="text-sm font-medium text-slate-900 truncate">
                        {entry.name}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                    {entry.category && <span>{entry.category}</span>}
                    {entry.liquorType && <span>· {entry.liquorType}</span>}
                    {entry.onHand !== null && (
                      <span className="font-mono tabular-nums">
                        · {formatNumber(entry.onHand, 2)} on hand
                      </span>
                    )}
                    {entry.salesRevenue !== 0 && (
                      <span className="font-mono tabular-nums text-emerald-700">
                        · {formatCurrency(entry.salesRevenue)} sales ({formatNumber(entry.salesUnits, 1)} units)
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onUnarchiveProduct(entry.skuKey)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArchiveRestore className="w-3.5 h-3.5" />
                  Unarchive
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 4: Deleted Products (shown only when items have been deleted) */}
      {preferences.deletedSkus.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg shadow-xs overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Deleted Products</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Deleted items stay hidden across future Microbiz DBF syncs. Restore any item below if
                needed.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onRestoreAllDeletedSkus()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore All ({preferences.deletedSkus.length})
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {preferences.deletedSkus.map((skuKey) => {
              const name = productNameBySkuKey.get(skuKey);
              return (
                <div
                  key={skuKey}
                  className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-xs font-semibold text-slate-800">{skuKey}</span>
                    {name && (
                      <span className="ml-2.5 text-sm text-slate-600 truncate">{name}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void onRestoreDeletedSku(skuKey)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
        </div>
      )}
    </div>
  );
}
