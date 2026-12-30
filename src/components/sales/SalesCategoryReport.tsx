import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, Download, FileText, Layers, Search, Wine } from 'lucide-react';
import {
  compareNatural,
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  normalizeSkuKey,
  type SalesGroupBreakdownRow,
} from '../../lib/analytics';
import type { EnrichedSkuItem } from '../../types/inventory';

export type CategorySortField = 'revenue' | 'grossProfit' | 'marginPct' | 'unitsSold' | 'skuCount' | 'label';

type ItemSortField =
  | 'salesUnits'
  | 'invoices'
  | 'salesRevenue'
  | 'grossProfit'
  | 'marginPct'
  | 'onHand'
  | 'name'
  | 'sku';

interface SalesCategoryReportProps {
  groupMode: 'liquorType' | 'category';
  onChangeGroupMode: (next: 'liquorType' | 'category') => void;
  categoryCount: number;
  liquorCount: number;
  rows: SalesGroupBreakdownRow[];
  allItems: EnrichedSkuItem[];
  skuTransactionCounts: Record<string, number>;
  search: string;
  onChangeSearch: (next: string) => void;
  sortBy: CategorySortField;
  sortDir: 'asc' | 'desc';
  onToggleSort: (field: CategorySortField) => void;
  onExportGroupItemsCsv: (groupLabel: string, items: EnrichedSkuItem[]) => void;
  onExportGroupItemsPdf: (groupLabel: string, items: EnrichedSkuItem[]) => void;
  onSelectProductSku?: (sku: string) => void;
  onResetDates?: () => void;
}

export function SalesCategoryReport({
  groupMode,
  onChangeGroupMode,
  categoryCount,
  liquorCount,
  rows,
  allItems,
  skuTransactionCounts,
  search,
  onChangeSearch,
  sortBy,
  sortDir,
  onToggleSort,
  onExportGroupItemsCsv,
  onExportGroupItemsPdf,
  onSelectProductSku,
  onResetDates,
}: SalesCategoryReportProps) {
  const [chartMetric, setChartMetric] = useState<'units' | 'revenue'>('units');
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [itemScope, setItemScope] = useState<'sold' | 'all'>('sold');
  const [itemSearch, setItemSearch] = useState('');
  const [itemSortBy, setItemSortBy] = useState<ItemSortField>('salesUnits');
  const [itemSortDir, setItemSortDir] = useState<'asc' | 'desc'>('desc');
  const [itemPage, setItemPage] = useState(0);
  const [showAllItems, setShowAllItems] = useState(false);

  const itemsPanelRef = useRef<HTMLDivElement | null>(null);

  const groupLabel = groupMode === 'liquorType' ? 'Liquor Type' : 'Category';
  const oppositeLabel = groupMode === 'liquorType' ? 'Category' : 'Liquor Type';

  // Build map of ALL catalog items per group (so users can optionally view 0-sale items in the group too)
  const catalogItemsByGroup = useMemo(() => {
    const map = new Map<string, { label: string; items: EnrichedSkuItem[] }>();
    for (const item of allItems) {
      const rawLabel =
        groupMode === 'liquorType'
          ? (item.liquorType ?? '').trim() || 'Unassigned'
          : (item.category ?? '').trim() || 'Uncategorized';
      const key = rawLabel.toUpperCase();
      let entry = map.get(key);
      if (!entry) {
        entry = { label: rawLabel, items: [] };
        map.set(key, entry);
      }
      entry.items.push(item);
    }
    return map;
  }, [allItems, groupMode]);

  // Reset item panel state cleanly when switching between Category and Liquor Type
  useEffect(() => {
    setSelectedGroupKey(null);
    setItemSearch('');
    setItemPage(0);
    setShowAllItems(false);
  }, [groupMode]);

  // Keep selectedGroupKey synced to an existing row (auto-select top group on initial render)
  const activeGroupRow = useMemo(() => {
    if (rows.length === 0) return null;
    if (selectedGroupKey) {
      const match = rows.find((r) => r.groupKey === selectedGroupKey);
      if (match) return match;
    }
    return rows[0];
  }, [rows, selectedGroupKey]);

  const kpis = useMemo(() => {
    const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
    const totalProfit = rows.reduce((s, r) => s + r.grossProfit, 0);
    const totalUnits = rows.reduce((s, r) => s + r.unitsSold, 0);
    const totalActiveSkus = rows.reduce((s, r) => s + r.skuCount, 0);
    const overallMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;
    const byUnits = [...rows].sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue);
    return {
      totalRevenue,
      totalProfit,
      totalUnits,
      totalActiveSkus,
      overallMargin,
      topGroup: byUnits[0] ?? null,
      activeCount: rows.length,
    };
  }, [rows]);

  const chartData = useMemo(() => {
    const sorted = [...rows].sort((a, b) =>
      chartMetric === 'units'
        ? b.unitsSold - a.unitsSold || b.revenue - a.revenue
        : b.revenue - a.revenue || b.unitsSold - a.unitsSold
    );
    return sorted.slice(0, 10).map((r) => ({
      groupKey: r.groupKey,
      name: r.label.length > 22 ? `${r.label.slice(0, 20)}…` : r.label,
      fullName: r.label,
      unitsSold: r.unitsSold,
      revenue: r.revenue,
      grossProfit: r.grossProfit,
    }));
  }, [rows, chartMetric]);

  const selectedGroupItems = useMemo(() => {
    if (!activeGroupRow) return [];
    const baseItems =
      itemScope === 'all'
        ? (catalogItemsByGroup.get(activeGroupRow.groupKey)?.items ?? activeGroupRow.items)
        : activeGroupRow.items;

    const q = itemSearch.trim().toLowerCase();
    const filtered = q
      ? baseItems.filter((item) =>
          `${item.sku} ${item.name} ${item.category} ${item.liquorType}`
            .toLowerCase()
            .includes(q)
        )
      : baseItems;

    const dir = itemSortDir === 'asc' ? 1 : -1;
    const getMargin = (item: EnrichedSkuItem) =>
      item.salesRevenue > 0 ? (item.grossProfit / item.salesRevenue) * 100 : 0;
    const getInvoices = (item: EnrichedSkuItem) =>
      skuTransactionCounts[normalizeSkuKey(item.sku)] ?? 0;

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (itemSortBy) {
        case 'sku':
          cmp = compareNatural(String(a.sku ?? ''), String(b.sku ?? ''));
          break;
        case 'name':
          cmp = compareNatural(String(a.name ?? ''), String(b.name ?? ''));
          break;
        case 'invoices':
          cmp = getInvoices(a) - getInvoices(b);
          break;
        case 'marginPct':
          cmp = getMargin(a) - getMargin(b);
          break;
        case 'onHand':
          cmp = a.onHand - b.onHand;
          break;
        case 'salesRevenue':
          cmp = a.salesRevenue - b.salesRevenue;
          break;
        case 'grossProfit':
          cmp = a.grossProfit - b.grossProfit;
          break;
        case 'salesUnits':
        default:
          cmp = a.salesUnits - b.salesUnits;
          break;
      }
      if (cmp !== 0) return cmp * dir;
      // Tie-breaker: units sold desc, then revenue desc, then name asc
      const unitTie = b.salesUnits - a.salesUnits;
      if (unitTie !== 0) return unitTie;
      const revTie = b.salesRevenue - a.salesRevenue;
      if (revTie !== 0) return revTie;
      return compareNatural(String(a.name ?? ''), String(b.name ?? ''));
    });
  }, [
    activeGroupRow,
    itemScope,
    catalogItemsByGroup,
    itemSearch,
    itemSortBy,
    itemSortDir,
    skuTransactionCounts,
  ]);

  const ITEM_PAGE_SIZE = 50;
  const itemPageCount = Math.max(1, Math.ceil(selectedGroupItems.length / ITEM_PAGE_SIZE));
  const safeItemPage = Math.min(itemPage, itemPageCount - 1);
  const visibleGroupItems = showAllItems
    ? selectedGroupItems
    : selectedGroupItems.slice(safeItemPage * ITEM_PAGE_SIZE, (safeItemPage + 1) * ITEM_PAGE_SIZE);

  const toggleItemSort = (field: ItemSortField) => {
    if (itemSortBy === field) {
      setItemSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setItemSortBy(field);
      setItemSortDir(field === 'name' || field === 'sku' ? 'asc' : 'desc');
    }
    setItemPage(0);
  };

  const handleSelectGroup = (groupKey: string, scrollToItems = false) => {
    setSelectedGroupKey(groupKey);
    setItemSearch('');
    setItemPage(0);
    setShowAllItems(false);
    if (scrollToItems && itemsPanelRef.current) {
      itemsPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const sortArrow = (field: CategorySortField) => {
    if (sortBy !== field) return null;
    return <span className="ml-1 text-blue-700">{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  const itemSortArrow = (field: ItemSortField) => {
    if (itemSortBy !== field) return null;
    return <span className="ml-1 text-blue-700">{itemSortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  const totalCatalogInSelected = activeGroupRow
    ? (catalogItemsByGroup.get(activeGroupRow.groupKey)?.items.length ?? activeGroupRow.items.length)
    : 0;

  return (
    <div className="space-y-6">
      {/* Mode Switcher Bar: Sales by Category vs Sales by Liquor Type */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Sales by {groupLabel}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Compare sales totals by {groupLabel.toLowerCase()} and inspect every item inside each group sorted by number of sales.
          </p>
        </div>

        <div
          role="group"
          aria-label="Group sales report by"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto shrink-0"
        >
          <button
            type="button"
            onClick={() => onChangeGroupMode('category')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              groupMode === 'category'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-blue-700" />
            By Category
            <span className="font-mono text-[11px] text-slate-400">({categoryCount})</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeGroupMode('liquorType')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              groupMode === 'liquorType'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wine className="w-3.5 h-3.5 text-blue-700" />
            By Liquor Type
            <span className="font-mono text-[11px] text-slate-400">({liquorCount})</span>
          </button>
        </div>
      </div>

      {rows.length === 0 && !search.trim() ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
          <h3 className="text-base font-semibold text-slate-900">
            No {groupLabel.toLowerCase()} sales in this date range
          </h3>
          <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto">
            Widen the reporting period or switch shifts above to compare sales across your{' '}
            {groupLabel.toLowerCase()}s.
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
      ) : (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Top {groupLabel} (Units)</p>
              <p className="text-xl font-bold text-slate-900 mt-1.5 truncate">
                {kpis.topGroup?.label ?? '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {kpis.topGroup
                  ? `${formatNumber(kpis.topGroup.unitsSold, 1)} units · ${formatCompactCurrency(kpis.topGroup.revenue)}`
                  : 'No sales'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Total Units Sold</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                {formatNumber(kpis.totalUnits, 1)}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                Across {kpis.totalActiveSkus.toLocaleString()} selling SKUs
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Total Revenue &amp; Profit</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                {formatCompactCurrency(kpis.totalRevenue)}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {formatCompactCurrency(kpis.totalProfit)} gross profit ({kpis.overallMargin.toFixed(1)}%)
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs font-medium text-slate-500">Active {groupLabel}s</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                {kpis.activeCount.toLocaleString()}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                With recorded sales in period
              </p>
            </div>
          </div>

          {/* Top 10 Horizontal Bar Chart */}
          {chartData.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Top {groupLabel}s by {chartMetric === 'units' ? 'Number of Sales (Units)' : 'Revenue & Gross Profit'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Showing top {chartData.length} {groupLabel.toLowerCase()}s · includes consolidated linked SKUs
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setChartMetric('units')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      chartMetric === 'units'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Units Sold
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMetric('revenue')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      chartMetric === 'revenue'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Revenue &amp; Profit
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
                      tickFormatter={(v) =>
                        chartMetric === 'units'
                          ? formatNumber(Number(v), 0)
                          : formatCompactCurrency(Number(v))
                      }
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={148}
                      tick={{ fontSize: 11, fill: '#334155' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      formatter={(value: unknown, name: unknown) => {
                        const key = String(name ?? '');
                        if (key === 'unitsSold') {
                          return [formatNumber(Number(value), 1), 'Units Sold'];
                        }
                        return [
                          formatCurrency(Number(value)),
                          key === 'revenue' ? 'Sales Revenue' : 'Gross Profit',
                        ];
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
                    {chartMetric === 'units' ? (
                      <Bar dataKey="unitsSold" fill="#1d4ed8" radius={[0, 4, 4, 0]} barSize={16} />
                    ) : (
                      <>
                        <Bar dataKey="revenue" fill="#1d4ed8" radius={[0, 4, 4, 0]} barSize={12} />
                        <Bar dataKey="grossProfit" fill="#15803d" radius={[0, 4, 4, 0]} barSize={12} />
                      </>
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Group Summary Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {groupLabel} Breakdown ({rows.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click any {groupLabel.toLowerCase()} row to view its complete item list below
                </p>
              </div>
              <div className="relative min-w-[220px] max-w-xs w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => onChangeSearch(e.target.value)}
                  placeholder={`Filter ${groupLabel.toLowerCase()}...`}
                  className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">
                      <button type="button" onClick={() => onToggleSort('label')} className="hover:text-slate-900">
                        {groupLabel}
                        {sortArrow('label')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right">
                      <button type="button" onClick={() => onToggleSort('skuCount')} className="hover:text-slate-900">
                        Active SKUs
                        {sortArrow('skuCount')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right">
                      <button type="button" onClick={() => onToggleSort('unitsSold')} className="hover:text-slate-900">
                        Units Sold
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
                      <td colSpan={8} className="py-8 text-center text-xs text-slate-500">
                        No groups match "{search}".
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => {
                      const isSelected = activeGroupRow?.groupKey === row.groupKey;
                      return (
                        <tr
                          key={row.groupKey}
                          onClick={() => handleSelectGroup(row.groupKey, true)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-blue-50/75 hover:bg-blue-50'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                                  isSelected
                                    ? 'bg-blue-700 text-white'
                                    : 'border border-slate-300 bg-white'
                                }`}
                              >
                                {isSelected && <Check className="w-2.5 h-2.5" />}
                              </span>
                              <span className={isSelected ? 'text-blue-900 font-semibold' : ''}>
                                {row.label}
                              </span>
                              {isSelected && (
                                <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 whitespace-nowrap">
                                  Viewing items
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                            {row.skuCount.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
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
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Dedicated Full Item List for Selected Category or Liquor Type */}
          {activeGroupRow && (
            <div
              ref={itemsPanelRef}
              className="bg-white border border-slate-200 rounded-lg overflow-hidden scroll-mt-20"
            >
              <div className="p-4 border-b border-slate-200 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      Items in {activeGroupRow.label}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                      {selectedGroupItems.length.toLocaleString()}{' '}
                      {selectedGroupItems.length === 1 ? 'item' : 'items'} ·{' '}
                      {formatNumber(activeGroupRow.unitsSold, 1)} units sold ·{' '}
                      {formatCurrency(activeGroupRow.revenue)} revenue · sorted by{' '}
                      {itemSortBy === 'salesUnits'
                        ? 'number of sales'
                        : itemSortBy === 'invoices'
                          ? 'invoices'
                          : itemSortBy === 'salesRevenue'
                            ? 'revenue'
                            : itemSortBy === 'grossProfit'
                              ? 'gross profit'
                              : itemSortBy === 'marginPct'
                                ? 'margin %'
                                : itemSortBy === 'onHand'
                                  ? 'on hand'
                                  : itemSortBy}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Select ${groupLabel.toLowerCase()} to inspect items`}
                      value={activeGroupRow.groupKey}
                      onChange={(e) => handleSelectGroup(e.target.value, false)}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-800 focus:border-blue-600 focus:outline-none max-w-[220px]"
                    >
                      {rows.map((r) => (
                        <option key={r.groupKey} value={r.groupKey}>
                          {r.label} ({formatNumber(r.unitsSold, 0)} sold)
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={selectedGroupItems.length === 0}
                      onClick={() => onExportGroupItemsCsv(activeGroupRow.label, selectedGroupItems)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Items CSV
                    </button>

                    <button
                      type="button"
                      disabled={selectedGroupItems.length === 0}
                      onClick={() => onExportGroupItemsPdf(activeGroupRow.label, selectedGroupItems)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Export Items PDF
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                    <button
                      type="button"
                      onClick={() => {
                        setItemScope('sold');
                        setItemPage(0);
                      }}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        itemScope === 'sold'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Sold Items ({activeGroupRow.items.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setItemScope('all');
                        setItemPage(0);
                      }}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        itemScope === 'all'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      All Catalog Items ({totalCatalogInSelected})
                    </button>
                  </div>

                  <div className="relative min-w-[220px] max-w-xs w-full">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={itemSearch}
                      onChange={(e) => {
                        setItemSearch(e.target.value);
                        setItemPage(0);
                      }}
                      placeholder={`Search items in ${activeGroupRow.label}...`}
                      className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4 w-12 text-right">#</th>
                      <th className="py-3 px-4">
                        <button type="button" onClick={() => toggleItemSort('sku')} className="hover:text-slate-900">
                          SKU{itemSortArrow('sku')}
                        </button>
                      </th>
                      <th className="py-3 px-4">
                        <button type="button" onClick={() => toggleItemSort('name')} className="hover:text-slate-900">
                          Product Name{itemSortArrow('name')}
                        </button>
                      </th>
                      <th className="py-3 px-4 whitespace-nowrap">{oppositeLabel}</th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleItemSort('salesUnits')}
                          className="hover:text-slate-900 whitespace-nowrap"
                        >
                          Units Sold{itemSortArrow('salesUnits')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleItemSort('invoices')}
                          className="hover:text-slate-900 whitespace-nowrap"
                        >
                          Invoices{itemSortArrow('invoices')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleItemSort('salesRevenue')}
                          className="hover:text-slate-900 whitespace-nowrap"
                        >
                          Sales Revenue{itemSortArrow('salesRevenue')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleItemSort('grossProfit')}
                          className="hover:text-slate-900 whitespace-nowrap"
                        >
                          Gross Profit{itemSortArrow('grossProfit')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleItemSort('marginPct')}
                          className="hover:text-slate-900 whitespace-nowrap"
                        >
                          Margin %{itemSortArrow('marginPct')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleItemSort('onHand')}
                          className="hover:text-slate-900 whitespace-nowrap"
                        >
                          On Hand{itemSortArrow('onHand')}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {visibleGroupItems.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-xs text-slate-500">
                          No items match "{itemSearch}" in {activeGroupRow.label}.
                        </td>
                      </tr>
                    ) : (
                      visibleGroupItems.map((item, idx) => {
                        const rank = showAllItems ? idx + 1 : safeItemPage * ITEM_PAGE_SIZE + idx + 1;
                        const mPct =
                          item.salesRevenue > 0 ? (item.grossProfit / item.salesRevenue) * 100 : 0;
                        const invoices = skuTransactionCounts[normalizeSkuKey(item.sku)] ?? 0;
                        const secondaryGroup =
                          groupMode === 'liquorType'
                            ? item.category || 'Uncategorized'
                            : item.liquorType || 'Unassigned';

                        return (
                          <tr key={normalizeSkuKey(item.sku)} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-slate-400">
                              {rank}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                              {item.sku}
                            </td>
                            <td className="py-2.5 px-4 max-w-xs">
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
                            <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                              {secondaryGroup}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-blue-800">
                              {formatNumber(item.salesUnits, 1)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                              {invoices.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                              {formatCurrency(item.salesRevenue)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-emerald-700">
                              {formatCurrency(item.grossProfit)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {mPct.toFixed(1)}%
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                              {formatNumber(item.onHand, 1)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {selectedGroupItems.length > ITEM_PAGE_SIZE && (
                <div className="border-t border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 bg-slate-50">
                  <span className="font-mono tabular-nums">
                    {showAllItems
                      ? `Showing all ${selectedGroupItems.length.toLocaleString()} items`
                      : `Showing ${safeItemPage * ITEM_PAGE_SIZE + 1}–${Math.min(
                          (safeItemPage + 1) * ITEM_PAGE_SIZE,
                          selectedGroupItems.length
                        )} of ${selectedGroupItems.length.toLocaleString()} items`}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAllItems((prev) => !prev);
                        setItemPage(0);
                      }}
                      className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-100 font-medium text-slate-700"
                    >
                      {showAllItems
                        ? `Paginate (${ITEM_PAGE_SIZE}/page)`
                        : `Show All (${selectedGroupItems.length})`}
                    </button>
                    {!showAllItems && (
                      <>
                        <button
                          type="button"
                          disabled={safeItemPage === 0}
                          onClick={() => setItemPage((p) => Math.max(0, p - 1))}
                          className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-100 disabled:opacity-40"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={safeItemPage >= itemPageCount - 1}
                          onClick={() => setItemPage((p) => Math.min(itemPageCount - 1, p + 1))}
                          className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-100 disabled:opacity-40"
                        >
                          Next
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
