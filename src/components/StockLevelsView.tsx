import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDownUp,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FolderSync,
  Image as ImageIcon,
  ImageOff,
  Link2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Tag,
  Trash2,
  Truck,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import {
  compareNatural,
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  normalizeCaseSize,
  normalizeSkuKey,
  normalizeVendorKey,
  resolveVendorName,
  resolveVendorType,
} from '../lib/analytics';
import { exportStockCsv, exportStockPdf } from '../lib/exporters';
import { compressProductPhotoBlob, compressProductPhotoFile } from '../lib/localStore';
import {
  ProductImagePickerModal,
  type ProductImageTarget,
} from './ProductImagePickerModal';
import { ItemCostHistoryPanel } from './ItemCostHistoryPanel';
import {
  VENDOR_TYPE_META,
  type AbcTier,
  type CostHistoryEntry,
  type EnrichedSkuItem,
  type MovementRecord,
  type ProductOverride,
  type ProductRecord,
  type SalesRecord,
  type StockHealth,
  type VendorType,
} from '../types/inventory';

interface StockLevelsViewProps {
  items: EnrichedSkuItem[];
  archivedCount: number;
  allProducts: ProductRecord[];
  syncedProducts: ProductRecord[];
  movements: MovementRecord[];
  allMovements: MovementRecord[];
  allSales: SalesRecord[];
  costHistory: Record<string, CostHistoryEntry[]>;
  vendorTypes: Record<string, VendorType>;
  vendorNames: Record<string, string>;
  productOverrides: Record<string, ProductOverride>;
  productPhotos: Record<string, string>;
  skuLinks: Record<string, string>;
  liquorTypes: string[];
  onSaveProductOverride: (
    sku: string,
    override: ProductOverride,
    vendorUpdates?: { vendorKey: string; vendorName?: string; vendorType?: VendorType }
  ) => Promise<void> | void;
  onSaveProductPhoto: (sku: string, dataUrl: string | null) => Promise<void> | void;
  onResetProductOverride: (sku: string) => Promise<void> | void;
  onArchiveProduct: (sku: string) => Promise<void> | void;
  onArchiveProducts: (skus: string[]) => Promise<void> | void;
  onDeleteProduct: (sku: string) => Promise<void> | void;
  onDeleteProducts: (skus: string[]) => Promise<void> | void;
  onLinkSku: (oldSku: string, primarySku: string) => Promise<void> | void;
  onUnlinkSku: (oldSku: string) => Promise<void> | void;
  onChangeVendorType: (vendorName: string, type: VendorType) => void;
  onChangeVendorName: (vendorIdOrKey: string, nextName: string) => void;
  onGoToSync: () => void;
  onGoToSettings: () => void;
  isLoading: boolean;
}

type SortField =
  | 'inventoryValue'
  | 'onHand'
  | 'salesRevenue'
  | 'name'
  | 'sku'
  | 'vendorId'
  | 'vendorName'
  | 'liquorType'
  | 'category'
  | 'unitCost'
  | 'nightPrice'
  | 'retailPrice'
  | 'turnoverRate';

const SORT_FIELD_LABELS: Record<SortField, string> = {
  inventoryValue: 'Inventory Value',
  onHand: 'On Hand Qty',
  salesRevenue: 'Sales Revenue',
  vendorId: 'Vendor ID',
  vendorName: 'Vendor Name',
  name: 'Product Name',
  liquorType: 'Liquor Type',
  category: 'Category',
  sku: 'SKU',
  unitCost: 'Unit Cost',
  nightPrice: 'Nighttime Price',
  retailPrice: 'Daytime Price',
  turnoverRate: 'Turnover',
};

const HEALTH_LABEL: Record<StockHealth, { text: string; className: string }> = {
  in_stock: { text: 'In Stock', className: 'text-emerald-700' },
  low_stock: { text: 'Low Stock', className: 'text-amber-700' },
  out_of_stock: { text: 'Out of Stock', className: 'text-red-700' },
  negative: { text: 'Negative', className: 'text-red-700 font-semibold' },
};

const ABC_BADGE_STYLE: Record<AbcTier, string> = {
  A: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  B: 'bg-amber-50 text-amber-800 border-amber-200',
  C: 'bg-slate-100 text-slate-700 border-slate-200',
};

function VendorTypeIcon({ type }: { type: VendorType }) {
  const label = VENDOR_TYPE_META[type].label;
  switch (type) {
    case 'supplier':
      return (
        <span title={label} aria-label={label} className="inline-flex items-center shrink-0 text-slate-400">
          <Truck className="w-3.5 h-3.5" />
        </span>
      );
    case 'department':
      return (
        <span title={label} aria-label={label} className="inline-flex items-center shrink-0 text-blue-600">
          <Building2 className="w-3.5 h-3.5" />
        </span>
      );
    case 'breakage':
      return (
        <span title={label} aria-label={label} className="inline-flex items-center shrink-0 text-amber-600">
          <AlertTriangle className="w-3.5 h-3.5" />
        </span>
      );
    case 'theft':
      return (
        <span title={label} aria-label={label} className="inline-flex items-center shrink-0 text-red-600">
          <ShieldAlert className="w-3.5 h-3.5" />
        </span>
      );
  }
}

interface EditFormState {
  name: string;
  liquorPreset: string;
  customLiquorType: string;
  categoryPreset: string;
  customCategory: string;
  vendorId: string;
  vendorName: string;
  vendorType: VendorType;
  onHand: string;
  reorderPoint: string;
  caseSize: string;
  unitCost: string;
  retailPrice: string;
  nightPrice: string;
  upc: string;
  alternateSkus: string[];
  discontinued: boolean;
  photoDataUrl: string | null;
  photoDirty: boolean;
}

function createEditFormState(
  item: EnrichedSkuItem,
  vendorNames: Record<string, string>,
  vendorTypes: Record<string, VendorType>,
  liquorTypes: string[],
  categoryOptions: string[],
  rawBaseOnHand?: number,
  initialPhotoUrl?: string | null
): EditFormState {
  const existingLiquor = (item.liquorType || '').trim();
  const matchedPreset =
    existingLiquor === ''
      ? ''
      : liquorTypes.find((lt) => lt.toUpperCase() === existingLiquor.toUpperCase());
  const isPreset = existingLiquor === '' || Boolean(matchedPreset);

  const existingCategory = (item.category || '').trim();
  const isUncategorized =
    existingCategory === '' || existingCategory.toUpperCase() === 'UNCATEGORIZED';
  const matchedCategory = isUncategorized
    ? ''
    : categoryOptions.find((cat) => cat.toUpperCase() === existingCategory.toUpperCase());
  const isCategoryPreset = isUncategorized || Boolean(matchedCategory);

  const resolvedVendor = resolveVendorName(item.vendorId ?? '', item.vendor, vendorNames);
  const resolvedType = resolveVendorType(item.vendorId ?? '', resolvedVendor, vendorTypes);

  return {
    name: item.name,
    liquorPreset: isPreset ? (matchedPreset ?? '') : '__custom__',
    customLiquorType: isPreset ? '' : existingLiquor,
    categoryPreset: isCategoryPreset ? (matchedCategory ?? '') : '__custom__',
    customCategory: isCategoryPreset ? '' : existingCategory,
    vendorId: item.vendorId || '',
    vendorName: resolvedVendor,
    vendorType: resolvedType,
    onHand: String(rawBaseOnHand !== undefined ? rawBaseOnHand : item.onHand),
    reorderPoint: String(item.reorderPoint),
    caseSize: String(normalizeCaseSize(item.caseSize)),
    unitCost: String(item.unitCost),
    retailPrice: String(item.retailPrice),
    nightPrice: String(item.nightPrice ?? 0),
    upc: item.upc || '',
    alternateSkus: [...(item.alternateSkus ?? [])],
    discontinued: Boolean(item.discontinued),
    photoDataUrl: initialPhotoUrl ?? null,
    photoDirty: false,
  };
}

export function StockLevelsView({
  items,
  archivedCount,
  allProducts,
  syncedProducts,
  movements,
  allMovements,
  allSales,
  costHistory,
  vendorTypes,
  vendorNames,
  productOverrides,
  productPhotos,
  skuLinks,
  liquorTypes,
  onSaveProductOverride,
  onSaveProductPhoto,
  onResetProductOverride,
  onArchiveProduct,
  onArchiveProducts,
  onDeleteProduct,
  onDeleteProducts,
  onLinkSku,
  onUnlinkSku,
  onChangeVendorType,
  onChangeVendorName,
  onGoToSync,
  onGoToSettings,
  isLoading,
}: StockLevelsViewProps) {
  const [search, setSearch] = useState('');
  const [healthFilter, setHealthFilter] = useState<'all' | StockHealth | 'discontinued'>('all');
  const [abcFilter, setAbcFilter] = useState<'all' | AbcTier>('all');
  const [liquorFilter, setLiquorFilter] = useState<string>('all');
  const [photoFilter, setPhotoFilter] = useState<'all' | 'no_photo' | 'has_photo'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [vendorFilter, setVendorFilter] = useState<string>('all');
  const [sortField, setSortField] = useState<SortField>('inventoryValue');
  const [sortAsc, setSortAsc] = useState(false);
  const [selectedSkuKey, setSelectedSkuKey] = useState<string | null>(null);
  const [editingSkuKey, setEditingSkuKey] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditFormState | null>(null);
  const [editQueueKeys, setEditQueueKeys] = useState<string[]>([]);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const editScrollRef = useRef<HTMLDivElement | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedCardKeys, setSelectedCardKeys] = useState<Set<string>>(() => new Set());
  const [selectMenuOpen, setSelectMenuOpen] = useState(false);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
  const selectMenuRef = useRef<HTMLDivElement | null>(null);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [imagePickerState, setImagePickerState] = useState<{
    mode: 'single' | 'batch';
    items: ProductImageTarget[];
  } | null>(null);
  const [newAltSkuInput, setNewAltSkuInput] = useState('');
  const [linkSearch, setLinkSearch] = useState('');
  const [mergeTargetSearch, setMergeTargetSearch] = useState('');
  const [showMergeIntoOther, setShowMergeIntoOther] = useState(false);
  const [activeStockReport, setActiveStockReport] = useState<null | 'low_stock' | 'out_or_negative'>(null);
  const [outReportFilter, setOutReportFilter] = useState<'all' | 'out_of_stock' | 'negative'>('all');
  const [page, setPage] = useState(0);

  const PAGE_SIZE = 48;

  useEffect(() => {
    if (!activeStockReport) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveStockReport(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeStockReport]);

  useEffect(() => {
    if (!editingSkuKey) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (imagePickerState) {
          return;
        }
        if (confirmDeleteOpen) {
          setConfirmDeleteOpen(false);
        } else {
          setEditingSkuKey(null);
          setEditForm(null);
          setEditQueueKeys([]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [editingSkuKey, confirmDeleteOpen, imagePickerState]);

  // Allow pasting a copied image directly while editing a product
  useEffect(() => {
    if (!editingSkuKey || imagePickerState) return;
    const handleEditPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data) return;
      for (const clipItem of Array.from(data.items)) {
        if (clipItem.kind === 'file' && clipItem.type.startsWith('image/')) {
          const file = clipItem.getAsFile();
          if (!file) continue;
          e.preventDefault();
          setPhotoError(null);
          setPhotoProcessing(true);
          void compressProductPhotoBlob(file)
            .then((compressed) => {
              setEditForm((prev) =>
                prev ? { ...prev, photoDataUrl: compressed, photoDirty: true } : prev
              );
            })
            .catch((err) => {
              setPhotoError(err instanceof Error ? err.message : 'Unable to process pasted image.');
            })
            .finally(() => {
              setPhotoProcessing(false);
            });
          return;
        }
      }
    };
    window.addEventListener('paste', handleEditPaste);
    return () => window.removeEventListener('paste', handleEditPaste);
  }, [editingSkuKey, imagePickerState]);

  const stockReportData = useMemo(() => {
    const lowItems = items
      .filter((i) => i.stockHealth === 'low_stock')
      .sort((a, b) => b.salesRevenue - a.salesRevenue || a.onHand - b.onHand);
    const outAll = items
      .filter((i) => i.stockHealth === 'out_of_stock' || i.stockHealth === 'negative')
      .sort((a, b) => a.onHand - b.onHand || b.salesRevenue - a.salesRevenue);
    const negCount = outAll.filter((i) => i.stockHealth === 'negative').length;
    const outCount = outAll.filter((i) => i.stockHealth === 'out_of_stock').length;
    return { lowItems, outAll, negCount, outCount };
  }, [items]);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!selectMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (selectMenuRef.current && !selectMenuRef.current.contains(e.target as Node)) {
        setSelectMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [selectMenuOpen]);

  useEffect(() => {
    if (!selectMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (bulkDeleteConfirmOpen) {
        setBulkDeleteConfirmOpen(false);
      } else if (selectMenuOpen) {
        setSelectMenuOpen(false);
      } else {
        setSelectMode(false);
        setSelectedCardKeys(new Set());
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectMode, selectMenuOpen, bulkDeleteConfirmOpen]);

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedCardKeys(new Set());
    setSelectMenuOpen(false);
    setBulkDeleteConfirmOpen(false);
  };

  const toggleCardSelection = (skuKey: string) => {
    setSelectedCardKeys((prev) => {
      const next = new Set(prev);
      if (next.has(skuKey)) {
        next.delete(skuKey);
      } else {
        next.add(skuKey);
      }
      return next;
    });
  };

  const handleCardPointerDown = (e: React.PointerEvent<HTMLElement>, skuKey: string) => {
    if (selectMode) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;

    clearLongPressTimer();
    longPressOriginRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressOriginRef.current = null;
      suppressNextClickRef.current = true;
      setSelectedSkuKey(null);
      setSelectMode(true);
      setSelectMenuOpen(false);
      setSelectedCardKeys(new Set([skuKey]));
      try {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          navigator.vibrate(15);
        }
      } catch {
        // ignore vibration errors on unsupported browsers
      }
    }, 480);
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (longPressTimerRef.current === null || !longPressOriginRef.current) return;
    const dx = e.clientX - longPressOriginRef.current.x;
    const dy = e.clientY - longPressOriginRef.current.y;
    if (Math.hypot(dx, dy) > 10) {
      clearLongPressTimer();
    }
  };

  const selectedItemsForBulk = useMemo(
    () => items.filter((item) => selectedCardKeys.has(normalizeSkuKey(item.sku))),
    [items, selectedCardKeys]
  );

  const handleConfirmBulkDelete = async () => {
    if (selectedItemsForBulk.length === 0) return;
    await onDeleteProducts(selectedItemsForBulk.map((item) => item.sku));
    exitSelectMode();
  };

  const handleBulkArchive = async () => {
    if (selectedItemsForBulk.length === 0) return;
    await onArchiveProducts(selectedItemsForBulk.map((item) => item.sku));
    exitSelectMode();
  };

  const rawProductByKey = useMemo(() => {
    const map = new Map<string, ProductRecord>();
    for (const p of allProducts) {
      map.set(normalizeSkuKey(p.sku), p);
    }
    return map;
  }, [allProducts]);

  const syncedProductByKey = useMemo(() => {
    const map = new Map<string, ProductRecord>();
    for (const p of syncedProducts) {
      map.set(normalizeSkuKey(p.sku), p);
    }
    return map;
  }, [syncedProducts]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.category) set.add(item.category);
    }
    return Array.from(set).sort((a, b) => compareNatural(a, b));
  }, [items]);

  const editCategoryOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (raw: string | undefined) => {
      const clean = (raw ?? '').trim();
      const key = clean.toUpperCase();
      if (clean && key !== 'UNCATEGORIZED' && !seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    };
    for (const item of items) add(item.category);
    for (const p of allProducts) add(p.category);
    return out.sort((a, b) => compareNatural(a, b));
  }, [items, allProducts]);

  const editLiquorOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const lt of liquorTypes) {
      const clean = lt.trim();
      const key = clean.toUpperCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    }
    const extras: string[] = [];
    for (const item of items) {
      const clean = (item.liquorType || '').trim();
      const key = clean.toUpperCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        extras.push(clean);
      }
    }
    extras.sort((a, b) => compareNatural(a, b));
    return [...out, ...extras];
  }, [liquorTypes, items]);

  const liquorOptions = useMemo(() => {
    return [...editLiquorOptions].sort((a, b) => compareNatural(a, b));
  }, [editLiquorOptions]);

  const vendorOptions = useMemo(() => {
    const map = new Map<string, { key: string; id: string; label: string }>();
    for (const item of items) {
      const rawId = String(item.vendorId ?? '').trim();
      const displayName = resolveVendorName(rawId, String(item.vendor ?? ''), vendorNames).trim();
      const vKey = normalizeVendorKey(rawId || displayName);
      if (!vKey || vKey === 'GENERAL' || vKey === 'UNKNOWN') continue;
      if (!map.has(vKey)) {
        const label =
          rawId && displayName && rawId.toUpperCase() !== displayName.toUpperCase()
            ? `${displayName} (${rawId})`
            : displayName || rawId;
        map.set(vKey, { key: vKey, id: rawId || vKey, label });
      }
    }
    return Array.from(map.values()).sort((a, b) => compareNatural(a.label, b.label));
  }, [items, vendorNames]);

  const kpis = useMemo(() => {
    let totalValue = 0;
    let totalUnits = 0;
    let lowCount = 0;
    let outOrNegCount = 0;
    for (const item of items) {
      totalValue += item.inventoryValue;
      totalUnits += item.onHand;
      if (item.stockHealth === 'low_stock') lowCount++;
      if (item.stockHealth === 'out_of_stock' || item.stockHealth === 'negative') outOrNegCount++;
    }
    return { totalValue, totalUnits, lowCount, outOrNegCount };
  }, [items]);

  const missingFieldCounts = useMemo(() => {
    let noPhoto = 0;
    let noLiquor = 0;
    for (const item of items) {
      let hasPhoto = Boolean(productPhotos[normalizeSkuKey(item.sku)]);
      if (!hasPhoto && item.linkedItems) {
        for (const ref of item.linkedItems) {
          if (productPhotos[normalizeSkuKey(ref.sku)]) {
            hasPhoto = true;
            break;
          }
        }
      }
      if (!hasPhoto) noPhoto++;
      if (String(item.liquorType ?? '').trim() === '') noLiquor++;
    }
    return { noPhoto, noLiquor };
  }, [items, productPhotos]);

  const { filtered, allTiedOnSortField } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (healthFilter === 'discontinued') {
        if (!item.discontinued) return false;
      } else if (healthFilter !== 'all' && item.stockHealth !== healthFilter) {
        return false;
      }
      if (abcFilter !== 'all' && item.abcTier !== abcFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (liquorFilter === '__unassigned__') {
        if (String(item.liquorType ?? '').trim() !== '') return false;
      } else if (liquorFilter !== 'all') {
        if (String(item.liquorType ?? '').trim().toUpperCase() !== liquorFilter.toUpperCase()) {
          return false;
        }
      }
      if (photoFilter !== 'all') {
        let hasPhoto = Boolean(productPhotos[normalizeSkuKey(item.sku)]);
        if (!hasPhoto && item.linkedItems) {
          for (const ref of item.linkedItems) {
            if (productPhotos[normalizeSkuKey(ref.sku)]) {
              hasPhoto = true;
              break;
            }
          }
        }
        if (photoFilter === 'no_photo' && hasPhoto) return false;
        if (photoFilter === 'has_photo' && !hasPhoto) return false;
      }
      if (vendorFilter !== 'all') {
        const rawId = String(item.vendorId ?? '').trim();
        const displayName = resolveVendorName(rawId, String(item.vendor ?? ''), vendorNames).trim();
        const vKey = normalizeVendorKey(rawId || displayName);
        if (vendorFilter === '__unassigned__') {
          if (vKey && vKey !== 'GENERAL' && vKey !== 'UNKNOWN') return false;
        } else if (vKey !== vendorFilter) {
          return false;
        }
      }
      if (q) {
        const displayVendor = resolveVendorName(
          String(item.vendorId ?? ''),
          String(item.vendor ?? ''),
          vendorNames
        );
        const altStr = (item.alternateSkus ?? []).join(' ');
        const linkedStr = (item.linkedItems ?? []).map((l) => `${l.sku} ${l.name}`).join(' ');
        const hay =
          `${item.sku} ${altStr} ${linkedStr} ${item.name} ${item.liquorType || ''} ${item.category} ${item.vendorId} ${displayVendor} ${item.upc}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const safeNum = (v: unknown): number => {
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? n : 0;
    };

    const getVendorIdValue = (item: EnrichedSkuItem): string => {
      const id = String(item.vendorId ?? '').trim();
      if (id && id.toLowerCase() !== 'general' && id.toLowerCase() !== 'unknown') return id;
      const v = String(item.vendor ?? '').trim();
      if (v && v.toLowerCase() !== 'general' && v.toLowerCase() !== 'unknown') return v;
      return '';
    };

    const getVendorNameValue = (item: EnrichedSkuItem): string => {
      const resolved = resolveVendorName(
        String(item.vendorId ?? ''),
        String(item.vendor ?? ''),
        vendorNames
      ).trim();
      if (!resolved || resolved.toLowerCase() === 'general' || resolved.toLowerCase() === 'unknown') {
        return '';
      }
      return resolved;
    };

    const getSortKey = (item: EnrichedSkuItem): string | number => {
      switch (sortField) {
        case 'sku':
          return String(item.sku ?? '').trim();
        case 'name':
          return String(item.name ?? '').trim();
        case 'vendorId':
          return getVendorIdValue(item);
        case 'vendorName':
          return getVendorNameValue(item);
        case 'liquorType':
          return String(item.liquorType ?? '').trim();
        case 'category':
          return String(item.category ?? '').trim();
        case 'inventoryValue':
        case 'onHand':
        case 'salesRevenue':
        case 'unitCost':
        case 'nightPrice':
        case 'retailPrice':
        case 'turnoverRate':
          return safeNum(item[sortField]);
      }
    };

    const isTextSort =
      sortField === 'sku' ||
      sortField === 'name' ||
      sortField === 'vendorId' ||
      sortField === 'vendorName' ||
      sortField === 'liquorType' ||
      sortField === 'category';

    list.sort((a, b) => {
      let cmp = 0;

      if (isTextSort) {
        const aVal = String(getSortKey(a));
        const bVal = String(getSortKey(b));
        if (!aVal && !bVal) cmp = 0;
        else if (!aVal) return 1;
        else if (!bVal) return -1;
        else cmp = compareNatural(aVal, bVal);
      } else {
        cmp = Number(getSortKey(a)) - Number(getSortKey(b));
      }

      if (cmp !== 0) {
        return sortAsc ? cmp : -cmp;
      }

      const tie =
        compareNatural(String(a.name ?? '').trim(), String(b.name ?? '').trim()) ||
        compareNatural(String(a.sku ?? '').trim(), String(b.sku ?? '').trim());
      return sortAsc ? tie : -tie;
    });

    let tied = false;
    if (list.length > 1) {
      const firstKey = getSortKey(list[0]);
      tied = list.every((it) => {
        const k = getSortKey(it);
        return isTextSort
          ? String(k).toLowerCase() === String(firstKey).toLowerCase()
          : Number(k) === Number(firstKey);
      });
    }

    return { filtered: list, allTiedOnSortField: tied };
  }, [
    items,
    search,
    healthFilter,
    abcFilter,
    liquorFilter,
    photoFilter,
    categoryFilter,
    vendorFilter,
    sortField,
    sortAsc,
    vendorNames,
    productPhotos,
  ]);

  const hasActiveFilters =
    search.trim() !== '' ||
    healthFilter !== 'all' ||
    abcFilter !== 'all' ||
    liquorFilter !== 'all' ||
    photoFilter !== 'all' ||
    categoryFilter !== 'all' ||
    vendorFilter !== 'all';

  const clearAllFilters = () => {
    setSearch('');
    setHealthFilter('all');
    setAbcFilter('all');
    setLiquorFilter('all');
    setPhotoFilter('all');
    setCategoryFilter('all');
    setVendorFilter('all');
    setPage(0);
  };

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visibleCards = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const goToPage = (targetPage: number) => {
    const clamped = Math.max(0, Math.min(pageCount - 1, targetPage));
    setPage(clamped);
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  };

  const paginationItems = useMemo(() => {
    const itemsList: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [];
    if (pageCount <= 7) {
      for (let i = 0; i < pageCount; i++) itemsList.push(i);
      return itemsList;
    }

    itemsList.push(0);
    const start = Math.max(1, safePage - 1);
    const end = Math.min(pageCount - 2, safePage + 1);

    if (start > 1) {
      itemsList.push('ellipsis-left');
    }
    for (let i = start; i <= end; i++) {
      itemsList.push(i);
    }
    if (end < pageCount - 2) {
      itemsList.push('ellipsis-right');
    }
    itemsList.push(pageCount - 1);
    return itemsList;
  }, [pageCount, safePage]);

  const itemByKey = useMemo(() => {
    const map = new Map<string, EnrichedSkuItem>();
    for (const it of items) {
      map.set(normalizeSkuKey(it.sku), it);
    }
    return map;
  }, [items]);

  const selectedSku = useMemo(() => {
    if (!selectedSkuKey) return null;
    return itemByKey.get(selectedSkuKey) ?? null;
  }, [itemByKey, selectedSkuKey]);

  const editingSku = useMemo(() => {
    if (!editingSkuKey) return null;
    return itemByKey.get(editingSkuKey) ?? null;
  }, [itemByKey, editingSkuKey]);

  const editNavInfo = useMemo(() => {
    if (!editingSkuKey) {
      return { index: -1, total: 0, prevItem: null as EnrichedSkuItem | null, nextItem: null as EnrichedSkuItem | null };
    }
    const liveQueue = editQueueKeys.filter((k) => itemByKey.has(k));
    const queue = liveQueue.length > 0 ? liveQueue : filtered.map((i) => normalizeSkuKey(i.sku));
    const idx = queue.indexOf(editingSkuKey);
    if (idx === -1) {
      return { index: -1, total: queue.length, prevItem: null as EnrichedSkuItem | null, nextItem: null as EnrichedSkuItem | null };
    }
    const prevKey = idx > 0 ? queue[idx - 1] : null;
    const nextKey = idx < queue.length - 1 ? queue[idx + 1] : null;
    return {
      index: idx,
      total: queue.length,
      prevItem: prevKey ? (itemByKey.get(prevKey) ?? null) : null,
      nextItem: nextKey ? (itemByKey.get(nextKey) ?? null) : null,
    };
  }, [editingSkuKey, editQueueKeys, itemByKey, filtered]);

  // Movements belonging to the selected SKU, any of its linked old SKUs, or any alternate SKUs
  const selectedSkuMovements = useMemo(() => {
    if (!selectedSku) return [];
    const matchSet = new Set<string>([normalizeSkuKey(selectedSku.sku)]);
    for (const ref of selectedSku.linkedItems ?? []) {
      matchSet.add(normalizeSkuKey(ref.sku));
    }
    for (const alt of selectedSku.alternateSkus ?? []) {
      matchSet.add(normalizeSkuKey(alt));
    }
    return movements
      .filter((m) => matchSet.has(normalizeSkuKey(m.sku)))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 25);
  }, [selectedSku, movements]);

  // Candidate items that can be linked INTO editingSku
  const linkCandidates = useMemo(() => {
    if (!editingSku) return [];
    const q = linkSearch.trim().toLowerCase();
    if (!q) return [];
    const curKey = normalizeSkuKey(editingSku.sku);
    return items
      .filter((cand) => {
        const cKey = normalizeSkuKey(cand.sku);
        if (cKey === curKey) return false;
        const hay = `${cand.sku} ${cand.name} ${cand.category} ${cand.liquorType || ''} ${(cand.alternateSkus ?? []).join(' ')}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 8);
  }, [editingSku, linkSearch, items]);

  // Candidate primary items that editingSku can be merged INTO
  const mergeTargetCandidates = useMemo(() => {
    if (!editingSku || !showMergeIntoOther) return [];
    const q = mergeTargetSearch.trim().toLowerCase();
    if (!q) return [];
    const curKey = normalizeSkuKey(editingSku.sku);
    return items
      .filter((cand) => {
        const cKey = normalizeSkuKey(cand.sku);
        if (cKey === curKey) return false;
        const hay = `${cand.sku} ${cand.name} ${cand.category} ${cand.liquorType || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 8);
  }, [editingSku, showMergeIntoOther, mergeTargetSearch, items]);

  const resolveItemPhoto = (item: EnrichedSkuItem): string | null => {
    const primaryPhoto = productPhotos[normalizeSkuKey(item.sku)];
    if (primaryPhoto) return primaryPhoto;
    for (const ref of item.linkedItems ?? []) {
      const linkedPhoto = productPhotos[normalizeSkuKey(ref.sku)];
      if (linkedPhoto) return linkedPhoto;
    }
    return null;
  };

  const loadItemIntoEditForm = (
    item: EnrichedSkuItem,
    freshVendorNames?: Record<string, string>,
    freshVendorTypes?: Record<string, VendorType>
  ) => {
    const key = normalizeSkuKey(item.sku);
    const rawBase = rawProductByKey.get(key);
    const existingPhoto = resolveItemPhoto(item);
    setEditingSkuKey(key);
    setEditForm(
      createEditFormState(
        item,
        freshVendorNames ?? vendorNames,
        freshVendorTypes ?? vendorTypes,
        editLiquorOptions,
        editCategoryOptions,
        rawBase?.onHand,
        existingPhoto
      )
    );
    setNewAltSkuInput('');
    setLinkSearch('');
    setMergeTargetSearch('');
    setShowMergeIntoOther(false);
    setConfirmDeleteOpen(false);
    setPhotoProcessing(false);
    setPhotoError(null);
    editScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  };

  const openEditDrawer = (item: EnrichedSkuItem) => {
    setSelectedSkuKey(null);
    const key = normalizeSkuKey(item.sku);
    const filteredKeys = filtered.map((i) => normalizeSkuKey(i.sku));
    const snapshotQueue = filteredKeys.includes(key)
      ? filteredKeys
      : items.map((i) => normalizeSkuKey(i.sku));
    setEditQueueKeys(snapshotQueue);
    loadItemIntoEditForm(item);
  };

  const closeEditDrawer = () => {
    setEditingSkuKey(null);
    setEditForm(null);
    setEditQueueKeys([]);
    setNewAltSkuInput('');
    setLinkSearch('');
    setMergeTargetSearch('');
    setShowMergeIntoOther(false);
    setConfirmDeleteOpen(false);
    setPhotoProcessing(false);
    setPhotoError(null);
  };

  const handlePhotoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(null);
    setPhotoProcessing(true);
    try {
      const compressed = await compressProductPhotoFile(file);
      setEditForm((prev) =>
        prev
          ? {
              ...prev,
              photoDataUrl: compressed,
              photoDirty: true,
            }
          : prev
      );
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setPhotoProcessing(false);
    }
  };

  const openSingleImagePicker = () => {
    if (!editingSku || !editForm) return;
    const liveLiquorType =
      editForm.liquorPreset === '__custom__'
        ? editForm.customLiquorType.trim()
        : editForm.liquorPreset.trim();
    const liveCategory =
      editForm.categoryPreset === '__custom__'
        ? editForm.customCategory.trim()
        : editForm.categoryPreset.trim();

    setImagePickerState({
      mode: 'single',
      items: [
        {
          sku: editingSku.sku,
          name: editForm.name.trim() || editingSku.name,
          liquorType: liveLiquorType || undefined,
          category: liveCategory || undefined,
          currentPhotoDataUrl: editForm.photoDataUrl,
        },
      ],
    });
  };

  const missingPhotoQueueItems = useMemo(() => {
    const hasAnyPhoto = (item: EnrichedSkuItem): boolean => {
      if (productPhotos[normalizeSkuKey(item.sku)]) return true;
      if (item.linkedItems) {
        for (const ref of item.linkedItems) {
          if (productPhotos[normalizeSkuKey(ref.sku)]) return true;
        }
      }
      return false;
    };
    const fromFiltered = filtered.filter((item) => !hasAnyPhoto(item));
    return fromFiltered.length > 0 ? fromFiltered : items.filter((item) => !hasAnyPhoto(item));
  }, [filtered, items, productPhotos]);

  const openBatchMissingPhotoPicker = () => {
    if (missingPhotoQueueItems.length === 0) return;
    setImagePickerState({
      mode: 'batch',
      items: missingPhotoQueueItems.map((item) => ({
        sku: item.sku,
        name: item.name,
        liquorType: item.liquorType || undefined,
        category: item.category || undefined,
        currentPhotoDataUrl: null,
      })),
    });
  };

  const handleConfirmDelete = async () => {
    if (!editingSku) return;
    const fallbackNext = editNavInfo.nextItem ?? editNavInfo.prevItem;
    await onDeleteProduct(editingSku.sku);
    setSelectedSkuKey(null);
    if (fallbackNext) {
      loadItemIntoEditForm(fallbackNext);
    } else {
      closeEditDrawer();
    }
  };

  const handleAddAltSku = () => {
    if (!editForm || !editingSku) return;
    const parts = newAltSkuInput
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    const primaryUpper = normalizeSkuKey(editingSku.sku);
    const existingUpper = new Set(editForm.alternateSkus.map((s) => normalizeSkuKey(s)));
    const nextAlts = [...editForm.alternateSkus];

    for (const part of parts) {
      const upper = normalizeSkuKey(part);
      if (upper && upper !== primaryUpper && !existingUpper.has(upper)) {
        existingUpper.add(upper);
        nextAlts.push(part.slice(0, 64));
      }
    }

    setEditForm({ ...editForm, alternateSkus: nextAlts });
    setNewAltSkuInput('');
  };

  const handleRemoveAltSku = (altToRemove: string) => {
    if (!editForm) return;
    const targetUpper = normalizeSkuKey(altToRemove);
    setEditForm({
      ...editForm,
      alternateSkus: editForm.alternateSkus.filter((a) => normalizeSkuKey(a) !== targetUpper),
    });
  };

  const saveCurrentEdit = async (): Promise<boolean> => {
    if (!editingSku || !editForm || isSavingEdit) return false;
    setIsSavingEdit(true);
    try {
      // Also include any pending alternate SKU typed in the input box
      const finalAltSkus = [...editForm.alternateSkus];
      if (newAltSkuInput.trim()) {
        const primaryUpper = normalizeSkuKey(editingSku.sku);
        const existingUpper = new Set(finalAltSkus.map((s) => normalizeSkuKey(s)));
        for (const part of newAltSkuInput
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)) {
          const upper = normalizeSkuKey(part);
          if (upper && upper !== primaryUpper && !existingUpper.has(upper)) {
            existingUpper.add(upper);
            finalAltSkus.push(part.slice(0, 64));
          }
        }
      }

      const finalLiquorType =
        editForm.liquorPreset === '__custom__'
          ? editForm.customLiquorType.trim()
          : editForm.liquorPreset.trim();

      const finalCategory =
        (editForm.categoryPreset === '__custom__'
          ? editForm.customCategory.trim()
          : editForm.categoryPreset.trim()) || 'Uncategorized';

      const parsedOnHand = Number(editForm.onHand);
      const parsedReorder = Number(editForm.reorderPoint);
      const parsedCaseSize = Math.round(Number(editForm.caseSize));
      const parsedCost = Number(editForm.unitCost);
      const parsedRetail = Number(editForm.retailPrice);
      const parsedNight = Number(editForm.nightPrice);

      const cleanVendorId = editForm.vendorId.trim();
      const cleanVendorName = editForm.vendorName.trim();
      const vendorKey = cleanVendorId || cleanVendorName;

      const skuKey = normalizeSkuKey(editingSku.sku);
      const rawBase = rawProductByKey.get(skuKey);
      const syncedBase = syncedProductByKey.get(skuKey);
      const fallbackOnHand = rawBase ? rawBase.onHand : editingSku.onHand;

      const resolvedOnHand = Number.isFinite(parsedOnHand) ? parsedOnHand : fallbackOnHand;
      const resolvedReorder =
        Number.isFinite(parsedReorder) && parsedReorder >= 0
          ? parsedReorder
          : editingSku.reorderPoint;
      const resolvedCaseSize =
        Number.isFinite(parsedCaseSize) && parsedCaseSize >= 1
          ? parsedCaseSize
          : normalizeCaseSize(editingSku.caseSize);
      const resolvedCost =
        Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : editingSku.unitCost;
      const resolvedRetail =
        Number.isFinite(parsedRetail) && parsedRetail >= 0
          ? parsedRetail
          : editingSku.retailPrice;
      const resolvedNight =
        Number.isFinite(parsedNight) && parsedNight >= 0
          ? parsedNight
          : (editingSku.nightPrice ?? 0);

      const nearlyEqual = (a: number, b: number) => Math.abs(a - b) < 0.0005;

      // Only store overrides for values that differ from the raw synced DBF product
      // so future DBF syncs keep updating quantities, costs, and prices automatically.
      const nextName = editForm.name.trim() || editingSku.name;
      const nextVendor = cleanVendorName || cleanVendorId || 'General';
      const nextUpc = editForm.upc.trim();

      const override: ProductOverride = {
        name: syncedBase && nextName === syncedBase.name ? undefined : nextName,
        liquorType:
          syncedBase && finalLiquorType === (syncedBase.liquorType ?? '')
            ? undefined
            : finalLiquorType,
        category: syncedBase && finalCategory === syncedBase.category ? undefined : finalCategory,
        vendorId: syncedBase && cleanVendorId === syncedBase.vendorId ? undefined : cleanVendorId,
        vendor: syncedBase && nextVendor === syncedBase.vendor ? undefined : nextVendor,
        onHand:
          syncedBase && nearlyEqual(resolvedOnHand, syncedBase.onHand)
            ? undefined
            : resolvedOnHand,
        reorderPoint:
          syncedBase && nearlyEqual(resolvedReorder, syncedBase.reorderPoint)
            ? undefined
            : resolvedReorder,
        caseSize:
          syncedBase && resolvedCaseSize === normalizeCaseSize(syncedBase.caseSize)
            ? undefined
            : resolvedCaseSize,
        unitCost:
          syncedBase && nearlyEqual(resolvedCost, syncedBase.unitCost)
            ? undefined
            : resolvedCost,
        retailPrice:
          syncedBase && nearlyEqual(resolvedRetail, syncedBase.retailPrice)
            ? undefined
            : resolvedRetail,
        nightPrice:
          syncedBase && nearlyEqual(resolvedNight, Number(syncedBase.nightPrice) || 0)
            ? undefined
            : resolvedNight,
        upc: syncedBase && nextUpc === syncedBase.upc ? undefined : nextUpc,
        alternateSkus:
          finalAltSkus.length === 0 && (syncedBase?.alternateSkus ?? []).length === 0
            ? undefined
            : finalAltSkus,
        discontinued:
          editForm.discontinued === Boolean(syncedBase?.discontinued)
            ? undefined
            : editForm.discontinued,
      };

      if (editForm.photoDirty) {
        await onSaveProductPhoto(editingSku.sku, editForm.photoDataUrl);
      }

      await onSaveProductOverride(
        editingSku.sku,
        override,
        vendorKey
          ? {
              vendorKey,
              vendorName: cleanVendorName,
              vendorType: editForm.vendorType,
            }
          : undefined
      );
      return true;
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleSaveEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await saveCurrentEdit();
    if (ok) {
      closeEditDrawer();
    }
  };

  const handleSaveAndNavigate = async (direction: 'prev' | 'next') => {
    const targetItem = direction === 'prev' ? editNavInfo.prevItem : editNavInfo.nextItem;
    if (!targetItem || !editForm) return;

    const cleanVendorId = editForm.vendorId.trim();
    const cleanVendorName = editForm.vendorName.trim();
    const vKey = normalizeVendorKey(cleanVendorId || cleanVendorName);
    const nextVendorNames = { ...vendorNames };
    const nextVendorTypes = { ...vendorTypes };
    if (vKey) {
      if (cleanVendorName) nextVendorNames[vKey] = cleanVendorName;
      else delete nextVendorNames[vKey];
      nextVendorTypes[vKey] = editForm.vendorType;
    }

    const ok = await saveCurrentEdit();
    if (ok) {
      loadItemIntoEditForm(targetItem, nextVendorNames, nextVendorTypes);
    }
  };

  const handleResetEdit = async () => {
    if (!editingSku) return;
    await onResetProductOverride(editingSku.sku);
    closeEditDrawer();
  };

  const handleArchiveFromEdit = async () => {
    if (!editingSku) return;
    const skuToArchive = editingSku.sku;
    const nextItem = editNavInfo.nextItem ?? editNavInfo.prevItem;
    await onArchiveProduct(skuToArchive);
    if (nextItem) {
      loadItemIntoEditForm(nextItem);
    } else {
      closeEditDrawer();
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-white border border-slate-200 rounded-lg p-5 h-24 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="bg-white border border-slate-200 rounded-lg p-5 h-48 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    if (archivedCount > 0) {
      return (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto mt-8">
          <h2 className="text-xl font-bold text-slate-900 mb-2">All synced products are archived</h2>
          <p className="text-sm text-slate-600 leading-relaxed mb-6">
            You have {archivedCount.toLocaleString()} archived{' '}
            {archivedCount === 1 ? 'product' : 'products'} hidden from Stock Levels while keeping
            their sales history intact. Open Settings to view or unarchive them.
          </p>
          <button
            type="button"
            onClick={onGoToSettings}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Archive className="w-4 h-4" />
            Manage Archived Products
          </button>
        </div>
      );
    }

    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto mt-8">
        <h2 className="text-xl font-bold text-slate-900 mb-2">No inventory synced yet</h2>
        <p className="text-sm text-slate-600 leading-relaxed mb-6">
          Select your local Microbiz folder containing{' '}
          <span className="font-mono text-slate-800">product.dbf</span>,{' '}
          <span className="font-mono text-slate-800">invoice.dbf</span>, and{' '}
          <span className="font-mono text-slate-800">po_hi.dbf</span> to populate real-time stock
          levels and cost valuations.
        </p>
        <button
          type="button"
          onClick={onGoToSync}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
        >
          <FolderSync className="w-4 h-4" />
          Open Local Sync
        </button>
      </div>
    );
  }

  // Live preview calculations for the Edit form (Nighttime Price is default, fallback to Daytime Price)
  const previewCost = editForm ? Math.max(0, Number(editForm.unitCost) || 0) : 0;
  const previewRetail = editForm ? Math.max(0, Number(editForm.retailPrice) || 0) : 0;
  const previewNight = editForm ? Math.max(0, Number(editForm.nightPrice) || 0) : 0;
  const previewDefaultPrice = previewNight > 0 ? previewNight : previewRetail;
  const linkedOnHandSum = (editingSku?.linkedItems ?? []).reduce((sum, l) => sum + l.onHand, 0);
  const previewOnHand = (editForm ? Number(editForm.onHand) || 0 : 0) + linkedOnHandSum;
  const previewMarginPct =
    previewDefaultPrice > 0 ? ((previewDefaultPrice - previewCost) / previewDefaultPrice) * 100 : 0;
  const previewInvValue = previewOnHand * previewCost;

  const totalLinkedCount = Object.keys(skuLinks).length;

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Total Inventory Valuation</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCompactCurrency(kpis.totalValue)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatCurrency(kpis.totalValue)} at cost
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Tracked Catalog SKUs</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {items.length.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatNumber(kpis.totalUnits, 1)} units
            {totalLinkedCount > 0 ? ` · ${totalLinkedCount} linked` : ''}
            {archivedCount > 0 ? ` · ${archivedCount} archived` : ''}
          </p>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setActiveStockReport('low_stock')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setActiveStockReport('low_stock');
            }
          }}
          className="bg-white border border-slate-200 hover:border-amber-300 hover:shadow-sm rounded-lg p-5 transition-all cursor-pointer group focus:outline-none focus:ring-2 focus:ring-amber-500/40"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 group-hover:text-amber-800 transition-colors">
              Low Stock Watchlist
            </p>
            <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-amber-600 transition-colors shrink-0" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1.5">
            {kpis.lowCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1">At or below reorder point · View report</p>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setOutReportFilter('all');
            setActiveStockReport('out_or_negative');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setOutReportFilter('all');
              setActiveStockReport('out_or_negative');
            }
          }}
          className="bg-white border border-slate-200 hover:border-red-300 hover:shadow-sm rounded-lg p-5 transition-all cursor-pointer group focus:outline-none focus:ring-2 focus:ring-red-500/40"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 group-hover:text-red-800 transition-colors">
              Out / Negative Stock
            </p>
            <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-red-600 transition-colors shrink-0" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1.5">
            {kpis.outOrNegCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1">Requires count verification · View report</p>
        </div>
      </div>

      {/* Filter & Sort bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative min-w-[240px] flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Search SKU, alt SKU, old name, liquor type, vendor..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', 'All'],
                  ['in_stock', 'In Stock'],
                  ['low_stock', 'Low'],
                  ['out_of_stock', 'Out'],
                  ['negative', 'Negative'],
                  ['discontinued', 'Discontinued'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setHealthFilter(key);
                    setPage(0);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    healthFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
              {filtered.length.toLocaleString()} products
              {allTiedOnSortField && sortField !== 'name' ? (
                <span className="font-sans text-slate-400">
                  {' '}· equal {SORT_FIELD_LABELS[sortField]} (sorted by name)
                </span>
              ) : null}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
              >
                Clear filters
              </button>
            )}
            <button
              type="button"
              onClick={() => exportStockCsv(filtered, vendorNames)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => exportStockPdf(filtered, vendorNames)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Export PDF
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2.5">
            {categories.length > 0 && (
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(0);
                }}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none max-w-[190px]"
              >
                <option value="all">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter by liquor type"
              value={liquorFilter}
              onChange={(e) => {
                setLiquorFilter(e.target.value);
                setPage(0);
              }}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="all">All Liquor Types</option>
              <option value="__unassigned__">Unassigned Liquor Type</option>
              {liquorOptions.map((lt) => (
                <option key={lt} value={lt}>
                  {lt}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by ABC tier"
              value={abcFilter}
              onChange={(e) => {
                setAbcFilter(e.target.value as 'all' | AbcTier);
                setPage(0);
              }}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="all">All ABC Tiers</option>
              <option value="A">Class A</option>
              <option value="B">Class B</option>
              <option value="C">Class C</option>
            </select>

            {vendorOptions.length > 0 && (
              <select
                aria-label="Filter by vendor"
                value={vendorFilter}
                onChange={(e) => {
                  setVendorFilter(e.target.value);
                  setPage(0);
                }}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none max-w-[210px]"
              >
                <option value="all">All Vendors</option>
                <option value="__unassigned__">Unassigned Vendor</option>
                {vendorOptions.map((v) => (
                  <option key={v.key} value={v.key}>
                    {v.label}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              aria-pressed={photoFilter === 'no_photo'}
              onClick={() => {
                setPhotoFilter((prev) => (prev === 'no_photo' ? 'all' : 'no_photo'));
                setPage(0);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                photoFilter === 'no_photo'
                  ? 'bg-blue-50 text-blue-800 border-blue-300 font-semibold'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
              }`}
            >
              <ImageOff className="w-3.5 h-3.5 shrink-0" />
              <span>No Picture</span>
              <span className="font-mono tabular-nums text-[11px] opacity-75">
                ({missingFieldCounts.noPhoto.toLocaleString()})
              </span>
            </button>

            <button
              type="button"
              aria-pressed={liquorFilter === '__unassigned__'}
              onClick={() => {
                setLiquorFilter((prev) => (prev === '__unassigned__' ? 'all' : '__unassigned__'));
                setPage(0);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                liquorFilter === '__unassigned__'
                  ? 'bg-blue-50 text-blue-800 border-blue-300 font-semibold'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
              }`}
            >
              <Tag className="w-3.5 h-3.5 shrink-0" />
              <span>No Liquor Type</span>
              <span className="font-mono tabular-nums text-[11px] opacity-75">
                ({missingFieldCounts.noLiquor.toLocaleString()})
              </span>
            </button>

            {missingPhotoQueueItems.length > 0 && (
              <button
                type="button"
                onClick={openBatchMissingPhotoPicker}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span>Find Missing Photos</span>
                <span className="font-mono tabular-nums text-[11px] opacity-85">
                  ({missingPhotoQueueItems.length.toLocaleString()})
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="stock-sort-select" className="text-xs text-slate-500 whitespace-nowrap">
              Sort by
            </label>
            <select
              id="stock-sort-select"
              aria-label="Sort products by"
              value={sortField}
              onChange={(e) => {
                const next = e.target.value as SortField;
                setSortField(next);
                setSortAsc(
                  next === 'name' ||
                    next === 'sku' ||
                    next === 'vendorId' ||
                    next === 'vendorName' ||
                    next === 'liquorType' ||
                    next === 'category'
                );
                setPage(0);
              }}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none cursor-pointer"
            >
              <option value="inventoryValue">Inventory Value</option>
              <option value="onHand">On Hand Qty</option>
              <option value="salesRevenue">Sales Revenue</option>
              <option value="vendorId">Vendor ID</option>
              <option value="vendorName">Vendor Name</option>
              <option value="name">Product Name</option>
              <option value="liquorType">Liquor Type</option>
              <option value="category">Category</option>
              <option value="sku">SKU</option>
              <option value="unitCost">Unit Cost</option>
              <option value="nightPrice">Nighttime Price</option>
              <option value="retailPrice">Daytime Price</option>
              <option value="turnoverRate">Turnover</option>
            </select>
            <button
              type="button"
              onClick={() => {
                setSortAsc((prev) => !prev);
                setPage(0);
              }}
              aria-label={sortAsc ? 'Sort descending' : 'Sort ascending'}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowDownUp className="w-3.5 h-3.5" />
              {sortAsc ? 'Asc' : 'Desc'}
            </button>
          </div>
        </div>
      </div>

      {/* Product Card Grid */}
      {visibleCards.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
          No products match your active filters.
        </div>
      ) : (
        <div className={`grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 ${selectMode ? 'pb-20' : ''}`}>
          {visibleCards.map((item) => {
            const skuKey = normalizeSkuKey(item.sku);
            const isChecked = selectedCardKeys.has(skuKey);
            const health = HEALTH_LABEL[item.stockHealth];
            const displayVendor = resolveVendorName(item.vendorId ?? '', item.vendor, vendorNames);
            const vType = resolveVendorType(item.vendorId ?? '', displayVendor, vendorTypes);
            const photoUrl = resolveItemPhoto(item);

            return (
              <article
                key={skuKey}
                onPointerDown={(e) => handleCardPointerDown(e, skuKey)}
                onPointerMove={handleCardPointerMove}
                onPointerUp={clearLongPressTimer}
                onPointerLeave={clearLongPressTimer}
                onPointerCancel={clearLongPressTimer}
                onContextMenu={(e) => {
                  if (selectMode || longPressTimerRef.current !== null || suppressNextClickRef.current) {
                    e.preventDefault();
                  }
                }}
                onClick={() => {
                  if (suppressNextClickRef.current) {
                    suppressNextClickRef.current = false;
                    return;
                  }
                  if (selectMode) {
                    toggleCardSelection(skuKey);
                  } else {
                    setSelectedSkuKey(skuKey);
                  }
                }}
                className={`rounded-lg p-5 flex flex-col justify-between gap-4 cursor-pointer transition-all select-none ${
                  selectMode && isChecked
                    ? 'bg-blue-50/35 border-2 border-blue-600 shadow-sm ring-2 ring-blue-600/15'
                    : selectMode
                      ? 'bg-white border border-slate-200 hover:border-blue-400 shadow-xs'
                      : 'bg-white border border-slate-200/90 hover:border-slate-300 shadow-xs hover:shadow-sm'
                }`}
              >
                {/* Header: Prominent SKU + Class Badge + Status + Edit/Checkbox */}
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-base font-bold tracking-tight text-slate-900 break-all">
                          {item.sku}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[11px] font-mono font-semibold border rounded-md whitespace-nowrap ${ABC_BADGE_STYLE[item.abcTier]}`}
                        >
                          Class {item.abcTier}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                        <span className={`font-medium ${health.className}`}>{health.text}</span>
                        {item.discontinued && (
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-300 rounded">
                            Discontinued
                          </span>
                        )}
                      </div>
                    </div>

                    {selectMode ? (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        aria-label={isChecked ? `Deselect ${item.name}` : `Select ${item.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCardSelection(skuKey);
                        }}
                        className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors shrink-0 ${
                          isChecked
                            ? 'bg-blue-700 border-2 border-blue-700 text-white'
                            : 'bg-white border-2 border-slate-300 hover:border-blue-500'
                        }`}
                      >
                        {isChecked && <Check className="w-4 h-4 stroke-[2.5]" />}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditDrawer(item);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-blue-600 hover:text-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                    )}
                  </div>

                  <div className="flex items-start gap-3">
                    {photoUrl && (
                      <div className="w-14 h-14 rounded-lg border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                        <img
                          src={photoUrl}
                          alt={item.name}
                          loading="lazy"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <h3 className="text-base font-semibold text-slate-900 leading-snug line-clamp-2">
                        {item.name}
                      </h3>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs mt-1.5">
                        <div className="min-w-0 truncate">
                          <span className="text-slate-400">Category: </span>
                          <span className="font-medium text-slate-700">
                            {item.category || 'Uncategorized'}
                          </span>
                        </div>
                        <div className="min-w-0 truncate">
                          <span className="text-slate-400">Liquor Type: </span>
                          <span
                            className={
                              item.liquorType ? 'font-medium text-slate-700' : 'text-slate-400'
                            }
                          >
                            {item.liquorType || 'Unassigned'}
                          </span>
                        </div>
                      </div>
                      <p className="flex items-center gap-1.5 text-xs text-slate-500 mt-1 min-w-0">
                        <VendorTypeIcon type={vType} />
                        <span className="truncate">
                          {displayVendor}
                          {item.vendorId && item.vendorId !== displayVendor ? ` [${item.vendorId}]` : ''}
                        </span>
                      </p>
                    </div>
                  </div>
                </div>

                {/* Stock, Cost & Pricing metrics */}
                <div className="space-y-3 pt-3.5 border-t border-slate-100">
                  <div className="grid grid-cols-3 gap-x-3">
                    <div>
                      <p className="text-[11px] font-medium text-slate-500">On Hand</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {formatNumber(item.onHand, 2)}
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                        Par {formatNumber(item.reorderPoint, 1)}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-slate-500">Unit Cost</p>
                      <p className="text-sm font-semibold font-mono tabular-nums text-slate-800 mt-0.5">
                        {formatCurrency(item.unitCost)}
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                        Case {normalizeCaseSize(item.caseSize)}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="text-[11px] font-medium text-slate-500">Inv. Value</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {formatCurrency(item.inventoryValue)}
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {item.marginPct.toFixed(1)}% ({item.nightPrice > 0 ? 'night' : 'day'})
                      </p>
                    </div>
                  </div>

                  {/* Day Price (left) & Night Price (right) */}
                  <div className="grid grid-cols-2 gap-x-4 pt-3 border-t border-slate-100">
                    <div>
                      <p className="text-[11px] font-medium text-slate-500">Day Price</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-slate-800 mt-0.5">
                        {item.retailPrice > 0 ? formatCurrency(item.retailPrice) : '—'}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="text-[11px] font-medium text-slate-500">Night Price</p>
                      <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {item.nightPrice > 0 ? formatCurrency(item.nightPrice) : '—'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Card footer */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 font-mono tabular-nums truncate">
                    {item.turnoverRate > 0
                      ? `${item.turnoverRate.toFixed(1)}x turnover${
                          item.daysOnHand !== null ? ` · ${item.daysOnHand}d DOH` : ''
                        }`
                      : 'No sales velocity'}
                  </span>
                  <span
                    className={`font-medium whitespace-nowrap shrink-0 ${
                      selectMode
                        ? isChecked
                          ? 'text-blue-700 font-semibold'
                          : 'text-slate-400'
                        : 'text-blue-700'
                    }`}
                  >
                    {selectMode ? (isChecked ? 'Selected' : 'Tap to select') : 'Details'}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Select Mode Floating Action Bar & Menu */}
      {selectMode && (
        <div
          role="region"
          aria-label="Product selection actions"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-2rem)]"
        >
          <div className="bg-slate-900 text-white rounded-xl shadow-xl border border-slate-700/80 px-3.5 py-2.5 flex items-center gap-3">
            <div className="flex items-center gap-2 pl-1">
              <span className="w-5 h-5 rounded-md bg-blue-600 text-white flex items-center justify-center shrink-0">
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              </span>
              <span className="text-xs sm:text-sm font-semibold whitespace-nowrap font-mono tabular-nums">
                {selectedItemsForBulk.length} selected
              </span>
            </div>

            <div className="h-5 w-px bg-slate-700 shrink-0" />

            <button
              type="button"
              onClick={() => {
                const visibleKeys = visibleCards.map((c) => normalizeSkuKey(c.sku));
                const allVisibleSelected =
                  visibleKeys.length > 0 && visibleKeys.every((k) => selectedCardKeys.has(k));
                setSelectedCardKeys((prev) => {
                  const next = new Set(prev);
                  if (allVisibleSelected) {
                    for (const k of visibleKeys) next.delete(k);
                  } else {
                    for (const k of visibleKeys) next.add(k);
                  }
                  return next;
                });
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              {visibleCards.length > 0 &&
              visibleCards.every((c) => selectedCardKeys.has(normalizeSkuKey(c.sku)))
                ? 'Deselect Page'
                : 'Select Page'}
            </button>

            {/* Actions Menu Dropdown */}
            <div ref={selectMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={selectMenuOpen}
                onClick={() => setSelectMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap"
              >
                Actions
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${selectMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {selectMenuOpen && (
                <div
                  role="menu"
                  className="absolute bottom-full right-0 mb-2 w-56 bg-white text-slate-900 border border-slate-200 rounded-lg shadow-xl py-1.5 z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={selectedItemsForBulk.length === 0}
                    onClick={() => {
                      setSelectMenuOpen(false);
                      setSelectedCardKeys(new Set());
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-between"
                  >
                    <span>Clear Selection</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={selectedItemsForBulk.length === 0}
                    onClick={() => {
                      setSelectMenuOpen(false);
                      void handleBulkArchive();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2"
                  >
                    <Archive className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                    <span>
                      Archive Selected
                      {selectedItemsForBulk.length > 0 ? ` (${selectedItemsForBulk.length})` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={selectedItemsForBulk.length === 0}
                    onClick={() => {
                      setSelectMenuOpen(false);
                      setBulkDeleteConfirmOpen(true);
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40 flex items-center gap-2"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Delete Selected
                      {selectedItemsForBulk.length > 0 ? ` (${selectedItemsForBulk.length})` : ''}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={exitSelectMode}
              aria-label="Exit select mode"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              Done
            </button>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteConfirmOpen && selectedItemsForBulk.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setBulkDeleteConfirmOpen(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="bulk-delete-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="p-5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5 text-red-600" />
                </div>
                <div className="min-w-0">
                  <h2 id="bulk-delete-title" className="text-base font-bold text-slate-900">
                    Delete {selectedItemsForBulk.length}{' '}
                    {selectedItemsForBulk.length === 1 ? 'product' : 'products'}?
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {selectedItemsForBulk.length === 1
                      ? 'This item will be removed from Stock Levels, Order Suggestions, and ABC & Turnover, and will stay hidden on future DBF syncs. You can restore it anytime in Settings.'
                      : 'These items will be removed from Stock Levels, Order Suggestions, and ABC & Turnover, and will stay hidden on future DBF syncs. You can restore them anytime in Settings.'}
                  </p>
                </div>
              </div>

              <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100 bg-slate-50/70">
                {selectedItemsForBulk.slice(0, 8).map((item) => (
                  <div
                    key={normalizeSkuKey(item.sku)}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-medium text-slate-800 truncate">{item.name}</span>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">
                      {item.sku}
                    </span>
                  </div>
                ))}
                {selectedItemsForBulk.length > 8 && (
                  <div className="px-3 py-2 text-[11px] font-medium text-slate-500 text-center">
                    + {selectedItemsForBulk.length - 8} more{' '}
                    {selectedItemsForBulk.length - 8 === 1 ? 'item' : 'items'}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setBulkDeleteConfirmOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmBulkDelete()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete {selectedItemsForBulk.length}{' '}
                {selectedItemsForBulk.length === 1 ? 'Product' : 'Products'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pagination */}
      {filtered.length > 0 && (
        <nav
          aria-label="Product pages"
          className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600"
        >
          <span className="font-mono tabular-nums text-slate-600">
            Showing {(safePage * PAGE_SIZE + 1).toLocaleString()}–
            {Math.min((safePage + 1) * PAGE_SIZE, filtered.length).toLocaleString()} of{' '}
            {filtered.length.toLocaleString()} products · Page {safePage + 1} of {pageCount}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => goToPage(safePage - 1)}
              className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 hover:border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer transition-colors"
            >
              Previous
            </button>

            <div className="flex items-center gap-1">
              {paginationItems.map((entry) =>
                typeof entry === 'number' ? (
                  <button
                    key={entry}
                    type="button"
                    aria-label={`Page ${entry + 1}`}
                    aria-current={entry === safePage ? 'page' : undefined}
                    onClick={() => goToPage(entry)}
                    className={`min-w-[32px] h-8 px-2 font-mono tabular-nums text-xs rounded-md border transition-colors cursor-pointer ${
                      entry === safePage
                        ? 'bg-blue-700 text-white border-blue-700 font-semibold'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    {entry + 1}
                  </button>
                ) : (
                  <span
                    key={entry}
                    aria-hidden="true"
                    className="px-1.5 text-slate-400 select-none font-mono"
                  >
                    …
                  </span>
                )
              )}
            </div>

            <button
              type="button"
              disabled={safePage >= pageCount - 1}
              onClick={() => goToPage(safePage + 1)}
              className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 hover:border-slate-300 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer transition-colors"
            >
              Next
            </button>
          </div>
        </nav>
      )}

      {/* Full-Screen Edit Product View */}
      {editingSku && editForm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit Product ${editingSku.name}`}
          className="fixed inset-0 z-50 bg-slate-50 flex flex-col"
        >
          <form onSubmit={handleSaveEditSubmit} className="flex-1 min-h-0 flex flex-col">
            {/* Top Bar */}
            <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-4 shrink-0">
              <div className="max-w-6xl w-full mx-auto flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono">Edit Product · SKU {editingSku.sku}</span>
                    {editNavInfo.index >= 0 && editNavInfo.total > 0 && (
                      <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 rounded">
                        {editNavInfo.index + 1} of {editNavInfo.total}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-mono font-semibold border rounded ${ABC_BADGE_STYLE[editingSku.abcTier]}`}
                    >
                      Class {editingSku.abcTier}
                    </span>
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 mt-1 truncate">
                    {editForm.name.trim() || editingSku.name}
                  </h2>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="hidden md:flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
                    <span>
                      Value <strong className="text-slate-900">{formatCurrency(previewInvValue)}</strong>
                    </span>
                    <span className="text-slate-300">|</span>
                    <span>
                      Margin <strong className="text-slate-900">{previewMarginPct.toFixed(1)}%</strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="Close edit screen"
                    onClick={closeEditDrawer}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                    <span className="hidden sm:inline">Close</span>
                  </button>
                </div>
              </div>
            </header>

            {/* Scrollable Full-Screen Form Body */}
            <div ref={editScrollRef} className="flex-1 overflow-y-auto">
              <div className="max-w-6xl w-full mx-auto px-4 sm:px-8 py-6 space-y-6">
                {confirmDeleteOpen && (
                  <div
                    role="alertdialog"
                    aria-modal="true"
                    aria-labelledby="delete-product-title"
                    className="rounded-xl border border-red-200 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <div className="text-xs leading-relaxed">
                        <p id="delete-product-title" className="font-semibold text-red-900">
                          Delete {editingSku.name}?
                        </p>
                        <p className="text-red-800 mt-0.5">
                          SKU <span className="font-mono font-semibold">{editingSku.sku}</span> will
                          be removed from Stock Levels, Order Suggestions, and ABC &amp; Turnover,
                          and will stay hidden on future DBF syncs. You can restore deleted items
                          anytime in Settings.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteOpen(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmDelete()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Confirm Delete
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Left Column: Identity + Stock, Case Size & Pricing */}
                  <div className="lg:col-span-7 space-y-6">
                    {/* Card 1: Product Identity & Classification */}
                    <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Product Details &amp; Classification
                      </h3>

                      {/* Product Name */}
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">
                          Product Name
                        </label>
                        <input
                          type="text"
                          required
                          value={editForm.name}
                          onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>

                      {/* Liquor Type + Category */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Liquor Type
                          </label>
                          <select
                            value={editForm.liquorPreset}
                            onChange={(e) =>
                              setEditForm({ ...editForm, liquorPreset: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          >
                            <option value="">Not specified</option>
                            {editLiquorOptions.map((lt) => (
                              <option key={lt} value={lt}>
                                {lt}
                              </option>
                            ))}
                            <option value="__custom__">Custom type...</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Category
                          </label>
                          <select
                            value={editForm.categoryPreset}
                            onChange={(e) =>
                              setEditForm({ ...editForm, categoryPreset: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          >
                            <option value="">Uncategorized</option>
                            {editCategoryOptions.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                            <option value="__custom__">Custom category...</option>
                          </select>
                        </div>
                      </div>

                      {editForm.liquorPreset === '__custom__' && (
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Custom Liquor Type
                          </label>
                          <input
                            type="text"
                            value={editForm.customLiquorType}
                            onChange={(e) =>
                              setEditForm({ ...editForm, customLiquorType: e.target.value })
                            }
                            placeholder="e.g., Japanese Whisky, Amaro, Mezcal..."
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                      )}

                      {editForm.categoryPreset === '__custom__' && (
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Custom Category
                          </label>
                          <input
                            type="text"
                            value={editForm.customCategory}
                            onChange={(e) =>
                              setEditForm({ ...editForm, customCategory: e.target.value })
                            }
                            placeholder="e.g., Spirits, Wine, Beer, Mixers..."
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                      )}

                      {/* Optional Product Photo */}
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">
                          Product Photo <span className="text-slate-400 font-normal">(optional)</span>
                        </label>
                        <div className="flex items-center gap-3.5 p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                          <div className="w-16 h-16 rounded-lg border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                            {editForm.photoDataUrl ? (
                              <img
                                src={editForm.photoDataUrl}
                                alt={editForm.name || editingSku.name}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <ImageIcon className="w-6 h-6 text-slate-300" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                ref={photoInputRef}
                                type="file"
                                accept="image/*"
                                onChange={(e) => void handlePhotoFileSelected(e)}
                                className="hidden"
                              />
                              <button
                                type="button"
                                disabled={photoProcessing}
                                onClick={openSingleImagePicker}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                              >
                                <Search className="w-3.5 h-3.5" />
                                Find Photo
                              </button>
                              <button
                                type="button"
                                disabled={photoProcessing}
                                onClick={() => photoInputRef.current?.click()}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:border-blue-600 hover:text-blue-700 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                {photoProcessing
                                  ? 'Processing...'
                                  : editForm.photoDataUrl
                                    ? 'Upload New'
                                    : 'Upload Photo'}
                              </button>
                              {editForm.photoDataUrl && (
                                <button
                                  type="button"
                                  disabled={photoProcessing}
                                  onClick={() => {
                                    setPhotoError(null);
                                    setEditForm({
                                      ...editForm,
                                      photoDataUrl: null,
                                      photoDirty: true,
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Remove
                                </button>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 leading-snug">
                              Search web photos, upload a file, or press Ctrl+V to paste an image.
                              Saved locally on this device.
                            </p>
                            {photoError && (
                              <p className="text-[11px] font-medium text-red-700">{photoError}</p>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Discontinued toggle */}
                      <label
                        htmlFor="edit-product-discontinued"
                        className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                          editForm.discontinued
                            ? 'bg-slate-100 border-slate-300'
                            : 'bg-slate-50/70 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          id="edit-product-discontinued"
                          type="checkbox"
                          checked={editForm.discontinued}
                          onChange={(e) =>
                            setEditForm({ ...editForm, discontinued: e.target.checked })
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                        />
                        <div className="text-xs leading-relaxed">
                          <span className="font-semibold text-slate-900">Discontinued</span>
                          <p className="text-slate-500 mt-0.5">
                            Mark this item as discontinued so it is excluded from Order Suggestions.
                          </p>
                        </div>
                      </label>
                    </section>

                    {/* Card 2: Stock, Case Size & Pricing */}
                    <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">
                          Stock, Case Size &amp; Pricing
                        </h3>
                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          Value {formatCurrency(previewInvValue)} · {previewMarginPct.toFixed(1)}%
                          margin
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            On Hand Qty{linkedOnHandSum !== 0 ? ' (Primary)' : ''}
                          </label>
                          <input
                            type="number"
                            step="any"
                            value={editForm.onHand}
                            onChange={(e) => setEditForm({ ...editForm, onHand: e.target.value })}
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                          {linkedOnHandSum !== 0 ? (
                            <p className="text-[11px] text-slate-500 font-mono mt-1">
                              +{formatNumber(linkedOnHandSum, 2)} from linked items
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-400 mt-1">
                              Refreshed from product.dbf on sync
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Reorder Point
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={editForm.reorderPoint}
                            onChange={(e) =>
                              setEditForm({ ...editForm, reorderPoint: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Case Size <span className="text-slate-400 font-normal">(min order)</span>
                          </label>
                          <input
                            type="number"
                            step="1"
                            min="1"
                            value={editForm.caseSize}
                            onChange={(e) => setEditForm({ ...editForm, caseSize: e.target.value })}
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                          <p className="text-[11px] text-slate-400 mt-1">
                            Units/case · min order qty
                          </p>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Unit Cost ($)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={editForm.unitCost}
                            onChange={(e) => setEditForm({ ...editForm, unitCost: e.target.value })}
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Nighttime Price ($){' '}
                            <span className="text-slate-400 font-normal">(default)</span>
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={editForm.nightPrice}
                            onChange={(e) =>
                              setEditForm({ ...editForm, nightPrice: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Daytime Price ($)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={editForm.retailPrice}
                            onChange={(e) =>
                              setEditForm({ ...editForm, retailPrice: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                      </div>
                    </section>
                  </div>

                  {/* Right Column: Vendor & Barcode, Alternate SKUs, Link Old Items */}
                  <div className="lg:col-span-5 space-y-6">
                    {/* Card 3: Vendor & Barcode */}
                    <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
                      <h3 className="text-sm font-semibold text-slate-900">Vendor &amp; Barcode</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Vendor ID (po_hi match)
                          </label>
                          <input
                            type="text"
                            value={editForm.vendorId}
                            onChange={(e) => setEditForm({ ...editForm, vendorId: e.target.value })}
                            placeholder="e.g., VND-01"
                            className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Vendor Classification
                          </label>
                          <select
                            value={editForm.vendorType}
                            onChange={(e) =>
                              setEditForm({ ...editForm, vendorType: e.target.value as VendorType })
                            }
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          >
                            <option value="supplier">Supplier</option>
                            <option value="department">Department (At Cost)</option>
                            <option value="breakage">Breakage (Loss)</option>
                            <option value="theft">Theft (Loss)</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            Vendor Name
                          </label>
                          <input
                            type="text"
                            value={editForm.vendorName}
                            onChange={(e) =>
                              setEditForm({ ...editForm, vendorName: e.target.value })
                            }
                            placeholder="Display name for this vendor"
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">
                            UPC / Barcode
                          </label>
                          <input
                            type="text"
                            value={editForm.upc}
                            onChange={(e) => setEditForm({ ...editForm, upc: e.target.value })}
                            placeholder="Barcode number"
                            className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        Edits, alternate SKUs, and item links are saved locally on this device and
                        preserved automatically when you re-sync your Microbiz DBF files.
                      </p>
                    </section>

                    {/* Card 4: Alternate SKUs */}
                    <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Alternate SKUs</h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Add distributor codes, retired SKUs, or secondary item codes. Sales and PO
                          rows matching any alternate SKU automatically roll up into this product.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={newAltSkuInput}
                          onChange={(e) => setNewAltSkuInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddAltSku();
                            }
                          }}
                          placeholder="Add alternate SKU (or comma-separated)..."
                          className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddAltSku}
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      </div>

                      {editForm.alternateSkus.length > 0 && (
                        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                          {editForm.alternateSkus.map((alt) => (
                            <div
                              key={alt}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-mono text-slate-800">{alt}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveAltSku(alt)}
                                className="text-slate-400 hover:text-red-700 p-0.5 cursor-pointer"
                                aria-label={`Remove alternate SKU ${alt}`}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Card 5: Link Old Items / Duplicate SKUs */}
                    <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          Link Old Items / Duplicate SKUs
                        </h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Link older items (under previous names or SKUs) into this product to
                          combine their stock counts, sales revenue, ABC rank, and PO history.
                        </p>
                      </div>

                      {/* Currently linked old items */}
                      {editingSku.linkedItems.length > 0 && (
                        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                          {editingSku.linkedItems.map((ref) => (
                            <div
                              key={ref.sku}
                              className="px-3 py-2 flex items-center justify-between gap-3 text-xs bg-slate-50"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 truncate">{ref.name}</div>
                                <div className="font-mono text-[11px] text-slate-500">
                                  SKU {ref.sku} · {formatNumber(ref.onHand, 2)} on hand
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void onUnlinkSku(ref.sku)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-red-700 bg-white border border-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Unlink className="w-3 h-3" />
                                Unlink
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Search to link another catalog item into this one */}
                      <div className="space-y-2">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={linkSearch}
                            onChange={(e) => setLinkSearch(e.target.value)}
                            placeholder="Search an old product name or SKU to link here..."
                            className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                          />
                        </div>

                        {linkSearch.trim() !== '' && (
                          <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-48 overflow-y-auto bg-white">
                            {linkCandidates.length === 0 ? (
                              <p className="px-3 py-2.5 text-xs text-slate-500">
                                No other catalog items match &ldquo;{linkSearch.trim()}&rdquo;.
                              </p>
                            ) : (
                              linkCandidates.map((cand) => (
                                <div
                                  key={cand.sku}
                                  className="px-3 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                                >
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-900 truncate">
                                      {cand.name}
                                    </div>
                                    <div className="font-mono text-[11px] text-slate-500">
                                      SKU {cand.sku} · {formatNumber(cand.onHand, 2)} on hand
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void onLinkSku(cand.sku, editingSku.sku);
                                      setLinkSearch('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    <Link2 className="w-3 h-3" />
                                    Link
                                  </button>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>

                      {/* Reverse option: merge THIS old item into another primary item */}
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setShowMergeIntoOther((prev) => !prev)}
                          className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                        >
                          {showMergeIntoOther
                            ? 'Hide merge option'
                            : 'Is this an old item? Link it into a newer product instead'}
                        </button>

                        {showMergeIntoOther && (
                          <div className="mt-2 space-y-2">
                            <input
                              type="text"
                              value={mergeTargetSearch}
                              onChange={(e) => setMergeTargetSearch(e.target.value)}
                              placeholder="Search the primary product to merge this item into..."
                              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                            />
                            {mergeTargetSearch.trim() !== '' && (
                              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-44 overflow-y-auto bg-white">
                                {mergeTargetCandidates.length === 0 ? (
                                  <p className="px-3 py-2.5 text-xs text-slate-500">
                                    No matching products found.
                                  </p>
                                ) : (
                                  mergeTargetCandidates.map((target) => (
                                    <div
                                      key={target.sku}
                                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                                    >
                                      <div className="min-w-0">
                                        <div className="font-medium text-slate-900 truncate">
                                          {target.name}
                                        </div>
                                        <div className="font-mono text-[11px] text-slate-500">
                                          SKU {target.sku}
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          await onLinkSku(editingSku.sku, target.sku);
                                          closeEditDrawer();
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                                      >
                                        Merge Here
                                      </button>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </section>
                  </div>
                </div>
              </div>
            </div>

            {/* Sticky Bottom Action & Navigation Bar */}
            <footer className="bg-white border-t border-slate-200 px-4 sm:px-8 py-3.5 shrink-0">
              <div className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSavingEdit}
                    title="Hide from Stock Levels & Ordering while keeping all sales history"
                    onClick={() => void handleArchiveFromEdit()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5 text-slate-500" />
                    Archive
                  </button>
                  <button
                    type="button"
                    disabled={isSavingEdit}
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                  {productOverrides[normalizeSkuKey(editingSku.sku)] && (
                    <button
                      type="button"
                      disabled={isSavingEdit}
                      onClick={() => void handleResetEdit()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset to DBF
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isSavingEdit}
                    onClick={closeEditDrawer}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={!editNavInfo.prevItem || isSavingEdit}
                    title={
                      editNavInfo.prevItem
                        ? `Save & go to previous: ${editNavInfo.prevItem.name} (${editNavInfo.prevItem.sku})`
                        : 'Already on the first product'
                    }
                    onClick={() => void handleSaveAndNavigate('prev')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous
                  </button>

                  <button
                    type="submit"
                    disabled={isSavingEdit}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save &amp; Close
                  </button>

                  <button
                    type="button"
                    disabled={!editNavInfo.nextItem || isSavingEdit}
                    title={
                      editNavInfo.nextItem
                        ? `Save & go to next: ${editNavInfo.nextItem.name} (${editNavInfo.nextItem.sku})`
                        : 'Already on the last product'
                    }
                    onClick={() => void handleSaveAndNavigate('next')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Next
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </footer>
          </form>
        </div>
      )}

      {/* SKU Detail Slide-over Drawer */}
      {selectedSku && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/30"
          role="dialog"
          aria-modal="true"
          aria-label={`Details for ${selectedSku.name}`}
          onClick={() => setSelectedSkuKey(null)}
        >
          <div
            className="w-full max-w-lg bg-white h-full border-l border-slate-200 overflow-y-auto p-6 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div className="flex items-start gap-3.5 min-w-0">
                {resolveItemPhoto(selectedSku) && (
                  <div className="w-16 h-16 rounded-lg border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                    <img
                      src={resolveItemPhoto(selectedSku) ?? ''}
                      alt={selectedSku.name}
                      className="w-full h-full object-contain"
                    />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="font-mono text-xs text-slate-500">
                    SKU {selectedSku.sku} · Class {selectedSku.abcTier}
                  </p>
                  <h2 className="text-lg font-bold text-slate-900 mt-1">{selectedSku.name}</h2>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1.5">
                    <span>
                      <span className="text-slate-400">Category: </span>
                      <span className="font-medium text-slate-800">
                        {selectedSku.category || 'Uncategorized'}
                      </span>
                    </span>
                    <span>
                      <span className="text-slate-400">Liquor Type: </span>
                      <span className={selectedSku.liquorType ? 'font-medium text-slate-800' : 'text-slate-400'}>
                        {selectedSku.liquorType || 'Unassigned'}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                    <span>
                      {HEALTH_LABEL[selectedSku.stockHealth].text}
                      {selectedSku.upc ? ` · UPC ${selectedSku.upc}` : ''}
                    </span>
                    {selectedSku.discontinued && (
                      <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-300 rounded">
                        Discontinued · Excluded from Orders
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  title="Hide from Stock Levels & Ordering while keeping all sales history"
                  onClick={async () => {
                    const sku = selectedSku.sku;
                    setSelectedSkuKey(null);
                    await onArchiveProduct(sku);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5 text-slate-500" />
                  Archive
                </button>
                <button
                  type="button"
                  onClick={() => openEditDrawer(selectedSku)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
                <button
                  type="button"
                  aria-label="Close item details"
                  onClick={() => setSelectedSkuKey(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Alternate SKUs & Linked Old Items summary */}
            {(selectedSku.alternateSkus.length > 0 || selectedSku.linkedItems.length > 0) && (
              <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                {selectedSku.alternateSkus.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-slate-500">Alternate SKUs</p>
                    <p className="text-xs font-mono text-slate-900 mt-1">
                      {selectedSku.alternateSkus.join(' · ')}
                    </p>
                  </div>
                )}

                {selectedSku.linkedItems.length > 0 && (
                  <div className={selectedSku.alternateSkus.length > 0 ? 'pt-2.5 border-t border-slate-100' : ''}>
                    <p className="text-xs font-medium text-slate-500 mb-2">
                      Linked Old Items ({selectedSku.linkedItems.length})
                    </p>
                    <div className="divide-y divide-slate-100">
                      {selectedSku.linkedItems.map((ref) => (
                        <div
                          key={ref.sku}
                          className="py-1.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-slate-900">{ref.name}</span>
                            <span className="font-mono text-slate-500 ml-1.5">
                              ({ref.sku} · {formatNumber(ref.onHand, 2)} on hand)
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void onUnlinkSku(ref.sku)}
                            className="text-xs font-medium text-slate-500 hover:text-red-700 whitespace-nowrap shrink-0"
                          >
                            Unlink
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Vendor Name & Classification */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-medium text-slate-500">
                  Assigned Vendor {selectedSku.vendorId ? `· ID ${selectedSku.vendorId}` : ''}
                </p>
                <select
                  aria-label={`Classification for ${selectedSku.vendor}`}
                  value={resolveVendorType(
                    selectedSku.vendorId ?? '',
                    resolveVendorName(selectedSku.vendorId ?? '', selectedSku.vendor, vendorNames),
                    vendorTypes
                  )}
                  onChange={(e) =>
                    onChangeVendorType(
                      selectedSku.vendorId || selectedSku.vendor,
                      e.target.value as VendorType
                    )
                  }
                  className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:border-blue-600 focus:outline-none"
                >
                  <option value="supplier">Supplier</option>
                  <option value="department">Department (At Cost)</option>
                  <option value="breakage">Breakage (Loss)</option>
                  <option value="theft">Theft (Loss)</option>
                </select>
              </div>
              <input
                type="text"
                key={selectedSku.vendorId || selectedSku.vendor}
                defaultValue={resolveVendorName(
                  selectedSku.vendorId ?? '',
                  selectedSku.vendor,
                  vendorNames
                )}
                onBlur={(e) =>
                  onChangeVendorName(
                    selectedSku.vendorId || selectedSku.vendor,
                    e.target.value.trim()
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                }}
                placeholder="Enter vendor name..."
                className="w-full px-3 py-1.5 text-sm font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            {/* Cost & Stock breakdown */}
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="border border-slate-200 rounded-lg p-3.5">
                <p className="text-xs text-slate-500">On Hand</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatNumber(selectedSku.onHand, 2)}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  Reorder at {formatNumber(selectedSku.reorderPoint, 1)} · Case{' '}
                  {normalizeCaseSize(selectedSku.caseSize)} (min order)
                </p>
              </div>
              <div className="border border-slate-200 rounded-lg p-3.5">
                <p className="text-xs text-slate-500">Inventory Value</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatCurrency(selectedSku.inventoryValue)}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  Cost {formatCurrency(selectedSku.unitCost)} · Night{' '}
                  {selectedSku.nightPrice > 0 ? formatCurrency(selectedSku.nightPrice) : '—'} · Day{' '}
                  {selectedSku.retailPrice > 0 ? formatCurrency(selectedSku.retailPrice) : '—'}
                </p>
              </div>
              <div className="border border-slate-200 rounded-lg p-3.5">
                <p className="text-xs text-slate-500">Period Sales</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatCurrency(selectedSku.salesRevenue)}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  {formatNumber(selectedSku.salesUnits, 1)} units ·{' '}
                  {selectedSku.revenueSharePct.toFixed(2)}% share
                </p>
              </div>
              <div className="border border-slate-200 rounded-lg p-3.5">
                <p className="text-xs text-slate-500">Annualized Turnover</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {selectedSku.turnoverRate > 0 ? `${selectedSku.turnoverRate.toFixed(2)}x` : '—'}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  {selectedSku.daysOnHand !== null
                    ? `${selectedSku.daysOnHand} days on hand`
                    : 'No sales velocity'}
                </p>
              </div>
            </div>

            {/* On-demand Cost History chart & log */}
            <ItemCostHistoryPanel
              item={selectedSku}
              movements={allMovements}
              sales={allSales}
              trackedHistory={costHistory}
              vendorNames={vendorNames}
            />

            {/* Recent PO / Receiving & Transfer activity */}
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Recent PO, Transfer &amp; Loss Activity (po_hi.dbf)
              </h3>
              {selectedSkuMovements.length === 0 ? (
                <p className="text-xs text-slate-500 border border-slate-200 rounded-lg p-4">
                  No receiving or outflow records found for this SKU or its linked SKUs.
                </p>
              ) : (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {selectedSkuMovements.map((m, idx) => {
                    const mName = resolveVendorName(m.vendorId ?? '', m.source, vendorNames);
                    const mType = resolveVendorType(m.vendorId ?? '', mName, vendorTypes, m.qty < 0);
                    const isFromLinked =
                      normalizeSkuKey(m.sku) !== normalizeSkuKey(selectedSku.sku);
                    return (
                      <div
                        key={`${m.poNo}-${m.sku}-${idx}`}
                        className="px-3.5 py-2.5 flex items-center justify-between text-xs gap-3"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            {mName}
                            {m.vendorId && m.vendorId !== mName ? ` (${m.vendorId})` : ''} ·{' '}
                            {VENDOR_TYPE_META[mType].shortLabel}
                          </div>
                          <div className="text-slate-500 font-mono tabular-nums">
                            {m.date || 'No date'} · Ref {m.poNo}
                            {isFromLinked ? ` · via SKU ${m.sku}` : ''}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div
                            className={
                              m.qty >= 0
                                ? 'font-semibold text-emerald-700'
                                : mType === 'breakage' || mType === 'theft'
                                  ? 'font-semibold text-red-700'
                                  : 'font-semibold text-amber-700'
                            }
                          >
                            {m.qty >= 0 ? `+${formatNumber(m.qty, 2)}` : formatNumber(m.qty, 2)}
                          </div>
                          <div className="text-slate-500">{formatCurrency(m.extCost)}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="text-[11px] text-slate-400 mt-2">
                Matched Vendor ID: {normalizeVendorKey(selectedSku.vendorId || selectedSku.vendor)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Low Stock / Out & Negative Stock Report Modal */}
      {activeStockReport && (() => {
        const isLow = activeStockReport === 'low_stock';
        const baseList = isLow ? stockReportData.lowItems : stockReportData.outAll;
        const reportItems = isLow
          ? baseList
          : outReportFilter === 'negative'
            ? baseList.filter((i) => i.stockHealth === 'negative')
            : outReportFilter === 'out_of_stock'
              ? baseList.filter((i) => i.stockHealth === 'out_of_stock')
              : baseList;
        const totalReportSales = reportItems.reduce((sum, i) => sum + Math.max(0, i.salesRevenue), 0);

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4"
            onClick={() => setActiveStockReport(null)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="stock-report-modal-title"
          >
            <div
              className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[85vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 ${isLow ? 'text-amber-600' : 'text-red-600'}`}
                    />
                    <h3
                      id="stock-report-modal-title"
                      className="text-base font-semibold text-slate-900"
                    >
                      {isLow ? 'Low Stock Watchlist Report' : 'Out / Negative Stock Report'}
                    </h3>
                    <span
                      className={`font-mono text-xs font-semibold px-2 py-0.5 rounded border ${
                        isLow
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-red-50 text-red-700 border-red-200'
                      }`}
                    >
                      {baseList.length.toLocaleString()} SKUs
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {isLow
                      ? 'Products currently at or below their reorder point · Ranked by period sales revenue'
                      : 'Products with zero or negative on-hand counts requiring stock verification'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveStockReport(null)}
                  aria-label="Close report"
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                {isLow ? (
                  <div className="text-xs text-slate-500">
                    Showing{' '}
                    <span className="font-mono font-semibold text-slate-800">
                      {reportItems.length.toLocaleString()}
                    </span>{' '}
                    low-stock products
                  </div>
                ) : (
                  <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                    {(
                      [
                        ['all', `All (${stockReportData.outAll.length})`],
                        ['negative', `Negative (${stockReportData.negCount})`],
                        ['out_of_stock', `Out of Stock (${stockReportData.outCount})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setOutReportFilter(key)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          outReportFilter === key
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="text-xs text-slate-600">
                  Combined period sales:{' '}
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {formatCurrency(totalReportSales)}
                  </span>
                </div>
              </div>

              <div className="flex-1 overflow-auto">
                {reportItems.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-500">
                    No products match this watchlist filter.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                      <tr className="text-xs font-semibold text-slate-600">
                        <th className="py-2.5 px-4">Product</th>
                        <th className="py-2.5 px-3 text-center whitespace-nowrap">Class</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">On Hand</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Reorder Pt</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Unit Cost</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Sales Revenue</th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">Days On Hand</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {reportItems.map((item) => {
                        const resolvedVendor = resolveVendorName(
                          item.vendorId ?? '',
                          item.vendor,
                          vendorNames
                        );
                        return (
                          <tr
                            key={item.sku}
                            onClick={() => {
                              setActiveStockReport(null);
                              setSelectedSkuKey(normalizeSkuKey(item.sku));
                            }}
                            className="hover:bg-slate-50 cursor-pointer"
                          >
                            <td className="py-2.5 px-4 max-w-[300px]">
                              <div className="font-medium text-slate-900 truncate">{item.name}</div>
                              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                                <span className="font-mono">{item.sku}</span>
                                {item.category && <span>· {item.category}</span>}
                                {item.liquorType && <span>· {item.liquorType}</span>}
                                {resolvedVendor && <span>· {resolvedVendor}</span>}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono font-bold rounded border ${ABC_BADGE_STYLE[item.abcTier]}`}
                              >
                                {item.abcTier}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`text-xs font-semibold ${HEALTH_LABEL[item.stockHealth].className}`}
                              >
                                {HEALTH_LABEL[item.stockHealth].text}
                              </span>
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                item.onHand <= 0 ? 'text-red-700' : 'text-amber-700'
                              }`}
                            >
                              {formatNumber(item.onHand, 1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {item.reorderPoint > 0 ? formatNumber(item.reorderPoint, 1) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {formatCurrency(item.unitCost)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                              {formatCurrency(item.salesRevenue)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {item.daysOnHand !== null ? `${item.daysOnHand}d` : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={reportItems.length === 0}
                    onClick={() => exportStockCsv(reportItems, vendorNames)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    disabled={reportItems.length === 0}
                    onClick={() =>
                      exportStockPdf(reportItems, vendorNames, {
                        title: isLow
                          ? 'Low Stock Watchlist Report'
                          : 'Out / Negative Stock Report',
                        subtitle: isLow
                          ? `${reportItems.length.toLocaleString()} products at or below reorder point`
                          : `${reportItems.length.toLocaleString()} products with zero or negative stock`,
                        fileSlug: isLow
                          ? `low_stock_watchlist_${new Date().toISOString().slice(0, 10)}`
                          : `out_negative_stock_${new Date().toISOString().slice(0, 10)}`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-40"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Export PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setAbcFilter('all');
                      setLiquorFilter('all');
                      setCategoryFilter('all');
                      setVendorFilter('all');
                      setHealthFilter(
                        isLow
                          ? 'low_stock'
                          : outReportFilter === 'negative'
                            ? 'negative'
                            : 'out_of_stock'
                      );
                      setPage(0);
                      setActiveStockReport(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg cursor-pointer"
                  >
                    Filter Cards View
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveStockReport(null)}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {imagePickerState && (
        <ProductImagePickerModal
          mode={imagePickerState.mode}
          items={imagePickerState.items}
          onClose={() => setImagePickerState(null)}
          onSelectPhoto={async (sku, dataUrl) => {
            if (imagePickerState.mode === 'single') {
              setPhotoError(null);
              setEditForm((prev) =>
                prev
                  ? {
                      ...prev,
                      photoDataUrl: dataUrl,
                      photoDirty: true,
                    }
                  : prev
              );
            } else {
              await onSaveProductPhoto(sku, dataUrl);
            }
          }}
        />
      )}
    </div>
  );
}
