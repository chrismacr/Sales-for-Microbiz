import type { EnrichedSkuItem, SalesRecord, SalesTrendDirection } from '../types/inventory';

export type SalesTrendWindow = '30d' | '60d' | '90d' | '180d' | '365d';

export interface SalesTrendPoint {
  key: string;
  label: string;
  rangeLabel: string;
  units: number;
  revenue: number;
  invoices: number;
  isRecentHalf: boolean;
}

export interface ItemSalesTrendSummary {
  window: SalesTrendWindow;
  direction: SalesTrendDirection;
  changePct: number | null;
  recentUnits: number;
  priorUnits: number;
  recentRevenue: number;
  priorRevenue: number;
  totalUnits: number;
  totalRevenue: number;
  halfDays: number;
  recentLabel: string;
  priorLabel: string;
  bucketUnit: 'day' | 'week' | 'month';
  avgUnitsPerBucket: number;
  peakPoint: SalesTrendPoint | null;
  anchorDate: string | null;
  points: SalesTrendPoint[];
}

export interface BulkSkuTrend {
  direction: SalesTrendDirection;
  changePct: number | null;
  recentUnits: number;
  priorUnits: number;
  windowDays: number;
}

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

function formatShortDay(ms: number): string {
  const dt = new Date(ms);
  return `${SHORT_MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

function formatShortMonth(year: number, monthIndex: number): string {
  const yr = String(year).slice(-2);
  return `${SHORT_MONTHS[monthIndex]} '${yr}`;
}

const DAY_MS = 86_400_000;

/**
 * Classify directional trend comparing a recent half-window against the immediately preceding half-window.
 * Uses unit velocity primarily, falling back to revenue if unit counts are zero.
 * Threshold: >= +10% (and >= 0.5 unit delta) -> 'up', <= -10% (and >= 0.5 unit delta) -> 'down', else 'flat'.
 */
export function classifySalesTrend(
  recentUnits: number,
  priorUnits: number,
  recentRevenue = 0,
  priorRevenue = 0
): { direction: SalesTrendDirection; changePct: number | null } {
  const rU = Math.max(0, recentUnits);
  const pU = Math.max(0, priorUnits);
  const rR = Math.max(0, recentRevenue);
  const pR = Math.max(0, priorRevenue);

  const useUnits = rU > 0 || pU > 0;
  const recent = useUnits ? rU : rR;
  const prior = useUnits ? pU : pR;

  if (recent <= 0 && prior <= 0) {
    return { direction: 'none', changePct: null };
  }
  if (prior <= 0 && recent > 0) {
    return { direction: 'up', changePct: 100 };
  }
  if (recent <= 0 && prior > 0) {
    return { direction: 'down', changePct: -100 };
  }

  const rawPct = ((recent - prior) / prior) * 100;
  const roundedPct = Number(rawPct.toFixed(1));
  const absDelta = Math.abs(recent - prior);
  const minMeaningfulDelta = useUnits ? 0.5 : 1;

  if (rawPct >= 10 && absDelta >= minMeaningfulDelta) {
    return { direction: 'up', changePct: roundedPct };
  }
  if (rawPct <= -10 && absDelta >= minMeaningfulDelta) {
    return { direction: 'down', changePct: roundedPct };
  }
  return { direction: 'flat', changePct: roundedPct };
}

/**
 * Single linear pass over all sales records to compute a consistent 30d-vs-prior-30d
 * (or adaptive half-span if history < 60d) sales trend for every canonical SKU.
 */
export function computeBulkSalesTrends(
  sales: SalesRecord[],
  resolveSkuKey: (rawSku: string) => string
): { trendsBySku: Map<string, BulkSkuTrend>; windowDays: number } {
  const trendsBySku = new Map<string, BulkSkuTrend>();
  if (sales.length === 0) return { trendsBySku, windowDays: 30 };

  let minMs = Infinity;
  let maxMs = -Infinity;
  for (let i = 0; i < sales.length; i++) {
    const ms = parseIsoDayMs(sales[i].date);
    if (ms === null) continue;
    if (ms < minMs) minMs = ms;
    if (ms > maxMs) maxMs = ms;
  }

  if (!Number.isFinite(maxMs)) return { trendsBySku, windowDays: 30 };

  const totalSpanDays = Math.max(1, Math.round((maxMs - minMs) / DAY_MS) + 1);
  const halfDays =
    totalSpanDays >= 60 ? 30 : Math.max(7, Math.min(30, Math.floor(totalSpanDays / 2)));

  // Recent half: [recentStartMs, maxMs] inclusive (halfDays days)
  // Prior half:  [priorStartMs, recentStartMs - DAY_MS] inclusive (halfDays days)
  const recentStartMs = maxMs - (halfDays - 1) * DAY_MS;
  const priorStartMs = recentStartMs - halfDays * DAY_MS;

  const recentStartIso = formatUtcIso(recentStartMs);
  const priorStartIso = formatUtcIso(priorStartMs);
  const maxIso = formatUtcIso(maxMs);

  const acc = new Map<
    string,
    { recentUnits: number; priorUnits: number; recentRev: number; priorRev: number }
  >();

  for (let i = 0; i < sales.length; i++) {
    const s = sales[i];
    const d = s.date;
    if (!d || d < priorStartIso || d > maxIso) continue;
    const key = resolveSkuKey(s.sku);
    if (!key) continue;

    let entry = acc.get(key);
    if (!entry) {
      entry = { recentUnits: 0, priorUnits: 0, recentRev: 0, priorRev: 0 };
      acc.set(key, entry);
    }

    if (d >= recentStartIso) {
      entry.recentUnits += s.qty;
      entry.recentRev += s.revenue;
    } else {
      entry.priorUnits += s.qty;
      entry.priorRev += s.revenue;
    }
  }

  for (const [key, entry] of acc.entries()) {
    const { direction, changePct } = classifySalesTrend(
      entry.recentUnits,
      entry.priorUnits,
      entry.recentRev,
      entry.priorRev
    );
    trendsBySku.set(key, {
      direction,
      changePct,
      recentUnits: Number(entry.recentUnits.toFixed(2)),
      priorUnits: Number(entry.priorUnits.toFixed(2)),
      windowDays: halfDays,
    });
  }

  return { trendsBySku, windowDays: halfDays };
}

/**
 * Build a detailed time-series & directional trend breakdown for a single product
 * (matching primary SKU, alternate SKUs, and linked old SKUs).
 */
export function buildItemSalesTrend(params: {
  item: EnrichedSkuItem;
  sales: SalesRecord[];
  window: SalesTrendWindow;
}): ItemSalesTrendSummary {
  const { item, sales, window } = params;

  const matchSet = new Set<string>();
  const norm = (s: string) => s.trim().toUpperCase();
  matchSet.add(norm(item.sku));
  for (const ref of item.linkedItems ?? []) {
    if (ref.sku) matchSet.add(norm(ref.sku));
  }
  for (const alt of item.alternateSkus ?? []) {
    if (alt) matchSet.add(norm(alt));
  }

  // Anchor to the latest dated invoice across the store so stale syncs still plot accurately
  let maxMs = -Infinity;
  const itemSales: Array<{ ms: number; qty: number; revenue: number; invoiceNo: string }> = [];

  for (let i = 0; i < sales.length; i++) {
    const s = sales[i];
    const ms = parseIsoDayMs(s.date);
    if (ms === null) continue;
    if (ms > maxMs) maxMs = ms;
    if (matchSet.has(norm(s.sku))) {
      itemSales.push({
        ms,
        qty: s.qty,
        revenue: s.revenue,
        invoiceNo: s.invoiceNo || `row_${i}`,
      });
    }
  }

  const windowConfig: Record<
    SalesTrendWindow,
    {
      totalDays: number;
      halfDays: number;
      bucketUnit: 'day' | 'week' | 'month';
      recentLabel: string;
      priorLabel: string;
    }
  > = {
    '30d': {
      totalDays: 30,
      halfDays: 15,
      bucketUnit: 'day',
      recentLabel: 'Last 15d',
      priorLabel: 'Prior 15d',
    },
    '60d': {
      totalDays: 60,
      halfDays: 30,
      bucketUnit: 'week',
      recentLabel: 'Last 30d',
      priorLabel: 'Prior 30d',
    },
    '90d': {
      totalDays: 90,
      halfDays: 45,
      bucketUnit: 'week',
      recentLabel: 'Last 45d',
      priorLabel: 'Prior 45d',
    },
    '180d': {
      totalDays: 180,
      halfDays: 90,
      bucketUnit: 'month',
      recentLabel: 'Last 3m',
      priorLabel: 'Prior 3m',
    },
    '365d': {
      totalDays: 365,
      halfDays: 182,
      bucketUnit: 'month',
      recentLabel: 'Last 6m',
      priorLabel: 'Prior 6m',
    },
  };

  const cfg = windowConfig[window];

  if (!Number.isFinite(maxMs)) {
    return {
      window,
      direction: 'none',
      changePct: null,
      recentUnits: 0,
      priorUnits: 0,
      recentRevenue: 0,
      priorRevenue: 0,
      totalUnits: 0,
      totalRevenue: 0,
      halfDays: cfg.halfDays,
      recentLabel: cfg.recentLabel,
      priorLabel: cfg.priorLabel,
      bucketUnit: cfg.bucketUnit,
      avgUnitsPerBucket: 0,
      peakPoint: null,
      anchorDate: null,
      points: [],
    };
  }

  const recentStartMs = maxMs - (cfg.halfDays - 1) * DAY_MS;
  const windowStartMs = maxMs - (cfg.totalDays - 1) * DAY_MS;

  // Build ordered empty buckets across the selected window so zero-sale periods show truthfully
  interface BucketAcc {
    key: string;
    label: string;
    rangeLabel: string;
    startMs: number;
    endMs: number;
    units: number;
    revenue: number;
    invoiceSet: Set<string>;
    isRecentHalf: boolean;
  }

  const buckets: BucketAcc[] = [];

  if (cfg.bucketUnit === 'day') {
    // 10 clean 3-day buckets across 30 days (or 15 2-day buckets — 10 x 3-day reads super cleanly in a 460px drawer)
    const stepDays = 3;
    for (let offset = 0; offset < cfg.totalDays; offset += stepDays) {
      const bStart = windowStartMs + offset * DAY_MS;
      const bEnd = Math.min(maxMs, bStart + (stepDays - 1) * DAY_MS);
      buckets.push({
        key: formatUtcIso(bStart),
        label: formatShortDay(bStart),
        rangeLabel: `${formatShortDay(bStart)} – ${formatShortDay(bEnd)}`,
        startMs: bStart,
        endMs: bEnd,
        units: 0,
        revenue: 0,
        invoiceSet: new Set(),
        isRecentHalf: bEnd >= recentStartMs,
      });
    }
  } else if (cfg.bucketUnit === 'week') {
    const numWeeks = window === '60d' ? 8 : 12;
    const spanDays = numWeeks * 7;
    const startMs = maxMs - (spanDays - 1) * DAY_MS;
    for (let w = 0; w < numWeeks; w++) {
      const bStart = startMs + w * 7 * DAY_MS;
      const bEnd = Math.min(maxMs, bStart + 6 * DAY_MS);
      buckets.push({
        key: formatUtcIso(bStart),
        label: formatShortDay(bStart),
        rangeLabel: `${formatShortDay(bStart)} – ${formatShortDay(bEnd)}`,
        startMs: bStart,
        endMs: bEnd,
        units: 0,
        revenue: 0,
        invoiceSet: new Set(),
        isRecentHalf: bEnd >= recentStartMs,
      });
    }
  } else {
    // Monthly buckets (6 or 12 months ending in maxMs's month)
    const numMonths = window === '180d' ? 6 : 12;
    const anchorDt = new Date(maxMs);
    const endYear = anchorDt.getUTCFullYear();
    const endMonth = anchorDt.getUTCMonth();

    for (let i = numMonths - 1; i >= 0; i--) {
      const dt = new Date(Date.UTC(endYear, endMonth - i, 1));
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth();
      const bStart = Date.UTC(y, m, 1);
      const bEnd = Math.min(maxMs, Date.UTC(y, m + 1, 0));
      buckets.push({
        key: `${y}-${String(m + 1).padStart(2, '0')}`,
        label: formatShortMonth(y, m),
        rangeLabel: `${SHORT_MONTHS[m]} ${y}`,
        startMs: bStart,
        endMs: bEnd,
        units: 0,
        revenue: 0,
        invoiceSet: new Set(),
        isRecentHalf: i < Math.floor(numMonths / 2),
      });
    }
  }

  let recentUnits = 0;
  let priorUnits = 0;
  let recentRevenue = 0;
  let priorRevenue = 0;
  let totalUnits = 0;
  let totalRevenue = 0;

  const firstBucketStart = buckets.length > 0 ? buckets[0].startMs : windowStartMs;
  const priorCompareStartMs = recentStartMs - cfg.halfDays * DAY_MS;

  for (let i = 0; i < itemSales.length; i++) {
    const s = itemSales[i];
    if (s.ms > maxMs) continue;

    // Exact half-window comparison for trend classification
    if (s.ms >= recentStartMs) {
      recentUnits += s.qty;
      recentRevenue += s.revenue;
    } else if (s.ms >= priorCompareStartMs) {
      priorUnits += s.qty;
      priorRevenue += s.revenue;
    }

    if (s.ms < firstBucketStart) continue;

    // Place into matching chart bucket
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      if (s.ms >= bucket.startMs && s.ms <= bucket.endMs) {
        bucket.units += s.qty;
        bucket.revenue += s.revenue;
        bucket.invoiceSet.add(s.invoiceNo);
        totalUnits += s.qty;
        totalRevenue += s.revenue;
        break;
      }
    }
  }

  const points: SalesTrendPoint[] = buckets.map((b) => ({
    key: b.key,
    label: b.label,
    rangeLabel: b.rangeLabel,
    units: Number(b.units.toFixed(2)),
    revenue: Number(b.revenue.toFixed(2)),
    invoices: b.invoiceSet.size,
    isRecentHalf: b.isRecentHalf,
  }));

  let peakPoint: SalesTrendPoint | null = null;
  for (const pt of points) {
    if (pt.units > 0 && (!peakPoint || pt.units > peakPoint.units)) {
      peakPoint = pt;
    }
  }

  const { direction, changePct } = classifySalesTrend(
    recentUnits,
    priorUnits,
    recentRevenue,
    priorRevenue
  );

  return {
    window,
    direction,
    changePct,
    recentUnits: Number(recentUnits.toFixed(2)),
    priorUnits: Number(priorUnits.toFixed(2)),
    recentRevenue: Number(recentRevenue.toFixed(2)),
    priorRevenue: Number(priorRevenue.toFixed(2)),
    totalUnits: Number(totalUnits.toFixed(2)),
    totalRevenue: Number(totalRevenue.toFixed(2)),
    halfDays: cfg.halfDays,
    recentLabel: cfg.recentLabel,
    priorLabel: cfg.priorLabel,
    bucketUnit: cfg.bucketUnit,
    avgUnitsPerBucket: points.length > 0 ? Number((totalUnits / points.length).toFixed(2)) : 0,
    peakPoint,
    anchorDate: formatUtcIso(maxMs),
    points,
  };
}

export type TrendingReportWindow = '14d' | '30d' | '60d' | '90d' | '180d' | '365d';

export interface TrendingSkuRow {
  item: EnrichedSkuItem;
  direction: SalesTrendDirection;
  changePct: number | null;
  recentUnits: number;
  priorUnits: number;
  deltaUnits: number;
  recentRevenue: number;
  priorRevenue: number;
  deltaRevenue: number;
  recentProfit: number;
  priorProfit: number;
}

export interface TrendingReportSummary {
  window: TrendingReportWindow;
  halfDays: number;
  recentLabel: string;
  priorLabel: string;
  periodDescription: string;
  anchorDate: string | null;
  recentStartDate: string | null;
  priorStartDate: string | null;
  rows: TrendingSkuRow[];
  upCount: number;
  downCount: number;
  flatCount: number;
  noSalesCount: number;
  upDeltaRevenue: number;
  downDeltaRevenue: number;
  flatRecentRevenue: number;
  netDeltaRevenue: number;
  netDeltaUnits: number;
}

const TRENDING_WINDOW_CFG: Record<
  TrendingReportWindow,
  { halfDays: number; recentLabel: string; priorLabel: string; periodDescription: string }
> = {
  '14d': {
    halfDays: 7,
    recentLabel: 'Last 7d',
    priorLabel: 'Prior 7d',
    periodDescription: 'Last 7d vs Prior 7d',
  },
  '30d': {
    halfDays: 15,
    recentLabel: 'Last 15d',
    priorLabel: 'Prior 15d',
    periodDescription: 'Last 15d vs Prior 15d',
  },
  '60d': {
    halfDays: 30,
    recentLabel: 'Last 30d',
    priorLabel: 'Prior 30d',
    periodDescription: 'Last 30d vs Prior 30d',
  },
  '90d': {
    halfDays: 45,
    recentLabel: 'Last 45d',
    priorLabel: 'Prior 45d',
    periodDescription: 'Last 45d vs Prior 45d',
  },
  '180d': {
    halfDays: 90,
    recentLabel: 'Last 90d',
    priorLabel: 'Prior 90d',
    periodDescription: 'Last 90d vs Prior 90d',
  },
  '365d': {
    halfDays: 182,
    recentLabel: 'Last 6m',
    priorLabel: 'Prior 6m',
    periodDescription: 'Last 6m vs Prior 6m',
  },
};

/**
 * Build a full storewide Trending Sales breakdown across all enriched products
 * for a selectable comparison window (recent half vs immediately preceding half).
 */
export function buildTrendingReport(params: {
  items: EnrichedSkuItem[];
  sales: SalesRecord[];
  window: TrendingReportWindow;
  skuLinks?: Record<string, string>;
  shiftFilter?: 'all' | 'day' | 'night';
  getShift?: (sale: SalesRecord) => 'day' | 'night';
}): TrendingReportSummary {
  const { items, sales, window, skuLinks = {}, shiftFilter = 'all', getShift } = params;
  const cfg = TRENDING_WINDOW_CFG[window];

  let maxMs = -Infinity;
  for (let i = 0; i < sales.length; i++) {
    const ms = parseIsoDayMs(sales[i].date);
    if (ms !== null && ms > maxMs) maxMs = ms;
  }

  if (!Number.isFinite(maxMs)) {
    return {
      window,
      halfDays: cfg.halfDays,
      recentLabel: cfg.recentLabel,
      priorLabel: cfg.priorLabel,
      periodDescription: cfg.periodDescription,
      anchorDate: null,
      recentStartDate: null,
      priorStartDate: null,
      rows: [],
      upCount: 0,
      downCount: 0,
      flatCount: 0,
      noSalesCount: items.length,
      upDeltaRevenue: 0,
      downDeltaRevenue: 0,
      flatRecentRevenue: 0,
      netDeltaRevenue: 0,
      netDeltaUnits: 0,
    };
  }

  const recentStartMs = maxMs - (cfg.halfDays - 1) * DAY_MS;
  const priorStartMs = recentStartMs - cfg.halfDays * DAY_MS;
  const recentStartIso = formatUtcIso(recentStartMs);
  const priorStartIso = formatUtcIso(priorStartMs);
  const maxIso = formatUtcIso(maxMs);

  const norm = (s: string) => s.trim().toUpperCase();

  // Map primary SKU, alternate SKUs, linked old SKUs, and explicit skuLinks -> canonical item key
  const skuToCanonical = new Map<string, string>();
  for (const item of items) {
    const primaryKey = norm(item.sku);
    skuToCanonical.set(primaryKey, primaryKey);
    for (const alt of item.alternateSkus ?? []) {
      if (alt) skuToCanonical.set(norm(alt), primaryKey);
    }
    for (const ref of item.linkedItems ?? []) {
      if (ref.sku) skuToCanonical.set(norm(ref.sku), primaryKey);
    }
  }
  for (const [oldSku, targetSku] of Object.entries(skuLinks)) {
    const resolvedTarget = skuToCanonical.get(norm(targetSku)) ?? norm(targetSku);
    skuToCanonical.set(norm(oldSku), resolvedTarget);
  }

  const acc = new Map<
    string,
    {
      recentUnits: number;
      priorUnits: number;
      recentRev: number;
      priorRev: number;
      recentCogs: number;
      priorCogs: number;
    }
  >();

  for (let i = 0; i < sales.length; i++) {
    const s = sales[i];
    const d = s.date;
    if (!d || d < priorStartIso || d > maxIso) continue;
    if (shiftFilter !== 'all' && getShift && getShift(s) !== shiftFilter) continue;

    const rawKey = norm(s.sku);
    const canonical = skuToCanonical.get(rawKey);
    if (!canonical) continue;

    let entry = acc.get(canonical);
    if (!entry) {
      entry = {
        recentUnits: 0,
        priorUnits: 0,
        recentRev: 0,
        priorRev: 0,
        recentCogs: 0,
        priorCogs: 0,
      };
      acc.set(canonical, entry);
    }

    const lineCogs = s.qty * (s.unitCost > 0 ? s.unitCost : 0);
    if (d >= recentStartIso) {
      entry.recentUnits += s.qty;
      entry.recentRev += s.revenue;
      entry.recentCogs += lineCogs;
    } else {
      entry.priorUnits += s.qty;
      entry.priorRev += s.revenue;
      entry.priorCogs += lineCogs;
    }
  }

  let upCount = 0;
  let downCount = 0;
  let flatCount = 0;
  let noSalesCount = 0;
  let upDeltaRevenue = 0;
  let downDeltaRevenue = 0;
  let flatRecentRevenue = 0;
  let netDeltaRevenue = 0;
  let netDeltaUnits = 0;

  const rows: TrendingSkuRow[] = items.map((item) => {
    const entry = acc.get(norm(item.sku));
    const recentUnits = entry ? Number(entry.recentUnits.toFixed(2)) : 0;
    const priorUnits = entry ? Number(entry.priorUnits.toFixed(2)) : 0;
    const recentRevenue = entry ? Number(entry.recentRev.toFixed(2)) : 0;
    const priorRevenue = entry ? Number(entry.priorRev.toFixed(2)) : 0;
    const recentCogs = entry ? entry.recentCogs : 0;
    const priorCogs = entry ? entry.priorCogs : 0;

    const deltaUnits = Number((recentUnits - priorUnits).toFixed(2));
    const deltaRevenue = Number((recentRevenue - priorRevenue).toFixed(2));
    const { direction, changePct } = classifySalesTrend(
      recentUnits,
      priorUnits,
      recentRevenue,
      priorRevenue
    );

    if (direction === 'up') {
      upCount += 1;
      upDeltaRevenue += deltaRevenue;
    } else if (direction === 'down') {
      downCount += 1;
      downDeltaRevenue += deltaRevenue;
    } else if (direction === 'flat') {
      flatCount += 1;
      flatRecentRevenue += recentRevenue;
    } else {
      noSalesCount += 1;
    }

    netDeltaRevenue += deltaRevenue;
    netDeltaUnits += deltaUnits;

    return {
      item,
      direction,
      changePct,
      recentUnits,
      priorUnits,
      deltaUnits,
      recentRevenue,
      priorRevenue,
      deltaRevenue,
      recentProfit: Number((recentRevenue - recentCogs).toFixed(2)),
      priorProfit: Number((priorRevenue - priorCogs).toFixed(2)),
    };
  });

  return {
    window,
    halfDays: cfg.halfDays,
    recentLabel: cfg.recentLabel,
    priorLabel: cfg.priorLabel,
    periodDescription: cfg.periodDescription,
    anchorDate: maxIso,
    recentStartDate: recentStartIso,
    priorStartDate: priorStartIso,
    rows,
    upCount,
    downCount,
    flatCount,
    noSalesCount,
    upDeltaRevenue: Number(upDeltaRevenue.toFixed(2)),
    downDeltaRevenue: Number(downDeltaRevenue.toFixed(2)),
    flatRecentRevenue: Number(flatRecentRevenue.toFixed(2)),
    netDeltaRevenue: Number(netDeltaRevenue.toFixed(2)),
    netDeltaUnits: Number(netDeltaUnits.toFixed(2)),
  };
}

