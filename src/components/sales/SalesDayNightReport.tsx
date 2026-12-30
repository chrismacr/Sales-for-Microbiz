import { useMemo } from 'react';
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
import { Moon, Search, Sun } from 'lucide-react';
import {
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

export function SalesDayNightReport({
  summary,
  trend,
  dowData,
  rows,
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
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  groupBy === mode
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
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
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    {groupLabel}
                    {sortArrow('label')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('dayUnits')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Day Qty{sortArrow('dayUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('dayRevenue')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Day Revenue{sortArrow('dayRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('daySharePct')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Day %{sortArrow('daySharePct')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('nightUnits')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Night Qty{sortArrow('nightUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('nightRevenue')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Night Revenue{sortArrow('nightRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('nightSharePct')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Night %{sortArrow('nightSharePct')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('totalRevenue')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Total Rev{sortArrow('totalRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('marginPct')}
                    className="hover:text-slate-900 whitespace-nowrap"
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
                rows.slice(0, 200).map((r) => (
                  <tr key={r.key} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 max-w-[260px]">
                      {groupBy === 'sku' && r.sku && onSelectProductSku ? (
                        <button
                          type="button"
                          onClick={() => onSelectProductSku(r.sku!)}
                          className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                        >
                          {r.label}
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
