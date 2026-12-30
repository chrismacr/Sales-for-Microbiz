import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Download,
  FileText,
  FolderSync,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  buildOrderSuggestions,
  compareNatural,
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  type OrderPriority,
  type OrderSuggestionItem,
} from '../lib/analytics';
import { exportOrderSuggestionsCsv, exportOrderSuggestionsPdf } from '../lib/exporters';
import type { AbcTier, EnrichedSkuItem, ProductOverride, VendorType } from '../types/inventory';

interface OrderingSuggestionsViewProps {
  items: EnrichedSkuItem[];
  periodDays: number;
  periodLabel: string;
  vendorTypes: Record<string, VendorType>;
  vendorNames: Record<string, string>;
  liquorTypes: string[];
  onSaveProductOverride: (sku: string, override: ProductOverride) => Promise<void> | void;
  onSelectProductSku?: (sku: string) => void;
  onGoToSync: () => void;
  onNotify: (msg: string) => void;
}

type OrderSortField =
  | 'priority'
  | 'vendorId'
  | 'vendorName'
  | 'daysLeft'
  | 'estimatedCost'
  | 'orderQty'
  | 'name'
  | 'category'
  | 'liquorType';

const PRIORITY_META: Record<OrderPriority, { label: string; className: string }> = {
  urgent: { label: 'Urgent', className: 'text-red-700 font-semibold' },
  soon: { label: 'Reorder Soon', className: 'text-amber-700 font-semibold' },
  planned: { label: 'Planned', className: 'text-slate-700 font-medium' },
};

const PRIORITY_RANK: Record<OrderPriority, number> = { urgent: 0, soon: 1, planned: 2 };
const ABC_RANK: Record<AbcTier, number> = { A: 0, B: 1, C: 2 };

export function OrderingSuggestionsView({
  items,
  periodDays,
  periodLabel,
  vendorTypes,
  vendorNames,
  liquorTypes,
  onSaveProductOverride,
  onSelectProductSku,
  onGoToSync,
  onNotify,
}: OrderingSuggestionsViewProps) {
  const [targetDaysCover, setTargetDaysCover] = useState<number>(14);
  const [leadTimeDays, setLeadTimeDays] = useState<number>(3);
  const [includeTransfers, setIncludeTransfers] = useState<boolean>(true);
  const [includeNonSuppliers, setIncludeNonSuppliers] = useState<boolean>(false);

  const [vendorFilter, setVendorFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | OrderPriority>('all');
  const [abcFilter, setAbcFilter] = useState<'all' | AbcTier>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [liquorFilter, setLiquorFilter] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [sortField, setSortField] = useState<OrderSortField>('priority');
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  // User-adjusted order quantities keyed by SKU uppercase (so user can adjust cases or set to 0)
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, number>>({});
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [caseSizeDrafts, setCaseSizeDrafts] = useState<Record<string, string>>({});

  const allSuggestions = useMemo(
    () =>
      buildOrderSuggestions({
        items,
        periodDays,
        targetDaysCover,
        leadTimeDays,
        includeTransfersInDemand: includeTransfers,
        includeNonSuppliers,
        vendorTypes,
        vendorNames,
      }),
    [
      items,
      periodDays,
      targetDaysCover,
      leadTimeDays,
      includeTransfers,
      includeNonSuppliers,
      vendorTypes,
      vendorNames,
    ]
  );

  const getEffectiveQty = (s: OrderSuggestionItem): number => {
    const key = s.item.sku.toUpperCase();
    const ov = qtyOverrides[key];
    if (ov === undefined) return s.suggestedQty;
    if (ov <= 0) return 0;
    return Math.max(s.caseSize, ov);
  };

  // Distinct vendor rollups for the vendor filter dropdown & quick vendor cards
  const vendorRollups = useMemo(() => {
    const map = new Map<
      string,
      {
        vendorKey: string;
        vendorId: string;
        vendorName: string;
        itemCount: number;
        urgentCount: number;
        totalUnits: number;
        estimatedCost: number;
      }
    >();

    for (const s of allSuggestions) {
      const qty = getEffectiveQty(s);
      const cur = map.get(s.vendorKey) ?? {
        vendorKey: s.vendorKey,
        vendorId: s.vendorId,
        vendorName: s.vendorName,
        itemCount: 0,
        urgentCount: 0,
        totalUnits: 0,
        estimatedCost: 0,
      };
      cur.itemCount += 1;
      if (s.priority === 'urgent') cur.urgentCount += 1;
      cur.totalUnits += qty;
      cur.estimatedCost += qty * s.item.unitCost;
      map.set(s.vendorKey, cur);
    }

    return Array.from(map.values()).sort((a, b) =>
      a.vendorId.localeCompare(b.vendorId, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [allSuggestions, qtyOverrides]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of allSuggestions) {
      if (s.item.category?.trim()) set.add(s.item.category.trim());
    }
    return Array.from(set).sort((a, b) => compareNatural(a, b));
  }, [allSuggestions]);

  const liquorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const lt of liquorTypes) {
      const clean = lt.trim();
      if (clean && !map.has(clean.toUpperCase())) map.set(clean.toUpperCase(), clean);
    }
    for (const s of allSuggestions) {
      const clean = (s.item.liquorType || '').trim();
      if (clean && !map.has(clean.toUpperCase())) map.set(clean.toUpperCase(), clean);
    }
    return Array.from(map.values()).sort((a, b) => compareNatural(a, b));
  }, [allSuggestions, liquorTypes]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allSuggestions
      .filter((s) => {
        if (vendorFilter !== 'all' && s.vendorKey !== vendorFilter) return false;
        if (priorityFilter !== 'all' && s.priority !== priorityFilter) return false;
        if (abcFilter !== 'all' && s.item.abcTier !== abcFilter) return false;
        if (categoryFilter !== 'all' && (s.item.category || '').trim() !== categoryFilter) {
          return false;
        }
        if (liquorFilter === '__unassigned__') {
          if ((s.item.liquorType || '').trim()) return false;
        } else if (
          liquorFilter !== 'all' &&
          (s.item.liquorType || '').trim().toUpperCase() !== liquorFilter.toUpperCase()
        ) {
          return false;
        }
        if (q) {
          const altStr = (s.item.alternateSkus ?? []).join(' ');
          const hay =
            `${s.item.sku} ${altStr} ${s.item.name} ${s.item.category || ''} ${s.item.liquorType || ''} ${s.vendorId} ${s.vendorName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((s) => {
        const orderQty = getEffectiveQty(s);
        return {
          suggestion: s,
          orderQty,
          lineCost: Number((orderQty * s.item.unitCost).toFixed(2)),
        };
      });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'priority') {
        cmp =
          PRIORITY_RANK[a.suggestion.priority] - PRIORITY_RANK[b.suggestion.priority] ||
          ABC_RANK[a.suggestion.item.abcTier] - ABC_RANK[b.suggestion.item.abcTier] ||
          b.lineCost - a.lineCost;
      } else if (sortField === 'vendorId') {
        cmp = compareNatural(
          String(a.suggestion.vendorId ?? '').trim(),
          String(b.suggestion.vendorId ?? '').trim()
        );
      } else if (sortField === 'vendorName') {
        cmp = compareNatural(
          String(a.suggestion.vendorName ?? '').trim(),
          String(b.suggestion.vendorName ?? '').trim()
        );
      } else if (sortField === 'daysLeft') {
        const aDays = a.suggestion.daysUntilStockout ?? 99999;
        const bDays = b.suggestion.daysUntilStockout ?? 99999;
        cmp = aDays - bDays;
      } else if (sortField === 'estimatedCost') {
        cmp = a.lineCost - b.lineCost;
      } else if (sortField === 'orderQty') {
        cmp = a.orderQty - b.orderQty;
      } else if (sortField === 'category') {
        cmp = compareNatural(
          String(a.suggestion.item.category ?? '').trim(),
          String(b.suggestion.item.category ?? '').trim()
        );
      } else if (sortField === 'liquorType') {
        cmp = compareNatural(
          String(a.suggestion.item.liquorType ?? '').trim(),
          String(b.suggestion.item.liquorType ?? '').trim()
        );
      } else {
        cmp = compareNatural(
          String(a.suggestion.item.name ?? '').trim(),
          String(b.suggestion.item.name ?? '').trim()
        );
      }
      if (cmp !== 0) {
        return sortAsc ? cmp : -cmp;
      }
      const tie =
        compareNatural(
          String(a.suggestion.item.name ?? '').trim(),
          String(b.suggestion.item.name ?? '').trim()
        ) ||
        compareNatural(
          String(a.suggestion.item.sku ?? '').trim(),
          String(b.suggestion.item.sku ?? '').trim()
        );
      return sortAsc ? tie : -tie;
    });

    return list;
  }, [
    allSuggestions,
    vendorFilter,
    priorityFilter,
    abcFilter,
    categoryFilter,
    liquorFilter,
    search,
    sortField,
    sortAsc,
    qtyOverrides,
  ]);

  const kpis = useMemo(() => {
    let activeItems = 0;
    let urgentCount = 0;
    let totalUnits = 0;
    let totalCost = 0;
    const activeVendors = new Set<string>();

    for (const r of filteredRows) {
      if (r.orderQty > 0) {
        activeItems += 1;
        totalUnits += r.orderQty;
        totalCost += r.lineCost;
        activeVendors.add(r.suggestion.vendorKey);
        if (r.suggestion.priority === 'urgent') urgentCount += 1;
      }
    }

    return {
      activeItems,
      urgentCount,
      totalUnits,
      totalCost,
      vendorCount: activeVendors.size,
    };
  }, [filteredRows]);

  const selectedVendorObj = useMemo(
    () => vendorRollups.find((v) => v.vendorKey === vendorFilter) ?? null,
    [vendorRollups, vendorFilter]
  );

  const activeVendorLabel = selectedVendorObj
    ? selectedVendorObj.vendorName !== selectedVendorObj.vendorId
      ? `${selectedVendorObj.vendorName} (${selectedVendorObj.vendorId})`
      : selectedVendorObj.vendorId
    : 'All Vendors';

  const hasQtyEdits = Object.keys(qtyOverrides).length > 0;

  const handleQtyChange = (s: OrderSuggestionItem, raw: string) => {
    const key = s.item.sku.toUpperCase();
    setQtyDrafts((prev) => ({ ...prev, [key]: raw }));
    if (raw.trim() === '') {
      setQtyOverrides((prev) => ({ ...prev, [key]: 0 }));
      return;
    }
    const parsed = Math.max(0, Math.floor(Number(raw) || 0));
    if (parsed === 0 || parsed >= s.caseSize) {
      setQtyOverrides((prev) => ({ ...prev, [key]: parsed }));
    }
  };

  const handleQtyCommit = (s: OrderSuggestionItem) => {
    const key = s.item.sku.toUpperCase();
    const raw = qtyDrafts[key];
    if (raw === undefined) return;

    setQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    if (raw.trim() === '') {
      setQtyOverrides((prev) => ({ ...prev, [key]: 0 }));
      return;
    }

    const parsed = Math.max(0, Math.floor(Number(raw) || 0));
    if (parsed === 0) {
      setQtyOverrides((prev) => ({ ...prev, [key]: 0 }));
      return;
    }
    if (parsed < s.caseSize) {
      setQtyOverrides((prev) => ({ ...prev, [key]: s.caseSize }));
      onNotify(`Minimum order for ${s.item.sku} is ${s.caseSize} (1 case).`);
      return;
    }
    setQtyOverrides((prev) => ({ ...prev, [key]: parsed }));
  };

  const handleCaseSizeCommit = (s: OrderSuggestionItem) => {
    const key = s.item.sku.toUpperCase();
    const raw = caseSizeDrafts[key];
    if (raw === undefined) return;

    setCaseSizeDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

    const parsed = Math.max(1, Math.round(Number(raw) || 1));
    if (parsed === s.caseSize) return;

    // Reset manual qty override so suggested qty immediately updates to the new case minimum
    setQtyOverrides((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    void onSaveProductOverride(s.item.sku, { caseSize: parsed });
  };

  if (items.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto mt-8">
        <h2 className="text-xl font-bold text-slate-900 mb-2">No inventory synced yet</h2>
        <p className="text-sm text-slate-600 leading-relaxed mb-6">
          Select your local Microbiz folder containing{' '}
          <span className="font-mono text-slate-800">product.dbf</span>,{' '}
          <span className="font-mono text-slate-800">invoice.dbf</span>, and{' '}
          <span className="font-mono text-slate-800">po_hi.dbf</span> to generate velocity-based
          ordering suggestions grouped by vendor.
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

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Items to Order</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {kpis.activeItems.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            <span className={kpis.urgentCount > 0 ? 'text-red-700 font-semibold' : ''}>
              {kpis.urgentCount.toLocaleString()} urgent
            </span>{' '}
            · {activeVendorLabel}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Suggested Order Units</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatNumber(kpis.totalUnits, 0)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Target {targetDaysCover}d cover + {leadTimeDays}d lead
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Estimated PO Cost</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-blue-800 mt-1.5">
            {formatCompactCurrency(kpis.totalCost)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatCurrency(kpis.totalCost)} at unit cost
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Vendors Needed</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {kpis.vendorCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1">Velocity basis: {periodLabel}</p>
        </div>
      </div>

      {/* Quick Vendor Selector Strip */}
      {vendorRollups.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Filter Order by Vendor</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Select a supplier below to build and export a vendor-specific purchase order.
              </p>
            </div>
            {vendorFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setVendorFilter('all')}
                className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
              >
                Show all vendors ({vendorRollups.length})
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-56 overflow-y-auto pr-1">
            {vendorRollups.map((v) => {
              const isSelected = vendorFilter === v.vendorKey;
              return (
                <button
                  key={v.vendorKey}
                  type="button"
                  onClick={() => setVendorFilter(isSelected ? 'all' : v.vendorKey)}
                  className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/70'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {v.vendorName}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">
                      {v.vendorId}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1 text-xs font-mono tabular-nums">
                    <span className="text-slate-600">
                      {v.itemCount} {v.itemCount === 1 ? 'SKU' : 'SKUs'}
                      {v.urgentCount > 0 ? (
                        <span className="text-red-700 font-semibold"> · {v.urgentCount} urgent</span>
                      ) : null}
                    </span>
                    <span className="font-semibold text-slate-900">
                      {formatCompactCurrency(v.estimatedCost)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Replenishment Controls & Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {/* Vendor dropdown */}
            <select
              aria-label="Filter suggestions by vendor"
              value={vendorFilter}
              onChange={(e) => setVendorFilter(e.target.value)}
              className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none max-w-[260px]"
            >
              <option value="all">
                All Vendors ({allSuggestions.length.toLocaleString()} items)
              </option>
              {vendorRollups.map((v) => (
                <option key={v.vendorKey} value={v.vendorKey}>
                  {v.vendorName}
                  {v.vendorId !== v.vendorName ? ` [${v.vendorId}]` : ''} · {v.itemCount} items (
                  {formatCompactCurrency(v.estimatedCost)})
                </option>
              ))}
            </select>

            {/* Search */}
            <div className="relative min-w-[200px] flex-1 sm:flex-initial sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search SKU, item, liquor type..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none"
              />
            </div>

            {/* Priority segmented filter */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', 'All'],
                  ['urgent', 'Urgent'],
                  ['soon', 'Soon'],
                  ['planned', 'Planned'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPriorityFilter(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    priorityFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasQtyEdits && (
              <button
                type="button"
                onClick={() => {
                  setQtyOverrides({});
                  setQtyDrafts({});
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Qtys
              </button>
            )}
            <button
              type="button"
              disabled={kpis.activeItems === 0}
              onClick={() => {
                exportOrderSuggestionsCsv(filteredRows, activeVendorLabel);
                onNotify(`Order sheet CSV downloaded for ${activeVendorLabel}.`);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              disabled={kpis.activeItems === 0}
              onClick={() => {
                exportOrderSuggestionsPdf(
                  filteredRows,
                  activeVendorLabel,
                  `${targetDaysCover}d cover + ${leadTimeDays}d lead`
                );
                onNotify(`Purchase order PDF downloaded for ${activeVendorLabel}.`);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-40 whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              Export PO PDF
            </button>
          </div>
        </div>

        {/* Row 2: Planning horizon, ABC/Liquor filters, Demand toggles, Sort */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 whitespace-nowrap">Cover:</span>
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                {[7, 14, 21, 30].map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setTargetDaysCover(days)}
                    className={`px-2 py-1 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap ${
                      targetDaysCover === days
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {days}d
                  </button>
                ))}
              </div>
            </div>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 whitespace-nowrap">
              <span>Lead:</span>
              <input
                type="number"
                min={0}
                max={60}
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
                className="w-14 px-2 py-1 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <span className="text-slate-400">days</span>
            </label>

            <select
              aria-label="Filter by ABC tier"
              value={abcFilter}
              onChange={(e) => setAbcFilter(e.target.value as 'all' | AbcTier)}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="all">All ABC</option>
              <option value="A">Class A</option>
              <option value="B">Class B</option>
              <option value="C">Class C</option>
            </select>

            {categoryOptions.length > 0 && (
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 max-w-[175px]"
              >
                <option value="all">All Categories</option>
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter by liquor type"
              value={liquorFilter}
              onChange={(e) => setLiquorFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 max-w-[175px]"
            >
              <option value="all">All Liquor Types</option>
              <option value="__unassigned__">Unassigned Liquor Type</option>
              {liquorOptions.map((lt) => (
                <option key={lt} value={lt}>
                  {lt}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={includeTransfers}
                onChange={(e) => setIncludeTransfers(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>Include bar/rest. transfers</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={includeNonSuppliers}
                onChange={(e) => setIncludeNonSuppliers(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>Include non-suppliers</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 whitespace-nowrap">Sort by</span>
            <select
              aria-label="Sort order suggestions"
              value={sortField}
              onChange={(e) => {
                const next = e.target.value as OrderSortField;
                setSortField(next);
                setSortAsc(
                  next === 'priority' ||
                    next === 'vendorId' ||
                    next === 'vendorName' ||
                    next === 'daysLeft' ||
                    next === 'name' ||
                    next === 'category' ||
                    next === 'liquorType'
                );
              }}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
            >
              <option value="priority">Priority</option>
              <option value="vendorId">Vendor ID</option>
              <option value="vendorName">Vendor Name</option>
              <option value="daysLeft">Days Left</option>
              <option value="estimatedCost">Est. PO Cost</option>
              <option value="orderQty">Order Qty</option>
              <option value="name">Product Name</option>
              <option value="category">Category</option>
              <option value="liquorType">Liquor Type</option>
            </select>
            <button
              type="button"
              onClick={() => setSortAsc((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <ArrowDownUp className="w-3.5 h-3.5" />
              {sortAsc ? 'Asc' : 'Desc'}
            </button>
          </div>
        </div>
      </div>

      {/* Order Suggestions Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Priority</th>
                <th className="py-3 px-4 whitespace-nowrap">Vendor</th>
                <th className="py-3 px-4">Product &amp; SKU</th>
                <th className="py-3 px-4 whitespace-nowrap">Category</th>
                <th className="py-3 px-4 whitespace-nowrap">Liquor Type</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">On Hand</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Daily Usage</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Target Stock</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Case Size</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Order Qty</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Unit Cost</th>
                <th className="py-3 px-5 text-right whitespace-nowrap">Est. Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredRows.map(({ suggestion: s, orderQty, lineCost }) => {
                const pMeta = PRIORITY_META[s.priority];
                const isSkipped = orderQty === 0;
                const skuKey = s.item.sku.toUpperCase();
                const qtyInputVal =
                  qtyDrafts[skuKey] !== undefined ? qtyDrafts[skuKey] : String(orderQty);
                const caseSizeInputVal =
                  caseSizeDrafts[skuKey] !== undefined
                    ? caseSizeDrafts[skuKey]
                    : String(s.caseSize);
                const exactCases = s.caseSize > 1 ? orderQty / s.caseSize : 0;
                const casesLabel =
                  s.caseSize > 1 && orderQty > 0
                    ? Number.isInteger(exactCases)
                      ? `${exactCases} ${exactCases === 1 ? 'case' : 'cases'}`
                      : `${exactCases.toFixed(1)} cases`
                    : '';
                return (
                  <tr
                    key={s.item.sku}
                    className={`hover:bg-slate-50 transition-colors ${isSkipped ? 'opacity-50' : ''}`}
                  >
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className={`text-xs ${pMeta.className}`}>{pMeta.label}</div>
                      <div className="text-[11px] text-slate-500">{s.reason}</div>
                    </td>
                    <td className="py-2.5 px-4 max-w-[190px]">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {s.vendorName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 truncate">
                        ID {s.vendorId}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 max-w-[260px]">
                      {onSelectProductSku ? (
                        <button
                          type="button"
                          onClick={() => onSelectProductSku(s.item.sku)}
                          className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                        >
                          {s.item.name}
                        </button>
                      ) : (
                        <div className="font-medium text-slate-900 truncate">{s.item.name}</div>
                      )}
                      <div className="text-xs text-slate-500 truncate">
                        <span className="font-mono text-slate-600">{s.item.sku}</span>
                        {' · '}Class {s.item.abcTier}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {s.item.category || 'Uncategorized'}
                    </td>
                    <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                      <span className={s.item.liquorType ? 'text-slate-700' : 'text-slate-400'}>
                        {s.item.liquorType || 'Unassigned'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <div
                        className={
                          s.item.onHand <= 0
                            ? 'font-semibold text-red-700'
                            : s.item.stockHealth === 'low_stock'
                              ? 'font-semibold text-amber-700'
                              : 'text-slate-900'
                        }
                      >
                        {formatNumber(s.item.onHand, 1)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Par {formatNumber(s.item.reorderPoint, 1)}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-800">
                        {s.dailyDemand > 0 ? `${s.dailyDemand.toFixed(2)}/d` : '—'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {s.daysUntilStockout !== null ? `${s.daysUntilStockout}d left` : 'Par-based'}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      <div>{formatNumber(s.targetStock, 0)}</div>
                      {s.caseSize > 1 && s.rawNeededQty < s.suggestedQty && (
                        <div className="text-[11px] text-slate-400">
                          Need {formatNumber(s.rawNeededQty, 0)}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        aria-label={`Case size for ${s.item.sku}`}
                        value={caseSizeInputVal}
                        onChange={(e) =>
                          setCaseSizeDrafts((prev) => ({ ...prev, [skuKey]: e.target.value }))
                        }
                        onBlur={() => handleCaseSizeCommit(s)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                        }}
                        className="w-16 px-2 py-1 text-right text-xs font-mono font-medium tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:bg-white focus:border-blue-600 focus:outline-none"
                      />
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {s.caseSize > 1 ? `min ${s.caseSize}` : 'single'}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <input
                        type="number"
                        min={0}
                        step={s.caseSize}
                        aria-label={`Order quantity for ${s.item.sku}`}
                        value={qtyInputVal}
                        onChange={(e) => handleQtyChange(s, e.target.value)}
                        onBlur={() => handleQtyCommit(s)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                        }}
                        className="w-20 px-2.5 py-1 text-right text-sm font-mono font-semibold tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      {s.caseSize > 1 && (
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                          {orderQty > 0 ? casesLabel : 'Skipped'}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatCurrency(s.item.unitCost)}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatCurrency(lineCost)}
                    </td>
                  </tr>
                );
              })}

              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={12} className="py-12 text-center text-sm text-slate-500">
                    {allSuggestions.length === 0
                      ? 'All supplier items currently meet your reorder points and coverage target.'
                      : 'No ordering suggestions match your active vendor or search filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
