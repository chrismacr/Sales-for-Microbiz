import React, { useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Pencil, X } from 'lucide-react';
import {
  CostHistoryEntry,
  EnrichedSkuItem,
  MovementRecord,
  ProductOverride,
  SalesRecord,
  StockHealth,
  VENDOR_TYPE_META,
  VendorType,
} from '../types/inventory';
import {
  formatCurrency,
  formatNumber,
  normalizeCaseSize,
  normalizeSkuKey,
  normalizeVendorKey,
  resolveVendorName,
  resolveVendorType,
} from '../lib/analytics';
import { ItemCostHistoryPanel } from './ItemCostHistoryPanel';
import {
  buildSalesTrendTooltip,
  formatTrendPct,
  ItemSalesTrendPanel,
  renderSalesTrendGlyph,
  SALES_TREND_STYLE,
} from './ItemSalesTrendPanel';

interface ProductDetailDrawerProps {
  item: EnrichedSkuItem;
  movements: MovementRecord[];
  allMovements: MovementRecord[];
  allSales: SalesRecord[];
  costHistory: Record<string, CostHistoryEntry[]>;
  vendorTypes: Record<string, VendorType>;
  vendorNames: Record<string, string>;
  productPhotos: Record<string, string>;
  onClose: () => void;
  onEdit: (item: EnrichedSkuItem) => void;
  onSaveProductOverride: (
    sku: string,
    override: ProductOverride,
    vendorUpdates?: { vendorKey: string; vendorName?: string; vendorType?: VendorType }
  ) => Promise<void> | void;
  onArchiveProduct: (sku: string) => Promise<void> | void;
  onUnarchiveProduct?: (sku: string) => Promise<void> | void;
  onUnlinkSku: (oldSku: string) => Promise<void> | void;
  onChangeVendorType: (vendorIdOrName: string, type: VendorType) => Promise<void> | void;
  onChangeVendorName: (vendorIdOrName: string, displayName: string) => Promise<void> | void;
}

const HEALTH_LABEL: Record<StockHealth, { text: string; className: string }> = {
  in_stock: { text: 'In Stock', className: 'text-emerald-700' },
  low_stock: { text: 'Low Stock', className: 'text-amber-700' },
  out_of_stock: { text: 'Out of Stock', className: 'text-red-700' },
  negative: { text: 'Negative', className: 'text-red-700 font-semibold' },
};

export const ProductDetailDrawer: React.FC<ProductDetailDrawerProps> = ({
  item,
  movements,
  allMovements,
  allSales,
  costHistory,
  vendorTypes,
  vendorNames,
  productPhotos,
  onClose,
  onEdit,
  onSaveProductOverride,
  onArchiveProduct,
  onUnarchiveProduct,
  onUnlinkSku,
  onChangeVendorType,
  onChangeVendorName,
}) => {
  const [shelfCapacityInput, setShelfCapacityInput] = useState(
    item.shelfCapacity && item.shelfCapacity > 0 ? String(item.shelfCapacity) : ''
  );
  const [minStockInput, setMinStockInput] = useState(
    item.minStock && item.minStock > 0 ? String(item.minStock) : ''
  );
  const [savingTargets, setSavingTargets] = useState(false);

  // Sync inline inputs whenever the selected product or its persisted targets change
  useEffect(() => {
    setShelfCapacityInput(
      item.shelfCapacity && item.shelfCapacity > 0 ? String(item.shelfCapacity) : ''
    );
    setMinStockInput(
      item.minStock && item.minStock > 0 ? String(item.minStock) : ''
    );
  }, [item.sku, item.shelfCapacity, item.minStock]);

  // Close only this drawer on Escape (capture phase so underlying modals stay open)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const photoUrl = useMemo(() => {
    const primaryPhoto = productPhotos[normalizeSkuKey(item.sku)];
    if (primaryPhoto) return primaryPhoto;
    for (const ref of item.linkedItems ?? []) {
      const linkedPhoto = productPhotos[normalizeSkuKey(ref.sku)];
      if (linkedPhoto) return linkedPhoto;
    }
    return null;
  }, [item, productPhotos]);

  const itemMovements = useMemo(() => {
    const matchSet = new Set<string>([normalizeSkuKey(item.sku)]);
    for (const ref of item.linkedItems ?? []) {
      matchSet.add(normalizeSkuKey(ref.sku));
    }
    for (const alt of item.alternateSkus ?? []) {
      matchSet.add(normalizeSkuKey(alt));
    }
    return movements
      .filter((m) => matchSet.has(normalizeSkuKey(m.sku)))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 25);
  }, [item, movements]);

  const parseOptionalAmount = (raw: string): number | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
    return Number(parsed.toFixed(2));
  };

  const commitStockTargets = async (nextShelfRaw?: string, nextMinRaw?: string) => {
    const shelfVal = parseOptionalAmount(nextShelfRaw ?? shelfCapacityInput);
    const minVal = parseOptionalAmount(nextMinRaw ?? minStockInput);

    const prevShelf = item.shelfCapacity && item.shelfCapacity > 0 ? item.shelfCapacity : undefined;
    const prevMin = item.minStock && item.minStock > 0 ? item.minStock : undefined;

    if (shelfVal === prevShelf && minVal === prevMin) {
      setShelfCapacityInput(shelfVal !== undefined ? String(shelfVal) : '');
      setMinStockInput(minVal !== undefined ? String(minVal) : '');
      return;
    }

    setSavingTargets(true);
    try {
      await onSaveProductOverride(item.sku, {
        shelfCapacity: shelfVal,
        minStock: minVal,
      });
    } finally {
      setSavingTargets(false);
    }
  };

  const shelfCapNum = parseOptionalAmount(shelfCapacityInput);
  const minStockNum = parseOptionalAmount(minStockInput);
  const shelfFillPct =
    shelfCapNum && shelfCapNum > 0
      ? Math.min(100, Math.max(0, (item.onHand / shelfCapNum) * 100))
      : null;
  const unitsToFillShelf =
    shelfCapNum && shelfCapNum > 0 ? Math.max(0, Number((shelfCapNum - item.onHand).toFixed(2))) : null;
  const backstockUnits =
    shelfCapNum && shelfCapNum > 0 && item.onHand > shelfCapNum
      ? Number((item.onHand - shelfCapNum).toFixed(2))
      : 0;
  const belowMinStock = minStockNum !== undefined && item.onHand <= minStockNum;

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-50 flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Product information for ${item.name}`}
    >
      {/* Full-width sticky header */}
      <header className="bg-white border-b border-slate-200 px-5 sm:px-8 py-4 shrink-0">
        <div className="max-w-[1440px] mx-auto w-full flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0 flex-1">
            {photoUrl && (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                <img
                  src={photoUrl}
                  alt={item.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono font-semibold text-slate-700">SKU {item.sku}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">Class {item.abcTier}</span>
                <span aria-hidden="true">·</span>
                <span className={`font-medium ${HEALTH_LABEL[item.stockHealth].className}`}>
                  {HEALTH_LABEL[item.stockHealth].text}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  title={buildSalesTrendTooltip(item)}
                  className={`inline-flex items-center gap-1 font-medium ${SALES_TREND_STYLE[item.salesTrend].textClass}`}
                >
                  {renderSalesTrendGlyph(item.salesTrend, 'w-3.5 h-3.5 shrink-0')}
                  <span>{SALES_TREND_STYLE[item.salesTrend].label}</span>
                  {item.salesTrend !== 'none' && formatTrendPct(item.salesTrendPct) && (
                    <span className="font-mono tabular-nums">
                      ({formatTrendPct(item.salesTrendPct)})
                    </span>
                  )}
                </span>
                {item.upc && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">UPC {item.upc}</span>
                  </>
                )}
                {item.discontinued && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-slate-600">Discontinued</span>
                  </>
                )}
                {item.archived && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-amber-700">Archived</span>
                  </>
                )}
              </div>

              <h2 className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 break-words leading-tight">
                {item.name}
              </h2>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 mt-1.5">
                <span>
                  <span className="text-slate-400">Category: </span>
                  <span className="font-medium text-slate-800">
                    {item.category || 'Uncategorized'}
                  </span>
                </span>
                <span>
                  <span className="text-slate-400">Liquor Type: </span>
                  <span className={item.liquorType ? 'font-medium text-slate-800' : 'text-slate-400'}>
                    {item.liquorType || 'Unassigned'}
                  </span>
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {item.archived ? (
              onUnarchiveProduct && (
                <button
                  type="button"
                  title="Restore to Stock Levels & Ordering"
                  onClick={async () => {
                    await onUnarchiveProduct(item.sku);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ArchiveRestore className="w-3.5 h-3.5 text-slate-500" />
                  Restore
                </button>
              )
            ) : (
              <button
                type="button"
                title="Hide from Stock Levels & Ordering while keeping all sales history"
                onClick={async () => {
                  const sku = item.sku;
                  onClose();
                  await onArchiveProduct(sku);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5 text-slate-500" />
                Archive
              </button>
            )}
            <button
              type="button"
              onClick={() => onEdit(item)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit Product
            </button>
            <button
              type="button"
              aria-label="Close product information"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <X className="w-4 h-4 text-slate-500" />
              Close
            </button>
          </div>
        </div>
      </header>

      {/* Scrollable full-screen workspace */}
      <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-6">
        <div className="max-w-[1440px] mx-auto w-full space-y-6">
          {/* Headline KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">On Hand</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {formatNumber(item.onHand, 2)}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                {item.minStock && item.minStock > 0
                  ? `Min ${formatNumber(item.minStock, 1)}`
                  : `Reorder ${formatNumber(item.reorderPoint, 1)}`}
                {item.shelfCapacity && item.shelfCapacity > 0
                  ? ` · Shelf ${formatNumber(item.shelfCapacity, 1)}`
                  : ''}
                {` · Case ${normalizeCaseSize(item.caseSize)}`}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Inventory Value</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {formatCurrency(item.inventoryValue)}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                Cost {formatCurrency(item.unitCost)} · Night{' '}
                {item.nightPrice > 0 ? formatCurrency(item.nightPrice) : '—'} · Day{' '}
                {item.retailPrice > 0 ? formatCurrency(item.retailPrice) : '—'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Period Sales</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {formatCurrency(item.salesRevenue)}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                {formatNumber(item.salesUnits, 1)} units · {item.revenueSharePct.toFixed(2)}% share
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Annualized Turnover</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {item.turnoverRate > 0 ? `${item.turnoverRate.toFixed(2)}x` : '—'}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
                {item.daysOnHand !== null
                  ? `${item.daysOnHand} days on hand`
                  : 'No sales velocity'}
              </p>
            </div>
          </div>

          {/* 2-Column Main Content */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Primary Analytics Column: Sales Trend & Cost History */}
            <div className="xl:col-span-7 space-y-6">
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <ItemSalesTrendPanel item={item} sales={allSales} />
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <ItemCostHistoryPanel
                  item={item}
                  movements={allMovements}
                  sales={allSales}
                  trackedHistory={costHistory}
                  vendorNames={vendorNames}
                />
              </div>
            </div>

            {/* Secondary Operations Column: Stock Targets, Vendor, Linked SKUs, PO Activity */}
            <div className="xl:col-span-5 space-y-6">
              {/* Shelf Capacity & Minimum Stock (inline editable) */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Shelf Capacity &amp; Minimum Stock
                  </h3>
                  {savingTargets && (
                    <span className="text-[11px] text-slate-400">Saving...</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor={`drawer-shelf-cap-${item.sku}`}
                      className="block text-xs font-medium text-slate-600 mb-1"
                    >
                      Shelf Capacity Amount
                    </label>
                    <input
                      id={`drawer-shelf-cap-${item.sku}`}
                      type="number"
                      step="any"
                      min="0"
                      value={shelfCapacityInput}
                      onChange={(e) => setShelfCapacityInput(e.target.value)}
                      onBlur={() => void commitStockTargets()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          (e.currentTarget as HTMLInputElement).blur();
                        }
                      }}
                      placeholder="Not set"
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`drawer-min-stock-${item.sku}`}
                      className="block text-xs font-medium text-slate-600 mb-1"
                    >
                      Minimum Stock Amount
                    </label>
                    <input
                      id={`drawer-min-stock-${item.sku}`}
                      type="number"
                      step="any"
                      min="0"
                      value={minStockInput}
                      onChange={(e) => setMinStockInput(e.target.value)}
                      onBlur={() => void commitStockTargets()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          (e.currentTarget as HTMLInputElement).blur();
                        }
                      }}
                      placeholder="Not set"
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                {(shelfFillPct !== null || belowMinStock) && (
                  <div className="pt-1 space-y-1.5">
                    {shelfFillPct !== null && shelfCapNum !== undefined && (
                      <>
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                          <span className="text-slate-600">
                            Shelf fill: {formatNumber(Math.min(item.onHand, shelfCapNum), 1)} /{' '}
                            {formatNumber(shelfCapNum, 1)}
                          </span>
                          <span
                            className={
                              backstockUnits > 0
                                ? 'text-emerald-700 font-medium'
                                : unitsToFillShelf && unitsToFillShelf > 0
                                  ? 'text-slate-700'
                                  : 'text-emerald-700 font-medium'
                            }
                          >
                            {backstockUnits > 0
                              ? `+${formatNumber(backstockUnits, 1)} backstock`
                              : unitsToFillShelf && unitsToFillShelf > 0
                                ? `${formatNumber(unitsToFillShelf, 1)} to fill shelf`
                                : 'Shelf full'}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              belowMinStock
                                ? 'bg-amber-600'
                                : item.onHand <= 0
                                  ? 'bg-red-600'
                                  : 'bg-blue-700'
                            }`}
                            style={{ width: `${shelfFillPct}%` }}
                          />
                        </div>
                      </>
                    )}
                    {belowMinStock && minStockNum !== undefined && (
                      <p className="text-xs text-amber-700 font-medium">
                        Below minimum stock ({formatNumber(item.onHand, 1)} on hand vs.{' '}
                        {formatNumber(minStockNum, 1)} min)
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Vendor Name & Classification */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Assigned Vendor{' '}
                    {item.vendorId && (
                      <span className="text-xs font-mono font-normal text-slate-500">
                        · ID {item.vendorId}
                      </span>
                    )}
                  </h3>
                  <select
                    aria-label={`Classification for ${item.vendor}`}
                    value={resolveVendorType(
                      item.vendorId ?? '',
                      resolveVendorName(item.vendorId ?? '', item.vendor, vendorNames),
                      vendorTypes
                    )}
                    onChange={(e) =>
                      onChangeVendorType(item.vendorId || item.vendor, e.target.value as VendorType)
                    }
                    className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="supplier">Supplier</option>
                    <option value="department">Department (At Cost)</option>
                    <option value="breakage">Breakage (Loss)</option>
                    <option value="theft">Theft (Loss)</option>
                  </select>
                </div>
                <input
                  type="text"
                  key={item.vendorId || item.vendor}
                  defaultValue={resolveVendorName(item.vendorId ?? '', item.vendor, vendorNames)}
                  onBlur={(e) =>
                    onChangeVendorName(item.vendorId || item.vendor, e.target.value.trim())
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                  }}
                  placeholder="Enter vendor name..."
                  className="w-full px-3 py-2 text-sm font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {/* Alternate SKUs & Linked Old Items summary */}
              {(item.alternateSkus.length > 0 || item.linkedItems.length > 0) && (
                <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                  {item.alternateSkus.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">Alternate SKUs</h3>
                      <p className="text-xs font-mono text-slate-700 mt-1.5">
                        {item.alternateSkus.join(' · ')}
                      </p>
                    </div>
                  )}

                  {item.linkedItems.length > 0 && (
                    <div
                      className={
                        item.alternateSkus.length > 0 ? 'pt-3 border-t border-slate-100' : ''
                      }
                    >
                      <h3 className="text-sm font-semibold text-slate-900 mb-2">
                        Linked Old Items ({item.linkedItems.length})
                      </h3>
                      <div className="divide-y divide-slate-100">
                        {item.linkedItems.map((ref) => (
                          <div
                            key={ref.sku}
                            className="py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-medium text-slate-900">{ref.name}</span>
                              <span className="font-mono text-slate-500 ml-1.5">
                                ({ref.sku} · {formatNumber(ref.onHand, 2)} on hand)
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => void onUnlinkSku(ref.sku)}
                              className="text-xs font-medium text-slate-500 hover:text-red-700 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Unlink
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Recent PO / Receiving & Transfer activity */}
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-baseline justify-between gap-2 mb-3">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Recent PO, Transfer &amp; Loss Activity
                  </h3>
                  <span className="text-[11px] font-mono text-slate-400">po_hi.dbf</span>
                </div>
                {itemMovements.length === 0 ? (
                  <p className="text-xs text-slate-500 border border-slate-200 rounded-lg p-4">
                    No receiving or outflow records found for this SKU or its linked SKUs.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {itemMovements.map((m, idx) => {
                      const mName = resolveVendorName(m.vendorId ?? '', m.source, vendorNames);
                      const mType = resolveVendorType(m.vendorId ?? '', mName, vendorTypes, m.qty < 0);
                      const isFromLinked = normalizeSkuKey(m.sku) !== normalizeSkuKey(item.sku);
                      return (
                        <div
                          key={`${m.poNo}-${m.sku}-${idx}`}
                          className="px-3.5 py-2.5 flex items-center justify-between text-xs gap-3"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">
                              {mName}
                              {m.vendorId && m.vendorId !== mName ? ` (${m.vendorId})` : ''} ·{' '}
                              {VENDOR_TYPE_META[mType].shortLabel}
                            </div>
                            <div className="text-slate-500 font-mono tabular-nums">
                              {m.date || 'No date'} · Ref {m.poNo}
                              {isFromLinked ? ` · via SKU ${m.sku}` : ''}
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div
                              className={
                                m.qty >= 0
                                  ? 'font-semibold text-emerald-700'
                                  : mType === 'breakage' || mType === 'theft'
                                    ? 'font-semibold text-red-700'
                                    : 'font-semibold text-amber-700'
                              }
                            >
                              {m.qty >= 0 ? `+${formatNumber(m.qty, 2)}` : formatNumber(m.qty, 2)}
                            </div>
                            <div className="text-slate-500">{formatCurrency(m.extCost)}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <p className="text-[11px] text-slate-400 mt-2.5 font-mono">
                  Matched Vendor ID: {normalizeVendorKey(item.vendorId || item.vendor)}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
