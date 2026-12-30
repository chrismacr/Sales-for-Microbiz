import {
  formatItemName,
  getDefaultPrice,
  normalizeSkuKey,
  resolveCanonicalSkuKey,
  resolveVendorName,
  resolveVendorType,
} from './analytics';
import type {
  DealPromotion,
  MovementRecord,
  ProductRecord,
  SalesRecord,
  VendorType,
} from '../types/inventory';

export type DealStatus = 'price_alert' | 'active' | 'sold_through' | 'slow';
export type DealOrigin = 'auto' | 'manual';

export interface DealDailyPoint {
  date: string;
  units: number;
  cumulativeUnits: number;
  revenue: number;
  profit: number;
}

export interface EvaluatedDeal {
  id: string;
  origin: DealOrigin;
  manualPromo?: DealPromotion;
  name: string;
  sku: string;
  canonicalSku: string;
  productName: string;
  category: string;
  liquorType: string;
  vendor: string;
  poNo: string;
  notes: string;
  startDate: string;
  endDate: string; // resolved end date (sell-through date, cost snap-back date, manual end, or latest sale date)
  isOpenEnded: boolean;
  activeDays: number;

  // Cost & Price Math
  regularUnitCost: number;
  dealUnitCost: number;
  costDropPct: number;
  savingsPerUnit: number;
  regularPrice: number; // baseline avg selling price or current regular price
  avgPromoPrice: number; // average realized selling price during deal
  currentProductPrice: number; // current price on product.dbf
  currentProductCost: number; // current cost on product.dbf

  // Buy-In & Sell-Through
  dealQty: number;
  buyInCost: number;
  unitsSold: number;
  remainingDealUnits: number;
  sellThroughPct: number;
  estDaysToClear: number | null;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  paybackPct: number;
  daysToPayback: number | null;

  // Baseline vs Promo Lift
  baselineDays: number;
  baselineUnits: number;
  baselineUnitsPerDay: number;
  promoUnitsPerDay: number;
  velocityLiftPct: number | null;
  baselineProfitPerDay: number;
  promoProfitPerDay: number;
  profitPerDayLiftPct: number | null;
  incrementalProfitPerDay: number;
  baselineMarginPct: number | null;

  // Basket & Category Impact
  dealInvoiceCount: number;
  avgDealBasket: number;
  storeAvgBasket: number;
  basketLiftPct: number | null;
  categoryLiftPct: number | null;

  // Alerts & Status
  needsPriceReset: boolean;
  priceResetReason: string | null;
  status: DealStatus;
  isLastPo: boolean;
  nextHigherCostDate: string | null;
  nextHigherCost: number | null;
  dailySeries: DealDailyPoint[];
}

export interface VendorDealScorecardRow {
  vendor: string;
  dealCount: number;
  activeCount: number;
  soldThroughCount: number;
  totalBuyIn: number;
  totalRevenue: number;
  totalGrossProfit: number;
  avgCostDropPct: number;
  avgSellThroughPct: number;
  avgVelocityLiftPct: number | null;
  avgProfitPerDayLiftPct: number | null;
  avgDaysToPayback: number | null;
}

export interface PromotionsReportBundle {
  deals: EvaluatedDeal[];
  vendorScorecard: VendorDealScorecardRow[];
  summary: {
    totalDeals: number;
    autoDetectedCount: number;
    manualCount: number;
    activeCount: number;
    soldThroughCount: number;
    priceAlertCount: number;
    slowCount: number;
    lastPoCount: number;
    totalBuyIn: number;
    totalRevenue: number;
    totalGrossProfit: number;
    overallPaybackPct: number;
    avgVelocityLiftPct: number | null;
    avgProfitPerDayLiftPct: number | null;
    avgIncrementalProfitPerDay: number;
  };
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const IGNORED_AUTO_SKUS = new Set(['UNASSIGNED', 'UNKNOWN', 'N/A', 'NONE', 'NULL', '-']);

function parseIsoMs(dateStr: string): number {
  if (!ISO_DATE_RE.test(dateStr)) return NaN;
  return Date.parse(`${dateStr}T00:00:00Z`);
}

function addDaysIso(dateStr: string, deltaDays: number): string {
  const ms = parseIsoMs(dateStr);
  if (!Number.isFinite(ms)) return dateStr;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  const a = parseIsoMs(startIso);
  const b = parseIsoMs(endIso);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 1;
  return Math.max(1, Math.floor((b - a) / 86_400_000) + 1);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

interface RawDealSeed {
  id: string;
  origin: DealOrigin;
  manualPromo?: DealPromotion;
  name: string;
  sku: string;
  canonicalSku: string;
  startDate: string;
  explicitEndDate?: string;
  dealQty: number;
  dealUnitCost: number;
  regularUnitCost: number;
  promoPrice?: number;
  vendor: string;
  poNo: string;
  notes: string;
  isLastPo: boolean;
  nextHigherCostDate: string | null;
  nextHigherCost: number | null;
  latestRestockDate: string | null;
  latestRestockCost: number | null;
  latestRestockPoNo: string | null;
}

export function buildPromotionsReport(params: {
  products: ProductRecord[];
  allSales: SalesRecord[];
  allMovements: MovementRecord[];
  manualPromotions: DealPromotion[];
  skuLinks: Record<string, string>;
  vendorNames: Record<string, string>;
  vendorTypes: Record<string, VendorType>;
  minCostDropPct?: number;
  dateFilterStart?: string;
  dateFilterEnd?: string;
}): PromotionsReportBundle {
  const {
    products,
    allSales,
    allMovements,
    manualPromotions,
    skuLinks,
    vendorNames,
    vendorTypes,
    minCostDropPct = 5,
    dateFilterStart = '',
    dateFilterEnd = '',
  } = params;

  const productByCanonical = new Map<string, ProductRecord>();
  for (const p of products) {
    const key = resolveCanonicalSkuKey(p.sku, skuLinks);
    if (key && !productByCanonical.has(key)) {
      productByCanonical.set(key, p);
    }
  }

  // Index all sales by canonical SKU, by invoiceNo (for basket halo), and by liquorType (for category lift)
  const salesBySku = new Map<string, SalesRecord[]>();
  const invoiceTotals = new Map<string, { date: string; total: number }>();
  const liquorSalesByDate = new Map<string, Map<string, number>>();
  let latestSalesDate = '';

  for (const s of allSales) {
    if (!ISO_DATE_RE.test(s.date)) continue;
    if (s.date > latestSalesDate) latestSalesDate = s.date;

    const cKey = resolveCanonicalSkuKey(s.sku, skuLinks);
    if (cKey) {
      let arr = salesBySku.get(cKey);
      if (!arr) {
        arr = [];
        salesBySku.set(cKey, arr);
      }
      arr.push(s);

      const prod = productByCanonical.get(cKey);
      const lt = (prod?.liquorType || prod?.category || '').trim();
      if (lt) {
        let dayMap = liquorSalesByDate.get(lt);
        if (!dayMap) {
          dayMap = new Map<string, number>();
          liquorSalesByDate.set(lt, dayMap);
        }
        dayMap.set(s.date, (dayMap.get(s.date) ?? 0) + (Number(s.revenue) || 0));
      }
    }

    const invKey = (s.invoiceNo || '').trim();
    if (invKey) {
      const prev = invoiceTotals.get(invKey);
      if (prev) {
        prev.total += Number(s.revenue) || 0;
      } else {
        invoiceTotals.set(invKey, { date: s.date, total: Number(s.revenue) || 0 });
      }
    }
  }

  for (const arr of salesBySku.values()) {
    arr.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  // Build daily store-wide invoice total sums for fast storeAvgBasket lookups
  const storeBasketByDate = new Map<string, { sum: number; count: number }>();
  for (const inv of invoiceTotals.values()) {
    if (inv.total <= 0) continue;
    const prev = storeBasketByDate.get(inv.date);
    if (prev) {
      prev.sum += inv.total;
      prev.count += 1;
    } else {
      storeBasketByDate.set(inv.date, { sum: inv.total, count: 1 });
    }
  }

  // Group positive supplier receipts from po_hi.dbf by canonical SKU
  interface SupplierReceipt {
    date: string;
    qty: number;
    unitCost: number;
    vendor: string;
    poNo: string;
    note: string;
    sku: string;
  }

  const receiptsBySku = new Map<string, SupplierReceipt[]>();
  let latestMovementDate = '';

  for (const m of allMovements) {
    if (!ISO_DATE_RE.test(m.date)) continue;
    if (m.date > latestMovementDate) latestMovementDate = m.date;
    if (m.qty <= 0) continue;

    const unitCost =
      m.unitCost > 0
        ? m.unitCost
        : m.extCost > 0 && m.qty > 0
          ? m.extCost / m.qty
          : 0;
    if (unitCost <= 0) continue;

    const vType = resolveVendorType(m.vendorId, m.source, vendorTypes);
    if (vType !== 'supplier') continue;

    const cKey = resolveCanonicalSkuKey(m.sku, skuLinks);
    if (!cKey) continue;

    const vendor = resolveVendorName(m.vendorId, m.source, vendorNames) || m.source || 'Supplier';
    let list = receiptsBySku.get(cKey);
    if (!list) {
      list = [];
      receiptsBySku.set(cKey, list);
    }
    list.push({
      date: m.date,
      qty: m.qty,
      unitCost,
      vendor,
      poNo: (m.poNo || '').trim(),
      note: (m.note || '').trim(),
      sku: m.sku,
    });
  }

  for (const list of receiptsBySku.values()) {
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  const referenceToday =
    latestSalesDate || latestMovementDate || new Date().toISOString().slice(0, 10);

  const seeds: RawDealSeed[] = [];
  const usedSeedIds = new Set<string>();
  const makeUniqueSeedId = (candidate: string): string => {
    let next = candidate;
    let suffix = 2;
    while (usedSeedIds.has(next)) {
      next = `${candidate}#${suffix}`;
      suffix += 1;
    }
    usedSeedIds.add(next);
    return next;
  };

  // 1. Add user-logged manual promotions first
  const manualCoverageBySku = new Map<string, { startMs: number; endMs: number; poNo: string }[]>();
  for (const promo of manualPromotions) {
    const cKey = resolveCanonicalSkuKey(promo.sku, skuLinks);
    if (!cKey) continue;
    const prod = productByCanonical.get(cKey);
    const receipts = receiptsBySku.get(cKey) ?? [];

    // Find next higher-cost receipt after startDate and check the most recent PO receipt
    const regularRef =
      promo.regularUnitCost > 0
        ? promo.regularUnitCost
        : Math.max(prod?.unitCost ?? 0, promo.dealUnitCost);
    const dealRef = promo.dealUnitCost > 0 ? promo.dealUnitCost : prod?.unitCost ?? 0;
    const saneCeiling = regularRef > 0 ? regularRef * 1.5 : Infinity;
    const laterReceipts = receipts.filter(
      (r) => r.date > promo.startDate && r.unitCost <= saneCeiling
    );
    const nextHigher = laterReceipts.find(
      (r) => dealRef > 0 && r.unitCost >= dealRef * 1.03
    );
    const latestAfter = laterReceipts.length > 0 ? laterReceipts[laterReceipts.length - 1] : null;
    const lastSkuReceipt = receipts.length > 0 ? receipts[receipts.length - 1] : null;
    const promoPoClean = (promo.poNo || '').trim();
    const isLastPo =
      lastSkuReceipt === null
        ? true
        : (promoPoClean !== '' && promoPoClean === lastSkuReceipt.poNo) ||
          promo.startDate >= lastSkuReceipt.date;

    const startMs = parseIsoMs(promo.startDate);
    const endMs = promo.endDate ? parseIsoMs(promo.endDate) : startMs + 30 * 86_400_000;
    const cov = manualCoverageBySku.get(cKey) ?? [];
    cov.push({ startMs, endMs, poNo: promoPoClean });
    manualCoverageBySku.set(cKey, cov);

    seeds.push({
      id: makeUniqueSeedId(promo.id),
      origin: 'manual',
      manualPromo: promo,
      name: promo.name,
      sku: prod?.sku ?? promo.sku,
      canonicalSku: cKey,
      startDate: promo.startDate,
      explicitEndDate: promo.endDate,
      dealQty: promo.dealQty,
      dealUnitCost: dealRef,
      regularUnitCost: regularRef,
      promoPrice: promo.promoPrice,
      vendor:
        promo.vendor ||
        (prod ? resolveVendorName(prod.vendorId, prod.vendor, vendorNames) : '') ||
        'Vendor',
      poNo: promo.poNo || '',
      notes: promo.notes || '',
      isLastPo,
      nextHigherCostDate: nextHigher?.date ?? null,
      nextHigherCost: nextHigher?.unitCost ?? null,
      latestRestockDate: latestAfter?.date ?? null,
      latestRestockCost: latestAfter?.unitCost ?? null,
      latestRestockPoNo: latestAfter?.poNo || null,
    });
  }

  // 2. Auto-detect vendor cost-drop deals from po_hi.dbf receipts
  const dropRatioThreshold = Math.max(1, minCostDropPct) / 100;

  for (const [cKey, receipts] of receiptsBySku.entries()) {
    if (IGNORED_AUTO_SKUS.has(cKey)) continue;
    // Require at least 2 supplier PO receipts so we can prove cost actually dropped vs prior POs
    if (receipts.length < 2) continue;

    const prod = productByCanonical.get(cKey);

    // Merge consecutive deal receipts for the same SKU within 7 days at ~same cost (within 2%)
    interface MergedDealBatch {
      startDate: string;
      lastDate: string;
      qty: number;
      weightedCostSum: number;
      regularCost: number;
      vendor: string;
      poNos: string[];
      sku: string;
      endIdx: number;
    }

    const batches: MergedDealBatch[] = [];

    for (let i = 1; i < receipts.length; i++) {
      const r = receipts[i];

      // Establish baseline regular cost strictly from prior supplier PO receipts (up to last 6)
      // so normal historical price inflation or product.dbf average-cost differences never invent fake deals.
      const priorCosts = receipts.slice(Math.max(0, i - 6), i).map((x) => x.unitCost);
      if (priorCosts.length === 0) continue;

      const sortedPrior = [...priorCosts].sort((a, b) => a - b);
      const p75 = sortedPrior[Math.min(sortedPrior.length - 1, Math.floor(sortedPrior.length * 0.75))];
      const regularCost = Math.max(median(priorCosts), p75);

      if (regularCost <= 0) continue;
      const dropRatio = (regularCost - r.unitCost) / regularCost;
      // Ignore drops below threshold or extreme >65% drops (typically case-cost vs bottle-cost data entry errors)
      if (dropRatio < dropRatioThreshold || dropRatio > 0.65) continue;

      // Merge into previous batch if within 7 days and similar deal unit cost
      const prevBatch = batches[batches.length - 1];
      if (prevBatch) {
        const daysApart = diffDaysInclusive(prevBatch.lastDate, r.date) - 1;
        const prevAvgCost = prevBatch.weightedCostSum / Math.max(1, prevBatch.qty);
        const costClose = Math.abs(r.unitCost - prevAvgCost) / Math.max(0.01, prevAvgCost) <= 0.02;
        if (daysApart <= 7 && costClose) {
          prevBatch.lastDate = r.date;
          prevBatch.qty += r.qty;
          prevBatch.weightedCostSum += r.qty * r.unitCost;
          if (r.poNo && !prevBatch.poNos.includes(r.poNo)) prevBatch.poNos.push(r.poNo);
          prevBatch.endIdx = i;
          continue;
        }
      }

      batches.push({
        startDate: r.date,
        lastDate: r.date,
        qty: r.qty,
        weightedCostSum: r.qty * r.unitCost,
        regularCost,
        vendor: r.vendor,
        poNos: r.poNo ? [r.poNo] : [],
        sku: prod?.sku ?? r.sku,
        endIdx: i,
      });
    }

    const manualCovs = manualCoverageBySku.get(cKey) ?? [];

    for (const b of batches) {
      const batchStartMs = parseIsoMs(b.startDate);
      const overlapsManual = manualCovs.some((cov) => {
        if (cov.poNo && b.poNos.includes(cov.poNo)) return true;
        return Math.abs(batchStartMs - cov.startMs) <= 10 * 86_400_000;
      });
      if (overlapsManual) continue;

      const avgDealCost = b.weightedCostSum / Math.max(1, b.qty);
      const saneCeiling = b.regularCost * 1.5;
      const laterReceipts = receipts
        .slice(b.endIdx + 1)
        .filter((r) => r.date > b.lastDate && r.unitCost <= saneCeiling);

      // First receipt after this batch where cost went back up (used to cap the deal evaluation window)
      const nextHigher = laterReceipts.find((r) => r.unitCost >= avgDealCost * 1.03);
      // Most recent supplier PO receipt after this batch (used to verify whether cost is STILL up today)
      const latestAfter = laterReceipts.length > 0 ? laterReceipts[laterReceipts.length - 1] : null;

      const displayName = prod ? formatItemName(prod.name) || prod.name : b.sku;
      const dropPctRounded = Math.round(((b.regularCost - avgDealCost) / b.regularCost) * 100);
      const lastSkuReceipt = receipts[receipts.length - 1];
      const isLastPo =
        b.endIdx === receipts.length - 1 || b.lastDate >= lastSkuReceipt.date;

      seeds.push({
        id: makeUniqueSeedId(`auto:${cKey}:${b.startDate}:${b.poNos[0] || 'po'}:${b.endIdx}`),
        origin: 'auto',
        name: `${displayName} (${dropPctRounded}% off cost)`,
        sku: b.sku,
        canonicalSku: cKey,
        startDate: b.startDate,
        dealQty: Number(b.qty.toFixed(2)),
        dealUnitCost: Number(avgDealCost.toFixed(2)),
        regularUnitCost: Number(b.regularCost.toFixed(2)),
        vendor: b.vendor,
        poNo: b.poNos.join(', '),
        notes: '',
        isLastPo,
        nextHigherCostDate: nextHigher?.date ?? null,
        nextHigherCost: nextHigher?.unitCost ?? null,
        latestRestockDate: latestAfter?.date ?? null,
        latestRestockCost: latestAfter?.unitCost ?? null,
        latestRestockPoNo: latestAfter?.poNo || null,
      });
    }
  }

  // Track the most recent deal startDate per SKU so older superseded deals don't trigger current price alerts
  const latestDealStartBySku = new Map<string, string>();
  for (const seed of seeds) {
    const prev = latestDealStartBySku.get(seed.canonicalSku);
    if (!prev || seed.startDate > prev) {
      latestDealStartBySku.set(seed.canonicalSku, seed.startDate);
    }
  }

  // 3. Evaluate each deal against invoice.dbf sales, baseline period, basket halo, and category lift
  const evaluatedDeals: EvaluatedDeal[] = [];

  for (const seed of seeds) {
    const prod = productByCanonical.get(seed.canonicalSku);
    const skuSales = salesBySku.get(seed.canonicalSku) ?? [];
    const productName = prod ? formatItemName(prod.name) || prod.name : seed.sku;
    const category = prod?.category || 'Uncategorized';
    const liquorType = prod?.liquorType || '';
    const currentProductPrice = prod ? getDefaultPrice(prod) : 0;
    const currentProductCost = prod?.unitCost ?? 0;

    // Determine deal window end date
    const hardUpperDate =
      seed.explicitEndDate ||
      (seed.nextHigherCostDate ? addDaysIso(seed.nextHigherCostDate, -1) : referenceToday);
    const effectiveUpperDate =
      hardUpperDate >= seed.startDate ? hardUpperDate : seed.startDate;

    const dealQty = Math.max(0, seed.dealQty);
    const buyInCost = dealQty * seed.dealUnitCost;

    // Walk chronologically through sales on/after startDate up to effectiveUpperDate
    let unitsSold = 0;
    let revenue = 0;
    let soldThroughDate: string | null = null;
    let paybackDate: string | null = null;
    const dealInvoices = new Set<string>();
    const dailyMap = new Map<string, { units: number; revenue: number; profit: number }>();

    for (const s of skuSales) {
      if (s.date < seed.startDate) continue;
      if (s.date > effectiveUpperDate) break;

      const qty = Number(s.qty) || 0;
      const rev = Number(s.revenue) || 0;
      unitsSold += qty;
      revenue += rev;

      const lineCost = qty * seed.dealUnitCost;
      const lineProfit = rev - lineCost;

      const dayEntry = dailyMap.get(s.date);
      if (dayEntry) {
        dayEntry.units += qty;
        dayEntry.revenue += rev;
        dayEntry.profit += lineProfit;
      } else {
        dailyMap.set(s.date, { units: qty, revenue: rev, profit: lineProfit });
      }

      const invKey = (s.invoiceNo || '').trim();
      if (invKey) dealInvoices.add(invKey);

      if (buyInCost > 0 && !paybackDate && revenue >= buyInCost) {
        paybackDate = s.date;
      }

      if (dealQty > 0 && !soldThroughDate && unitsSold >= dealQty) {
        soldThroughDate = s.date;
        if (!seed.explicitEndDate) {
          break;
        }
      }
    }

    const resolvedEndDate = seed.explicitEndDate
      ? seed.explicitEndDate
      : soldThroughDate || effectiveUpperDate;

    // Optional date range filter from Sales Reports top bar: include deal if its window overlaps [dateFilterStart, dateFilterEnd]
    if (dateFilterStart && resolvedEndDate < dateFilterStart) continue;
    if (dateFilterEnd && seed.startDate > dateFilterEnd) continue;

    const activeDays = diffDaysInclusive(seed.startDate, resolvedEndDate);
    const isOpenEnded = !seed.explicitEndDate && !soldThroughDate && !seed.nextHigherCostDate;

    // Build cumulative daily series for charts
    const sortedDays = Array.from(dailyMap.entries()).sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0
    );
    let runningUnits = 0;
    const dailySeries: DealDailyPoint[] = sortedDays.map(([date, d]) => {
      runningUnits += d.units;
      return {
        date,
        units: Number(d.units.toFixed(2)),
        cumulativeUnits: Number(runningUnits.toFixed(2)),
        revenue: Number(d.revenue.toFixed(2)),
        profit: Number(d.profit.toFixed(2)),
      };
    });

    const cogs = unitsSold * seed.dealUnitCost;
    const grossProfit = revenue - cogs;
    const marginPct = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
    const avgPromoPrice = unitsSold > 0 ? revenue / unitsSold : seed.promoPrice ?? currentProductPrice;

    const sellThroughPct =
      dealQty > 0 ? Math.min(100, (Math.max(0, unitsSold) / dealQty) * 100) : 0;
    const remainingDealUnits = dealQty > 0 ? Math.max(0, dealQty - Math.max(0, unitsSold)) : 0;
    const promoUnitsPerDay = Math.max(0, unitsSold) / activeDays;
    const promoProfitPerDay = grossProfit / activeDays;

    const estDaysToClear =
      remainingDealUnits > 0 && promoUnitsPerDay > 0.005
        ? Math.min(999, Math.ceil(remainingDealUnits / promoUnitsPerDay))
        : remainingDealUnits === 0 && dealQty > 0
          ? 0
          : null;

    const paybackPct = buyInCost > 0 ? Math.min(100, (Math.max(0, revenue) / buyInCost) * 100) : 0;
    const daysToPayback = paybackDate ? diffDaysInclusive(seed.startDate, paybackDate) : null;

    // Baseline comparison: matching window immediately before startDate (clamped 14..60 days)
    const baselineDays = Math.min(60, Math.max(14, activeDays));
    const baselineEnd = addDaysIso(seed.startDate, -1);
    const baselineStart = addDaysIso(seed.startDate, -baselineDays);

    let baselineUnits = 0;
    let baselineRevenue = 0;
    for (const s of skuSales) {
      if (s.date < baselineStart) continue;
      if (s.date > baselineEnd) break;
      baselineUnits += Number(s.qty) || 0;
      baselineRevenue += Number(s.revenue) || 0;
    }

    const baselineCogs = baselineUnits * seed.regularUnitCost;
    const baselineProfit = baselineRevenue - baselineCogs;
    const baselineUnitsPerDay = Math.max(0, baselineUnits) / baselineDays;
    const baselineProfitPerDay = baselineProfit / baselineDays;
    const baselineMarginPct =
      baselineRevenue > 0 ? (baselineProfit / baselineRevenue) * 100 : null;
    const regularPrice =
      baselineUnits > 0 ? baselineRevenue / baselineUnits : currentProductPrice;

    const velocityLiftPct =
      baselineUnitsPerDay > 0.001
        ? ((promoUnitsPerDay - baselineUnitsPerDay) / baselineUnitsPerDay) * 100
        : null;
    const profitPerDayLiftPct =
      baselineProfitPerDay > 0.01
        ? ((promoProfitPerDay - baselineProfitPerDay) / baselineProfitPerDay) * 100
        : null;
    const incrementalProfitPerDay = promoProfitPerDay - baselineProfitPerDay;

    // Basket / Halo Effect (tickets containing this SKU during deal vs store avg in same period)
    let dealBasketSum = 0;
    let dealBasketCount = 0;
    for (const invNo of dealInvoices) {
      const inv = invoiceTotals.get(invNo);
      if (inv && inv.total > 0) {
        dealBasketSum += inv.total;
        dealBasketCount += 1;
      }
    }
    const avgDealBasket = dealBasketCount > 0 ? dealBasketSum / dealBasketCount : 0;

    let storeBasketSum = 0;
    let storeBasketCount = 0;
    for (const [d, stats] of storeBasketByDate.entries()) {
      if (d >= seed.startDate && d <= resolvedEndDate) {
        storeBasketSum += stats.sum;
        storeBasketCount += stats.count;
      }
    }
    const storeAvgBasket = storeBasketCount > 0 ? storeBasketSum / storeBasketCount : 0;
    const basketLiftPct =
      avgDealBasket > 0 && storeAvgBasket > 0
        ? ((avgDealBasket - storeAvgBasket) / storeAvgBasket) * 100
        : null;

    // Category / Liquor-Type Lift during the same window vs baseline
    const ltKey = (liquorType || category).trim();
    const ltDayMap = ltKey ? liquorSalesByDate.get(ltKey) : undefined;
    let categoryLiftPct: number | null = null;
    if (ltDayMap) {
      let ltPromoRev = 0;
      let ltBaseRev = 0;
      for (const [d, rev] of ltDayMap.entries()) {
        if (d >= seed.startDate && d <= resolvedEndDate) {
          ltPromoRev += rev;
        } else if (d >= baselineStart && d <= baselineEnd) {
          ltBaseRev += rev;
        }
      }
      const ltPromoPerDay = ltPromoRev / activeDays;
      const ltBasePerDay = ltBaseRev / baselineDays;
      if (ltBasePerDay > 1) {
        categoryLiftPct = ((ltPromoPerDay - ltBasePerDay) / ltBasePerDay) * 100;
      }
    }

    // Price Reset Alert: check ONLY the most recent deal for this SKU.
    // Never use product.dbf weighted-average cost to claim a PO restock rose — require an actual
    // subsequent PO receipt whose LATEST cost is still >= 3% above the deal cost.
    const latestSkuSale = skuSales.length > 0 ? skuSales[skuSales.length - 1] : null;
    const highestShelfPrice = prod
      ? Math.max(Number(prod.retailPrice) || 0, Number(prod.nightPrice) || 0)
      : 0;
    const latestPriceObserved =
      highestShelfPrice > 0
        ? highestShelfPrice
        : latestSkuSale && latestSkuSale.qty > 0
          ? latestSkuSale.revenue / latestSkuSale.qty
          : 0;

    const dealStockDepleted = dealQty > 0 && remainingDealUnits <= 0;
    const costReturnedHigher =
      seed.latestRestockCost !== null &&
      seed.latestRestockCost >= seed.dealUnitCost * 1.03;

    // Expected normal price if keeping the baseline (or deal) markup on regular cost
    const referenceRegularPrice =
      baselineUnits > 0
        ? baselineRevenue / baselineUnits
        : avgPromoPrice > 0 && seed.dealUnitCost > 0
          ? avgPromoPrice * (seed.regularUnitCost / seed.dealUnitCost)
          : 0;

    let needsPriceReset = false;
    let priceResetReason: string | null = null;

    const isLatestDealForSku =
      latestDealStartBySku.get(seed.canonicalSku) === seed.startDate;
    const daysSinceStart = diffDaysInclusive(seed.startDate, referenceToday);
    if (
      isLatestDealForSku &&
      daysSinceStart <= 180 &&
      (dealStockDepleted || costReturnedHigher) &&
      latestPriceObserved > 0 &&
      referenceRegularPrice > 0 &&
      latestPriceObserved <= referenceRegularPrice * 0.955
    ) {
      needsPriceReset = true;
      if (costReturnedHigher && seed.latestRestockCost !== null) {
        const poRef = seed.latestRestockPoNo ? `PO #${seed.latestRestockPoNo}` : 'Latest PO';
        const poDatePart = seed.latestRestockDate ? ` on ${seed.latestRestockDate}` : '';
        priceResetReason = `${poRef}${poDatePart} came in at $${seed.latestRestockCost.toFixed(2)} (up from $${seed.dealUnitCost.toFixed(2)} deal cost), while current shelf price ($${latestPriceObserved.toFixed(2)}) is still below regular ($${referenceRegularPrice.toFixed(2)}).`;
      } else {
        priceResetReason = `Deal batch (${dealQty} units) has sold through, but current shelf price ($${latestPriceObserved.toFixed(2)}) still looks below regular ($${referenceRegularPrice.toFixed(2)}).`;
      }
    }

    const costDropPct =
      seed.regularUnitCost > 0
        ? ((seed.regularUnitCost - seed.dealUnitCost) / seed.regularUnitCost) * 100
        : 0;
    const savingsPerUnit = Math.max(0, seed.regularUnitCost - seed.dealUnitCost);

    let status: DealStatus;
    if (needsPriceReset) {
      status = 'price_alert';
    } else if (dealStockDepleted || (!isOpenEnded && resolvedEndDate < referenceToday && sellThroughPct >= 80)) {
      status = 'sold_through';
    } else if (dealQty > 0 && activeDays >= 30 && sellThroughPct < 40) {
      status = 'slow';
    } else {
      status = 'active';
    }

    evaluatedDeals.push({
      id: seed.id,
      origin: seed.origin,
      manualPromo: seed.manualPromo,
      name: seed.name,
      sku: seed.sku,
      canonicalSku: seed.canonicalSku,
      productName,
      category,
      liquorType,
      vendor: seed.vendor,
      poNo: seed.poNo,
      notes: seed.notes,
      startDate: seed.startDate,
      endDate: resolvedEndDate,
      isOpenEnded,
      activeDays,
      regularUnitCost: Number(seed.regularUnitCost.toFixed(2)),
      dealUnitCost: Number(seed.dealUnitCost.toFixed(2)),
      costDropPct: Number(costDropPct.toFixed(1)),
      savingsPerUnit: Number(savingsPerUnit.toFixed(2)),
      regularPrice: Number(regularPrice.toFixed(2)),
      avgPromoPrice: Number(avgPromoPrice.toFixed(2)),
      currentProductPrice: Number(currentProductPrice.toFixed(2)),
      currentProductCost: Number(currentProductCost.toFixed(2)),
      dealQty: Number(dealQty.toFixed(2)),
      buyInCost: Number(buyInCost.toFixed(2)),
      unitsSold: Number(unitsSold.toFixed(2)),
      remainingDealUnits: Number(remainingDealUnits.toFixed(2)),
      sellThroughPct: Number(sellThroughPct.toFixed(1)),
      estDaysToClear,
      revenue: Number(revenue.toFixed(2)),
      cogs: Number(cogs.toFixed(2)),
      grossProfit: Number(grossProfit.toFixed(2)),
      marginPct: Number(marginPct.toFixed(1)),
      paybackPct: Number(paybackPct.toFixed(1)),
      daysToPayback,
      baselineDays,
      baselineUnits: Number(baselineUnits.toFixed(2)),
      baselineUnitsPerDay: Number(baselineUnitsPerDay.toFixed(2)),
      promoUnitsPerDay: Number(promoUnitsPerDay.toFixed(2)),
      velocityLiftPct: velocityLiftPct !== null ? Number(velocityLiftPct.toFixed(1)) : null,
      baselineProfitPerDay: Number(baselineProfitPerDay.toFixed(2)),
      promoProfitPerDay: Number(promoProfitPerDay.toFixed(2)),
      profitPerDayLiftPct:
        profitPerDayLiftPct !== null ? Number(profitPerDayLiftPct.toFixed(1)) : null,
      incrementalProfitPerDay: Number(incrementalProfitPerDay.toFixed(2)),
      baselineMarginPct:
        baselineMarginPct !== null ? Number(baselineMarginPct.toFixed(1)) : null,
      dealInvoiceCount: dealBasketCount,
      avgDealBasket: Number(avgDealBasket.toFixed(2)),
      storeAvgBasket: Number(storeAvgBasket.toFixed(2)),
      basketLiftPct: basketLiftPct !== null ? Number(basketLiftPct.toFixed(1)) : null,
      categoryLiftPct: categoryLiftPct !== null ? Number(categoryLiftPct.toFixed(1)) : null,
      needsPriceReset,
      priceResetReason,
      status,
      isLastPo: seed.isLastPo && (seed.origin === 'auto' || isLatestDealForSku),
      nextHigherCostDate: seed.nextHigherCostDate,
      nextHigherCost: seed.nextHigherCost !== null ? Number(seed.nextHigherCost.toFixed(2)) : null,
      dailySeries,
    });
  }

  // Sort most recent startDate first (with price alerts surfaced naturally via filter/KPI)
  evaluatedDeals.sort((a, b) =>
    a.startDate !== b.startDate
      ? b.startDate.localeCompare(a.startDate)
      : b.buyInCost - a.buyInCost
  );

  // Build Vendor Repeat-Deal Scorecard
  const vendorAgg = new Map<
    string,
    {
      vendor: string;
      dealCount: number;
      activeCount: number;
      soldThroughCount: number;
      totalBuyIn: number;
      totalRevenue: number;
      totalGrossProfit: number;
      costDropSum: number;
      sellThroughSum: number;
      sellThroughCount: number;
      velLifts: number[];
      profLifts: number[];
      paybacks: number[];
    }
  >();

  for (const d of evaluatedDeals) {
    const vLabel = d.vendor || 'Unknown Vendor';
    let entry = vendorAgg.get(vLabel);
    if (!entry) {
      entry = {
        vendor: vLabel,
        dealCount: 0,
        activeCount: 0,
        soldThroughCount: 0,
        totalBuyIn: 0,
        totalRevenue: 0,
        totalGrossProfit: 0,
        costDropSum: 0,
        sellThroughSum: 0,
        sellThroughCount: 0,
        velLifts: [],
        profLifts: [],
        paybacks: [],
      };
      vendorAgg.set(vLabel, entry);
    }
    entry.dealCount += 1;
    if (d.status === 'active' || d.status === 'slow') entry.activeCount += 1;
    if (d.status === 'sold_through') entry.soldThroughCount += 1;
    entry.totalBuyIn += d.buyInCost;
    entry.totalRevenue += d.revenue;
    entry.totalGrossProfit += d.grossProfit;
    entry.costDropSum += d.costDropPct;
    if (d.dealQty > 0) {
      entry.sellThroughSum += d.sellThroughPct;
      entry.sellThroughCount += 1;
    }
    if (d.velocityLiftPct !== null) entry.velLifts.push(d.velocityLiftPct);
    if (d.profitPerDayLiftPct !== null) entry.profLifts.push(d.profitPerDayLiftPct);
    if (d.daysToPayback !== null) entry.paybacks.push(d.daysToPayback);
  }

  const vendorScorecard: VendorDealScorecardRow[] = Array.from(vendorAgg.values())
    .map((v) => ({
      vendor: v.vendor,
      dealCount: v.dealCount,
      activeCount: v.activeCount,
      soldThroughCount: v.soldThroughCount,
      totalBuyIn: Number(v.totalBuyIn.toFixed(2)),
      totalRevenue: Number(v.totalRevenue.toFixed(2)),
      totalGrossProfit: Number(v.totalGrossProfit.toFixed(2)),
      avgCostDropPct: Number((v.costDropSum / Math.max(1, v.dealCount)).toFixed(1)),
      avgSellThroughPct:
        v.sellThroughCount > 0 ? Number((v.sellThroughSum / v.sellThroughCount).toFixed(1)) : 0,
      avgVelocityLiftPct:
        v.velLifts.length > 0
          ? Number((v.velLifts.reduce((s, n) => s + n, 0) / v.velLifts.length).toFixed(1))
          : null,
      avgProfitPerDayLiftPct:
        v.profLifts.length > 0
          ? Number((v.profLifts.reduce((s, n) => s + n, 0) / v.profLifts.length).toFixed(1))
          : null,
      avgDaysToPayback:
        v.paybacks.length > 0
          ? Math.round(v.paybacks.reduce((s, n) => s + n, 0) / v.paybacks.length)
          : null,
    }))
    .sort((a, b) => b.totalGrossProfit - a.totalGrossProfit || b.dealCount - a.dealCount);

  // Summary metrics
  const totalBuyIn = evaluatedDeals.reduce((s, d) => s + d.buyInCost, 0);
  const totalRevenue = evaluatedDeals.reduce((s, d) => s + d.revenue, 0);
  const totalGrossProfit = evaluatedDeals.reduce((s, d) => s + d.grossProfit, 0);
  const velLifts = evaluatedDeals
    .map((d) => d.velocityLiftPct)
    .filter((v): v is number => v !== null);
  const profLifts = evaluatedDeals
    .map((d) => d.profitPerDayLiftPct)
    .filter((v): v is number => v !== null);

  return {
    deals: evaluatedDeals,
    vendorScorecard,
    summary: {
      totalDeals: evaluatedDeals.length,
      autoDetectedCount: evaluatedDeals.filter((d) => d.origin === 'auto').length,
      manualCount: evaluatedDeals.filter((d) => d.origin === 'manual').length,
      activeCount: evaluatedDeals.filter((d) => d.status === 'active').length,
      soldThroughCount: evaluatedDeals.filter((d) => d.status === 'sold_through').length,
      priceAlertCount: evaluatedDeals.filter((d) => d.needsPriceReset).length,
      slowCount: evaluatedDeals.filter((d) => d.status === 'slow').length,
      lastPoCount: evaluatedDeals.filter((d) => d.isLastPo).length,
      totalBuyIn: Number(totalBuyIn.toFixed(2)),
      totalRevenue: Number(totalRevenue.toFixed(2)),
      totalGrossProfit: Number(totalGrossProfit.toFixed(2)),
      overallPaybackPct:
        totalBuyIn > 0 ? Number(Math.min(999, (totalRevenue / totalBuyIn) * 100).toFixed(1)) : 0,
      avgVelocityLiftPct:
        velLifts.length > 0
          ? Number((velLifts.reduce((s, n) => s + n, 0) / velLifts.length).toFixed(1))
          : null,
      avgProfitPerDayLiftPct:
        profLifts.length > 0
          ? Number((profLifts.reduce((s, n) => s + n, 0) / profLifts.length).toFixed(1))
          : null,
      avgIncrementalProfitPerDay:
        evaluatedDeals.length > 0
          ? Number(
              (
                evaluatedDeals.reduce((s, d) => s + d.incrementalProfitPerDay, 0) /
                evaluatedDeals.length
              ).toFixed(2)
            )
          : 0,
    },
  };
}
