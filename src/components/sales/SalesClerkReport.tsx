import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileText, Moon, Search, Sun, X } from 'lucide-react';
import {
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  getSaleShift,
  type ClerkSalesBreakdownRow,
  type ClerkSkuItem,
} from '../../lib/analytics';
import type { SalesRecord } from '../../types/inventory';

export type ClerkSortField =
  | 'clerk'
  | 'invoiceCount'
  | 'skuCount'
  | 'unitsSold'
  | 'revenue'
  | 'cogs'
  | 'grossProfit'
  | 'marginPct'
  | 'avgTicket'
  | 'dayRevenue'
  | 'nightRevenue'
  | 'revenueSharePct';

interface SalesClerkReportProps {
  rows: ClerkSalesBreakdownRow[];
  search: string;
  onChangeSearch: (next: string) => void;
  sortBy: ClerkSortField;
  sortDir: 'asc' | 'desc';
  onToggleSort: (field: ClerkSortField) => void;
  onExportClerkItemsCsv: (clerkLabel: string, items: ClerkSkuItem[]) => void;
  onExportClerkItemsPdf: (clerkLabel: string, items: ClerkSkuItem[]) => void;
  onExportClerkInvoicesCsv: (clerkLabel: string, sales: SalesRecord[]) => void;
  onExportClerkInvoicesPdf: (clerkLabel: string, sales: SalesRecord[]) => void;
  onSelectProductSku?: (sku: string) => void;
  onResetDates?: () => void;
}

export function SalesClerkReport({
  rows,
  search,
  onChangeSearch,
  sortBy,
  sortDir,
  onToggleSort,
  onExportClerkItemsCsv,
  onExportClerkItemsPdf,
  onExportClerkInvoicesCsv,
  onExportClerkInvoicesPdf,
  onSelectProductSku,
  onResetDates,
}: SalesClerkReportProps) {
  const [chartMode, setChartMode] = useState<'revenue' | 'shift'>('revenue');
  const [selectedClerkKey, setSelectedClerkKey] = useState<string | null>(null);
  const [modalTab, setModalTab] = useState<'items' | 'invoices'>('items');
  const [modalSearch, setModalSearch] = useState('');

  const selectedClerk = useMemo(() => {
    if (!selectedClerkKey) return null;
    return rows.find((r) => r.clerkKey === selectedClerkKey) ?? null;
  }, [rows, selectedClerkKey]);

  useEffect(() => {
    if (!selectedClerk) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedClerkKey(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedClerk]);

  const kpis = useMemo(() => {
    const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
    const totalProfit = rows.reduce((s, r) => s + r.grossProfit, 0);
    const totalInvoices = rows.reduce((s, r) => s + r.invoiceCount, 0);
    const totalUnits = rows.reduce((s, r) => s + r.unitsSold, 0);
    const overallMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;
    const avgTicket = totalInvoices > 0 ? totalRevenue / totalInvoices : 0;
    const avgUnitsPerInvoice = totalInvoices > 0 ? totalUnits / totalInvoices : 0;
    const byRev = [...rows].sort((a, b) => b.revenue - a.revenue);
    const topClerk = byRev[0] ?? null;
    return {
      totalRevenue,
      totalProfit,
      totalInvoices,
      overallMargin,
      avgTicket,
      avgUnitsPerInvoice,
      topClerk,
      activeClerks: rows.length,
    };
  }, [rows]);

  const chartData = useMemo(
    () =>
      [...rows]
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 12)
        .map((r) => ({
          clerkKey: r.clerkKey,
          name: r.clerk.length > 20 ? `${r.clerk.slice(0, 18)}…` : r.clerk,
          fullName: r.clerk,
          revenue: r.revenue,
          grossProfit: r.grossProfit,
          dayRevenue: r.dayRevenue,
          nightRevenue: r.nightRevenue,
        })),
    [rows]
  );

  const filteredModalItems = useMemo(() => {
    if (!selectedClerk) return [];
    const q = modalSearch.trim().toLowerCase();
    if (!q) return selectedClerk.items;
    return selectedClerk.items.filter((item) =>
      `${item.sku} ${item.name}`.toLowerCase().includes(q)
    );
  }, [selectedClerk, modalSearch]);

  const filteredModalInvoices = useMemo(() => {
    if (!selectedClerk) return [];
    const q = modalSearch.trim().toLowerCase();
    if (!q) return selectedClerk.salesRecords;
    return selectedClerk.salesRecords.filter((inv) => {
      const shiftWord = getSaleShift(inv) === 'day' ? 'day daytime' : 'night nighttime';
      return `${inv.date} ${inv.invoiceNo} ${inv.sku} ${inv.name} ${inv.custNum ?? ''} ${shiftWord}`
        .toLowerCase()
        .includes(q);
    });
  }, [selectedClerk, modalSearch]);

  const sortArrow = (field: ClerkSortField) => {
    if (sortBy !== field) return null;
    return <span className="ml-1 text-blue-700">{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  const openClerkDetail = (clerkKey: string) => {
    setSelectedClerkKey(clerkKey);
    setModalTab('items');
    setModalSearch('');
  };

  if (rows.length === 0 && !search.trim()) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
        <h3 className="text-base font-semibold text-slate-900">No clerk sales in this date range</h3>
        <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto">
          Widen the reporting period or shift filter above to compare sales performance across clerks.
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
          <p className="text-xs font-medium text-slate-500">Top Clerk by Sales</p>
          <p className="text-xl font-bold text-slate-900 mt-1.5 truncate">
            {kpis.topClerk?.clerk ?? '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.topClerk
              ? `${formatCompactCurrency(kpis.topClerk.revenue)} · ${kpis.topClerk.revenueSharePct.toFixed(1)}% share`
              : 'No sales'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Clerk Sales Revenue</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCompactCurrency(kpis.totalRevenue)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.activeClerks.toLocaleString()} active clerk{kpis.activeClerks === 1 ? '' : 's'} ·{' '}
            {kpis.totalInvoices.toLocaleString()} invoices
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
          <p className="text-xs font-medium text-slate-500">Average Ticket</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCurrency(kpis.avgTicket)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatNumber(kpis.avgUnitsPerInvoice, 1)} avg units / invoice
          </p>
        </div>
      </div>

      {/* Bar Chart */}
      {chartData.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {chartMode === 'revenue'
                  ? 'Sales Revenue & Profit by Clerk'
                  : 'Day vs Night Sales Revenue by Clerk'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {chartMode === 'revenue'
                  ? 'Comparing gross sales revenue (blue) and gross profit (green) across clerks'
                  : 'Comparing daytime shift (amber) and nighttime shift (indigo) revenue per clerk'}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setChartMode('revenue')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  chartMode === 'revenue'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Revenue &amp; Profit
              </button>
              <button
                type="button"
                onClick={() => setChartMode('shift')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  chartMode === 'shift'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Day vs Night
              </button>
            </div>
          </div>

          <div style={{ height: Math.max(240, chartData.length * 38 + 32) }} className="w-full">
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
                  width={140}
                  tick={{ fontSize: 11, fill: '#334155' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => {
                    const labels: Record<string, string> = {
                      revenue: 'Sales Revenue',
                      grossProfit: 'Gross Profit',
                      dayRevenue: 'Daytime Revenue',
                      nightRevenue: 'Nighttime Revenue',
                    };
                    return [formatCurrency(Number(value)), labels[String(name)] ?? String(name)];
                  }}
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
                {chartMode === 'revenue' ? (
                  <>
                    <Bar dataKey="revenue" fill="#1d4ed8" radius={[0, 4, 4, 0]} barSize={12} />
                    <Bar dataKey="grossProfit" fill="#15803d" radius={[0, 4, 4, 0]} barSize={12} />
                  </>
                ) : (
                  <>
                    <Bar
                      dataKey="dayRevenue"
                      stackId="shift"
                      fill="#d97706"
                      radius={[0, 0, 0, 0]}
                      barSize={18}
                    />
                    <Bar
                      dataKey="nightRevenue"
                      stackId="shift"
                      fill="#3730a3"
                      radius={[0, 4, 4, 0]}
                      barSize={18}
                    />
                  </>
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Clerk Breakdown Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Clerk Sales Ledger ({rows.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any clerk row to inspect sold items and invoice lines
            </p>
          </div>
          <div className="relative min-w-[220px] max-w-xs w-full">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => onChangeSearch(e.target.value)}
              placeholder="Filter clerk name..."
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
                    onClick={() => onToggleSort('clerk')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Clerk{sortArrow('clerk')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('invoiceCount')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Invoices{sortArrow('invoiceCount')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('skuCount')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    SKUs{sortArrow('skuCount')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('unitsSold')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Units{sortArrow('unitsSold')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('revenue')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Sales Revenue{sortArrow('revenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('cogs')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    COGS{sortArrow('cogs')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('grossProfit')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Gross Profit{sortArrow('grossProfit')}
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
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('avgTicket')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Avg Ticket{sortArrow('avgTicket')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('dayRevenue')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Day Rev{sortArrow('dayRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('nightRevenue')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Night Rev{sortArrow('nightRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => onToggleSort('revenueSharePct')}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Share %{sortArrow('revenueSharePct')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 text-center text-xs text-slate-500">
                    No clerks match the current filter.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr
                    key={row.clerkKey}
                    onClick={() => openClerkDetail(row.clerkKey)}
                    className="hover:bg-blue-50/50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {row.clerk}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {row.invoiceCount.toLocaleString()}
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
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatCurrency(row.avgTicket)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700">
                      {formatCurrency(row.dayRevenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-indigo-700">
                      {formatCurrency(row.nightRevenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      {row.revenueSharePct.toFixed(1)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Clerk Drill-Down Modal */}
      {selectedClerk && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setSelectedClerkKey(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Sales detail for ${selectedClerk.clerk}`}
            className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-slate-900 truncate">
                  {selectedClerk.clerk}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  {formatCurrency(selectedClerk.revenue)} revenue ·{' '}
                  {formatCurrency(selectedClerk.grossProfit)} profit ({selectedClerk.marginPct.toFixed(1)}%) ·{' '}
                  {selectedClerk.invoiceCount.toLocaleString()} invoices ·{' '}
                  {formatCurrency(selectedClerk.avgTicket)} avg ticket
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedClerkKey(null)}
                aria-label="Close clerk details"
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Toolbar */}
            <div className="px-6 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setModalTab('items');
                    setModalSearch('');
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    modalTab === 'items'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Items Sold ({selectedClerk.items.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModalTab('invoices');
                    setModalSearch('');
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    modalTab === 'invoices'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Invoice Lines ({selectedClerk.salesRecords.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={modalSearch}
                    onChange={(e) => setModalSearch(e.target.value)}
                    placeholder={
                      modalTab === 'items' ? 'Filter SKU or item...' : 'Filter date, invoice #, SKU...'
                    }
                    className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (modalTab === 'items') {
                      onExportClerkItemsCsv(selectedClerk.clerk, filteredModalItems);
                    } else {
                      onExportClerkInvoicesCsv(selectedClerk.clerk, filteredModalInvoices);
                    }
                  }}
                  disabled={
                    modalTab === 'items'
                      ? filteredModalItems.length === 0
                      : filteredModalInvoices.length === 0
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-40 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (modalTab === 'items') {
                      onExportClerkItemsPdf(selectedClerk.clerk, filteredModalItems);
                    } else {
                      onExportClerkInvoicesPdf(selectedClerk.clerk, filteredModalInvoices);
                    }
                  }}
                  disabled={
                    modalTab === 'items'
                      ? filteredModalItems.length === 0
                      : filteredModalInvoices.length === 0
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-40 whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Export PDF
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-auto">
              {modalTab === 'items' ? (
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 z-10">
                    <tr>
                      <th className="py-2.5 px-4">SKU</th>
                      <th className="py-2.5 px-4">Item Description</th>
                      <th className="py-2.5 px-4 text-right">Invoices</th>
                      <th className="py-2.5 px-4 text-right">Units Sold</th>
                      <th className="py-2.5 px-4 text-right">Revenue</th>
                      <th className="py-2.5 px-4 text-right">COGS</th>
                      <th className="py-2.5 px-4 text-right">Gross Profit</th>
                      <th className="py-2.5 px-4 text-right">Margin %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredModalItems.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          No matching items found.
                        </td>
                      </tr>
                    ) : (
                      filteredModalItems.slice(0, 250).map((item) => (
                        <tr key={item.sku} className="hover:bg-slate-50">
                          <td className="py-2 px-4 font-mono text-slate-600 whitespace-nowrap">
                            {item.sku}
                          </td>
                          <td className="py-2 px-4 max-w-[260px]">
                            {onSelectProductSku ? (
                              <button
                                type="button"
                                onClick={() => onSelectProductSku(item.sku)}
                                className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                              >
                                {item.name}
                              </button>
                            ) : (
                              <span className="font-medium text-slate-900 truncate block">
                                {item.name}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-600">
                            {item.invoiceCount.toLocaleString()}
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-800">
                            {formatNumber(item.unitsSold, 2)}
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                            {formatCurrency(item.revenue)}
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-600">
                            {formatCurrency(item.cogs)}
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                            {formatCurrency(item.grossProfit)}
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700">
                            {item.marginPct.toFixed(1)}%
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 z-10">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Invoice #</th>
                      <th className="py-2.5 px-4">Shift</th>
                      <th className="py-2.5 px-4">SKU</th>
                      <th className="py-2.5 px-4">Description</th>
                      <th className="py-2.5 px-4 text-right">Qty</th>
                      <th className="py-2.5 px-4 text-right">Unit Price</th>
                      <th className="py-2.5 px-4 text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredModalInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          No matching invoice lines found.
                        </td>
                      </tr>
                    ) : (
                      filteredModalInvoices
                        .slice(0, 300)
                        .map((inv, idx) => {
                          const shift = getSaleShift(inv);
                          const custTag = (inv.custNum ?? '').trim();
                          const soldPrice =
                            inv.unitPrice > 0 ? inv.unitPrice : Number(inv.nightPrice) || 0;
                          return (
                            <tr
                              key={`${inv.invoiceNo}-${inv.sku}-${idx}`}
                              className="hover:bg-slate-50"
                            >
                              <td className="py-2 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                {inv.date || '—'}
                              </td>
                              <td className="py-2 px-4 font-mono text-slate-700 whitespace-nowrap">
                                {inv.invoiceNo}
                              </td>
                              <td className="py-2 px-4 whitespace-nowrap">
                                {shift === 'day' ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                    <Sun className="w-3 h-3" />
                                    Day {custTag ? `#${custTag}` : '#6'}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                                    <Moon className="w-3 h-3" />
                                    Night{custTag ? ` #${custTag}` : ''}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-4 font-mono text-slate-600 whitespace-nowrap">
                                {inv.sku}
                              </td>
                              <td className="py-2 px-4 max-w-[240px]">
                                {onSelectProductSku && inv.sku ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectProductSku(inv.sku)}
                                    className="text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                                  >
                                    {inv.name}
                                  </button>
                                ) : (
                                  <span className="text-slate-900 truncate block">{inv.name}</span>
                                )}
                              </td>
                              <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-800">
                                {formatNumber(inv.qty, 2)}
                              </td>
                              <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {soldPrice > 0 ? formatCurrency(soldPrice) : '—'}
                              </td>
                              <td className="py-2 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                                {formatCurrency(inv.revenue)}
                              </td>
                            </tr>
                          );
                        })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
              <span>
                {modalTab === 'items'
                  ? `Showing ${Math.min(250, filteredModalItems.length)} of ${filteredModalItems.length} unique SKUs`
                  : `Showing ${Math.min(300, filteredModalInvoices.length)} of ${filteredModalInvoices.length} invoice lines`}
                {' · '}Export downloads all filtered rows.
              </span>
              <button
                type="button"
                onClick={() => setSelectedClerkKey(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
