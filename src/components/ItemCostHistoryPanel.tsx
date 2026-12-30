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
import { ArrowDownRight, ArrowUpRight, ChevronDown, ChevronUp, Minus } from 'lucide-react';
import { formatCurrency, formatNumber } from '../lib/analytics';
import {
  buildItemCostHistory,
  COST_SOURCE_LABEL,
  type ComputedCostPoint,
} from '../lib/costHistory';
import type {
  CostHistoryEntry,
  EnrichedSkuItem,
  MovementRecord,
  SalesRecord,
} from '../types/inventory';

interface ItemCostHistoryPanelProps {
  item: EnrichedSkuItem;
  movements: MovementRecord[];
  sales: SalesRecord[];
  trackedHistory: Record<string, CostHistoryEntry[]>;
  vendorNames: Record<string, string>;
}

const INITIAL_VISIBLE_ROWS = 6;

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const monthIdx = Number.parseInt(parts[1], 10) - 1;
  const day = Number.parseInt(parts[2], 10);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) return isoDate;
  return `${months[monthIdx]} ${day}`;
}

export const ItemCostHistoryPanel: React.FC<ItemCostHistoryPanelProps> = ({
  item,
  movements,
  sales,
  trackedHistory,
  vendorNames,
}) => {
  const [expanded, setExpanded] = useState(false);

  const summary = useMemo(
    () =>
      buildItemCostHistory({
        item,
        movements,
        sales,
        trackedHistory,
        vendorNames,
      }),
    [item, movements, sales, trackedHistory, vendorNames]
  );

  // Reverse chronological for the log table (newest first)
  const tableRows = useMemo(() => [...summary.points].reverse(), [summary.points]);
  const visibleRows = expanded ? tableRows : tableRows.slice(0, INITIAL_VISIBLE_ROWS);

  const chartData = useMemo(
    () =>
      summary.points.map((pt, idx) => ({
        idx,
        date: pt.date,
        label: formatShortDate(pt.date),
        unitCost: pt.unitCost,
        sourceLabel: COST_SOURCE_LABEL[pt.source],
        vendor: pt.vendor,
        ref: pt.ref,
        qty: pt.qty,
      })),
    [summary.points]
  );

  // Add subtle headroom on the Y-axis so flat or near-flat cost lines stay visually clear
  const yDomain = useMemo<[number, number]>(() => {
    if (summary.minCost === null || summary.maxCost === null) return [0, 10];
    const spread = summary.maxCost - summary.minCost;
    const pad = spread > 0.01 ? spread * 0.18 : Math.max(0.5, summary.maxCost * 0.1);
    return [Math.max(0, Number((summary.minCost - pad).toFixed(2))), Number((summary.maxCost + pad).toFixed(2))];
  }, [summary.minCost, summary.maxCost]);

  const overallDelta = summary.overallDelta;
  const overallDeltaPct = summary.overallDeltaPct;
  const hasRange =
    summary.minCost !== null &&
    summary.maxCost !== null &&
    summary.points.length > 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">Cost History</h3>
        <span className="text-xs text-slate-500 font-mono tabular-nums">
          {summary.points.length === 0
            ? 'No dated records yet'
            : `${summary.points.length} ${summary.points.length === 1 ? 'entry' : 'entries'}`}
          {summary.poCount > 0 ? ` · ${summary.poCount} PO` : ''}
          {summary.trackedCount > 0 ? ` · ${summary.trackedCount} tracked` : ''}
        </span>
      </div>

      {summary.points.length === 0 ? (
        <div className="border border-slate-200 rounded-lg p-4 text-xs text-slate-500 leading-relaxed">
          No historical purchase or cost changes recorded yet for this item. Future{' '}
          <span className="font-mono text-slate-700">po_hi.dbf</span> receipts,{' '}
          <span className="font-mono text-slate-700">product.dbf</span> sync changes, and manual
          cost edits will appear here automatically.
        </div>
      ) : (
        <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
          {/* Compact 3-cell summary bar */}
          <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-200 bg-slate-50/70">
            <div className="px-3 py-2.5">
              <p className="text-[11px] text-slate-500">Current Cost</p>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatCurrency(summary.currentCost)}
              </p>
            </div>
            <div className="px-3 py-2.5">
              <p className="text-[11px] text-slate-500">
                {summary.points.length >= 2 ? 'Since First' : 'Baseline'}
              </p>
              <div className="mt-0.5 flex items-center gap-1 font-mono tabular-nums text-xs font-semibold">
                {overallDelta === null ? (
                  <span className="text-slate-400">—</span>
                ) : overallDelta > 0 ? (
                  <span className="inline-flex items-center gap-0.5 text-red-700">
                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />+{formatCurrency(overallDelta)}
                    {overallDeltaPct !== null ? ` (${overallDeltaPct.toFixed(1)}%)` : ''}
                  </span>
                ) : overallDelta < 0 ? (
                  <span className="inline-flex items-center gap-0.5 text-emerald-700">
                    <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
                    {formatCurrency(overallDelta)}
                    {overallDeltaPct !== null ? ` (${overallDeltaPct.toFixed(1)}%)` : ''}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-0.5 text-slate-600">
                    <Minus className="w-3 h-3 shrink-0" />
                    Unchanged
                  </span>
                )}
              </div>
            </div>
            <div className="px-3 py-2.5">
              <p className="text-[11px] text-slate-500">Low – High</p>
              <p className="text-xs font-semibold font-mono tabular-nums text-slate-800 mt-0.5 truncate">
                {hasRange
                  ? `${formatCurrency(summary.minCost!)} – ${formatCurrency(summary.maxCost!)}`
                  : '—'}
              </p>
            </div>
          </div>

          {/* Trend chart when >= 2 points */}
          {chartData.length >= 2 && (
            <div className="px-3 pt-3 pb-2 border-b border-slate-100">
              <div className="h-44 sm:h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="itemCostAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#1d4ed8" stopOpacity={0.18} />
                        <stop offset="95%" stopColor="#1d4ed8" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={24}
                    />
                    <YAxis
                      domain={yDomain}
                      tick={{ fontSize: 10, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      width={52}
                      tickFormatter={(v: number) => `$${v.toFixed(v >= 100 ? 0 : 2)}`}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const row = payload[0].payload as {
                          date: string;
                          unitCost: number;
                          sourceLabel: string;
                          vendor?: string;
                          ref?: string;
                          qty?: number;
                        };
                        return (
                          <div className="bg-slate-900 text-white text-xs rounded-lg px-3 py-2 shadow-lg border border-slate-700">
                            <p className="font-mono tabular-nums font-bold text-sm">
                              {formatCurrency(row.unitCost)}
                            </p>
                            <p className="text-slate-300 font-mono tabular-nums text-[11px] mt-0.5">
                              {row.date} · {row.sourceLabel}
                            </p>
                            {(row.vendor || row.ref) && (
                              <p className="text-slate-400 text-[11px] mt-0.5">
                                {[row.vendor, row.ref].filter(Boolean).join(' · ')}
                              </p>
                            )}
                            {row.qty !== undefined && row.qty > 0 && (
                              <p className="text-slate-400 font-mono tabular-nums text-[11px]">
                                Qty received: {formatNumber(row.qty, 2)}
                              </p>
                            )}
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="unitCost"
                      stroke="#1d4ed8"
                      strokeWidth={2}
                      fill="url(#itemCostAreaGrad)"
                      isAnimationActive={false}
                      dot={chartData.length <= 24 ? { r: 3, fill: '#1d4ed8', strokeWidth: 0 } : false}
                      activeDot={{ r: 4.5, fill: '#1d4ed8', stroke: '#ffffff', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Chronological log table (newest first) */}
          <div className="divide-y divide-slate-100">
            {visibleRows.map((entry: ComputedCostPoint, idx: number) => (
              <div
                key={`${entry.date}-${entry.source}-${entry.ref ?? ''}-${idx}`}
                className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-slate-900 font-medium truncate">
                    <span className="font-mono tabular-nums text-slate-600 shrink-0">
                      {entry.date}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="truncate">{COST_SOURCE_LABEL[entry.source]}</span>
                  </div>
                  {(entry.vendor || entry.ref || entry.qty || entry.sku) && (
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">
                      {[
                        entry.vendor,
                        entry.ref,
                        entry.qty ? `Qty ${formatNumber(entry.qty, 2)}` : undefined,
                        entry.sku ? `via SKU ${entry.sku}` : undefined,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>

                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="font-semibold text-slate-900">
                    {formatCurrency(entry.unitCost)}
                  </div>
                  <div className="text-[11px]">
                    {entry.delta === null ? (
                      <span className="text-slate-400">Baseline</span>
                    ) : entry.delta > 0 ? (
                      <span className="text-red-700 font-medium">
                        +{formatCurrency(entry.delta)}
                      </span>
                    ) : entry.delta < 0 ? (
                      <span className="text-emerald-700 font-medium">
                        {formatCurrency(entry.delta)}
                      </span>
                    ) : (
                      <span className="text-slate-400">No change</span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {tableRows.length > INITIAL_VISIBLE_ROWS && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="w-full px-3.5 py-2 text-xs font-medium text-blue-700 hover:bg-slate-50 border-t border-slate-100 flex items-center justify-center gap-1 transition-colors cursor-pointer"
            >
              {expanded ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  Show fewer entries
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  Show all {tableRows.length.toLocaleString()} entries
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
