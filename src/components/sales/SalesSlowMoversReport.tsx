import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import {
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  type SlowMoverRow,
} from '../../lib/analytics';

export type SlowMoverSortField =
  | 'tiedUpValue'
  | 'onHand'
  | 'retailPotential'
  | 'salesUnits'
  | 'vendorId'
  | 'liquorType'
  | 'category'
  | 'name';

interface SalesSlowMoversReportProps {
  rows: SlowMoverRow[];
  totalStockValue: number;
  maxUnitsSold: number;
  onChangeMaxUnitsSold: (next: number) => void;
  categoryFilter: string;
  onChangeCategoryFilter: (next: string) => void;
  categoryOptions: string[];
  liquorFilter: string;
  onChangeLiquorFilter: (next: string) => void;
  liquorOptions: string[];
  vendorFilter: string;
  onChangeVendorFilter: (next: string) => void;
  vendorOptions: { key: string; label: string }[];
  search: string;
  onChangeSearch: (next: string) => void;
  sortBy: SlowMoverSortField;
  sortDir: 'asc' | 'desc';
  onToggleSort: (field: SlowMoverSortField) => void;
  periodLabel: string;
  onSelectProductSku?: (sku: string) => void;
}

export function SalesSlowMoversReport({
  rows,
  totalStockValue,
  maxUnitsSold,
  onChangeMaxUnitsSold,
  categoryFilter,
  onChangeCategoryFilter,
  categoryOptions,
  liquorFilter,
  onChangeLiquorFilter,
  liquorOptions,
  vendorFilter,
  onChangeVendorFilter,
  vendorOptions,
  search,
  onChangeSearch,
  sortBy,
  sortDir,
  onToggleSort,
  periodLabel,
  onSelectProductSku,
}: SalesSlowMoversReportProps) {
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 60;

  const kpis = useMemo(() => {
    const tiedUpValue = rows.reduce((s, r) => s + r.tiedUpValue, 0);
    const retailPotential = rows.reduce((s, r) => s + r.retailPotential, 0);
    const idleUnits = rows.reduce((s, r) => s + r.item.onHand, 0);
    const shareOfStock = totalStockValue > 0 ? (tiedUpValue / totalStockValue) * 100 : 0;
    return {
      skuCount: rows.length,
      tiedUpValue,
      retailPotential,
      idleUnits,
      shareOfStock,
    };
  }, [rows, totalStockValue]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);

  const sortArrow = (field: SlowMoverSortField) => {
    if (sortBy !== field) return null;
    return <span className="ml-1 text-blue-700">{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">
            {maxUnitsSold === 0 ? 'Zero-Sale Stocked SKUs' : `SKUs Selling ≤ ${maxUnitsSold} Units`}
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {kpis.skuCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1 truncate">
            On hand &gt; 0 · {periodLabel}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Tied-Up Capital (Cost)</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1.5">
            {formatCompactCurrency(kpis.tiedUpValue)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatCurrency(kpis.tiedUpValue)} at unit cost
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Share of Total Stock Value</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {kpis.shareOfStock.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            Retail value {formatCompactCurrency(kpis.retailPotential)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Idle Units On Hand</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatNumber(kpis.idleUnits, 1)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Candidates for promotion or markdown
          </p>
        </div>
      </div>

      {/* Filters & Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  [0, 'Zero Sales (0)'],
                  [2, '≤ 2 Units'],
                  [5, '≤ 5 Units'],
                ] as const
              ).map(([limit, label]) => (
                <button
                  key={limit}
                  type="button"
                  onClick={() => {
                    onChangeMaxUnitsSold(limit);
                    setPage(0);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    maxUnitsSold === limit
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => {
                onChangeCategoryFilter(e.target.value);
                setPage(0);
              }}
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">All Categories</option>
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by liquor type"
              value={liquorFilter}
              onChange={(e) => {
                onChangeLiquorFilter(e.target.value);
                setPage(0);
              }}
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">All Liquor Types</option>
              {liquorOptions.map((lt) => (
                <option key={lt} value={lt}>
                  {lt}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by vendor"
              value={vendorFilter}
              onChange={(e) => {
                onChangeVendorFilter(e.target.value);
                setPage(0);
              }}
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none max-w-[220px]"
            >
              <option value="ALL">All Vendors</option>
              {vendorOptions.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          <div className="relative min-w-[220px] max-w-xs w-full">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                onChangeSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Filter SKU, item, or vendor..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('name');
                      setPage(0);
                    }}
                    className="hover:text-slate-900"
                  >
                    Item Name
                    {sortArrow('name')}
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('category');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Category
                    {sortArrow('category')}
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('liquorType');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Liquor Type
                    {sortArrow('liquorType')}
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('vendorId');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 whitespace-nowrap"
                  >
                    Vendor
                    {sortArrow('vendorId')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('onHand');
                      setPage(0);
                    }}
                    className="hover:text-slate-900"
                  >
                    On Hand
                    {sortArrow('onHand')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('salesUnits');
                      setPage(0);
                    }}
                    className="hover:text-slate-900"
                  >
                    Sold
                    {sortArrow('salesUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">Unit Cost</th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('tiedUpValue');
                      setPage(0);
                    }}
                    className="hover:text-slate-900"
                  >
                    Tied-Up Cost
                    {sortArrow('tiedUpValue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('retailPotential');
                      setPage(0);
                    }}
                    className="hover:text-slate-900"
                  >
                    Retail Value
                    {sortArrow('retailPotential')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-xs text-slate-500">
                    Every stocked item matching these filters sold more than {maxUnitsSold} unit{maxUnitsSold === 1 ? '' : 's'} in this period.
                  </td>
                </tr>
              ) : (
                rows
                  .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
                  .map((r) => (
                    <tr key={r.item.sku} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {r.item.sku}
                      </td>
                      <td className="py-2.5 px-4 max-w-[240px]">
                        {onSelectProductSku ? (
                          <button
                            type="button"
                            onClick={() => onSelectProductSku(r.item.sku)}
                            className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                          >
                            {r.item.name}
                          </button>
                        ) : (
                          <div className="font-medium text-slate-900 truncate">{r.item.name}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {r.item.category || 'Uncategorized'}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        <span className={r.item.liquorType ? 'text-slate-700' : 'text-slate-400'}>
                          {r.liquorTypeLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 max-w-[190px]">
                        <div className="text-xs font-medium text-slate-800 truncate">{r.vendorName}</div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          ID {r.vendorId}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                        {formatNumber(r.item.onHand, 1)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                        {formatNumber(r.salesUnits, 1)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                        {formatCurrency(r.item.unitCost)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-amber-800">
                        {formatCurrency(r.tiedUpValue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatCurrency(r.retailPotential)}
                      </td>
                    </tr>
                  ))
              )}
            </tbody>
          </table>
        </div>

        {pageCount > 1 && (
          <div className="border-t border-slate-200 px-4 py-3 flex items-center justify-between text-xs text-slate-600 bg-slate-50">
            <span className="font-mono tabular-nums">
              Page {safePage + 1} of {pageCount} · {rows.length.toLocaleString()} items
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => {
                  setPage((p) => Math.max(0, p - 1));
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safePage >= pageCount - 1}
                onClick={() => {
                  setPage((p) => Math.min(pageCount - 1, p + 1));
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
