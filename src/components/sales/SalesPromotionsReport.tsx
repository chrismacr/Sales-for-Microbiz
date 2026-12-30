import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  compareNatural,
  formatCompactCurrency,
  formatCurrency,
  formatItemName,
  formatNumber,
  getDefaultPrice,
  normalizeSkuKey,
  resolveVendorName,
} from '../../lib/analytics';
import type {
  DealStatus,
  EvaluatedDeal,
  PromotionsReportBundle,
  VendorDealScorecardRow,
} from '../../lib/promotions';
import type { DealPromotion, ProductRecord } from '../../types/inventory';

export type PromoSortField =
  | 'startDate'
  | 'productName'
  | 'costDropPct'
  | 'buyInCost'
  | 'sellThroughPct'
  | 'velocityLiftPct'
  | 'profitPerDayLiftPct'
  | 'grossProfit'
  | 'daysToPayback';

interface SalesPromotionsReportProps {
  bundle: PromotionsReportBundle;
  products: ProductRecord[];
  vendorNames: Record<string, string>;
  minCostDropPct: number;
  onChangeMinCostDropPct: (pct: number) => void;
  onSavePromotion: (promo: DealPromotion) => Promise<void> | void;
  onDeletePromotion: (promoId: string) => Promise<void> | void;
  onSelectProductSku?: (sku: string) => void;
  onResetDates?: () => void;
}

const STATUS_META: Record<DealStatus, { label: string; textClass: string }> = {
  price_alert: { label: 'Check Shelf Price', textClass: 'text-amber-700' },
  active: { label: 'Active', textClass: 'text-blue-700' },
  sold_through: { label: 'Sold Through', textClass: 'text-emerald-700' },
  slow: { label: 'Slow Moving', textClass: 'text-red-700' },
};

function formatSignedPct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(0)}%`;
}

function formatSignedCurrency(val: number): string {
  if (!Number.isFinite(val)) return '—';
  if (val > 0) return `+${formatCurrency(val)}`;
  if (val < 0) return `-${formatCurrency(Math.abs(val))}`;
  return formatCurrency(0);
}

interface PromoFormState {
  id: string;
  name: string;
  sku: string;
  startDate: string;
  endDate: string;
  dealQty: string;
  dealUnitCost: string;
  regularUnitCost: string;
  promoPrice: string;
  vendor: string;
  poNo: string;
  notes: string;
}

export function SalesPromotionsReport({
  bundle,
  products,
  vendorNames,
  minCostDropPct,
  onChangeMinCostDropPct,
  onSavePromotion,
  onDeletePromotion,
  onSelectProductSku,
  onResetDates,
}: SalesPromotionsReportProps) {
  const [subView, setSubView] = useState<'deals' | 'vendors'>('deals');
  const [statusFilter, setStatusFilter] = useState<'all' | DealStatus>('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'auto' | 'manual'>('all');
  const [lastPoOnly, setLastPoOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<PromoSortField>('startDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedDealId, setSelectedDealId] = useState<string | null>(null);

  // Add / Edit Deal Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [skuPickerQuery, setSkuPickerQuery] = useState('');
  const [skuDropdownOpen, setSkuDropdownOpen] = useState(false);
  const [formState, setFormState] = useState<PromoFormState>({
    id: '',
    name: '',
    sku: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: '',
    dealQty: '',
    dealUnitCost: '',
    regularUnitCost: '',
    promoPrice: '',
    vendor: '',
    poNo: '',
    notes: '',
  });

  const { summary, deals, vendorScorecard } = bundle;

  const selectedDeal = useMemo(
    () => (selectedDealId ? deals.find((d) => d.id === selectedDealId) ?? null : null),
    [deals, selectedDealId]
  );

  const toggleSort = (field: PromoSortField) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'productName' ? 'asc' : 'desc');
    }
  };

  const filteredDeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = deals.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (originFilter !== 'all' && d.origin !== originFilter) return false;
      if (lastPoOnly && !d.isLastPo) return false;
      if (!q) return true;
      return `${d.sku} ${d.productName} ${d.name} ${d.vendor} ${d.poNo} ${d.liquorType} ${d.category}`
        .toLowerCase()
        .includes(q);
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'startDate':
          cmp = a.startDate.localeCompare(b.startDate);
          break;
        case 'productName':
          cmp = compareNatural(a.productName, b.productName);
          break;
        case 'costDropPct':
          cmp = a.costDropPct - b.costDropPct;
          break;
        case 'buyInCost':
          cmp = a.buyInCost - b.buyInCost;
          break;
        case 'sellThroughPct':
          cmp = a.sellThroughPct - b.sellThroughPct;
          break;
        case 'velocityLiftPct':
          cmp = (a.velocityLiftPct ?? -9999) - (b.velocityLiftPct ?? -9999);
          break;
        case 'profitPerDayLiftPct':
          cmp = (a.profitPerDayLiftPct ?? -9999) - (b.profitPerDayLiftPct ?? -9999);
          break;
        case 'grossProfit':
          cmp = a.grossProfit - b.grossProfit;
          break;
        case 'daysToPayback':
          cmp = (a.daysToPayback ?? 99999) - (b.daysToPayback ?? 99999);
          break;
      }
      return cmp !== 0 ? cmp * dir : b.startDate.localeCompare(a.startDate);
    });
  }, [deals, statusFilter, originFilter, lastPoOnly, search, sortBy, sortDir]);

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vendorScorecard;
    return vendorScorecard.filter((v) => v.vendor.toLowerCase().includes(q));
  }, [vendorScorecard, search]);

  const skuPickerMatches = useMemo(() => {
    const q = skuPickerQuery.trim().toLowerCase();
    if (!q) return products.slice(0, 8);
    return products
      .filter((p) => `${p.sku} ${p.name} ${p.liquorType}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [products, skuPickerQuery]);

  const openNewPromoModal = (fromAutoDeal?: EvaluatedDeal) => {
    setFormError(null);
    if (fromAutoDeal) {
      setFormState({
        id: fromAutoDeal.manualPromo?.id || `promo_${Date.now()}`,
        name: fromAutoDeal.manualPromo?.name || `${fromAutoDeal.productName} Vendor Deal`,
        sku: fromAutoDeal.sku,
        startDate: fromAutoDeal.startDate,
        endDate: fromAutoDeal.manualPromo?.endDate || '',
        dealQty: fromAutoDeal.dealQty > 0 ? String(fromAutoDeal.dealQty) : '',
        dealUnitCost: fromAutoDeal.dealUnitCost > 0 ? String(fromAutoDeal.dealUnitCost) : '',
        regularUnitCost:
          fromAutoDeal.regularUnitCost > 0 ? String(fromAutoDeal.regularUnitCost) : '',
        promoPrice:
          fromAutoDeal.manualPromo?.promoPrice !== undefined
            ? String(fromAutoDeal.manualPromo.promoPrice)
            : fromAutoDeal.avgPromoPrice > 0
              ? String(fromAutoDeal.avgPromoPrice)
              : '',
        vendor: fromAutoDeal.vendor,
        poNo: fromAutoDeal.poNo,
        notes: fromAutoDeal.notes,
      });
      setSkuPickerQuery(`${fromAutoDeal.sku} — ${fromAutoDeal.productName}`);
    } else {
      setFormState({
        id: `promo_${Date.now()}`,
        name: '',
        sku: '',
        startDate: new Date().toISOString().slice(0, 10),
        endDate: '',
        dealQty: '',
        dealUnitCost: '',
        regularUnitCost: '',
        promoPrice: '',
        vendor: '',
        poNo: '',
        notes: '',
      });
      setSkuPickerQuery('');
    }
    setSkuDropdownOpen(false);
    setFormOpen(true);
  };

  const selectSkuIntoForm = (prod: ProductRecord) => {
    const displayName = formatItemName(prod.name) || prod.name;
    const vendorLabel = resolveVendorName(prod.vendorId, prod.vendor, vendorNames) || prod.vendor;
    const defaultPrice = getDefaultPrice(prod);
    setFormState((prev) => ({
      ...prev,
      sku: prod.sku,
      name: prev.name || `${displayName} Deal`,
      regularUnitCost:
        prev.regularUnitCost || (prod.unitCost > 0 ? prod.unitCost.toFixed(2) : ''),
      dealUnitCost: prev.dealUnitCost || (prod.unitCost > 0 ? prod.unitCost.toFixed(2) : ''),
      promoPrice: prev.promoPrice || (defaultPrice > 0 ? defaultPrice.toFixed(2) : ''),
      vendor: prev.vendor || vendorLabel,
    }));
    setSkuPickerQuery(`${prod.sku} — ${displayName}`);
    setSkuDropdownOpen(false);
    setFormError(null);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSku = formState.sku.trim();
    if (!cleanSku) {
      setFormError('Select or enter a product SKU for this deal.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formState.startDate)) {
      setFormError('Enter a valid start date.');
      return;
    }
    if (formState.endDate && formState.endDate < formState.startDate) {
      setFormError('End date cannot be earlier than start date.');
      return;
    }
    const dealUnitCost = Math.max(0, Number(formState.dealUnitCost) || 0);
    const regularUnitCost = Math.max(dealUnitCost, Number(formState.regularUnitCost) || 0);
    if (dealUnitCost <= 0) {
      setFormError('Enter the discounted deal unit cost paid to the vendor.');
      return;
    }

    const promoPriceVal = Number(formState.promoPrice);
    const matchedProd = products.find(
      (p) => normalizeSkuKey(p.sku) === normalizeSkuKey(cleanSku)
    );
    const fallbackName = matchedProd
      ? `${formatItemName(matchedProd.name) || matchedProd.name} Deal`
      : `${cleanSku} Deal`;

    const payload: DealPromotion = {
      id: formState.id || `promo_${Date.now()}`,
      name: formState.name.trim() || fallbackName,
      sku: matchedProd?.sku ?? cleanSku,
      startDate: formState.startDate,
      ...(formState.endDate ? { endDate: formState.endDate } : {}),
      dealQty: Math.max(0, Number(formState.dealQty) || 0),
      dealUnitCost: Number(dealUnitCost.toFixed(2)),
      regularUnitCost: Number(regularUnitCost.toFixed(2)),
      ...(Number.isFinite(promoPriceVal) && promoPriceVal > 0
        ? { promoPrice: Number(promoPriceVal.toFixed(2)) }
        : {}),
      ...(formState.vendor.trim() ? { vendor: formState.vendor.trim() } : {}),
      ...(formState.poNo.trim() ? { poNo: formState.poNo.trim() } : {}),
      ...(formState.notes.trim() ? { notes: formState.notes.trim() } : {}),
    };

    await onSavePromotion(payload);
    setFormOpen(false);
    setSelectedDealId(payload.id);
  };

  const sortArrow = (field: PromoSortField) =>
    sortBy === field ? (
      <span className="ml-1 text-blue-700">{sortDir === 'asc' ? '↑' : '↓'}</span>
    ) : null;

  return (
    <div className="space-y-6">
      {/* Top 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Tracked Cost-Drop Deals</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {summary.totalDeals.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
            {summary.autoDetectedCount} auto from POs · {summary.manualCount} saved
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Deal Buy-In &amp; Cash Payback</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCompactCurrency(summary.totalBuyIn)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
            {formatCompactCurrency(summary.totalRevenue)} sales ·{' '}
            <span className={summary.overallPaybackPct >= 100 ? 'text-emerald-700 font-semibold' : ''}>
              {summary.overallPaybackPct.toFixed(0)}% recovered
            </span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Avg Velocity &amp; Profit/Day Lift</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              (summary.avgVelocityLiftPct ?? 0) >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatSignedPct(summary.avgVelocityLiftPct)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
            Profit/day: {formatSignedPct(summary.avgProfitPerDayLiftPct)} ({formatSignedCurrency(summary.avgIncrementalProfitPerDay)}/d)
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setSubView('deals');
            setStatusFilter(summary.priceAlertCount > 0 ? 'price_alert' : 'all');
          }}
          className={`text-left bg-white border rounded-lg p-5 transition-colors cursor-pointer ${
            summary.priceAlertCount > 0
              ? 'border-amber-300 hover:bg-amber-50/40'
              : 'border-slate-200 hover:bg-slate-50/60'
          }`}
        >
          <p className="text-xs font-medium text-slate-500">Price Reset Alerts</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              summary.priceAlertCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {summary.priceAlertCount}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            {summary.priceAlertCount > 0
              ? 'Deal sold out or cost rose — check shelf price'
              : 'All depleted deals are back at regular price'}
          </p>
        </button>
      </div>

      {/* Price Reset Callout (only shown when items need shelf price review) */}
      {summary.priceAlertCount > 0 && statusFilter !== 'price_alert' && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <span className="font-semibold">
                {summary.priceAlertCount}{' '}
                {summary.priceAlertCount === 1 ? 'item may' : 'items may'} still be priced at a
                sale discount
              </span>{' '}
              even though the deal batch sold through or a newer PO came in at regular cost.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setSubView('deals');
              setStatusFilter('price_alert');
            }}
            className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100/60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Review Alerts
          </button>
        </div>
      )}

      {/* Main Toolbar + Data Table Container */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col gap-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* View Switch & Status Filters */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setSubView('deals')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    subView === 'deals'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Deals ({deals.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubView('vendors')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    subView === 'vendors'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Vendor Scorecard ({vendorScorecard.length})
                </button>
              </div>

              {subView === 'deals' && (
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {(
                    [
                      ['all', 'All'],
                      ['active', `Active (${summary.activeCount})`],
                      ['sold_through', `Sold Through (${summary.soldThroughCount})`],
                      ['price_alert', `Price Alerts (${summary.priceAlertCount})`],
                      ['slow', `Slow (${summary.slowCount})`],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setStatusFilter(val)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        statusFilter === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {subView === 'deals' && (
                <button
                  type="button"
                  aria-pressed={lastPoOnly}
                  onClick={() => setLastPoOnly((prev) => !prev)}
                  className={`px-3 py-1.5 text-xs rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    lastPoOnly
                      ? 'bg-blue-50 text-blue-800 border-blue-300 font-semibold'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 font-medium'
                  }`}
                >
                  Last PO Only ({summary.lastPoCount})
                </button>
              )}
            </div>

            {/* Right Controls: Sensitivity + Primary Action */}
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <select
                aria-label="Auto-detect minimum cost drop"
                value={minCostDropPct}
                onChange={(e) => onChangeMinCostDropPct(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none"
              >
                <option value={3}>Auto-detect: 3%+ cost drop</option>
                <option value={5}>Auto-detect: 5%+ cost drop</option>
                <option value={10}>Auto-detect: 10%+ cost drop</option>
                <option value={15}>Auto-detect: 15%+ cost drop</option>
              </select>

              <button
                type="button"
                onClick={() => openNewPromoModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Deal / Promo
              </button>
            </div>
          </div>

          {/* Search & Origin Filter Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  subView === 'deals'
                    ? 'Search product, SKU, vendor, PO #, liquor type...'
                    : 'Filter vendors...'
                }
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none"
              />
            </div>

            {subView === 'deals' && (
              <div className="flex items-center gap-3 text-xs text-slate-500">
                <div className="flex items-center gap-1">
                  {(
                    [
                      ['all', 'All Sources'],
                      ['auto', 'Auto from POs'],
                      ['manual', 'Manual'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setOriginFilter(val)}
                      className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        originFilter === val
                          ? 'bg-slate-200/80 text-slate-900 font-medium'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="font-mono tabular-nums whitespace-nowrap">
                  {filteredDeals.length} {filteredDeals.length === 1 ? 'deal' : 'deals'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Deals Table View */}
        {subView === 'deals' ? (
          filteredDeals.length === 0 ? (
            <div className="p-12 text-center max-w-lg mx-auto">
              <Tag className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <h3 className="text-sm font-semibold text-slate-900">
                {deals.length === 0
                  ? 'No cost-drop deals detected in this date range'
                  : 'No deals match your current filters'}
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                {deals.length === 0
                  ? `We automatically scan po_hi.dbf for supplier receipts at least ${minCostDropPct}% below regular unit cost. Try lowering the cost-drop threshold, expanding the date range, or logging a deal manually.`
                  : 'Clear the search box or switch status filters to see all tracked deals.'}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {onResetDates && deals.length === 0 && (
                  <button
                    type="button"
                    onClick={onResetDates}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    Show All Dates
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openNewPromoModal()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Log Deal / Promo
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600 font-semibold">
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => toggleSort('productName')}
                        className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                      >
                        Product &amp; Vendor{sortArrow('productName')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('startDate')}
                        className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                      >
                        Deal Dates{sortArrow('startDate')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('costDropPct')}
                        className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                      >
                        Cost Drop{sortArrow('costDropPct')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('sellThroughPct')}
                        className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                      >
                        Sell-Through{sortArrow('sellThroughPct')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('velocityLiftPct')}
                        className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                      >
                        Velocity Lift{sortArrow('velocityLiftPct')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('profitPerDayLiftPct')}
                        className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                      >
                        Profit / Day{sortArrow('profitPerDayLiftPct')}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('daysToPayback')}
                        className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                      >
                        Payback{sortArrow('daysToPayback')}
                      </button>
                    </th>
                    <th className="py-2.5 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDeals.map((deal) => {
                    const statusInfo = STATUS_META[deal.status];
                    const liftPositive = (deal.velocityLiftPct ?? 0) >= 0;
                    const profitPositive = deal.incrementalProfitPerDay >= 0;
                    return (
                      <tr
                        key={deal.id}
                        onClick={() => setSelectedDealId(deal.id)}
                        className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 max-w-[270px]">
                          {onSelectProductSku && deal.sku ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectProductSku(deal.sku);
                              }}
                              className="font-semibold text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                            >
                              {deal.origin === 'manual' ? deal.name : deal.productName}
                            </button>
                          ) : (
                            <p className="font-semibold text-slate-900 truncate">
                              {deal.origin === 'manual' ? deal.name : deal.productName}
                            </p>
                          )}
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                            <span className="font-mono">{deal.sku}</span>
                            <span> · {deal.vendor}</span>
                            {deal.poNo ? <span className="font-mono"> · PO {deal.poNo}</span> : null}
                            {deal.isLastPo ? (
                              <span className="text-blue-700 font-medium"> · Last PO</span>
                            ) : null}
                            {deal.origin === 'manual' ? ' · Saved' : ''}
                          </p>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums text-slate-700">
                          <div>{deal.startDate}</div>
                          <div className="text-[11px] text-slate-400">
                            {deal.activeDays}d {deal.isOpenEnded ? '(ongoing)' : `to ${deal.endDate}`}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          <div className="font-semibold text-emerald-700">
                            -{deal.costDropPct.toFixed(0)}% ({formatCurrency(deal.dealUnitCost)})
                          </div>
                          <div className="text-[11px] text-slate-400">
                            was {formatCurrency(deal.regularUnitCost)} · {deal.marginPct.toFixed(0)}% GM
                          </div>
                        </td>

                        <td className="py-3 px-3 min-w-[140px]">
                          {deal.dealQty > 0 ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between font-mono tabular-nums text-[11px]">
                                <span className="text-slate-800 font-medium">
                                  {formatNumber(deal.unitsSold, 0)} / {formatNumber(deal.dealQty, 0)}
                                </span>
                                <span className="text-slate-500">
                                  {deal.sellThroughPct.toFixed(0)}%
                                </span>
                              </div>
                              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    deal.sellThroughPct >= 100
                                      ? 'bg-emerald-600'
                                      : deal.status === 'slow'
                                        ? 'bg-red-500'
                                        : 'bg-blue-600'
                                  }`}
                                  style={{ width: `${Math.min(100, Math.max(2, deal.sellThroughPct))}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="font-mono tabular-nums text-slate-700">
                              {formatNumber(deal.unitsSold, 1)} sold
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          <div
                            className={`font-semibold ${
                              deal.velocityLiftPct === null
                                ? 'text-slate-400'
                                : liftPositive
                                  ? 'text-emerald-700'
                                  : 'text-red-700'
                            }`}
                          >
                            {formatSignedPct(deal.velocityLiftPct)}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {deal.promoUnitsPerDay.toFixed(1)}/d vs {deal.baselineUnitsPerDay.toFixed(1)}/d
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          <div
                            className={`font-semibold ${
                              profitPositive ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {formatSignedCurrency(deal.incrementalProfitPerDay)}/d
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {formatCurrency(deal.grossProfit)} total
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          {deal.buyInCost > 0 ? (
                            <>
                              <div
                                className={
                                  deal.daysToPayback !== null
                                    ? 'font-semibold text-emerald-700'
                                    : 'text-slate-700'
                                }
                              >
                                {deal.daysToPayback !== null
                                  ? `${deal.daysToPayback}d`
                                  : `${deal.paybackPct.toFixed(0)}%`}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                on {formatCompactCurrency(deal.buyInCost)}
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <span className={`font-semibold ${statusInfo.textClass}`}>
                            {statusInfo.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : (
          /* Vendor Repeat-Deal Scorecard Table */
          filteredVendors.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500">
              No vendor deals recorded in this date range yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600 font-semibold">
                    <th className="py-2.5 px-4">Distributor / Vendor</th>
                    <th className="py-2.5 px-3 text-right">Deals</th>
                    <th className="py-2.5 px-3 text-right">Avg Cost Drop</th>
                    <th className="py-2.5 px-3 text-right">Total Buy-In</th>
                    <th className="py-2.5 px-3 text-right">Avg Sell-Through</th>
                    <th className="py-2.5 px-3 text-right">Avg Velocity Lift</th>
                    <th className="py-2.5 px-3 text-right">Avg Payback</th>
                    <th className="py-2.5 px-4 text-right">Total Deal Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredVendors.map((v: VendorDealScorecardRow) => (
                    <tr
                      key={v.vendor}
                      onClick={() => {
                        setSearch(v.vendor);
                        setSubView('deals');
                      }}
                      className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {v.vendor}
                        <span className="ml-2 text-[11px] font-normal text-slate-400">
                          {v.soldThroughCount} sold through · {v.activeCount} active
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {v.dealCount}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        -{v.avgCostDropPct.toFixed(1)}%
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {formatCurrency(v.totalBuyIn)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {v.avgSellThroughPct.toFixed(0)}%
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums font-semibold ${
                          v.avgVelocityLiftPct === null
                            ? 'text-slate-400'
                            : v.avgVelocityLiftPct >= 0
                              ? 'text-emerald-700'
                              : 'text-red-700'
                        }`}
                      >
                        {formatSignedPct(v.avgVelocityLiftPct)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {v.avgDaysToPayback !== null ? `${v.avgDaysToPayback}d` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(v.totalGrossProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {/* Deal Effectiveness Drilldown Modal */}
      {selectedDeal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5"
          onClick={() => setSelectedDealId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="deal-detail-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[90vh] bg-slate-50 border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Modal Header */}
            <div className="bg-white border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2
                  id="deal-detail-title"
                  className="text-base sm:text-lg font-bold text-slate-900 truncate"
                >
                  {onSelectProductSku && selectedDeal.sku ? (
                    <button
                      type="button"
                      onClick={() => onSelectProductSku(selectedDeal.sku)}
                      className="text-left hover:text-blue-700 hover:underline truncate max-w-full block cursor-pointer"
                    >
                      {selectedDeal.origin === 'manual' ? selectedDeal.name : selectedDeal.productName}
                    </button>
                  ) : selectedDeal.origin === 'manual' ? (
                    selectedDeal.name
                  ) : (
                    selectedDeal.productName
                  )}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-mono">{selectedDeal.sku}</span>
                  <span>·</span>
                  <span>{selectedDeal.vendor}</span>
                  {selectedDeal.poNo && (
                    <>
                      <span>·</span>
                      <span className="font-mono">PO {selectedDeal.poNo}</span>
                    </>
                  )}
                  <span>·</span>
                  <span className="font-mono">
                    {selectedDeal.startDate} to {selectedDeal.endDate} ({selectedDeal.activeDays}d)
                  </span>
                  <span>·</span>
                  <span className={`font-semibold ${STATUS_META[selectedDeal.status].textClass}`}>
                    {STATUS_META[selectedDeal.status].label}
                  </span>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close deal details"
                onClick={() => setSelectedDealId(null)}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {selectedDeal.needsPriceReset && selectedDeal.priceResetReason && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Shelf Price Reset Recommended</p>
                    <p className="mt-0.5 leading-relaxed">{selectedDeal.priceResetReason}</p>
                  </div>
                </div>
              )}

              {/* 4-Metric Effectiveness Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <p className="text-[11px] font-medium text-slate-500">Cost Drop &amp; Margin Held</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1">
                    {formatCurrency(selectedDeal.regularUnitCost)} →{' '}
                    {formatCurrency(selectedDeal.dealUnitCost)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    -{selectedDeal.costDropPct.toFixed(1)}% cost · {selectedDeal.marginPct.toFixed(1)}% GM
                    {selectedDeal.baselineMarginPct !== null
                      ? ` (was ${selectedDeal.baselineMarginPct.toFixed(1)}%)`
                      : ''}
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <p className="text-[11px] font-medium text-slate-500">Sell-Through &amp; Payback</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {selectedDeal.dealQty > 0
                      ? `${selectedDeal.sellThroughPct.toFixed(0)}% (${formatNumber(selectedDeal.unitsSold, 0)}/${formatNumber(selectedDeal.dealQty, 0)})`
                      : `${formatNumber(selectedDeal.unitsSold, 1)} units`}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    {selectedDeal.daysToPayback !== null
                      ? `Paid back in ${selectedDeal.daysToPayback}d`
                      : `${selectedDeal.paybackPct.toFixed(0)}% of ${formatCurrency(selectedDeal.buyInCost)}`}
                    {selectedDeal.estDaysToClear !== null && selectedDeal.estDaysToClear > 0
                      ? ` · ~${selectedDeal.estDaysToClear}d left`
                      : ''}
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <p className="text-[11px] font-medium text-slate-500">Daily Profit Impact</p>
                  <p
                    className={`text-lg font-bold font-mono tabular-nums mt-1 flex items-center gap-1 ${
                      selectedDeal.incrementalProfitPerDay >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {selectedDeal.incrementalProfitPerDay >= 0 ? (
                      <TrendingUp className="w-4 h-4 shrink-0" />
                    ) : (
                      <TrendingDown className="w-4 h-4 shrink-0" />
                    )}
                    <span>{formatSignedCurrency(selectedDeal.incrementalProfitPerDay)}/d</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    {formatCurrency(selectedDeal.promoProfitPerDay)}/d vs{' '}
                    {formatCurrency(selectedDeal.baselineProfitPerDay)}/d prior
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <p className="text-[11px] font-medium text-slate-500">Basket &amp; Category Halo</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {selectedDeal.avgDealBasket > 0
                      ? formatCurrency(selectedDeal.avgDealBasket)
                      : '—'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                    {selectedDeal.basketLiftPct !== null
                      ? `${formatSignedPct(selectedDeal.basketLiftPct)} vs store avg`
                      : 'No invoice basket data'}
                    {selectedDeal.categoryLiftPct !== null
                      ? ` · Shelf ${formatSignedPct(selectedDeal.categoryLiftPct)}`
                      : ''}
                  </p>
                </div>
              </div>

              {/* Charts Row */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Before vs During Bar Comparison */}
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Before ({selectedDeal.baselineDays}d Prior) vs. During Deal
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Avg selling price: {formatCurrency(selectedDeal.regularPrice)} regular →{' '}
                    {formatCurrency(selectedDeal.avgPromoPrice)} during deal
                  </p>
                  <div className="h-52 mt-3">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={[
                          {
                            metric: 'Units / Day',
                            Baseline: selectedDeal.baselineUnitsPerDay,
                            Deal: selectedDeal.promoUnitsPerDay,
                          },
                          {
                            metric: 'Profit $ / Day',
                            Baseline: Math.max(0, selectedDeal.baselineProfitPerDay),
                            Deal: Math.max(0, selectedDeal.promoProfitPerDay),
                          },
                        ]}
                        margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#64748b' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={44} />
                        <Tooltip
                          contentStyle={{
                            fontSize: 12,
                            borderRadius: 8,
                            borderColor: '#cbd5e1',
                          }}
                        />
                        <Bar dataKey="Baseline" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="Deal" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Daily Deal Sell-Through Curve */}
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Cumulative Units Sold During Deal
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Total revenue: {formatCurrency(selectedDeal.revenue)} · Gross profit:{' '}
                    {formatCurrency(selectedDeal.grossProfit)} across {selectedDeal.dealInvoiceCount}{' '}
                    tickets
                  </p>
                  {selectedDeal.dailySeries.length > 0 ? (
                    <div className="h-52 mt-3">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={selectedDeal.dailySeries}
                          margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                          <XAxis
                            dataKey="date"
                            tick={{ fontSize: 10, fill: '#64748b' }}
                            tickFormatter={(v: string) => v.slice(5)}
                          />
                          <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={40} />
                          <Tooltip
                            contentStyle={{
                              fontSize: 12,
                              borderRadius: 8,
                              borderColor: '#cbd5e1',
                            }}
                          />
                          <Area
                            type="monotone"
                            dataKey="cumulativeUnits"
                            name="Cumulative Units"
                            stroke="#1d4ed8"
                            fill="#dbeafe"
                            strokeWidth={2}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="h-52 flex items-center justify-center text-xs text-slate-400">
                      No invoice sales recorded during this deal window yet.
                    </div>
                  )}
                </div>
              </div>

              {selectedDeal.notes && (
                <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Notes: </span>
                  {selectedDeal.notes}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-white border-t border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                {selectedDeal.status === 'sold_through' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Clock className="w-4 h-4 text-slate-400" />
                )}
                <span>
                  {selectedDeal.origin === 'auto'
                    ? 'Auto-detected from po_hi.dbf receipt cost drop'
                    : 'Saved custom deal promotion'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {selectedDeal.origin === 'manual' && selectedDeal.manualPromo && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onDeletePromotion(selectedDeal.manualPromo!.id);
                      setSelectedDealId(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedDeal;
                    setSelectedDealId(null);
                    openNewPromoModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {selectedDeal.origin === 'auto' ? 'Save & Name Deal' : 'Edit Deal'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Log / Edit Deal Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5"
          onClick={() => setFormOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="log-deal-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 id="log-deal-title" className="text-base font-bold text-slate-900">
                  Log Vendor Deal / Promotion
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Track a vendor cost-drop buy-in or custom sale period against your normal sales pace.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setFormOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitForm(e)} className="p-5 space-y-4">
              {/* Product Search Picker */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product (SKU)
                </label>
                <input
                  type="text"
                  value={skuPickerQuery}
                  onFocus={() => setSkuDropdownOpen(true)}
                  onChange={(e) => {
                    setSkuPickerQuery(e.target.value);
                    setSkuDropdownOpen(true);
                    setFormState((prev) => ({ ...prev, sku: e.target.value.split('—')[0].trim() }));
                  }}
                  placeholder="Type SKU or product name to pick..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                {skuDropdownOpen && skuPickerMatches.length > 0 && (
                  <div className="mt-1.5 max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 bg-slate-50/50">
                    {skuPickerMatches.map((p) => (
                      <button
                        key={p.sku}
                        type="button"
                        onClick={() => selectSkuIntoForm(p)}
                        className="w-full text-left px-3 py-1.5 text-xs hover:bg-blue-50 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate font-medium text-slate-800">
                          <span className="font-mono text-slate-500 mr-2">{p.sku}</span>
                          {formatItemName(p.name) || p.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">
                          {formatCurrency(p.unitCost)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Deal / Promotion Name
                  </label>
                  <input
                    type="text"
                    value={formState.name}
                    onChange={(e) => setFormState((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g., Tito's 1.75L — 5-Case Fall Deal"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Start Date (PO / Sale Start)
                  </label>
                  <input
                    type="date"
                    required
                    value={formState.startDate}
                    onChange={(e) => setFormState((p) => ({ ...p, startDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    End Date (optional — blank = until sold out)
                  </label>
                  <input
                    type="date"
                    value={formState.endDate}
                    onChange={(e) => setFormState((p) => ({ ...p, endDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Regular Unit Cost ($)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formState.regularUnitCost}
                    onChange={(e) =>
                      setFormState((p) => ({ ...p, regularUnitCost: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Deal Unit Cost ($)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formState.dealUnitCost}
                    onChange={(e) => setFormState((p) => ({ ...p, dealUnitCost: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Deal Quantity Bought (units)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={formState.dealQty}
                    onChange={(e) => setFormState((p) => ({ ...p, dealQty: e.target.value }))}
                    placeholder="e.g., 60"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Target Sale Price ($ optional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formState.promoPrice}
                    onChange={(e) => setFormState((p) => ({ ...p, promoPrice: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Vendor (optional)
                  </label>
                  <input
                    type="text"
                    value={formState.vendor}
                    onChange={(e) => setFormState((p) => ({ ...p, vendor: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    PO # (optional)
                  </label>
                  <input
                    type="text"
                    value={formState.poNo}
                    onChange={(e) => setFormState((p) => ({ ...p, poNo: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Notes (optional)
                  </label>
                  <input
                    type="text"
                    value={formState.notes}
                    onChange={(e) => setFormState((p) => ({ ...p, notes: e.target.value }))}
                    placeholder="e.g., Endcap display, 5-case distributor rebate"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {formError && <p className="text-xs font-medium text-red-700">{formError}</p>}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  Save Deal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
