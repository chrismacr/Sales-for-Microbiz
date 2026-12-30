import { useState } from 'react';
import { ArrowRight, Search, TrendingDown, TrendingUp } from 'lucide-react';
import {
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
} from '../../lib/analytics';
import type { TrendingReportSummary, TrendingSkuRow } from '../../lib/salesTrend';
import {
  formatTrendPct,
  renderSalesTrendGlyph,
  SALES_TREND_STYLE,
} from '../ItemSalesTrendPanel';

export type TrendingDirectionFilter = 'active' | 'up' | 'down' | 'flat' | 'all';

export type TrendingSortField =
  | 'direction'
  | 'changePct'
  | 'name'
  | 'category'
  | 'priorUnits'
  | 'recentUnits'
  | 'deltaUnits'
  | 'deltaRevenue'
  | 'onHand';

interface SalesTrendingReportProps {
  summary: TrendingReportSummary;
  rows: TrendingSkuRow[];
  directionFilter: TrendingDirectionFilter;
  onChangeDirectionFilter: (next: TrendingDirectionFilter) => void;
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
  sortBy: TrendingSortField;
  sortDir: 'asc' | 'desc';
  onToggleSort: (field: TrendingSortField) => void;
  onSelectProductSku?: (sku: string) => void;
}

export function SalesTrendingReport({
  summary,
  rows,
  directionFilter,
  onChangeDirectionFilter,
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
  onSelectProductSku,
}: SalesTrendingReportProps) {
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 60;

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pagedRows = rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const sortArrow = (field: TrendingSortField) => {
    if (sortBy !== field) return null;
    return <span className="ml-1 text-blue-700">{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  const activeCount = summary.upCount + summary.downCount + summary.flatCount;

  const handleQuickDirection = (next: TrendingDirectionFilter) => {
    onChangeDirectionFilter(directionFilter === next ? 'active' : next);
    setPage(0);
  };

  return (
    <div className="space-y-6">
      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => handleQuickDirection('up')}
          className={`text-left bg-white border rounded-lg p-5 transition-colors cursor-pointer ${
            directionFilter === 'up'
              ? 'border-emerald-500 ring-1 ring-emerald-500/30'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Trending Up</p>
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md border bg-emerald-50 border-emerald-200 text-emerald-700">
              <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
            {summary.upCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            +{formatCompactCurrency(Math.max(0, summary.upDeltaRevenue))} gained · ≥10% lift
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleQuickDirection('down')}
          className={`text-left bg-white border rounded-lg p-5 transition-colors cursor-pointer ${
            directionFilter === 'down'
              ? 'border-red-500 ring-1 ring-red-500/30'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Trending Down</p>
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md border bg-red-50 border-red-200 text-red-700">
              <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1.5">
            {summary.downCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatCompactCurrency(Math.min(0, summary.downDeltaRevenue))} drop · ≤-10% decline
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleQuickDirection('flat')}
          className={`text-left bg-white border rounded-lg p-5 transition-colors cursor-pointer ${
            directionFilter === 'flat'
              ? 'border-slate-500 ring-1 ring-slate-400/30'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Flat / Steady</p>
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md border bg-slate-100 border-slate-200 text-slate-600">
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {summary.flatCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatCompactCurrency(summary.flatRecentRevenue)} steady · within ±10%
          </p>
        </button>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Net Sales Momentum</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
              summary.netDeltaRevenue > 0
                ? 'text-emerald-700'
                : summary.netDeltaRevenue < 0
                  ? 'text-red-700'
                  : 'text-slate-900'
            }`}
          >
            {summary.netDeltaRevenue > 0 ? '+' : ''}
            {formatCompactCurrency(summary.netDeltaRevenue)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {summary.netDeltaUnits > 0 ? '+' : ''}
            {formatNumber(summary.netDeltaUnits, 1)} units · {summary.periodDescription}
          </p>
        </div>
      </div>

      {/* Filters & Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['active', `Active (${activeCount})`],
                  ['up', `Up (${summary.upCount})`],
                  ['down', `Down (${summary.downCount})`],
                  ['flat', `Flat (${summary.flatCount})`],
                  ['all', 'All SKUs'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onChangeDirectionFilter(id);
                    setPage(0);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    directionFilter === id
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
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none max-w-[200px]"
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
                <th className="py-3 px-4 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('changePct');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 cursor-pointer"
                  >
                    Trend
                    {sortArrow('changePct')}
                  </button>
                </th>
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('name');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 cursor-pointer"
                  >
                    Item Name
                    {sortArrow('name')}
                  </button>
                </th>
                <th className="py-3 px-4 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('category');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 cursor-pointer"
                  >
                    Category
                    {sortArrow('category')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('priorUnits');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 cursor-pointer"
                  >
                    {summary.priorLabel}
                    {sortArrow('priorUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('recentUnits');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 cursor-pointer"
                  >
                    {summary.recentLabel}
                    {sortArrow('recentUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('deltaUnits');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 cursor-pointer"
                  >
                    Unit Δ
                    {sortArrow('deltaUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('deltaRevenue');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 cursor-pointer"
                  >
                    Revenue Δ
                    {sortArrow('deltaRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleSort('onHand');
                      setPage(0);
                    }}
                    className="hover:text-slate-900 cursor-pointer"
                  >
                    On Hand
                    {sortArrow('onHand')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-xs text-slate-500">
                    No products match the current trend filter and search criteria.
                  </td>
                </tr>
              ) : (
                pagedRows.map((row) => {
                  const style = SALES_TREND_STYLE[row.direction];
                  const pctText = formatTrendPct(row.changePct);
                  const lowOnHand =
                    row.item.onHand <= 0 ||
                    (row.item.minStock !== undefined &&
                      row.item.minStock > 0 &&
                      row.item.onHand <= row.item.minStock) ||
                    row.item.stockHealth === 'low_stock' ||
                    row.item.stockHealth === 'out_of_stock' ||
                    row.item.stockHealth === 'negative';

                  return (
                    <tr key={row.item.sku} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-md border shrink-0 ${style.iconBoxClass}`}
                          >
                            {renderSalesTrendGlyph(row.direction, 'w-3.5 h-3.5')}
                          </span>
                          <div className="leading-tight">
                            <p className={`text-xs font-semibold ${style.textClass}`}>
                              {style.shortLabel}
                            </p>
                            {pctText && (
                              <p className={`text-[11px] font-mono tabular-nums ${style.textClass}`}>
                                {pctText}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {row.item.sku}
                      </td>

                      <td className="py-2.5 px-4 max-w-[280px]">
                        {onSelectProductSku ? (
                          <button
                            type="button"
                            onClick={() => onSelectProductSku(row.item.sku)}
                            className="text-left font-medium text-slate-900 hover:text-blue-700 hover:underline transition-colors truncate block max-w-full cursor-pointer"
                            title={`View product details for ${row.item.name}`}
                          >
                            {row.item.name}
                          </button>
                        ) : (
                          <span className="font-medium text-slate-900 truncate block">
                            {row.item.name}
                          </span>
                        )}
                        <p className="text-[11px] text-slate-400 truncate">
                          {row.item.vendor}
                          {row.item.liquorType ? ` · ${row.item.liquorType}` : ''}
                        </p>
                      </td>

                      <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {row.item.category || 'Uncategorized'}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-xs font-medium text-slate-800">
                          {formatNumber(row.priorUnits, 1)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {formatCurrency(row.priorRevenue)}
                        </div>
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-xs font-semibold text-slate-900">
                          {formatNumber(row.recentUnits, 1)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatCurrency(row.recentRevenue)}
                        </div>
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold whitespace-nowrap">
                        <span
                          className={
                            row.deltaUnits > 0
                              ? 'text-emerald-700'
                              : row.deltaUnits < 0
                                ? 'text-red-700'
                                : 'text-slate-500'
                          }
                        >
                          {row.deltaUnits > 0 ? '+' : ''}
                          {formatNumber(row.deltaUnits, 1)}
                        </span>
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold whitespace-nowrap">
                        <span
                          className={
                            row.deltaRevenue > 0
                              ? 'text-emerald-700'
                              : row.deltaRevenue < 0
                                ? 'text-red-700'
                                : 'text-slate-500'
                          }
                        >
                          {row.deltaRevenue > 0 ? '+' : ''}
                          {formatCurrency(row.deltaRevenue)}
                        </span>
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                        <span
                          className={
                            row.item.onHand <= 0
                              ? 'font-semibold text-red-700'
                              : lowOnHand
                                ? 'font-semibold text-amber-700'
                                : 'text-slate-700'
                          }
                        >
                          {formatNumber(row.item.onHand, 1)}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span className="font-mono tabular-nums">
            Showing {rows.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–
            {Math.min(rows.length, (safePage + 1) * PAGE_SIZE)} of {rows.length.toLocaleString()}{' '}
            products
            {summary.anchorDate
              ? ` · ${summary.periodDescription} (ending ${summary.anchorDate})`
              : ''}
          </span>
          {pageCount > 1 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => {
                  setPage((p) => Math.max(0, p - 1));
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <span className="font-mono tabular-nums text-slate-500">
                Page {safePage + 1} / {pageCount}
              </span>
              <button
                type="button"
                disabled={safePage >= pageCount - 1}
                onClick={() => {
                  setPage((p) => Math.min(pageCount - 1, p + 1));
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
