import type {
  EnrichedSkuItem,
  PriceStrategy,
  PriceStrategyScope,
  PriceStrategyType,
  SalesRecord,
} from '../types/inventory';
import { getSaleShift, normalizeSkuKey } from './analytics';

export type PriceStrategyVerdict = 'winning' | 'neutral' | 'underperforming' | 'pending';
export type PriceDetectWindow = '30d' | '60d' | '90d' | '180d';

export const STRATEGY_TYPE_META: Record<PriceStrategyType, { label: string; shortLabel: string }> = {
  price_increase: { label: 'Price Increase', shortLabel: 'Price Up' },
  price_decrease: { label: 'Price Decrease', shortLabel: 'Price Down' },
  price_ending: { label: 'Price Ending (.99 / .50)', shortLabel: 'Price Ending' },
  shift_pricing: { label: 'Day / Night Shift Pricing', shortLabel: 'Shift Pricing' },
  bundle_promo: { label: 'Bundle / Multi-Buy', shortLabel: 'Bundle' },
  margin_target: { label: 'Margin Target Reset', shortLabel: 'Margin Target' },
  other: { label: 'Other Strategy', shortLabel: 'Custom' },
};

export const STRATEGY_SCOPE_LABELS: Record<PriceStrategyScope, string> = {
  store: 'Entire Store',
  category: 'Category',
  liquorType: 'Liquor Type',
  vendor: 'Vendor',
  sku: 'Single Product',
};

export interface StrategyDailyPoint {
  date: string;
  label: string;
  phase: 'before' | 'after';
  units: number;
  revenue: number;
  profit: number;
  avgPrice: number;
}

export interface StrategyProductImpact {
  sku: string;
  name: string;
  category: string;
  liquorType: string;
  vendor: string;
  onHand: number;
  beforeAvgPrice: number;
  afterAvgPrice: number;
  priceDeltaPct: number | null;
  beforeUnitsPerDay: number;
  afterUnitsPerDay: number;
  unitsDeltaPct: number | null;
  beforeProfitPerDay: number;
  afterProfitPerDay: number;
  profitPerDayDelta: number;
  beforeMarginPct: number;
  afterMarginPct: number;
  marginDeltaPts: number;
}

export interface EvaluatedPriceStrategy {
  strategy: PriceStrategy;
  scopeDisplay: string;
  verdict: PriceStrategyVerdict;
  baselineStartDate: string;
  baselineEndDate: string;
  baselineDaysUsed: number;
  activeStartDate: string;
  activeEndDate: string;
  activeDaysElapsed: number;
  matchedSkuCount: number;

  beforeUnits: number;
  beforeRevenue: number;
  beforeCogs: number;
  beforeProfit: number;
  beforeInvoices: number;
  beforeAvgPrice: number;
  beforeUnitsPerDay: number;
  beforeRevenuePerDay: number;
  beforeProfitPerDay: number;
  beforeMarginPct: number;

  afterUnits: number;
  afterRevenue: number;
  afterCogs: number;
  afterProfit: number;
  afterInvoices: number;
  afterAvgPrice: number;
  afterUnitsPerDay: number;
  afterRevenuePerDay: number;
  afterProfitPerDay: number;
  afterMarginPct: number;

  priceDelta: number;
  priceDeltaPct: number | null;
  unitsPerDayDeltaPct: number | null;
  revenuePerDayDeltaPct: number | null;
  profitPerDayDelta: number;
  profitPerDayDeltaPct: number | null;
  marginDeltaPts: number;
  projected30DayProfitImpact: number;

  dailySeries: StrategyDailyPoint[];
  affectedProducts: StrategyProductImpact[];
}

export interface DetectedPriceChangeRow {
  sku: string;
  name: string;
  category: string;
  liquorType: string;
  vendor: string;
  onHand: number;
  priceDirection: 'up' | 'down';
  profitVerdict: 'profit_up' | 'profit_down' | 'neutral';
  priorUnits: number;
  recentUnits: number;
  priorAvgPrice: number;
  recentAvgPrice: number;
  priceDelta: number;
  priceDeltaPct: number;
  priorUnitsPerDay: number;
  recentUnitsPerDay: number;
  unitsDeltaPct: number | null;
  priorRevenuePerDay: number;
  recentRevenuePerDay: number;
  priorProfitPerDay: number;
  recentProfitPerDay: number;
  profitPerDayDelta: number;
  profitPerDayDeltaPct: number | null;
  priorMarginPct: number;
  recentMarginPct: number;
  marginDeltaPts: number;
  projected30DayProfitImpact: number;
}

export interface DetectedPriceChangesSummary {
  window: PriceDetectWindow;
  halfDays: number;
  priorLabel: string;
  recentLabel: string;
  anchorDate: string | null;
  recentStartDate: string | null;
  rows: DetectedPriceChangeRow[];
  priceUpCount: number;
  priceDownCount: number;
  profitImprovedCount: number;
  profitDeclinedCount: number;
  netMonthlyProfitImpact: number;
}

const DAY_MS = 86_400_000;
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function parseIsoDayMs(iso: string): number | null {
  if (!iso || iso.length < 10) return null;
  const y = Number.parseInt(iso.slice(0, 4), 10);
  const m = Number.parseInt(iso.slice(5, 7), 10);
  const d = Number.parseInt(iso.slice(8, 10), 10);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return Date.UTC(y, m - 1, d);
}

function formatUtcIso(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDayIso(iso: string): string {
  const ms = parseIsoDayMs(iso);
  if (ms === null) return iso;
  const dt = new Date(ms);
  return `${SHORT_MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

function pctChange(before: number, after: number): number | null {
  if (Math.abs(before) < 0.0001) {
    if (Math.abs(after) < 0.0001) return null;
    return after > 0 ? 100 : -100;
  }
  return Number((((after - before) / Math.abs(before)) * 100).toFixed(1));
}

function buildSkuResolver(
  items: EnrichedSkuItem[],
  skuLinks: Record<string, string>
): {
  skuToItem: Map<string, EnrichedSkuItem>;
  resolveItem: (rawSku: string) => EnrichedSkuItem | undefined;
} {
  const skuToItem = new Map<string, EnrichedSkuItem>();
  const primaryByNorm = new Map<string, EnrichedSkuItem>();

  for (const item of items) {
    const pKey = normalizeSkuKey(item.sku);
    if (!pKey) continue;
    primaryByNorm.set(pKey, item);
    skuToItem.set(pKey, item);
    for (const alt of item.alternateSkus ?? []) {
      const aKey = normalizeSkuKey(alt);
      if (aKey) skuToItem.set(aKey, item);
    }
    for (const ref of item.linkedItems ?? []) {
      const lKey = normalizeSkuKey(ref.sku);
      if (lKey) skuToItem.set(lKey, item);
    }
  }

  for (const [oldSku, targetSku] of Object.entries(skuLinks)) {
    const oKey = normalizeSkuKey(oldSku);
    const tKey = normalizeSkuKey(targetSku);
    const targetItem = primaryByNorm.get(tKey) ?? skuToItem.get(tKey);
    if (oKey && targetItem) {
      skuToItem.set(oKey, targetItem);
    }
  }

  return {
    skuToItem,
    resolveItem: (rawSku: string) => skuToItem.get(normalizeSkuKey(rawSku)),
  };
}

function lineCogs(sale: SalesRecord, item?: EnrichedSkuItem): number {
  if (sale.cost && sale.cost > 0) return sale.cost;
  const uc = sale.unitCost > 0 ? sale.unitCost : item?.unitCost ?? 0;
  return sale.qty * uc;
}

function matchesStrategyScope(strategy: PriceStrategy, item: EnrichedSkuItem): boolean {
  const target = strategy.scopeValue.trim().toUpperCase();
  switch (strategy.scope) {
    case 'store':
      return true;
    case 'category':
      return (item.category || 'Uncategorized').trim().toUpperCase() === target;
    case 'liquorType':
      return (item.liquorType || 'Unassigned').trim().toUpperCase() === target;
    case 'vendor': {
      const vId = (item.vendorId || '').trim().toUpperCase();
      const vName = (item.vendor || 'Unassigned').trim().toUpperCase();
      return vId === target || vName === target;
    }
    case 'sku':
      return normalizeSkuKey(item.sku) === normalizeSkuKey(strategy.scopeValue);
  }
}

export function formatStrategyScopeDisplay(strategy: PriceStrategy): string {
  if (strategy.scope === 'store') return 'Entire Store';
  const label = strategy.scopeLabel?.trim() || strategy.scopeValue;
  return `${STRATEGY_SCOPE_LABELS[strategy.scope]}: ${label}`;
}

/**
 * Evaluate all user-logged pricing strategy experiments against synced invoice.dbf history.
 */
export function evaluatePriceStrategies(params: {
  strategies: PriceStrategy[];
  items: EnrichedSkuItem[];
  sales: SalesRecord[];
  skuLinks: Record<string, string>;
}): { evaluated: EvaluatedPriceStrategy[]; latestSaleDate: string | null } {
  const { strategies, items, sales, skuLinks } = params;

  let maxSaleMs = -Infinity;
  for (let i = 0; i < sales.length; i++) {
    const ms = parseIsoDayMs(sales[i].date);
    if (ms !== null && ms > maxSaleMs) maxSaleMs = ms;
  }
  const latestSaleDate = Number.isFinite(maxSaleMs) ? formatUtcIso(maxSaleMs) : null;

  if (strategies.length === 0) {
    return { evaluated: [], latestSaleDate };
  }

  const { resolveItem } = buildSkuResolver(items, skuLinks);

  const evaluated: EvaluatedPriceStrategy[] = strategies.map((strategy) => {
    const startMs = parseIsoDayMs(strategy.startDate) ?? (Number.isFinite(maxSaleMs) ? maxSaleMs : Date.now());
    const baselineDays = Math.max(7, Math.min(180, Math.round(strategy.baselineDays || 30)));
    const baselineEndMs = startMs - DAY_MS;
    const baselineStartMs = startMs - baselineDays * DAY_MS;

    const explicitEndMs = strategy.endDate ? parseIsoDayMs(strategy.endDate) : null;
    const rawActiveEndMs =
      explicitEndMs !== null
        ? Number.isFinite(maxSaleMs)
          ? Math.min(explicitEndMs, maxSaleMs)
          : explicitEndMs
        : Number.isFinite(maxSaleMs)
          ? maxSaleMs
          : startMs;

    const hasActiveSpan = Number.isFinite(maxSaleMs) && rawActiveEndMs >= startMs;
    const activeEndMs = hasActiveSpan ? rawActiveEndMs : startMs;
    const activeDaysElapsed = hasActiveSpan
      ? Math.max(1, Math.round((activeEndMs - startMs) / DAY_MS) + 1)
      : 0;

    const baselineStartDate = formatUtcIso(baselineStartMs);
    const baselineEndDate = formatUtcIso(baselineEndMs);
    const activeStartDate = formatUtcIso(startMs);
    const activeEndDate = formatUtcIso(activeEndMs);

    // Pre-build matching canonical SKU set for O(1) lookup
    const matchingSkuKeys = new Set<string>();
    for (const item of items) {
      if (matchesStrategyScope(strategy, item)) {
        matchingSkuKeys.add(normalizeSkuKey(item.sku));
      }
    }

    let beforeUnits = 0;
    let beforeRevenue = 0;
    let beforeCogs = 0;
    const beforeInvSet = new Set<string>();

    let afterUnits = 0;
    let afterRevenue = 0;
    let afterCogs = 0;
    const afterInvSet = new Set<string>();

    // Daily buckets for timeline chart
    const dayMap = new Map<
      string,
      { phase: 'before' | 'after'; units: number; revenue: number; cogs: number }
    >();

    // Per-SKU breakdown inside the strategy
    const prodMap = new Map<
      string,
      {
        item: EnrichedSkuItem;
        bUnits: number;
        bRev: number;
        bCogs: number;
        aUnits: number;
        aRev: number;
        aCogs: number;
      }
    >();

    for (let i = 0; i < sales.length; i++) {
      const s = sales[i];
      const d = s.date;
      if (!d || d < baselineStartDate || d > activeEndDate) continue;
      if (strategy.shift !== 'all' && getSaleShift(s) !== strategy.shift) continue;

      const resolved = resolveItem(s.sku);
      if (!resolved) continue;
      const canonKey = normalizeSkuKey(resolved.sku);
      if (!matchingSkuKeys.has(canonKey)) continue;

      const isAfter = d >= activeStartDate;
      if (isAfter && !hasActiveSpan) continue;

      const cogs = lineCogs(s, resolved);
      const invKey = s.invoiceNo || `__row_${i}`;

      if (isAfter) {
        afterUnits += s.qty;
        afterRevenue += s.revenue;
        afterCogs += cogs;
        afterInvSet.add(invKey);
      } else {
        beforeUnits += s.qty;
        beforeRevenue += s.revenue;
        beforeCogs += cogs;
        beforeInvSet.add(invKey);
      }

      let dayAcc = dayMap.get(d);
      if (!dayAcc) {
        dayAcc = { phase: isAfter ? 'after' : 'before', units: 0, revenue: 0, cogs: 0 };
        dayMap.set(d, dayAcc);
      }
      dayAcc.units += s.qty;
      dayAcc.revenue += s.revenue;
      dayAcc.cogs += cogs;

      let pAcc = prodMap.get(canonKey);
      if (!pAcc) {
        pAcc = {
          item: resolved,
          bUnits: 0,
          bRev: 0,
          bCogs: 0,
          aUnits: 0,
          aRev: 0,
          aCogs: 0,
        };
        prodMap.set(canonKey, pAcc);
      }
      if (isAfter) {
        pAcc.aUnits += s.qty;
        pAcc.aRev += s.revenue;
        pAcc.aCogs += cogs;
      } else {
        pAcc.bUnits += s.qty;
        pAcc.bRev += s.revenue;
        pAcc.bCogs += cogs;
      }
    }

    // Build contiguous daily series across baseline + active days (cap chart span if > 120d)
    const chartStartMs = Math.max(baselineStartMs, startMs - Math.min(baselineDays, 60) * DAY_MS);
    const chartEndMs = hasActiveSpan
      ? Math.min(activeEndMs, startMs + 90 * DAY_MS)
      : baselineEndMs;
    const dailySeries: StrategyDailyPoint[] = [];
    for (let ms = chartStartMs; ms <= chartEndMs; ms += DAY_MS) {
      const iso = formatUtcIso(ms);
      const acc = dayMap.get(iso);
      const units = acc ? Number(acc.units.toFixed(2)) : 0;
      const revenue = acc ? Number(acc.revenue.toFixed(2)) : 0;
      const profit = acc ? Number((acc.revenue - acc.cogs).toFixed(2)) : 0;
      const avgPrice = units > 0 ? Number((revenue / units).toFixed(2)) : 0;
      dailySeries.push({
        date: iso,
        label: formatShortDayIso(iso),
        phase: ms >= startMs ? 'after' : 'before',
        units,
        revenue,
        profit,
        avgPrice,
      });
    }

    const beforeProfit = beforeRevenue - beforeCogs;
    const afterProfit = afterRevenue - afterCogs;

    const beforeAvgPrice = beforeUnits > 0 ? beforeRevenue / beforeUnits : 0;
    const afterAvgPrice = afterUnits > 0 ? afterRevenue / afterUnits : 0;

    const beforeUnitsPerDay = beforeUnits / baselineDays;
    const beforeRevenuePerDay = beforeRevenue / baselineDays;
    const beforeProfitPerDay = beforeProfit / baselineDays;
    const beforeMarginPct = beforeRevenue > 0 ? (beforeProfit / beforeRevenue) * 100 : 0;

    const denomAfter = activeDaysElapsed > 0 ? activeDaysElapsed : 1;
    const afterUnitsPerDay = activeDaysElapsed > 0 ? afterUnits / denomAfter : 0;
    const afterRevenuePerDay = activeDaysElapsed > 0 ? afterRevenue / denomAfter : 0;
    const afterProfitPerDay = activeDaysElapsed > 0 ? afterProfit / denomAfter : 0;
    const afterMarginPct = afterRevenue > 0 ? (afterProfit / afterRevenue) * 100 : 0;

    const priceDelta = afterAvgPrice - beforeAvgPrice;
    const priceDeltaPct =
      beforeAvgPrice > 0 && afterAvgPrice > 0 ? pctChange(beforeAvgPrice, afterAvgPrice) : null;
    const unitsPerDayDeltaPct =
      activeDaysElapsed > 0 ? pctChange(beforeUnitsPerDay, afterUnitsPerDay) : null;
    const revenuePerDayDeltaPct =
      activeDaysElapsed > 0 ? pctChange(beforeRevenuePerDay, afterRevenuePerDay) : null;
    const profitPerDayDelta = activeDaysElapsed > 0 ? afterProfitPerDay - beforeProfitPerDay : 0;
    const profitPerDayDeltaPct =
      activeDaysElapsed > 0 ? pctChange(beforeProfitPerDay, afterProfitPerDay) : null;
    const marginDeltaPts =
      activeDaysElapsed > 0 && afterRevenue > 0 && beforeRevenue > 0
        ? Number((afterMarginPct - beforeMarginPct).toFixed(1))
        : 0;
    const projected30DayProfitImpact = Number((profitPerDayDelta * 30).toFixed(2));

    let verdict: PriceStrategyVerdict = 'pending';
    if (activeDaysElapsed > 0 && (afterUnits > 0 || beforeUnits > 0)) {
      if (
        (profitPerDayDeltaPct !== null && profitPerDayDeltaPct >= 3 && profitPerDayDelta > 0) ||
        (beforeProfitPerDay <= 0 && afterProfitPerDay > 0)
      ) {
        verdict = 'winning';
      } else if (
        (profitPerDayDeltaPct !== null && profitPerDayDeltaPct <= -3 && profitPerDayDelta < 0) ||
        (beforeProfitPerDay > 0 && afterProfitPerDay <= 0)
      ) {
        verdict = 'underperforming';
      } else {
        verdict = 'neutral';
      }
    }

    const affectedProducts: StrategyProductImpact[] = Array.from(prodMap.values())
      .map((p) => {
        const bAvg = p.bUnits > 0 ? p.bRev / p.bUnits : 0;
        const aAvg = p.aUnits > 0 ? p.aRev / p.aUnits : 0;
        const bU = p.bUnits / baselineDays;
        const aU = activeDaysElapsed > 0 ? p.aUnits / denomAfter : 0;
        const bProf = (p.bRev - p.bCogs) / baselineDays;
        const aProf = activeDaysElapsed > 0 ? (p.aRev - p.aCogs) / denomAfter : 0;
        const bMargin = p.bRev > 0 ? ((p.bRev - p.bCogs) / p.bRev) * 100 : 0;
        const aMargin = p.aRev > 0 ? ((p.aRev - p.aCogs) / p.aRev) * 100 : 0;

        return {
          sku: p.item.sku,
          name: p.item.name,
          category: p.item.category || 'Uncategorized',
          liquorType: p.item.liquorType || '',
          vendor: p.item.vendor || 'Unassigned',
          onHand: p.item.onHand,
          beforeAvgPrice: Number(bAvg.toFixed(2)),
          afterAvgPrice: Number(aAvg.toFixed(2)),
          priceDeltaPct: bAvg > 0 && aAvg > 0 ? pctChange(bAvg, aAvg) : null,
          beforeUnitsPerDay: Number(bU.toFixed(2)),
          afterUnitsPerDay: Number(aU.toFixed(2)),
          unitsDeltaPct: activeDaysElapsed > 0 ? pctChange(bU, aU) : null,
          beforeProfitPerDay: Number(bProf.toFixed(2)),
          afterProfitPerDay: Number(aProf.toFixed(2)),
          profitPerDayDelta: Number((aProf - bProf).toFixed(2)),
          beforeMarginPct: Number(bMargin.toFixed(1)),
          afterMarginPct: Number(aMargin.toFixed(1)),
          marginDeltaPts:
            p.bRev > 0 && p.aRev > 0 ? Number((aMargin - bMargin).toFixed(1)) : 0,
        };
      })
      .sort((a, b) => Math.abs(b.profitPerDayDelta) - Math.abs(a.profitPerDayDelta));

    return {
      strategy,
      scopeDisplay: formatStrategyScopeDisplay(strategy),
      verdict,
      baselineStartDate,
      baselineEndDate,
      baselineDaysUsed: baselineDays,
      activeStartDate,
      activeEndDate,
      activeDaysElapsed,
      matchedSkuCount: matchingSkuKeys.size,

      beforeUnits: Number(beforeUnits.toFixed(2)),
      beforeRevenue: Number(beforeRevenue.toFixed(2)),
      beforeCogs: Number(beforeCogs.toFixed(2)),
      beforeProfit: Number(beforeProfit.toFixed(2)),
      beforeInvoices: beforeInvSet.size,
      beforeAvgPrice: Number(beforeAvgPrice.toFixed(2)),
      beforeUnitsPerDay: Number(beforeUnitsPerDay.toFixed(2)),
      beforeRevenuePerDay: Number(beforeRevenuePerDay.toFixed(2)),
      beforeProfitPerDay: Number(beforeProfitPerDay.toFixed(2)),
      beforeMarginPct: Number(beforeMarginPct.toFixed(1)),

      afterUnits: Number(afterUnits.toFixed(2)),
      afterRevenue: Number(afterRevenue.toFixed(2)),
      afterCogs: Number(afterCogs.toFixed(2)),
      afterProfit: Number(afterProfit.toFixed(2)),
      afterInvoices: afterInvSet.size,
      afterAvgPrice: Number(afterAvgPrice.toFixed(2)),
      afterUnitsPerDay: Number(afterUnitsPerDay.toFixed(2)),
      afterRevenuePerDay: Number(afterRevenuePerDay.toFixed(2)),
      afterProfitPerDay: Number(afterProfitPerDay.toFixed(2)),
      afterMarginPct: Number(afterMarginPct.toFixed(1)),

      priceDelta: Number(priceDelta.toFixed(2)),
      priceDeltaPct,
      unitsPerDayDeltaPct,
      revenuePerDayDeltaPct,
      profitPerDayDelta: Number(profitPerDayDelta.toFixed(2)),
      profitPerDayDeltaPct,
      marginDeltaPts,
      projected30DayProfitImpact,

      dailySeries,
      affectedProducts,
    };
  });

  // Sort active first, then newest startDate first
  const statusRank: Record<string, number> = { active: 0, completed: 1, reverted: 2 };
  evaluated.sort(
    (a, b) =>
      (statusRank[a.strategy.status] ?? 3) - (statusRank[b.strategy.status] ?? 3) ||
      b.strategy.startDate.localeCompare(a.strategy.startDate)
  );

  return { evaluated, latestSaleDate };
}

const DETECT_WINDOW_CFG: Record<
  PriceDetectWindow,
  { halfDays: number; priorLabel: string; recentLabel: string }
> = {
  '30d': { halfDays: 15, priorLabel: 'Prior 15d', recentLabel: 'Last 15d' },
  '60d': { halfDays: 30, priorLabel: 'Prior 30d', recentLabel: 'Last 30d' },
  '90d': { halfDays: 45, priorLabel: 'Prior 45d', recentLabel: 'Last 45d' },
  '180d': { halfDays: 90, priorLabel: 'Prior 90d', recentLabel: 'Last 90d' },
};

/**
 * Automatically detect products whose realized average selling price shifted between
 * the prior half-window and recent half-window in invoice.dbf, and evaluate profit impact.
 */
export function detectAutoPriceChanges(params: {
  items: EnrichedSkuItem[];
  sales: SalesRecord[];
  skuLinks: Record<string, string>;
  window: PriceDetectWindow;
  shiftFilter: 'all' | 'day' | 'night';
  minPriceChangePct: number;
}): DetectedPriceChangesSummary {
  const { items, sales, skuLinks, window, shiftFilter, minPriceChangePct } = params;
  const cfg = DETECT_WINDOW_CFG[window];

  let maxMs = -Infinity;
  for (let i = 0; i < sales.length; i++) {
    const ms = parseIsoDayMs(sales[i].date);
    if (ms !== null && ms > maxMs) maxMs = ms;
  }

  if (!Number.isFinite(maxMs)) {
    return {
      window,
      halfDays: cfg.halfDays,
      priorLabel: cfg.priorLabel,
      recentLabel: cfg.recentLabel,
      anchorDate: null,
      recentStartDate: null,
      rows: [],
      priceUpCount: 0,
      priceDownCount: 0,
      profitImprovedCount: 0,
      profitDeclinedCount: 0,
      netMonthlyProfitImpact: 0,
    };
  }

  const recentStartMs = maxMs - (cfg.halfDays - 1) * DAY_MS;
  const priorStartMs = recentStartMs - cfg.halfDays * DAY_MS;
  const recentStartIso = formatUtcIso(recentStartMs);
  const priorStartIso = formatUtcIso(priorStartMs);
  const maxIso = formatUtcIso(maxMs);

  const { resolveItem } = buildSkuResolver(items, skuLinks);

  const acc = new Map<
    string,
    {
      item: EnrichedSkuItem;
      pUnits: number;
      pRev: number;
      pCogs: number;
      rUnits: number;
      rRev: number;
      rCogs: number;
    }
  >();

  for (let i = 0; i < sales.length; i++) {
    const s = sales[i];
    const d = s.date;
    if (!d || d < priorStartIso || d > maxIso) continue;
    if (s.qty <= 0 || s.revenue <= 0) continue;
    if (shiftFilter !== 'all' && getSaleShift(s) !== shiftFilter) continue;

    const item = resolveItem(s.sku);
    if (!item || item.archived) continue;
    const key = normalizeSkuKey(item.sku);

    let entry = acc.get(key);
    if (!entry) {
      entry = {
        item,
        pUnits: 0,
        pRev: 0,
        pCogs: 0,
        rUnits: 0,
        rRev: 0,
        rCogs: 0,
      };
      acc.set(key, entry);
    }

    const cogs = lineCogs(s, item);
    if (d >= recentStartIso) {
      entry.rUnits += s.qty;
      entry.rRev += s.revenue;
      entry.rCogs += cogs;
    } else {
      entry.pUnits += s.qty;
      entry.pRev += s.revenue;
      entry.pCogs += cogs;
    }
  }

  const rows: DetectedPriceChangeRow[] = [];
  let priceUpCount = 0;
  let priceDownCount = 0;
  let profitImprovedCount = 0;
  let profitDeclinedCount = 0;
  let netMonthlyProfitImpact = 0;

  for (const e of acc.values()) {
    // Require meaningful sales in both halves so a single weird line doesn't create noise
    if (e.pUnits < 1 || e.rUnits < 1) continue;

    const priorAvgPrice = e.pRev / e.pUnits;
    const recentAvgPrice = e.rRev / e.rUnits;
    if (priorAvgPrice <= 0 || recentAvgPrice <= 0) continue;

    const priceDelta = recentAvgPrice - priorAvgPrice;
    const priceDeltaPct = ((recentAvgPrice - priorAvgPrice) / priorAvgPrice) * 100;

    if (Math.abs(priceDeltaPct) < minPriceChangePct || Math.abs(priceDelta) < 0.05) {
      continue;
    }

    const priorUnitsPerDay = e.pUnits / cfg.halfDays;
    const recentUnitsPerDay = e.rUnits / cfg.halfDays;
    const priorRevenuePerDay = e.pRev / cfg.halfDays;
    const recentRevenuePerDay = e.rRev / cfg.halfDays;
    const priorProfitPerDay = (e.pRev - e.pCogs) / cfg.halfDays;
    const recentProfitPerDay = (e.rRev - e.rCogs) / cfg.halfDays;
    const profitPerDayDelta = recentProfitPerDay - priorProfitPerDay;
    const profitPerDayDeltaPct = pctChange(priorProfitPerDay, recentProfitPerDay);
    const priorMarginPct = e.pRev > 0 ? ((e.pRev - e.pCogs) / e.pRev) * 100 : 0;
    const recentMarginPct = e.rRev > 0 ? ((e.rRev - e.rCogs) / e.rRev) * 100 : 0;
    const marginDeltaPts = Number((recentMarginPct - priorMarginPct).toFixed(1));
    const projected30DayProfitImpact = Number((profitPerDayDelta * 30).toFixed(2));

    const priceDirection: 'up' | 'down' = priceDelta > 0 ? 'up' : 'down';
    if (priceDirection === 'up') priceUpCount += 1;
    else priceDownCount += 1;

    let profitVerdict: 'profit_up' | 'profit_down' | 'neutral' = 'neutral';
    if (profitPerDayDeltaPct !== null && profitPerDayDeltaPct >= 3 && profitPerDayDelta > 0) {
      profitVerdict = 'profit_up';
      profitImprovedCount += 1;
    } else if (profitPerDayDeltaPct !== null && profitPerDayDeltaPct <= -3 && profitPerDayDelta < 0) {
      profitVerdict = 'profit_down';
      profitDeclinedCount += 1;
    }

    netMonthlyProfitImpact += projected30DayProfitImpact;

    rows.push({
      sku: e.item.sku,
      name: e.item.name,
      category: e.item.category || 'Uncategorized',
      liquorType: e.item.liquorType || 'Unassigned',
      vendor: e.item.vendor || 'Unassigned',
      onHand: e.item.onHand,
      priceDirection,
      profitVerdict,
      priorUnits: Number(e.pUnits.toFixed(2)),
      recentUnits: Number(e.rUnits.toFixed(2)),
      priorAvgPrice: Number(priorAvgPrice.toFixed(2)),
      recentAvgPrice: Number(recentAvgPrice.toFixed(2)),
      priceDelta: Number(priceDelta.toFixed(2)),
      priceDeltaPct: Number(priceDeltaPct.toFixed(1)),
      priorUnitsPerDay: Number(priorUnitsPerDay.toFixed(2)),
      recentUnitsPerDay: Number(recentUnitsPerDay.toFixed(2)),
      unitsDeltaPct: pctChange(priorUnitsPerDay, recentUnitsPerDay),
      priorRevenuePerDay: Number(priorRevenuePerDay.toFixed(2)),
      recentRevenuePerDay: Number(recentRevenuePerDay.toFixed(2)),
      priorProfitPerDay: Number(priorProfitPerDay.toFixed(2)),
      recentProfitPerDay: Number(recentProfitPerDay.toFixed(2)),
      profitPerDayDelta: Number(profitPerDayDelta.toFixed(2)),
      profitPerDayDeltaPct,
      priorMarginPct: Number(priorMarginPct.toFixed(1)),
      recentMarginPct: Number(recentMarginPct.toFixed(1)),
      marginDeltaPts,
      projected30DayProfitImpact,
    });
  }

  rows.sort((a, b) => Math.abs(b.projected30DayProfitImpact) - Math.abs(a.projected30DayProfitImpact));

  return {
    window,
    halfDays: cfg.halfDays,
    priorLabel: cfg.priorLabel,
    recentLabel: cfg.recentLabel,
    anchorDate: maxIso,
    recentStartDate: recentStartIso,
    rows,
    priceUpCount,
    priceDownCount,
    profitImprovedCount,
    profitDeclinedCount,
    netMonthlyProfitImpact: Number(netMonthlyProfitImpact.toFixed(2)),
  };
}
