import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { formatCurrency, formatNumber } from '../lib/analytics';
import {
  buildItemSalesTrend,
  type SalesTrendPoint,
  type SalesTrendWindow,
} from '../lib/salesTrend';
import type { EnrichedSkuItem, SalesRecord, SalesTrendDirection } from '../types/inventory';

interface ItemSalesTrendPanelProps {
  item: EnrichedSkuItem;
  sales: SalesRecord[];
}

const WINDOW_OPTIONS: Array<{ id: SalesTrendWindow; label: string }> = [
  { id: '30d', label: '30D' },
  { id: '60d', label: '60D' },
  { id: '90d', label: '90D' },
  { id: '180d', label: '6M' },
  { id: '365d', label: '1Y' },
];

export const SALES_TREND_STYLE: Record<
  SalesTrendDirection,
  {
    label: string;
    shortLabel: string;
    textClass: string;
    iconBoxClass: string;
    stroke: string;
    gradientId: string;
  }
> = {
  up: {
    label: 'Trending Up',
    shortLabel: 'Up',
    textClass: 'text-emerald-700',
    iconBoxClass: 'bg-emerald-50 border-emerald-200 text-emerald-700',
    stroke: '#059669',
    gradientId: 'itemSalesTrendGradUp',
  },
  down: {
    label: 'Trending Down',
    shortLabel: 'Down',
    textClass: 'text-red-700',
    iconBoxClass: 'bg-red-50 border-red-200 text-red-700',
    stroke: '#dc2626',
    gradientId: 'itemSalesTrendGradDown',
  },
  flat: {
    label: 'Flat',
    shortLabel: 'Flat',
    textClass: 'text-slate-700',
    iconBoxClass: 'bg-slate-100 border-slate-200 text-slate-600',
    stroke: '#475569',
    gradientId: 'itemSalesTrendGradFlat',
  },
  none: {
    label: 'No Sales',
    shortLabel: 'No Sales',
    textClass: 'text-slate-400',
    iconBoxClass: 'bg-slate-50 border-slate-200/80 text-slate-400',
    stroke: '#94a3b8',
    gradientId: 'itemSalesTrendGradNone',
  },
};

export function formatTrendPct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return '';
  if (pct > 999) return '>+999%';
  if (pct < -999) return '<-999%';
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function renderSalesTrendGlyph(
  direction: SalesTrendDirection,
  className = 'w-3.5 h-3.5'
): React.ReactNode {
  switch (direction) {
    case 'up':
      return <TrendingUp className={className} aria-hidden="true" />;
    case 'down':
      return <TrendingDown className={className} aria-hidden="true" />;
    case 'flat':
      return <ArrowRight className={className} aria-hidden="true" />;
    default:
      return <Minus className={className} aria-hidden="true" />;
  }
}

export function buildSalesTrendTooltip(item: EnrichedSkuItem): string {
  const style = SALES_TREND_STYLE[item.salesTrend];
  if (item.salesTrend === 'none') {
    return `Sales trend: No sales in the last ${item.salesTrendWindowDays * 2} days`;
  }
  const pct = formatTrendPct(item.salesTrendPct);
  const pctPart = pct ? ` (${pct})` : '';
  return `Sales ${style.label.toLowerCase()}${pctPart} · ${formatNumber(item.salesTrendRecentUnits, 1)} vs ${formatNumber(item.salesTrendPriorUnits, 1)} units (last ${item.salesTrendWindowDays}d vs prior ${item.salesTrendWindowDays}d)`;
}

/**
 * Compact styled directional icon for product cards in Stock Levels.
 */
export const SalesTrendIcon: React.FC<{
  item: EnrichedSkuItem;
  size?: 'sm' | 'md';
  className?: string;
}> = ({ item, size = 'md', className = '' }) => {
  const style = SALES_TREND_STYLE[item.salesTrend];
  const tooltip = buildSalesTrendTooltip(item);
  const boxSize = size === 'sm' ? 'w-6 h-6' : 'w-7 h-7';
  const iconSize = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';

  return (
    <span
      title={tooltip}
      aria-label={tooltip}
      className={`inline-flex items-center justify-center ${boxSize} rounded-md border shrink-0 ${style.iconBoxClass} ${className}`}
    >
      {renderSalesTrendGlyph(item.salesTrend, iconSize)}
    </span>
  );
};

export const ItemSalesTrendPanel: React.FC<ItemSalesTrendPanelProps> = ({ item, sales }) => {
  const [window, setWindow] = useState<SalesTrendWindow>('60d');
  const [metric, setMetric] = useState<'units' | 'revenue'>('units');

  const summary = useMemo(
    () => buildItemSalesTrend({ item, sales, window }),
    [item, sales, window]
  );

  const style = SALES_TREND_STYLE[summary.direction];
  const pctText = formatTrendPct(summary.changePct);
  const hasSales = summary.totalUnits > 0 || summary.totalRevenue > 0;

  const yDomain = useMemo<[number, number]>(() => {
    if (summary.points.length === 0) return [0, 5];
    let maxVal = 0;
    for (const pt of summary.points) {
      const v = metric === 'units' ? pt.units : pt.revenue;
      if (v > maxVal) maxVal = v;
    }
    if (maxVal <= 0) return [0, 5];
    return [0, Math.ceil(maxVal * 1.18)];
  }, [summary.points, metric]);

  const bucketUnitLabel =
    summary.bucketUnit === 'day'
      ? '3-day avg'
      : summary.bucketUnit === 'week'
        ? 'Weekly avg'
        : 'Monthly avg';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Sales Trend</h3>
          <span
            className={`inline-flex items-center gap-1 text-xs font-semibold ${style.textClass}`}
          >
            {renderSalesTrendGlyph(summary.direction, 'w-3.5 h-3.5 shrink-0')}
            <span>{style.label}</span>
            {pctText && (
              <span className="font-mono tabular-nums font-medium">({pctText})</span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Metric switcher */}
          <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setMetric('units')}
              className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                metric === 'units'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Units
            </button>
            <button
              type="button"
              onClick={() => setMetric('revenue')}
              className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                metric === 'revenue'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Rev
            </button>
          </div>

          {/* Window switcher */}
          <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            {WINDOW_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setWindow(opt.id)}
                className={`px-1.5 py-0.5 rounded font-mono font-medium transition-colors cursor-pointer ${
                  window === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!hasSales ? (
        <div className="border border-slate-200 rounded-lg p-4 text-xs text-slate-500 leading-relaxed bg-white">
          No sales recorded for this product during this {window.toUpperCase()} window
          {summary.anchorDate ? ` (ending ${summary.anchorDate})` : ''}. Try selecting a wider
          range such as <span className="font-mono text-slate-700">6M</span> or{' '}
          <span className="font-mono text-slate-700">1Y</span>.
        </div>
      ) : (
        <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
          {/* Compact 3-cell trend comparison bar */}
          <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-200 bg-slate-50/70">
            <div className="px-3 py-2.5">
              <p className="text-[11px] text-slate-500">Direction</p>
              <div className={`mt-0.5 flex items-center gap-1.5 text-xs font-semibold ${style.textClass}`}>
                <span
                  className={`inline-flex items-center justify-center w-5 h-5 rounded border shrink-0 ${style.iconBoxClass}`}
                >
                  {renderSalesTrendGlyph(summary.direction, 'w-3 h-3')}
                </span>
                <span className="truncate">{style.label}</span>
              </div>
              {pctText && (
                <p className={`text-[11px] font-mono tabular-nums mt-0.5 ${style.textClass}`}>
                  {pctText} vs prior
                </p>
              )}
            </div>

            <div className="px-3 py-2.5">
              <p className="text-[11px] text-slate-500">{summary.recentLabel}</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatNumber(summary.recentUnits, 1)}
                <span className="text-[11px] font-normal text-slate-500 ml-1">units</span>
              </p>
              <p className="text-[11px] font-mono tabular-nums text-slate-500">
                {formatCurrency(summary.recentRevenue)}
              </p>
            </div>

            <div className="px-3 py-2.5">
              <p className="text-[11px] text-slate-500">{summary.priorLabel}</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatNumber(summary.priorUnits, 1)}
                <span className="text-[11px] font-normal text-slate-500 ml-1">units</span>
              </p>
              <p className="text-[11px] font-mono tabular-nums text-slate-500">
                {formatCurrency(summary.priorRevenue)}
              </p>
            </div>
          </div>

          {/* Trend area chart */}
          <div className="px-3 pt-3 pb-2">
            <div className="h-48 sm:h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={summary.points}
                  margin={{ top: 6, right: 8, left: -14, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id={style.gradientId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={style.stroke} stopOpacity={0.2} />
                      <stop offset="95%" stopColor={style.stroke} stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={18}
                  />
                  <YAxis
                    domain={yDomain}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                    width={50}
                    allowDecimals={false}
                    tickFormatter={(v: number) =>
                      metric === 'revenue'
                        ? v >= 1000
                          ? `$${(v / 1000).toFixed(1)}k`
                          : `$${v}`
                        : String(v)
                    }
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0].payload as SalesTrendPoint;
                      return (
                        <div className="bg-slate-900 text-white text-xs rounded-lg px-3 py-2 shadow-lg border border-slate-700">
                          <p className="text-slate-300 text-[11px] font-medium">{pt.rangeLabel}</p>
                          <p className="font-mono tabular-nums font-bold text-sm mt-0.5">
                            {formatNumber(pt.units, 1)} units · {formatCurrency(pt.revenue)}
                          </p>
                          <p className="text-slate-400 font-mono tabular-nums text-[11px] mt-0.5">
                            {pt.invoices} {pt.invoices === 1 ? 'invoice' : 'invoices'}
                            {pt.isRecentHalf ? ' · Recent half' : ' · Prior half'}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey={metric}
                    stroke={style.stroke}
                    strokeWidth={2}
                    fill={`url(#${style.gradientId})`}
                    isAnimationActive={false}
                    dot={
                      summary.points.length <= 14
                        ? { r: 3, fill: style.stroke, strokeWidth: 0 }
                        : false
                    }
                    activeDot={{ r: 4.5, fill: style.stroke, stroke: '#ffffff', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Subtle velocity & peak footer */}
          <div className="px-3.5 py-2 border-t border-slate-100 bg-slate-50/40 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
            <span>
              {bucketUnitLabel}: {formatNumber(summary.avgUnitsPerBucket, 1)} units
            </span>
            {summary.peakPoint && (
              <span>
                Peak: {formatNumber(summary.peakPoint.units, 1)} ({summary.peakPoint.label})
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
