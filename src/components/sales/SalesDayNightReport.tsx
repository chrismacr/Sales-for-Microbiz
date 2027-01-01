import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronRight, Moon, Search, Sun, X } from 'lucide-react';
import {
  compareNatural,
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  type DayNightBreakdownRow,
  type DayNightDowPoint,
  type DayNightGroupBy,
  type DayNightSalesSummary,
  type DayNightTrendPoint,
} from '../../lib/analytics';

export type DayNightSortField =
  | 'label'
  | 'dayUnits'
  | 'dayRevenue'
  | 'daySharePct'
  | 'nightUnits'
  | 'nightRevenue'
  | 'nightSharePct'
  | 'totalRevenue'
  | 'grossProfit'
  | 'marginPct';

interface SalesDayNightReportProps {
  summary: DayNightSalesSummary;
  trend: DayNightTrendPoint[];
  dowData: DayNightDowPoint[];
  rows: DayNightBreakdownRow[];
  skuRows: DayNightBreakdownRow[];
  granularity: 'day' | 'week' | 'month';
  onChangeGranularity: (next: 'day' | 'week' | 'month') => void;
  groupBy: DayNightGroupBy;
  onChangeGroupBy: (next: DayNightGroupBy) => void;
  search: string;
  onChangeSearch: (next: string) => void;
  sortBy: DayNightSortField;
  sortDir: 'asc' | 'desc';
  onToggleSort: (field: DayNightSortField) => void;
  onSelectProductSku?: (sku: string) => void;
  onGoToSync?: () => void;
}

const DRILL_PAGE_SIZE = 50;

export function SalesDayNightReport({
  summary,
  trend,
  dowData,
  rows,
  skuRows,
  granularity,
  onChangeGranularity,
  groupBy,
  onChangeGroupBy,
  search,
  onChangeSearch,
  sortBy,
  sortDir,
  onToggleSort,
  onSelectProductSku,
  onGoToSync,
}: SalesDayNightReportProps) {
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [drillSearch, setDrillSearch] = useState('');
  const [drillSortBy, setDrillSortBy] = useState<DayNightSortField>('totalRevenue');
  const [drillSortDir, setDrillSortDir] = useState<'asc' | 'desc'>('desc');
  const [drillPage, setDrillPage] = useState(0);
  const [showAllDrillItems, setShowAllDrillItems] = useState(false);
  const drillPanelRef = useRef<HTMLDivElement | null>(null);

  const isGroupDrillable = groupBy === 'category' || groupBy === 'liquorType';

  // Reset drill-down when switching grouping mode
  useEffect(() => {
    setSelectedGroupKey(null);
    setDrillSearch('');
    setDrillPage(0);
    setShowAllDrillItems(false);
  }, [groupBy]);

  const selectedGroupRow = useMemo(() => {
    if (!isGroupDrillable || !selectedGroupKey) return null;
    return rows.find((r) => r.key === selectedGroupKey) ?? null;
  }, [isGroupDrillable, selectedGroupKey, rows]);

  const drillItems = useMemo(() => {
    if (!selectedGroupRow) return [];
    const targetKey = selectedGroupRow.key;
    const matched = skuRows.filter((item) => {
      const val =
        groupBy === 'category'
          ? (item.category ?? '').trim() || 'Uncategorized'
          : (item.liquorType ?? '').trim() || 'Unassigned';
      return val.toUpperCase() === targetKey;
    });

    const q = drillSearch.trim().toLowerCase();
    const filtered = q
      ? matched.filter((item) =>
          `${item.label} ${item.sku ?? ''} ${item.category ?? ''} ${item.liquorType ?? ''}`
            .toLowerCase()
            .includes(q)
        )
      : matched;

    const dir = drillSortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const cmp =
        drillSortBy === 'label'
          ? compareNatural(String(a.label ?? ''), String(b.label ?? ''))
          : a[drillSortBy] - b[drillSortBy];
      if (cmp !== 0) return cmp * dir;
      return compareNatural(String(a.label ?? ''), String(b.label ?? '')) * dir;
    });
  }, [selectedGroupRow, skuRows, groupBy, drillSearch, drillSortBy, drillSortDir]);

  const drillPageCount = Math.max(1, Math.ceil(drillItems.length / DRILL_PAGE_SIZE));
  const safeDrillPage = Math.min(drillPage, drillPageCount - 1);
  const visibleDrillItems = showAllDrillItems
    ? drillItems
    : drillItems.slice(safeDrillPage * DRILL_PAGE_SIZE, (safeDrillPage + 1) * DRILL_PAGE_SIZE);

  const handleSelectGroupRow = (groupKey: string) => {
    if (!isGroupDrillable) return;
    if (selectedGroupKey === groupKey) {
      setSelectedGroupKey(null);
      return;
    }
    setSelectedGroupKey(groupKey);
    setDrillSearch('');
    setDrillPage(0);
    setShowAllDrillItems(false);
    setTimeout(() => {
      drillPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 30);
  };

  const toggleDrillSort = (field: DayNightSortField) => {
    if (drillSortBy === field) {
      setDrillSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setDrillSortBy(field);
      setDrillSortDir(field === 'label' ? 'asc' : 'desc');
    }
    setDrillPage(0);
  };

  const drillSortArrow = (field: DayNightSortField) => {
    if (drillSortBy !== field) return null;
    return <span className="ml-1 text-blue-700">{drillSortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  const sortArrow = (field: DayNightSortField) => {
    if (sortBy !== field) return null;
    return <span className="ml-1 text-blue-700">{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  const groupLabel =
    groupBy === 'category'
      ? 'Category'
      : groupBy === 'liquorType'
        ? 'Liquor Type'
        : 'Product & SKU';

  const hasDowData = useMemo(
    () => dowData.some((d) => d.totalRevenue > 0),
    [dowData]
  );

  return (
    <div className="space-y-6">
      {!summary.hasCustNumData && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
          <span>
            No <span className="font-mono font-semibold">CUST_NUM</span> customer values are
            present in your currently cached invoice lines yet. Re-sync your{' '}
            <span className="font-mono">invoice.dbf</span> file in Drive &amp; Sync to classify
            Daytime (Customer #6) vs Nighttime sales.
          </span>
          {onGoToSync && (
            <button
              type="button"
              onClick={onGoToSync}
              className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-md whitespace-nowrap shrink-0"
            >
              Open Drive &amp; Sync
            </button>
          )}
        </div>
      )}

      {/* Side-by-side Daytime vs Nighttime KPI Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Sun className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Daytime Sales <span className="font-mono text-xs font-medium text-slate-500">(Customer #6)</span>
                </h3>
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                {formatCompactCurrency(summary.day.revenue)}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {formatCurrency(summary.day.revenue)} · {summary.day.revenueSharePct.toFixed(1)}% of total sales
              </p>
            </div>
            <span className="inline-flex items-center px-2.5 py-1 text-xs font-mono font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded-md">
              {summary.day.revenueSharePct.toFixed(1)}% Share
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100">
            <div>
              <p className="text-[11px] font-medium text-slate-500">Gross Profit</p>
              <p className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                {formatCompactCurrency(summary.day.grossProfit)}
              </p>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                {summary.day.marginPct.toFixed(1)}% margin
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500">Units Sold</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatNumber(summary.day.units, 1)}
              </p>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                {summary.day.invoiceCount.toLocaleString()} invoices
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-medium text-slate-500">Avg Ticket</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatCurrency(summary.day.avgBasket)}
              </p>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                per invoice
              </p>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Moon className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Nighttime Sales <span className="font-mono text-xs font-medium text-slate-500">(All Other Customers)</span>
                </h3>
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                {formatCompactCurrency(summary.night.revenue)}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {formatCurrency(summary.night.revenue)} · {summary.night.revenueSharePct.toFixed(1)}% of total sales
              </p>
            </div>
            <span className="inline-flex items-center px-2.5 py-1 text-xs font-mono font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
              {summary.night.revenueSharePct.toFixed(1)}% Share
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100">
            <div>
              <p className="text-[11px] font-medium text-slate-500">Gross Profit</p>
              <p className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                {formatCompactCurrency(summary.night.grossProfit)}
              </p>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                {summary.night.marginPct.toFixed(1)}% margin
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500">Units Sold</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatNumber(summary.night.units, 1)}
              </p>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                {summary.night.invoiceCount.toLocaleString()} invoices
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-medium text-slate-500">Avg Ticket</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatCurrency(summary.night.avgBasket)}
              </p>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                per invoice
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Share bar */}
      {summary.totalRevenue > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span className="font-mono tabular-nums text-amber-800">
              Daytime: {summary.day.revenueSharePct.toFixed(1)}% ({formatCurrency(summary.day.revenue)})
            </span>
            <span className="font-mono tabular-nums text-blue-800">
              Nighttime: {summary.night.revenueSharePct.toFixed(1)}% ({formatCurrency(summary.night.revenue)})
            </span>
          </div>
          <div className="w-full h-3 bg-slate-100 rounded-md overflow-hidden flex">
            <div
              className="h-full bg-amber-500 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, summary.day.revenueSharePct))}%` }}
            />
            <div
              className="h-full bg-blue-700 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, summary.night.revenueSharePct))}%` }}
            />
          </div>
        </div>
      )}

      {/* Charts: Trend over Time + Day of Week Split */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Daytime vs Nighttime Revenue Trend
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Revenue split by customer shift across the selected period
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              {(
                [
                  ['day', 'Daily'],
                  ['week', 'Weekly'],
                  ['month', 'Monthly'],
                ] as const
              ).map(([g, label]) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => onChangeGranularity(g)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    granularity === g
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {trend.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500">
              No dated invoice records found in this date range.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(v) => formatCompactCurrency(Number(v))}
                    width={64}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      formatCurrency(Number(value) || 0),
                      String(name ?? ''),
                    ]}
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      borderColor: '#e2e8f0',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar
                    dataKey="dayRevenue"
                    name="Daytime (#6)"
                    stackId="shift"
                    fill="#f59e0b"
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="nightRevenue"
                    name="Nighttime"
                    stackId="shift"
                    fill="#1d4ed8"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-slate-900">By Day of Week</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Daytime vs Nighttime revenue per weekday
            </p>
          </div>
          {!hasDowData ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500">
              No dated sales in range.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dowData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="dayLabel" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(v) => formatCompactCurrency(Number(v))}
                    width={56}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      formatCurrency(Number(value) || 0),
                      String(name ?? ''),
                    ]}
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      borderColor: '#e2e8f0',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="dayRevenue" name="Daytime (#6)" fill="#f59e0b" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="nightRevenue" name="Nighttime" fill="#1d4ed8" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Breakdown Table: By SKU | By Category | By Liquor Type */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              {(
                [
                  ['category', 'By Category'],
                  ['liquorType', 'By Liquor Type'],
                  ['sku', 'By Product / SKU'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeGroupBy(mode)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    groupBy === mode
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {isGroupDrillable && (
              <span className="text-xs text-slate-500">
                Click any {groupLabel.toLowerCase()} to view item-by-item sales
              </span>
            )}
          </div>

          <div className="relative sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => onChangeSearch(e.target.value)}
              placeholder={`Search ${groupLabel.toLowerCase()}...`}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => onToggleSort('label')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    {groupLabel}
                    {sortArrow('label')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('dayUnits')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Day Qty{sortArrow('dayUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('dayRevenue')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Day Revenue{sortArrow('dayRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('daySharePct')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Day %{sortArrow('daySharePct')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('nightUnits')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Night Qty{sortArrow('nightUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('nightRevenue')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Night Revenue{sortArrow('nightRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('nightSharePct')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Night %{sortArrow('nightSharePct')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('totalRevenue')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Total Rev{sortArrow('totalRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('marginPct')}
                    className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Margin %{sortArrow('marginPct')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-xs text-slate-500">
                    No matching sales records found.
                  </td>
                </tr>
              ) : (
                rows.slice(0, 200).map((r) => {
                  const isSelected = isGroupDrillable && selectedGroupRow?.key === r.key;
                  return (
                    <tr
                      key={r.key}
                      onClick={isGroupDrillable ? () => handleSelectGroupRow(r.key) : undefined}
                      className={
                        isGroupDrillable
                          ? `cursor-pointer transition-colors ${
                              isSelected ? 'bg-blue-50/75 hover:bg-blue-50' : 'hover:bg-slate-50'
                            }`
                          : 'hover:bg-slate-50'
                      }
                    >
                      <td className="py-2.5 px-4 max-w-[260px]">
                        {groupBy === 'sku' && r.sku && onSelectProductSku ? (
                          <button
                            type="button"
                            onClick={() => onSelectProductSku(r.sku!)}
                            className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                          >
                            {r.label}
                          </button>
                        ) : isGroupDrillable ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectGroupRow(r.key);
                            }}
                            className={`inline-flex items-center gap-1.5 font-medium text-left max-w-full cursor-pointer ${
                              isSelected
                                ? 'text-blue-700'
                                : 'text-slate-900 hover:text-blue-700'
                            }`}
                          >
                            <ChevronRight
                              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                                isSelected ? 'rotate-90 text-blue-700' : 'text-slate-400'
                              }`}
                            />
                            <span className="truncate">{r.label}</span>
                          </button>
                        ) : (
                          <div className="font-medium text-slate-900 truncate">{r.label}</div>
                        )}
                        {groupBy === 'sku' && (
                          <div className="text-[11px] text-slate-500 truncate">
                            <span className="font-mono text-slate-600">{r.sku}</span>
                            {r.category ? ` · ${r.category}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatNumber(r.dayUnits, 1)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-amber-800">
                        {formatCurrency(r.dayRevenue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                        {r.daySharePct.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatNumber(r.nightUnits, 1)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-blue-800">
                        {formatCurrency(r.nightRevenue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                        {r.nightSharePct.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(r.totalRevenue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {r.marginPct.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Category / Liquor Type Item-by-Item Drill-Down Panel */}
      {selectedGroupRow && (
        <div
          ref={drillPanelRef}
          className="bg-white border border-blue-200 rounded-lg overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 bg-slate-50/70 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
                    {groupLabel} Items
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="text-xs font-mono text-slate-500">
                    {drillItems.length.toLocaleString()} item{drillItems.length === 1 ? '' : 's'}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                  {selectedGroupRow.label}
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={drillSearch}
                    onChange={(e) => {
                      setDrillSearch(e.target.value);
                      setDrillPage(0);
                    }}
                    placeholder="Filter items in group..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedGroupKey(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Close
                </button>
              </div>
            </div>

            {/* Mini Day vs Night Share Bar for Selected Group */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                <span className="text-amber-800 font-medium">
                  Daytime (#6): {formatNumber(selectedGroupRow.dayUnits, 1)} units ·{' '}
                  {formatCurrency(selectedGroupRow.dayRevenue)} (
                  {selectedGroupRow.daySharePct.toFixed(1)}%)
                </span>
                <span className="text-blue-800 font-medium">
                  Nighttime: {formatNumber(selectedGroupRow.nightUnits, 1)} units ·{' '}
                  {formatCurrency(selectedGroupRow.nightRevenue)} (
                  {selectedGroupRow.nightSharePct.toFixed(1)}%)
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-md overflow-hidden flex">
                <div
                  className="h-full bg-amber-500"
                  style={{
                    width: `${Math.min(100, Math.max(0, selectedGroupRow.daySharePct))}%`,
                  }}
                />
                <div
                  className="h-full bg-blue-700"
                  style={{
                    width: `${Math.min(100, Math.max(0, selectedGroupRow.nightSharePct))}%`,
                  }}
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('label')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Product &amp; SKU{drillSortArrow('label')}
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('dayUnits')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Day Qty{drillSortArrow('dayUnits')}
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('dayRevenue')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Day Revenue{drillSortArrow('dayRevenue')}
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('daySharePct')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Day %{drillSortArrow('daySharePct')}
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('nightUnits')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Night Qty{drillSortArrow('nightUnits')}
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('nightRevenue')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Night Revenue{drillSortArrow('nightRevenue')}
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('nightSharePct')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Night %{drillSortArrow('nightSharePct')}
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('totalRevenue')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Total Rev{drillSortArrow('totalRevenue')}
                    </button>
                  </th>
                  <th className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDrillSort('marginPct')}
                      className="hover:text-slate-900 whitespace-nowrap cursor-pointer"
                    >
                      Margin %{drillSortArrow('marginPct')}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {visibleDrillItems.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-xs text-slate-500">
                      No matching items found in {selectedGroupRow.label}.
                    </td>
                  </tr>
                ) : (
                  visibleDrillItems.map((item) => (
                    <tr key={item.key} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 max-w-[280px]">
                        {item.sku && onSelectProductSku ? (
                          <button
                            type="button"
                            onClick={() => onSelectProductSku(item.sku!)}
                            className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                          >
                            {item.label}
                          </button>
                        ) : (
                          <div className="font-medium text-slate-900 truncate">{item.label}</div>
                        )}
                        <div className="text-[11px] text-slate-500 truncate">
                          <span className="font-mono text-slate-600">{item.sku}</span>
                          {groupBy === 'category' && item.liquorType && item.liquorType !== 'Unassigned'
                            ? ` · ${item.liquorType}`
                            : groupBy === 'liquorType' && item.category
                              ? ` · ${item.category}`
                              : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatNumber(item.dayUnits, 1)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-amber-800">
                        {formatCurrency(item.dayRevenue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                        {item.daySharePct.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatNumber(item.nightUnits, 1)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-blue-800">
                        {formatCurrency(item.nightRevenue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                        {item.nightSharePct.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(item.totalRevenue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {item.marginPct.toFixed(1)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {drillItems.length > DRILL_PAGE_SIZE && (
            <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Showing{' '}
                {showAllDrillItems
                  ? `all ${drillItems.length.toLocaleString()}`
                  : `${safeDrillPage * DRILL_PAGE_SIZE + 1}–${Math.min(
                      (safeDrillPage + 1) * DRILL_PAGE_SIZE,
                      drillItems.length
                    )} of ${drillItems.length.toLocaleString()}`}{' '}
                items
              </span>
              <div className="flex items-center gap-2">
                {!showAllDrillItems && (
                  <>
                    <button
                      type="button"
                      disabled={safeDrillPage === 0}
                      onClick={() => setDrillPage((p) => Math.max(0, p - 1))}
                      className="px-2.5 py-1 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      Prev
                    </button>
                    <span className="font-mono text-[11px]">
                      {safeDrillPage + 1} / {drillPageCount}
                    </span>
                    <button
                      type="button"
                      disabled={safeDrillPage >= drillPageCount - 1}
                      onClick={() => setDrillPage((p) => Math.min(drillPageCount - 1, p + 1))}
                      className="px-2.5 py-1 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      Next
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setShowAllDrillItems((v) => !v)}
                  className="px-2.5 py-1 text-blue-700 font-medium hover:underline cursor-pointer"
                >
                  {showAllDrillItems ? 'Paginate' : 'Show All'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
