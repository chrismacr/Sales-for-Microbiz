import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  FileText,
  Layers,
  Minus,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCurrency, formatNumber } from '../lib/analytics';
import {
  exportDetectedPriceChangesCsv,
  exportDetectedPriceChangesPdf,
  exportPriceStrategiesCsv,
  exportPriceStrategiesPdf,
} from '../lib/exporters';
import {
  detectAutoPriceChanges,
  evaluatePriceStrategies,
  STRATEGY_SCOPE_LABELS,
  STRATEGY_TYPE_META,
  type DetectedPriceChangeRow,
  type EvaluatedPriceStrategy,
  type PriceDetectWindow,
  type PriceStrategyVerdict,
} from '../lib/priceStrategies';
import type {
  EnrichedSkuItem,
  PriceStrategy,
  PriceStrategyScope,
  PriceStrategyStatus,
  PriceStrategyType,
  SalesRecord,
} from '../types/inventory';

interface PriceStrategiesViewProps {
  strategies: PriceStrategy[];
  items: EnrichedSkuItem[];
  allSales: SalesRecord[];
  skuLinks: Record<string, string>;
  liquorTypes: string[];
  onSaveStrategy: (strategy: PriceStrategy) => Promise<void> | void;
  onDeleteStrategy: (strategyId: string) => Promise<void> | void;
  onSelectProductSku?: (sku: string) => void;
  onGoToSync: () => void;
  onNotify: (msg: string) => void;
}

type SubViewMode = 'strategies' | 'detected';
type ChartMetric = 'profit' | 'revenue' | 'units' | 'avgPrice';
type DetectedSortKey =
  | 'impact'
  | 'priceDeltaPct'
  | 'unitsDeltaPct'
  | 'marginDeltaPts'
  | 'recentAvgPrice'
  | 'name';

const PAGE_SIZE = 60;

const WINDOW_OPTIONS: { id: PriceDetectWindow; label: string }[] = [
  { id: '30d', label: '30D' },
  { id: '60d', label: '60D' },
  { id: '90d', label: '90D' },
  { id: '180d', label: '180D' },
];

const STRATEGY_TYPES: PriceStrategyType[] = [
  'price_increase',
  'price_decrease',
  'price_ending',
  'shift_pricing',
  'bundle_promo',
  'margin_target',
  'other',
];

const STRATEGY_SCOPES: PriceStrategyScope[] = [
  'store',
  'category',
  'liquorType',
  'vendor',
  'sku',
];

function formatSignedPct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}%`;
}

function formatSignedCurrency(val: number): string {
  const abs = Math.abs(val);
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}${formatCurrency(abs)}`;
}

function formatSignedPts(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)} pts`;
}

function shiftLabel(shift: 'all' | 'day' | 'night'): string {
  if (shift === 'day') return 'Daytime (#6)';
  if (shift === 'night') return 'Nighttime';
  return 'All Shifts';
}

function verdictMeta(verdict: PriceStrategyVerdict): {
  label: string;
  className: string;
  icon: typeof TrendingUp;
} {
  switch (verdict) {
    case 'winning':
      return {
        label: 'Winning',
        className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        icon: TrendingUp,
      };
    case 'underperforming':
      return {
        label: 'Underperforming',
        className: 'bg-red-50 text-red-700 border-red-200',
        icon: TrendingDown,
      };
    case 'neutral':
      return {
        label: 'Neutral',
        className: 'bg-slate-100 text-slate-700 border-slate-200',
        icon: Minus,
      };
    default:
      return {
        label: 'Pending Data',
        className: 'bg-amber-50 text-amber-700 border-amber-200',
        icon: Clock,
      };
  }
}

function statusMeta(status: PriceStrategyStatus): { label: string; className: string } {
  switch (status) {
    case 'active':
      return { label: 'Active', className: 'bg-blue-50 text-blue-700 border-blue-200' };
    case 'completed':
      return { label: 'Completed', className: 'bg-slate-100 text-slate-700 border-slate-200' };
    case 'reverted':
      return { label: 'Reverted', className: 'bg-orange-50 text-orange-700 border-orange-200' };
  }
}

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function generateStrategyId(): string {
  return `ps_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

interface StrategyFormDraft {
  id?: string;
  name: string;
  type: PriceStrategyType;
  scope: PriceStrategyScope;
  scopeValue: string;
  scopeLabel: string;
  shift: 'all' | 'day' | 'night';
  startDate: string;
  endDate: string;
  baselineDays: number;
  status: PriceStrategyStatus;
  notes: string;
  createdAt?: string;
}

export function PriceStrategiesView({
  strategies,
  items,
  allSales,
  skuLinks,
  liquorTypes,
  onSaveStrategy,
  onDeleteStrategy,
  onSelectProductSku,
  onGoToSync,
  onNotify,
}: PriceStrategiesViewProps) {
  const [subView, setSubView] = useState<SubViewMode>('strategies');

  // Logged strategies filters & UI state
  const [statusFilter, setStatusFilter] = useState<'all' | PriceStrategyStatus>('all');
  const [verdictFilter, setVerdictFilter] = useState<'all' | PriceStrategyVerdict>('all');
  const [strategySearch, setStrategySearch] = useState('');
  const [expandedStrategyId, setExpandedStrategyId] = useState<string | null>(
    strategies[0]?.id ?? null
  );
  const [chartMetric, setChartMetric] = useState<ChartMetric>('profit');
  const [showAllProductsId, setShowAllProductsId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Auto-detected price changes controls
  const [detectWindow, setDetectWindow] = useState<PriceDetectWindow>('60d');
  const [detectShift, setDetectShift] = useState<'all' | 'day' | 'night'>('all');
  const [minChangePct, setMinChangePct] = useState<number>(3);
  const [directionFilter, setDirectionFilter] = useState<'all' | 'up' | 'down'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [detectSearch, setDetectSearch] = useState('');
  const [detectSortKey, setDetectSortKey] = useState<DetectedSortKey>('impact');
  const [detectSortDir, setDetectSortDir] = useState<'asc' | 'desc'>('desc');
  const [detectPage, setDetectPage] = useState(1);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<StrategyFormDraft | null>(null);
  const [skuPickerQuery, setSkuPickerQuery] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Evaluate logged strategies
  const { evaluated, latestSaleDate } = useMemo(
    () =>
      evaluatePriceStrategies({
        strategies,
        items,
        sales: allSales,
        skuLinks,
      }),
    [strategies, items, allSales, skuLinks]
  );

  // Auto-detect price shifts from invoice.dbf
  const detectedSummary = useMemo(
    () =>
      detectAutoPriceChanges({
        items,
        sales: allSales,
        skuLinks,
        window: detectWindow,
        shiftFilter: detectShift,
        minPriceChangePct: minChangePct,
      }),
    [items, allSales, skuLinks, detectWindow, detectShift, minChangePct]
  );

  // Distinct dropdown lists for modal & filters
  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.archived) continue;
      if (item.category) set.add(item.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const liquorTypeOptions = useMemo(() => {
    const set = new Set<string>(liquorTypes.filter(Boolean));
    for (const item of items) {
      if (item.archived) continue;
      if (item.liquorType) set.add(item.liquorType);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items, liquorTypes]);

  const vendorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (item.archived) continue;
      const key = (item.vendorId || item.vendor || '').trim();
      const label = (item.vendor || item.vendorId || '').trim();
      if (key && label && !map.has(key)) {
        map.set(key, label);
      }
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [items]);

  const activeItems = useMemo(() => items.filter((i) => !i.archived), [items]);

  // Filtered logged strategies
  const filteredStrategies = useMemo(() => {
    const q = strategySearch.trim().toLowerCase();
    return evaluated.filter((ev) => {
      if (statusFilter !== 'all' && ev.strategy.status !== statusFilter) return false;
      if (verdictFilter !== 'all' && ev.verdict !== verdictFilter) return false;
      if (q) {
        const hay = `${ev.strategy.name} ${ev.scopeDisplay} ${ev.strategy.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [evaluated, statusFilter, verdictFilter, strategySearch]);

  // KPI summary for logged strategies
  const strategyKpis = useMemo(() => {
    let activeCount = 0;
    let completedCount = 0;
    let winningCount = 0;
    let underperformingCount = 0;
    let net30d = 0;
    for (const ev of evaluated) {
      if (ev.strategy.status === 'active') activeCount += 1;
      if (ev.strategy.status === 'completed') completedCount += 1;
      if (ev.verdict === 'winning') winningCount += 1;
      if (ev.verdict === 'underperforming') underperformingCount += 1;
      if (ev.strategy.status !== 'reverted') {
        net30d += ev.projected30DayProfitImpact;
      }
    }
    return {
      total: evaluated.length,
      activeCount,
      completedCount,
      winningCount,
      underperformingCount,
      net30d: Number(net30d.toFixed(2)),
    };
  }, [evaluated]);

  // Filtered & sorted auto-detected price changes
  const detectedCategories = useMemo(() => {
    const set = new Set<string>();
    for (const r of detectedSummary.rows) {
      if (r.category) set.add(r.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [detectedSummary.rows]);

  const filteredDetectedRows = useMemo(() => {
    const q = detectSearch.trim().toLowerCase();
    const list = detectedSummary.rows.filter((r) => {
      if (directionFilter !== 'all' && r.priceDirection !== directionFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (q) {
        const hay = `${r.sku} ${r.name} ${r.category} ${r.vendor}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = detectSortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      switch (detectSortKey) {
        case 'impact':
          return (a.projected30DayProfitImpact - b.projected30DayProfitImpact) * mult;
        case 'priceDeltaPct':
          return (a.priceDeltaPct - b.priceDeltaPct) * mult;
        case 'unitsDeltaPct':
          return ((a.unitsDeltaPct ?? -9999) - (b.unitsDeltaPct ?? -9999)) * mult;
        case 'marginDeltaPts':
          return (a.marginDeltaPts - b.marginDeltaPts) * mult;
        case 'recentAvgPrice':
          return (a.recentAvgPrice - b.recentAvgPrice) * mult;
        case 'name':
          return a.name.localeCompare(b.name) * mult;
      }
    });
    return list;
  }, [
    detectedSummary.rows,
    directionFilter,
    categoryFilter,
    detectSearch,
    detectSortKey,
    detectSortDir,
  ]);

  const totalDetectPages = Math.max(1, Math.ceil(filteredDetectedRows.length / PAGE_SIZE));
  const safeDetectPage = Math.min(detectPage, totalDetectPages);
  const pagedDetectedRows = useMemo(() => {
    const start = (safeDetectPage - 1) * PAGE_SIZE;
    return filteredDetectedRows.slice(start, start + PAGE_SIZE);
  }, [filteredDetectedRows, safeDetectPage]);

  // Reset pagination on filter change
  useEffect(() => {
    setDetectPage(1);
  }, [detectWindow, detectShift, minChangePct, directionFilter, categoryFilter, detectSearch]);

  // Close modal on Escape
  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModalOpen(false);
        setDraft(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  // SKU picker search results inside modal
  const matchingSkusForModal = useMemo(() => {
    if (!modalOpen || draft?.scope !== 'sku') return [];
    const q = skuPickerQuery.trim().toLowerCase();
    const list = q
      ? activeItems.filter(
          (i) =>
            i.sku.toLowerCase().includes(q) ||
            i.name.toLowerCase().includes(q) ||
            i.category.toLowerCase().includes(q)
        )
      : activeItems;
    return list.slice(0, 20);
  }, [modalOpen, draft?.scope, skuPickerQuery, activeItems]);

  const openCreateModal = (prefill?: Partial<StrategyFormDraft>) => {
    const defaultStart = prefill?.startDate || latestSaleDate || todayIso();
    setDraft({
      name: prefill?.name ?? '',
      type: prefill?.type ?? 'price_increase',
      scope: prefill?.scope ?? 'category',
      scopeValue: prefill?.scopeValue ?? (categoryOptions[0] ?? ''),
      scopeLabel: prefill?.scopeLabel ?? (categoryOptions[0] ?? ''),
      shift: prefill?.shift ?? 'all',
      startDate: defaultStart,
      endDate: prefill?.endDate ?? '',
      baselineDays: prefill?.baselineDays ?? 30,
      status: prefill?.status ?? 'active',
      notes: prefill?.notes ?? '',
    });
    setSkuPickerQuery('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (strategy: PriceStrategy) => {
    setDraft({
      id: strategy.id,
      name: strategy.name,
      type: strategy.strategyType,
      scope: strategy.scope,
      scopeValue: strategy.scopeValue,
      scopeLabel: strategy.scopeLabel || strategy.scopeValue,
      shift: strategy.shift,
      startDate: strategy.startDate,
      endDate: strategy.endDate ?? '',
      baselineDays: strategy.baselineDays,
      status: strategy.status,
      notes: strategy.notes ?? '',
      createdAt: strategy.createdAt,
    });
    setSkuPickerQuery('');
    setFormError(null);
    setModalOpen(true);
  };

  const handleTrackDetectedRow = (row: DetectedPriceChangeRow) => {
    const isUp = row.priceDirection === 'up';
    const priceDiffStr = `${formatCurrency(row.priorAvgPrice)} → ${formatCurrency(row.recentAvgPrice)}`;
    openCreateModal({
      name: `${isUp ? 'Price Increase' : 'Price Cut'}: ${row.name.slice(0, 38)}`,
      type: isUp ? 'price_increase' : 'price_decrease',
      scope: 'sku',
      scopeValue: row.sku,
      scopeLabel: `${row.name} (${row.sku})`,
      shift: detectShift,
      startDate: detectedSummary.recentStartDate || latestSaleDate || todayIso(),
      baselineDays: detectedSummary.halfDays,
      status: 'active',
      notes: `Auto-detected ${isUp ? 'increase' : 'decrease'} from ${priceDiffStr} (${formatSignedPct(row.priceDeltaPct)}).`,
    });
  };

  const handleScopeChange = (nextScope: PriceStrategyScope) => {
    if (!draft) return;
    let nextValue = '';
    let nextLabel = '';
    if (nextScope === 'store') {
      nextValue = 'STORE';
      nextLabel = 'Entire Store';
    } else if (nextScope === 'category') {
      nextValue = categoryOptions[0] ?? '';
      nextLabel = nextValue;
    } else if (nextScope === 'liquorType') {
      nextValue = liquorTypeOptions[0] ?? '';
      nextLabel = nextValue;
    } else if (nextScope === 'vendor') {
      nextValue = vendorOptions[0]?.value ?? '';
      nextLabel = vendorOptions[0]?.label ?? '';
    }
    setDraft({
      ...draft,
      scope: nextScope,
      scopeValue: nextValue,
      scopeLabel: nextLabel,
    });
    setSkuPickerQuery('');
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;

    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setFormError('Enter a clear name for this pricing strategy.');
      return;
    }
    if (!draft.startDate) {
      setFormError('Choose the start date when this pricing change took effect.');
      return;
    }
    if (draft.endDate && draft.endDate < draft.startDate) {
      setFormError('End date must be on or after the start date.');
      return;
    }
    if (draft.scope !== 'store' && !draft.scopeValue.trim()) {
      setFormError(`Select a ${STRATEGY_SCOPE_LABELS[draft.scope].toLowerCase()} target.`);
      return;
    }

    const nowIso = new Date().toISOString();
    const strategy: PriceStrategy = {
      id: draft.id || generateStrategyId(),
      name: trimmedName,
      strategyType: draft.type,
      scope: draft.scope,
      scopeValue: draft.scope === 'store' ? '' : draft.scopeValue.trim(),
      scopeLabel:
        draft.scope === 'store'
          ? 'Entire Store'
          : (draft.scopeLabel || draft.scopeValue).trim(),
      shift: draft.shift,
      startDate: draft.startDate,
      endDate: draft.endDate.trim() || undefined,
      baselineDays: Math.max(7, Math.min(180, Math.round(draft.baselineDays || 30))),
      status: draft.status,
      notes: draft.notes.trim() || undefined,
      createdAt: draft.createdAt || nowIso,
    };

    try {
      setSaving(true);
      await onSaveStrategy(strategy);
      setExpandedStrategyId(strategy.id);
      setSubView('strategies');
      setModalOpen(false);
      setDraft(null);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusChange = async (
    ev: EvaluatedPriceStrategy,
    nextStatus: PriceStrategyStatus
  ) => {
    if (ev.strategy.status === nextStatus) return;
    await onSaveStrategy({
      ...ev.strategy,
      status: nextStatus,
    });
  };

  const handleExportCsv = () => {
    if (subView === 'strategies') {
      if (filteredStrategies.length === 0) {
        onNotify('No logged strategies to export.');
        return;
      }
      exportPriceStrategiesCsv(filteredStrategies);
      onNotify(`Exported ${filteredStrategies.length} price strategies to CSV.`);
    } else {
      if (filteredDetectedRows.length === 0) {
        onNotify('No detected price changes to export.');
        return;
      }
      exportDetectedPriceChangesCsv(filteredDetectedRows, detectedSummary);
      onNotify(`Exported ${filteredDetectedRows.length} detected price changes to CSV.`);
    }
  };

  const handleExportPdf = () => {
    if (subView === 'strategies') {
      if (filteredStrategies.length === 0) {
        onNotify('No logged strategies to export.');
        return;
      }
      exportPriceStrategiesPdf(filteredStrategies);
      onNotify(`Exported ${filteredStrategies.length} price strategies to PDF.`);
    } else {
      if (filteredDetectedRows.length === 0) {
        onNotify('No detected price changes to export.');
        return;
      }
      exportDetectedPriceChangesPdf(filteredDetectedRows, detectedSummary);
      onNotify(`Exported ${filteredDetectedRows.length} detected price changes to PDF.`);
    }
  };

  const toggleDetectSort = (key: DetectedSortKey) => {
    if (detectSortKey === key) {
      setDetectSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setDetectSortKey(key);
      setDetectSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const hasSalesData = allSales.length > 0;

  return (
    <div className="space-y-5">
      {/* Header & Sub-View Navigation */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Tag className="w-5 h-5 text-blue-700" />
              <h2 className="text-lg font-semibold text-slate-900 tracking-tight">
                Price Strategies
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Log pricing changes, measure before-vs-after profit and margin impact from your
              MicroBiz invoices, and scan automatic price shifts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Log Price Strategy
            </button>
          </div>
        </div>

        {/* Sub-view tabs */}
        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setSubView('strategies')}
              className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                subView === 'strategies'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Logged Strategies
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                {strategies.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('detected')}
              className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                subView === 'detected'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-Detected Price Changes
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                {detectedSummary.rows.length}
              </span>
            </button>
          </div>

          {latestSaleDate && (
            <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>
                Invoice history through{' '}
                <span className="font-mono font-medium text-slate-700">{latestSaleDate}</span>
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Sync prompt if no invoice sales loaded */}
      {!hasSalesData && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-xs text-amber-900">
            <span className="font-semibold">No invoice history synced yet.</span> Sync your
            MicroBiz <span className="font-mono">invoice.dbf</span> folder to automatically measure
            before-vs-after profit impact and detect price changes.
          </div>
          <button
            type="button"
            onClick={onGoToSync}
            className="shrink-0 px-3 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer"
          >
            Go to Local Sync
          </button>
        </div>
      )}

      {/* ==================== SUB-VIEW 1: LOGGED STRATEGIES ==================== */}
      {subView === 'strategies' && (
        <div className="space-y-4">
          {/* 4-Card KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Logged Strategies
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {strategyKpis.total}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {strategyKpis.activeCount} active · {strategyKpis.completedCount} completed
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Winning Tests
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {strategyKpis.winningCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">Profit/day up ≥ 3% vs baseline</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Underperforming
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-red-700">
                {strategyKpis.underperformingCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">Profit/day down ≥ 3% vs baseline</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Est. 30-Day Profit Impact
              </p>
              <p
                className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                  strategyKpis.net30d > 0
                    ? 'text-emerald-700'
                    : strategyKpis.net30d < 0
                      ? 'text-red-700'
                      : 'text-slate-900'
                }`}
              >
                {formatSignedCurrency(strategyKpis.net30d)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Active & completed tests combined</p>
            </div>
          </div>

          {/* Empty state if no strategies logged yet */}
          {strategies.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
              <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 text-blue-700 flex items-center justify-center mx-auto">
                <Tag className="w-5 h-5" />
              </div>
              <h3 className="mt-3 text-base font-semibold text-slate-900">
                Start tracking your pricing tests
              </h3>
              <p className="mt-1.5 text-xs text-slate-500 max-w-lg mx-auto leading-relaxed">
                Whenever you adjust prices in MicroBiz—like testing .99 price endings on 473ml beer
                cans, raising nighttime markup, or resetting wine margins—log the start date and
                scope here. Sales for Microbiz automatically compares Before vs. After units/day,
                realized price, gross margin, and 30-day profit impact.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openCreateModal()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Log First Price Strategy
                </button>
                <button
                  type="button"
                  onClick={() => setSubView('detected')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                  Scan Auto-Detected Changes ({detectedSummary.rows.length})
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Filter Bar */}
              <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={strategySearch}
                    onChange={(e) => setStrategySearch(e.target.value)}
                    placeholder="Search strategies, scopes, notes..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-500"
                  />
                </div>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | PriceStrategyStatus)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-500"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="completed">Completed</option>
                  <option value="reverted">Reverted</option>
                </select>

                <select
                  value={verdictFilter}
                  onChange={(e) => setVerdictFilter(e.target.value as 'all' | PriceStrategyVerdict)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-500"
                >
                  <option value="all">All Verdicts</option>
                  <option value="winning">Winning</option>
                  <option value="neutral">Neutral</option>
                  <option value="underperforming">Underperforming</option>
                  <option value="pending">Pending Data</option>
                </select>
              </div>

              {/* Strategy Cards */}
              {filteredStrategies.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                  No logged strategies match the current filters.
                </div>
              ) : (
                <div className="space-y-3.5">
                  {filteredStrategies.map((ev) => {
                    const isExpanded = expandedStrategyId === ev.strategy.id;
                    const vMeta = verdictMeta(ev.verdict);
                    const VIcon = vMeta.icon;
                    const sMeta = statusMeta(ev.strategy.status);
                    const showAllProds = showAllProductsId === ev.strategy.id;
                    const visibleProducts = showAllProds
                      ? ev.affectedProducts
                      : ev.affectedProducts.slice(0, 20);

                    const startPointInChart = ev.dailySeries.some(
                      (pt) => pt.date === ev.activeStartDate
                    );

                    return (
                      <div
                        key={ev.strategy.id}
                        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                      >
                        {/* Card Top Row */}
                        <div className="p-4 sm:p-5">
                          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedStrategyId(isExpanded ? null : ev.strategy.id)
                                  }
                                  className="text-left text-sm font-semibold text-slate-900 hover:text-blue-700 transition-colors cursor-pointer"
                                >
                                  {ev.strategy.name}
                                </button>

                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded-md ${vMeta.className}`}
                                >
                                  <VIcon className="w-3 h-3" />
                                  {vMeta.label}
                                </span>

                                <select
                                  aria-label="Strategy status"
                                  value={ev.strategy.status}
                                  onChange={(e) =>
                                    handleQuickStatusChange(
                                      ev,
                                      e.target.value as PriceStrategyStatus
                                    )
                                  }
                                  className={`px-2 py-0.5 text-[11px] font-medium border rounded-md cursor-pointer focus:outline-none ${sMeta.className}`}
                                >
                                  <option value="active">Active</option>
                                  <option value="completed">Completed</option>
                                  <option value="reverted">Reverted</option>
                                </select>
                              </div>

                              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                                <span className="font-medium text-slate-700">
                                  {STRATEGY_TYPE_META[ev.strategy.strategyType].label}
                                </span>
                                <span>·</span>
                                <span>{ev.scopeDisplay}</span>
                                {ev.strategy.shift !== 'all' && (
                                  <>
                                    <span>·</span>
                                    <span className="font-medium text-slate-700">
                                      {shiftLabel(ev.strategy.shift)}
                                    </span>
                                  </>
                                )}
                                <span>·</span>
                                <span className="font-mono text-[11px]">
                                  Start {ev.activeStartDate}
                                  {ev.strategy.endDate ? ` → ${ev.strategy.endDate}` : ' (Ongoing)'}
                                </span>
                                <span>·</span>
                                <span className="text-[11px]">
                                  Baseline {ev.baselineDaysUsed}d vs {ev.activeDaysElapsed}d active
                                  ({ev.matchedSkuCount} SKU{ev.matchedSkuCount === 1 ? '' : 's'})
                                </span>
                              </div>

                              {ev.strategy.notes && (
                                <p className="mt-2 text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-1.5">
                                  {ev.strategy.notes}
                                </p>
                              )}
                            </div>

                            {/* Actions */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditModal(ev.strategy)}
                                title="Edit strategy"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Edit
                              </button>

                              {confirmDeleteId === ev.strategy.id ? (
                                <div className="inline-flex items-center gap-1 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmDeleteId(null);
                                      onDeleteStrategy(ev.strategy.id);
                                    }}
                                    className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <span className="text-red-300">|</span>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(ev.strategy.id)}
                                  title="Delete strategy"
                                  className="p-1.5 text-slate-400 hover:text-red-600 bg-white border border-slate-200 rounded-lg hover:border-red-200 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedStrategyId(isExpanded ? null : ev.strategy.id)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                              >
                                {isExpanded ? (
                                  <>
                                    Hide
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  </>
                                ) : (
                                  <>
                                    Details
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  </>
                                )}
                              </button>
                            </div>
                          </div>

                          {/* 5-Column Before vs After Metric Strip */}
                          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                            <div className="bg-slate-50 border border-slate-100 rounded-lg p-3">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                Avg Realized Price
                              </p>
                              <div className="mt-1 flex items-baseline justify-between gap-1">
                                <span className="text-xs font-mono tabular-nums text-slate-900 font-semibold">
                                  {ev.beforeAvgPrice > 0 ? formatCurrency(ev.beforeAvgPrice) : '—'}{' '}
                                  →{' '}
                                  {ev.afterAvgPrice > 0 ? formatCurrency(ev.afterAvgPrice) : '—'}
                                </span>
                                <span
                                  className={`text-[11px] font-mono tabular-nums font-semibold ${
                                    ev.priceDeltaPct === null
                                      ? 'text-slate-400'
                                      : ev.priceDeltaPct > 0
                                        ? 'text-blue-700'
                                        : 'text-amber-700'
                                  }`}
                                >
                                  {formatSignedPct(ev.priceDeltaPct)}
                                </span>
                              </div>
                            </div>

                            <div className="bg-slate-50 border border-slate-100 rounded-lg p-3">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                Units / Day
                              </p>
                              <div className="mt-1 flex items-baseline justify-between gap-1">
                                <span className="text-xs font-mono tabular-nums text-slate-900 font-semibold">
                                  {formatNumber(ev.beforeUnitsPerDay, 1)} →{' '}
                                  {formatNumber(ev.afterUnitsPerDay, 1)}
                                </span>
                                <span
                                  className={`text-[11px] font-mono tabular-nums font-semibold ${
                                    ev.unitsPerDayDeltaPct === null
                                      ? 'text-slate-400'
                                      : ev.unitsPerDayDeltaPct > 0
                                        ? 'text-emerald-700'
                                        : ev.unitsPerDayDeltaPct < 0
                                          ? 'text-red-700'
                                          : 'text-slate-500'
                                  }`}
                                >
                                  {formatSignedPct(ev.unitsPerDayDeltaPct)}
                                </span>
                              </div>
                            </div>

                            <div className="bg-slate-50 border border-slate-100 rounded-lg p-3">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                Gross Margin
                              </p>
                              <div className="mt-1 flex items-baseline justify-between gap-1">
                                <span className="text-xs font-mono tabular-nums text-slate-900 font-semibold">
                                  {ev.beforeMarginPct.toFixed(1)}% → {ev.afterMarginPct.toFixed(1)}%
                                </span>
                                <span
                                  className={`text-[11px] font-mono tabular-nums font-semibold ${
                                    ev.marginDeltaPts > 0
                                      ? 'text-emerald-700'
                                      : ev.marginDeltaPts < 0
                                        ? 'text-red-700'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {formatSignedPts(ev.marginDeltaPts)}
                                </span>
                              </div>
                            </div>

                            <div className="bg-slate-50 border border-slate-100 rounded-lg p-3">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                Profit / Day
                              </p>
                              <div className="mt-1 flex items-baseline justify-between gap-1">
                                <span className="text-xs font-mono tabular-nums text-slate-900 font-semibold">
                                  {formatCurrency(ev.beforeProfitPerDay)} →{' '}
                                  {formatCurrency(ev.afterProfitPerDay)}
                                </span>
                                <span
                                  className={`text-[11px] font-mono tabular-nums font-semibold ${
                                    ev.profitPerDayDeltaPct === null
                                      ? 'text-slate-400'
                                      : ev.profitPerDayDeltaPct > 0
                                        ? 'text-emerald-700'
                                        : ev.profitPerDayDeltaPct < 0
                                          ? 'text-red-700'
                                          : 'text-slate-500'
                                  }`}
                                >
                                  {formatSignedPct(ev.profitPerDayDeltaPct)}
                                </span>
                              </div>
                            </div>

                            <div className="bg-slate-50 border border-slate-100 rounded-lg p-3 col-span-2 sm:col-span-1">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                Est. 30d Profit Δ
                              </p>
                              <div className="mt-1 flex items-baseline justify-between gap-1">
                                <span
                                  className={`text-sm font-mono tabular-nums font-bold ${
                                    ev.projected30DayProfitImpact > 0
                                      ? 'text-emerald-700'
                                      : ev.projected30DayProfitImpact < 0
                                        ? 'text-red-700'
                                        : 'text-slate-700'
                                  }`}
                                >
                                  {ev.activeDaysElapsed > 0
                                    ? formatSignedCurrency(ev.projected30DayProfitImpact)
                                    : 'Pending'}
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  {ev.activeDaysElapsed > 0
                                    ? `${formatSignedCurrency(ev.profitPerDayDelta)}/d`
                                    : 'No post-start sales'}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Expanded Details: Daily Timeline Chart + Affected Products Table */}
                        {isExpanded && (
                          <div className="border-t border-slate-200 bg-slate-50/60 p-4 sm:p-5 space-y-5">
                            {/* Daily Chart */}
                            <div className="bg-white border border-slate-200 rounded-xl p-4">
                              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
                                <div>
                                  <h4 className="text-xs font-semibold text-slate-900">
                                    Before vs. After Daily Performance
                                  </h4>
                                  <p className="text-[11px] text-slate-500">
                                    Dashed line marks strategy start ({ev.activeStartDate}).
                                    Baseline: {ev.baselineStartDate} – {ev.baselineEndDate}.
                                  </p>
                                </div>
                                <div className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg self-start">
                                  {(
                                    [
                                      { id: 'profit', label: 'Profit' },
                                      { id: 'revenue', label: 'Revenue' },
                                      { id: 'units', label: 'Units' },
                                      { id: 'avgPrice', label: 'Avg Price' },
                                    ] as { id: ChartMetric; label: string }[]
                                  ).map((m) => (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() => setChartMetric(m.id)}
                                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                                        chartMetric === m.id
                                          ? 'bg-white text-slate-900 shadow-xs'
                                          : 'text-slate-600 hover:text-slate-900'
                                      }`}
                                    >
                                      {m.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {ev.dailySeries.length === 0 ? (
                                <div className="h-44 flex items-center justify-center text-xs text-slate-400">
                                  No daily invoice activity found for this scope window.
                                </div>
                              ) : (
                                <div className="h-56 w-full">
                                  <ResponsiveContainer width="100%" height="100%">
                                    <AreaChart
                                      data={ev.dailySeries}
                                      margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                                    >
                                      <defs>
                                        <linearGradient
                                          id={`psGrad_${ev.strategy.id}`}
                                          x1="0"
                                          y1="0"
                                          x2="0"
                                          y2="1"
                                        >
                                          <stop
                                            offset="5%"
                                            stopColor="#1d4ed8"
                                            stopOpacity={0.22}
                                          />
                                          <stop
                                            offset="95%"
                                            stopColor="#1d4ed8"
                                            stopOpacity={0.02}
                                          />
                                        </linearGradient>
                                      </defs>
                                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                      <XAxis
                                        dataKey="date"
                                        tick={{ fontSize: 10, fill: '#64748b' }}
                                        tickFormatter={(iso: string) => iso.slice(5)}
                                        minTickGap={24}
                                      />
                                      <YAxis
                                        tick={{ fontSize: 10, fill: '#64748b' }}
                                        width={54}
                                        tickFormatter={(v: number) =>
                                          chartMetric === 'units'
                                            ? String(Math.round(v))
                                            : `$${Math.round(v)}`
                                        }
                                      />
                                      <Tooltip
                                        contentStyle={{
                                          fontSize: '12px',
                                          borderRadius: '8px',
                                          borderColor: '#cbd5e1',
                                        }}
                                        labelFormatter={(label) => {
                                          const d = String(label);
                                          const phase =
                                            d >= ev.activeStartDate ? 'After Start' : 'Baseline';
                                          return `${d} (${phase})`;
                                        }}
                                        formatter={(value) => {
                                          const num = Number(value ?? 0);
                                          if (chartMetric === 'units') {
                                            return [formatNumber(num, 1), 'Units Sold'];
                                          }
                                          const lbl =
                                            chartMetric === 'profit'
                                              ? 'Gross Profit'
                                              : chartMetric === 'revenue'
                                                ? 'Revenue'
                                                : 'Avg Realized Price';
                                          return [formatCurrency(num), lbl];
                                        }}
                                      />
                                      {startPointInChart && (
                                        <ReferenceLine
                                          x={ev.activeStartDate}
                                          stroke="#1d4ed8"
                                          strokeWidth={1.5}
                                          strokeDasharray="4 4"
                                          label={{
                                            value: 'Start',
                                            position: 'insideTopRight',
                                            fill: '#1d4ed8',
                                            fontSize: 10,
                                            fontWeight: 600,
                                          }}
                                        />
                                      )}
                                      <Area
                                        type="monotone"
                                        dataKey={chartMetric}
                                        stroke="#1d4ed8"
                                        strokeWidth={2}
                                        fill={`url(#psGrad_${ev.strategy.id})`}
                                        isAnimationActive={false}
                                      />
                                    </AreaChart>
                                  </ResponsiveContainer>
                                </div>
                              )}
                            </div>

                            {/* Affected Products Table */}
                            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                                <div>
                                  <h4 className="text-xs font-semibold text-slate-900">
                                    Affected Products ({ev.affectedProducts.length})
                                  </h4>
                                  <p className="text-[11px] text-slate-500">
                                    Sorted by largest daily profit change. Click any item name for
                                    full product details.
                                  </p>
                                </div>
                                {ev.affectedProducts.length > 20 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShowAllProductsId(showAllProds ? null : ev.strategy.id)
                                    }
                                    className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                                  >
                                    {showAllProds
                                      ? 'Show Top 20'
                                      : `Show All (${ev.affectedProducts.length})`}
                                  </button>
                                )}
                              </div>

                              {ev.affectedProducts.length === 0 ? (
                                <div className="p-6 text-center text-xs text-slate-500">
                                  No sales recorded for matching SKUs in this baseline or active
                                  window.
                                </div>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="w-full text-xs">
                                    <thead>
                                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                                        <th className="text-left py-2.5 px-3">SKU</th>
                                        <th className="text-left py-2.5 px-3">Product</th>
                                        <th className="text-right py-2.5 px-3">Before Price</th>
                                        <th className="text-right py-2.5 px-3">After Price</th>
                                        <th className="text-right py-2.5 px-3">Price Δ</th>
                                        <th className="text-right py-2.5 px-3">Units/d Δ</th>
                                        <th className="text-right py-2.5 px-3">Margin Δ</th>
                                        <th className="text-right py-2.5 px-3">Profit/d Δ</th>
                                        <th className="text-right py-2.5 px-3">On Hand</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {visibleProducts.map((p) => (
                                        <tr
                                          key={p.sku}
                                          className="hover:bg-slate-50/80 transition-colors"
                                        >
                                          <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                                            {p.sku}
                                          </td>
                                          <td className="py-2 px-3 max-w-[260px]">
                                            {onSelectProductSku ? (
                                              <button
                                                type="button"
                                                onClick={() => onSelectProductSku(p.sku)}
                                                className="text-left font-medium text-slate-900 hover:text-blue-700 hover:underline truncate block max-w-full cursor-pointer"
                                              >
                                                {p.name}
                                              </button>
                                            ) : (
                                              <span className="font-medium text-slate-900 truncate block">
                                                {p.name}
                                              </span>
                                            )}
                                            <span className="text-[10px] text-slate-400">
                                              {p.category}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                                            {p.beforeAvgPrice > 0
                                              ? formatCurrency(p.beforeAvgPrice)
                                              : '—'}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                                            {p.afterAvgPrice > 0
                                              ? formatCurrency(p.afterAvgPrice)
                                              : '—'}
                                          </td>
                                          <td
                                            className={`py-2 px-3 text-right font-mono tabular-nums font-medium ${
                                              p.priceDeltaPct === null
                                                ? 'text-slate-400'
                                                : p.priceDeltaPct > 0
                                                  ? 'text-blue-700'
                                                  : 'text-amber-700'
                                            }`}
                                          >
                                            {formatSignedPct(p.priceDeltaPct)}
                                          </td>
                                          <td
                                            className={`py-2 px-3 text-right font-mono tabular-nums ${
                                              p.unitsDeltaPct === null
                                                ? 'text-slate-400'
                                                : p.unitsDeltaPct > 0
                                                  ? 'text-emerald-700'
                                                  : p.unitsDeltaPct < 0
                                                    ? 'text-red-700'
                                                    : 'text-slate-500'
                                            }`}
                                          >
                                            {formatSignedPct(p.unitsDeltaPct)}
                                          </td>
                                          <td
                                            className={`py-2 px-3 text-right font-mono tabular-nums ${
                                              p.marginDeltaPts > 0
                                                ? 'text-emerald-700'
                                                : p.marginDeltaPts < 0
                                                  ? 'text-red-700'
                                                  : 'text-slate-500'
                                            }`}
                                          >
                                            {formatSignedPts(p.marginDeltaPts)}
                                          </td>
                                          <td
                                            className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                                              p.profitPerDayDelta > 0
                                                ? 'text-emerald-700'
                                                : p.profitPerDayDelta < 0
                                                  ? 'text-red-700'
                                                  : 'text-slate-600'
                                            }`}
                                          >
                                            {formatSignedCurrency(p.profitPerDayDelta)}/d
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                                            {formatNumber(p.onHand, 1)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== SUB-VIEW 2: AUTO-DETECTED PRICE CHANGES ==================== */}
      {subView === 'detected' && (
        <div className="space-y-4">
          {/* Controls Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {/* Window switcher */}
                <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg">
                  {WINDOW_OPTIONS.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setDetectWindow(w.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        detectWindow === w.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>

                {/* Shift switcher */}
                <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg">
                  {(
                    [
                      { id: 'all', label: 'All Shifts' },
                      { id: 'day', label: 'Daytime (#6)' },
                      { id: 'night', label: 'Nighttime' },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setDetectShift(s.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        detectShift === s.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Minimum price change"
                  value={minChangePct}
                  onChange={(e) => setMinChangePct(Number(e.target.value))}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-500"
                >
                  <option value={2}>Price Δ ≥ 2%</option>
                  <option value={3}>Price Δ ≥ 3%</option>
                  <option value={5}>Price Δ ≥ 5%</option>
                  <option value={10}>Price Δ ≥ 10%</option>
                </select>
              </div>

              <p className="text-[11px] text-slate-500">
                Comparing <span className="font-medium text-slate-700">{detectedSummary.priorLabel}</span>{' '}
                vs <span className="font-medium text-slate-700">{detectedSummary.recentLabel}</span>
                {detectedSummary.anchorDate ? ` (ending ${detectedSummary.anchorDate})` : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={detectSearch}
                  onChange={(e) => setDetectSearch(e.target.value)}
                  placeholder="Filter by SKU, product name, category, or vendor..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-500"
                />
              </div>

              <select
                aria-label="Price direction"
                value={directionFilter}
                onChange={(e) => setDirectionFilter(e.target.value as 'all' | 'up' | 'down')}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-500"
              >
                <option value="all">All Directions</option>
                <option value="up">Price Up Only</option>
                <option value="down">Price Down Only</option>
              </select>

              <select
                aria-label="Category filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-500"
              >
                <option value="all">All Categories</option>
                {detectedCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 4-Card KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Prices Raised
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-blue-700">
                {detectedSummary.priceUpCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                SKUs with avg price up ≥ {minChangePct}%
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Prices Lowered
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700">
                {detectedSummary.priceDownCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                SKUs with avg price down ≥ {minChangePct}%
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Profit Improved
              </p>
              <p className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {detectedSummary.profitImprovedCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                vs {detectedSummary.profitDeclinedCount} profit declined
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Net 30d Profit Impact
              </p>
              <p
                className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                  detectedSummary.netMonthlyProfitImpact > 0
                    ? 'text-emerald-700'
                    : detectedSummary.netMonthlyProfitImpact < 0
                      ? 'text-red-700'
                      : 'text-slate-900'
                }`}
              >
                {formatSignedCurrency(detectedSummary.netMonthlyProfitImpact)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Across all detected price shifts</p>
            </div>
          </div>

          {/* Detected Price Changes Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredDetectedRows.length === 0 ? (
              <div className="p-10 text-center">
                <p className="text-sm font-medium text-slate-700">No price shifts detected</p>
                <p className="text-xs text-slate-500 mt-1">
                  Try widening the window (90D / 180D) or lowering the minimum price change
                  threshold to 2%.
                </p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                        <th className="text-left py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => toggleDetectSort('priceDeltaPct')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                          >
                            Price Δ
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="text-left py-2.5 px-3">SKU</th>
                        <th className="text-left py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => toggleDetectSort('name')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                          >
                            Product
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="text-right py-2.5 px-3">
                          {detectedSummary.priorLabel}
                        </th>
                        <th className="text-right py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => toggleDetectSort('recentAvgPrice')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ml-auto"
                          >
                            {detectedSummary.recentLabel}
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="text-right py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => toggleDetectSort('unitsDeltaPct')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ml-auto"
                          >
                            Units/d Δ
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="text-right py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => toggleDetectSort('marginDeltaPts')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ml-auto"
                          >
                            Margin
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="text-right py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => toggleDetectSort('impact')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer ml-auto"
                          >
                            30d Profit Δ
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                        <th className="text-right py-2.5 px-3">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedDetectedRows.map((row) => {
                        const isUp = row.priceDirection === 'up';
                        return (
                          <tr key={row.sku} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono tabular-nums font-semibold text-[11px] border ${
                                  isUp
                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                                }`}
                              >
                                {isUp ? (
                                  <ArrowUpRight className="w-3 h-3" />
                                ) : (
                                  <ArrowDownRight className="w-3 h-3" />
                                )}
                                {formatSignedPct(row.priceDeltaPct)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                              {row.sku}
                            </td>
                            <td className="py-2.5 px-3 max-w-[260px]">
                              {onSelectProductSku ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectProductSku(row.sku)}
                                  className="text-left font-medium text-slate-900 hover:text-blue-700 hover:underline truncate block max-w-full cursor-pointer"
                                >
                                  {row.name}
                                </button>
                              ) : (
                                <span className="font-medium text-slate-900 truncate block">
                                  {row.name}
                                </span>
                              )}
                              <span className="text-[10px] text-slate-400">
                                {row.category}
                                {row.vendor && row.vendor !== 'Unassigned'
                                  ? ` · ${row.vendor}`
                                  : ''}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {formatCurrency(row.priorAvgPrice)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatCurrency(row.recentAvgPrice)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                                row.unitsDeltaPct === null
                                  ? 'text-slate-400'
                                  : row.unitsDeltaPct > 0
                                    ? 'text-emerald-700'
                                    : row.unitsDeltaPct < 0
                                      ? 'text-red-700'
                                      : 'text-slate-500'
                              }`}
                            >
                              {formatSignedPct(row.unitsDeltaPct)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="text-slate-800">
                                {row.priorMarginPct.toFixed(1)}% → {row.recentMarginPct.toFixed(1)}%
                              </div>
                              <div
                                className={`text-[10px] ${
                                  row.marginDeltaPts > 0
                                    ? 'text-emerald-700'
                                    : row.marginDeltaPts < 0
                                      ? 'text-red-700'
                                      : 'text-slate-400'
                                }`}
                              >
                                {formatSignedPts(row.marginDeltaPts)}
                              </div>
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                row.projected30DayProfitImpact > 0
                                  ? 'text-emerald-700'
                                  : row.projected30DayProfitImpact < 0
                                    ? 'text-red-700'
                                    : 'text-slate-600'
                              }`}
                            >
                              {formatSignedCurrency(row.projected30DayProfitImpact)}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleTrackDetectedRow(row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 transition-colors cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                Track
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                {totalDetectPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                    <span>
                      Showing {(safeDetectPage - 1) * PAGE_SIZE + 1}–
                      {Math.min(safeDetectPage * PAGE_SIZE, filteredDetectedRows.length)} of{' '}
                      {filteredDetectedRows.length} items
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeDetectPage <= 1}
                        onClick={() => setDetectPage((p) => Math.max(1, p - 1))}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono text-[11px] px-2">
                        {safeDetectPage} / {totalDetectPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeDetectPage >= totalDetectPages}
                        onClick={() => setDetectPage((p) => Math.min(totalDetectPages, p + 1))}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ==================== LOG / EDIT PRICE STRATEGY MODAL ==================== */}
      {modalOpen && draft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => {
            setModalOpen(false);
            setDraft(null);
          }}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {draft.id ? 'Edit Price Strategy' : 'Log Price Strategy'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Before-vs-after metrics are computed automatically from your MicroBiz sales.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setDraft(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="overflow-y-auto p-5 space-y-4 text-xs">
              {formError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Strategy Name
                </label>
                <input
                  type="text"
                  required
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="e.g., 473ml Beer Can .99 Ending Test"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Strategy Type
                  </label>
                  <select
                    value={draft.type}
                    onChange={(e) =>
                      setDraft({ ...draft, type: e.target.value as PriceStrategyType })
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    {STRATEGY_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {STRATEGY_TYPE_META[t].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Shift Scope
                  </label>
                  <select
                    value={draft.shift}
                    onChange={(e) =>
                      setDraft({ ...draft, shift: e.target.value as 'all' | 'day' | 'night' })
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">All Shifts</option>
                    <option value="day">Daytime (#6) Only</option>
                    <option value="night">Nighttime Only</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Applies To
                  </label>
                  <select
                    value={draft.scope}
                    onChange={(e) => handleScopeChange(e.target.value as PriceStrategyScope)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    {STRATEGY_SCOPES.map((s) => (
                      <option key={s} value={s}>
                        {STRATEGY_SCOPE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Status
                  </label>
                  <select
                    value={draft.status}
                    onChange={(e) =>
                      setDraft({ ...draft, status: e.target.value as PriceStrategyStatus })
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="active">Active</option>
                    <option value="completed">Completed</option>
                    <option value="reverted">Reverted</option>
                  </select>
                </div>
              </div>

              {/* Dynamic Scope Target Picker */}
              {draft.scope === 'category' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Select Category
                  </label>
                  <select
                    value={draft.scopeValue}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        scopeValue: e.target.value,
                        scopeLabel: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Choose category...</option>
                    {categoryOptions.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {draft.scope === 'liquorType' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Select Liquor Type
                  </label>
                  <select
                    value={draft.scopeValue}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        scopeValue: e.target.value,
                        scopeLabel: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Choose liquor type...</option>
                    {liquorTypeOptions.map((lt) => (
                      <option key={lt} value={lt}>
                        {lt}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {draft.scope === 'vendor' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Select Vendor
                  </label>
                  <select
                    value={draft.scopeValue}
                    onChange={(e) => {
                      const opt = vendorOptions.find((v) => v.value === e.target.value);
                      setDraft({
                        ...draft,
                        scopeValue: e.target.value,
                        scopeLabel: opt?.label || e.target.value,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Choose vendor...</option>
                    {vendorOptions.map((v) => (
                      <option key={v.value} value={v.value}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {draft.scope === 'sku' && (
                <div className="space-y-2">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Select Product (SKU)
                  </label>
                  {draft.scopeValue && (
                    <div className="flex items-center justify-between px-3 py-2 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900">
                      <span className="inline-flex items-center gap-1.5 font-medium truncate">
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        {draft.scopeLabel || draft.scopeValue}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDraft({ ...draft, scopeValue: '', scopeLabel: '' })}
                        className="text-[11px] text-blue-700 hover:underline shrink-0 ml-2 cursor-pointer"
                      >
                        Change
                      </button>
                    </div>
                  )}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={skuPickerQuery}
                      onChange={(e) => setSkuPickerQuery(e.target.value)}
                      placeholder="Search product by name or SKU..."
                      className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {matchingSkusForModal.length === 0 ? (
                      <div className="p-3 text-center text-slate-400">No matching products</div>
                    ) : (
                      matchingSkusForModal.map((item) => {
                        const selected = draft.scopeValue === item.sku;
                        return (
                          <button
                            key={item.sku}
                            type="button"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                scopeValue: item.sku,
                                scopeLabel: `${item.name} (${item.sku})`,
                              })
                            }
                            className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer ${
                              selected ? 'bg-blue-50/70' : ''
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 truncate">{item.name}</div>
                              <div className="text-[10px] text-slate-500 font-mono">
                                {item.sku} · {item.category || 'Uncategorized'}
                              </div>
                            </div>
                            <span className="font-mono text-[11px] text-slate-700 shrink-0">
                              {formatCurrency(item.retailPrice)}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    required
                    value={draft.startDate}
                    onChange={(e) => setDraft({ ...draft, startDate: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    End Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={draft.endDate}
                    onChange={(e) => setDraft({ ...draft, endDate: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Baseline Window
                  </label>
                  <select
                    value={draft.baselineDays}
                    onChange={(e) =>
                      setDraft({ ...draft, baselineDays: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value={14}>14 days prior</option>
                    <option value={30}>30 days prior</option>
                    <option value={60}>60 days prior</option>
                    <option value={90}>90 days prior</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  placeholder="e.g., Changed single 473ml beer cans from $3.50 to $3.49 and RTDs to $3.99"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    setDraft(null);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  {saving ? 'Saving...' : draft.id ? 'Update Strategy' : 'Save Strategy'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
