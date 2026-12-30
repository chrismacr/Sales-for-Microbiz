import { Fragment, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import {
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  type VendorSalesBreakdownRow,
} from '../../lib/analytics';
import { VENDOR_TYPE_META } from '../../types/inventory';

export type VendorSortField =
  | 'revenue'
  | 'grossProfit'
  | 'marginPct'
  | 'unitsSold'
  | 'skuCount'
  | 'vendorId'
  | 'vendorName';

interface SalesVendorReportProps {
  rows: VendorSalesBreakdownRow[];
  scope: 'all' | 'suppliers';
  onChangeScope: (next: 'all' | 'suppliers') => void;
  search: string;
  onChangeSearch: (next: string) => void;
  sortBy: VendorSortField;
  sortDir: 'asc' | 'desc';
  onToggleSort: (field: VendorSortField) => void;
  onSelectProductSku?: (sku: string) => void;
  onResetDates?: () => void;
}

export function SalesVendorReport({
  rows,
  scope,
  onChangeScope,
  search,
  onChangeSearch,
  sortBy,
  sortDir,
  onToggleSort,
  onSelectProductSku,
  onResetDates,
}: SalesVendorReportProps) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const kpis = useMemo(() => {
    const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
    const totalProfit = rows.reduce((s, r) => s + r.grossProfit, 0);
    const overallMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;
    const byRev = [...rows].sort((a, b) => b.revenue - a.revenue);
    const topVendor = byRev[0] ?? null;
    const top3Share = byRev.slice(0, 3).reduce((s, r) => s + r.revenueSharePct, 0);
    return {
      totalRevenue,
      totalProfit,
      overallMargin,
      topVendor,
      top3Share,
      activeVendors: rows.length,
    };
  }, [rows]);

  const chartData = useMemo(
    () =>
      [...rows]
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10)
        .map((r) => ({
          name: r.vendorName.length > 22 ? `${r.vendorName.slice(0, 20)}…` : r.vendorName,
          fullName:
            r.vendorName !== r.vendorId ? `${r.vendorName} (${r.vendorId})` : r.vendorName,
          revenue: r.revenue,
          grossProfit: r.grossProfit,
        })),
    [rows]
  );

  const sortArrow = (field: VendorSortField) => {
    if (sortBy !== field) return null;
    return <span className="ml-1 text-blue-700">{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  if (rows.length === 0 && !search.trim() && scope === 'all') {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
        <h3 className="text-base font-semibold text-slate-900">No vendor sales in this date range</h3>
        <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto">
          Widen the reporting period above to compare revenue and profit across your vendors.
        </p>
        {onResetDates && (
          <button
            type="button"
            onClick={onResetDates}
            className="mt-4 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            Show All Synced Dates
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Top Vendor by Sales</p>
          <p className="text-xl font-bold text-slate-900 mt-1.5 truncate">
            {kpis.topVendor?.vendorName ?? '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.topVendor
              ? `${formatCompactCurrency(kpis.topVendor.revenue)} · ${kpis.topVendor.revenueSharePct.toFixed(1)}% share`
              : 'No sales'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Vendor Revenue</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCompactCurrency(kpis.totalRevenue)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.activeVendors.toLocaleString()} active vendor{kpis.activeVendors === 1 ? '' : 's'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Gross Profit &amp; Margin</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
            {formatCompactCurrency(kpis.totalProfit)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.overallMargin.toFixed(1)}% blended margin
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Top 3 Vendor Concentration</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {kpis.top3Share.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Share of total period revenue
          </p>
        </div>
      </div>

      {/* Top 10 Vendor Bar Chart */}
      {chartData.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Top Vendors by Sales Revenue &amp; Profit
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Uses custom vendor names and consolidates linked SKU sales
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeScope('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  scope === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Vendors
              </button>
              <button
                type="button"
                onClick={() => onChangeScope('suppliers')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  scope === 'suppliers'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Suppliers Only
              </button>
            </div>
          </div>

          <div style={{ height: Math.max(240, chartData.length * 36 + 32) }} className="w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 8, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={{ stroke: '#e2e8f0' }}
                  tickFormatter={(v) => formatCompactCurrency(Number(v))}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={156}
                  tick={{ fontSize: 11, fill: '#334155' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatCurrency(Number(value)),
                    name === 'revenue' ? 'Sales Revenue' : 'Gross Profit',
                  ]}
                  labelFormatter={(_, payload) =>
                    (payload?.[0]?.payload as { fullName?: string } | undefined)?.fullName ?? ''
                  }
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="revenue" fill="#1d4ed8" radius={[0, 4, 4, 0]} barSize={12} />
                <Bar dataKey="grossProfit" fill="#15803d" radius={[0, 4, 4, 0]} barSize={12} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Vendor Breakdown Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Vendor Sales Ledger ({rows.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any vendor row to view its top-selling SKUs · sort by Vendor ID or profit
            </p>
          </div>
          <div className="relative min-w-[220px] max-w-xs w-full">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => onChangeSearch(e.target.value)}
              placeholder="Filter Vendor ID or name..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">
                  <button type="button" onClick={() => onToggleSort('vendorId')} className="hover:text-slate-900 whitespace-nowrap">
                    Vendor ID
                    {sortArrow('vendorId')}
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button type="button" onClick={() => onToggleSort('vendorName')} className="hover:text-slate-900 whitespace-nowrap">
                    Vendor Name
                    {sortArrow('vendorName')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => onToggleSort('skuCount')} className="hover:text-slate-900">
                    SKUs
                    {sortArrow('skuCount')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => onToggleSort('unitsSold')} className="hover:text-slate-900">
                    Units
                    {sortArrow('unitsSold')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => onToggleSort('revenue')} className="hover:text-slate-900">
                    Sales Revenue
                    {sortArrow('revenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">COGS</th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => onToggleSort('grossProfit')} className="hover:text-slate-900">
                    Gross Profit
                    {sortArrow('grossProfit')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => onToggleSort('marginPct')} className="hover:text-slate-900">
                    Margin %
                    {sortArrow('marginPct')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">Share %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-xs text-slate-500">
                    No vendors match the current filter.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const isOpen = expandedKey === row.vendorKey;
                  return (
                    <Fragment key={row.vendorKey}>
                      <tr
                        onClick={() => setExpandedKey(isOpen ? null : row.vendorKey)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            {isOpen ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <span>{row.vendorId}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-4 max-w-[260px]">
                          <div className="font-medium text-slate-900 truncate">{row.vendorName}</div>
                          <div className="text-xs text-slate-500">
                            {VENDOR_TYPE_META[row.vendorType].shortLabel}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          {row.skuCount.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                          {formatNumber(row.unitsSold, 1)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                          {formatCurrency(row.revenue)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          {formatCurrency(row.cogs)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-emerald-700">
                          {formatCurrency(row.grossProfit)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                          {row.marginPct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                          {row.revenueSharePct.toFixed(1)}%
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={9} className="px-6 py-3">
                            <div className="text-xs font-medium text-slate-600 mb-2">
                              Top SKUs from {row.vendorName} (showing {Math.min(12, row.items.length)} of {row.items.length})
                            </div>
                            <div className="divide-y divide-slate-200/70 border-t border-slate-200/70">
                              {row.items.slice(0, 12).map((sku) => {
                                const mPct =
                                  sku.salesRevenue > 0
                                    ? (sku.grossProfit / sku.salesRevenue) * 100
                                    : 0;
                                return (
                                  <div
                                    key={sku.sku}
                                    className="py-1.5 flex items-center justify-between gap-4 text-xs"
                                  >
                                    <div className="min-w-0 flex items-center gap-2.5">
                                      <span className="font-mono text-slate-500 shrink-0">{sku.sku}</span>
                                      {onSelectProductSku ? (
                                        <button
                                          type="button"
                                          onClick={() => onSelectProductSku(sku.sku)}
                                          className="font-medium text-slate-800 hover:text-blue-700 hover:underline text-left truncate cursor-pointer"
                                        >
                                          {sku.name}
                                        </button>
                                      ) : (
                                        <span className="font-medium text-slate-800 truncate">
                                          {sku.name}
                                        </span>
                                      )}
                                      {sku.liquorType && (
                                        <span className="text-slate-400 shrink-0 hidden sm:inline">
                                          · {sku.liquorType}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-5 shrink-0 font-mono tabular-nums">
                                      <span className="text-slate-600">{formatNumber(sku.salesUnits, 1)} u</span>
                                      <span className="text-slate-900 font-medium w-20 text-right">
                                        {formatCurrency(sku.salesRevenue)}
                                      </span>
                                      <span className="text-emerald-700 w-14 text-right">
                                        {mPct.toFixed(1)}%
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
