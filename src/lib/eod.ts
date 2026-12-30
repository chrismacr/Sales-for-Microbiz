import type {
  EodRecord,
  ProductRecord,
  SaleShift,
  SalesRecord,
} from '../types/inventory';
import {
  formatItemName,
  getSaleShift,
  normalizeSkuKey,
  resolveVendorName,
} from './analytics';

export type EodMatchMethod =
  | 'invoice_range'
  | 'invoice_count'
  | 'invoice_open_end'
  | 'date_fallback'
  | 'open_shift';

export interface EodTenderRow {
  key: string;
  label: string;
  amount: number;
  sharePct: number;
}

export interface EodProductRow {
  sku: string;
  name: string;
  category: string;
  liquorType: string;
  vendor: string;
  dayUnits: number;
  nightUnits: number;
  totalUnits: number;
  invoiceCount: number;
  avgUnitPrice: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  revenueSharePct: number;
}

export interface EodCategoryRow {
  category: string;
  skuCount: number;
  units: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  revenueSharePct: number;
}

export interface EodClerkRow {
  clerk: string;
  invoiceCount: number;
  units: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  avgTicket: number;
  revenueSharePct: number;
}

export interface EodInvoiceRow {
  invoiceNo: string;
  date: string;
  time: string;
  shift: SaleShift;
  clerk: string;
  lineCount: number;
  units: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  itemsPreview: string;
  itemsPreviewEntries: Array<{ sku: string; name: string }>;
}

export interface EodShiftMetrics {
  invoiceCount: number;
  units: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  sharePct: number;
}

export interface EodSessionSummary {
  id: string;
  isOpenShift: boolean;
  label: string;
  eod: EodRecord | null;
  matchMethod: EodMatchMethod;
  firstInvoiceNo: string;
  lastInvoiceNo: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  calendarDates: string[];
  matchedLines: SalesRecord[];
  matchedInvoiceCount: number;
  matchedUnits: number;
  matchedRevenue: number;
  matchedCogs: number;
}

export interface EodDetailReport {
  session: EodSessionSummary;
  eodSales: number;
  eodTax: number;
  eodTotal: number;
  eodCogs: number;
  eodGrossProfit: number;
  eodMarginPct: number;
  eodUnits: number;
  eodReturns: number;
  eodUnitsReturned: number;
  eodInvoiceCount: number;
  matchedInvoiceCount: number;
  matchedLineCount: number;
  matchedUnits: number;
  matchedRevenue: number;
  matchedCogs: number;
  matchedGrossProfit: number;
  matchedMarginPct: number;
  avgTicket: number;
  salesVariance: number;
  unitsVariance: number;
  tenders: EodTenderRow[];
  totalTenders: number;
  dayShift: EodShiftMetrics;
  nightShift: EodShiftMetrics;
  products: EodProductRow[];
  categories: EodCategoryRow[];
  clerks: EodClerkRow[];
  invoices: EodInvoiceRow[];
}

export interface EodWorkspaceIndex {
  sessions: EodSessionSummary[]; // newest-first EOD closeouts
  openShift: EodSessionSummary | null; // invoices rung up after the latest EOD closeout
}

interface IndexedInvoice {
  invoiceNo: string;
  num: number | null;
  date: string;
  time: string;
  epochMs: number | null;
  lines: SalesRecord[];
  revenue: number;
  cogs: number;
  units: number;
  clerk: string;
  shift: SaleShift;
}

/**
 * Extracts a positive integer invoice number from MicroBiz invoice strings
 * (e.g. "00104812" -> 104812). Ignores synthetic fallback IDs like "INV-1".
 */
export function extractInvoiceNumber(val: string | undefined | null): number | null {
  if (!val) return null;
  const trimmed = String(val).trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseDateEpoch(dateIso: string, timeStr?: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null;
  const [y, m, d] = dateIso.split('-').map(Number);
  let hh = 0;
  let mm = 0;
  let ss = 0;
  if (timeStr && /^\d{1,2}:\d{2}/.test(timeStr)) {
    const parts = timeStr.split(':').map(Number);
    hh = Number.isFinite(parts[0]) ? parts[0] : 0;
    mm = Number.isFinite(parts[1]) ? parts[1] : 0;
    ss = Number.isFinite(parts[2]) ? parts[2] : 0;
  }
  const ms = Date.UTC(y, m - 1, d, hh, mm, ss);
  return Number.isFinite(ms) ? ms : null;
}

function addDaysIso(dateIso: string, deltaDays: number): string {
  const ms = parseDateEpoch(dateIso);
  if (ms === null) return '';
  const dt = new Date(ms + deltaDays * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatClockTime(time24: string | undefined): string {
  if (!time24) return '';
  const match = time24.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return time24;
  const h = Number(match[1]);
  const m = match[2];
  if (!Number.isFinite(h) || h < 0 || h > 23) return time24;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${suffix}`;
}

function lowerBoundByNum(invoices: IndexedInvoice[], target: number): number {
  let lo = 0;
  let hi = invoices.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((invoices[mid].num ?? -1) < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function summarizeMatchedInvoices(
  id: string,
  isOpenShift: boolean,
  label: string,
  eod: EodRecord | null,
  matchMethod: EodMatchMethod,
  matchedInvoices: IndexedInvoice[]
): EodSessionSummary {
  const matchedLines: SalesRecord[] = [];
  let matchedUnits = 0;
  let matchedRevenue = 0;
  let matchedCogs = 0;

  let firstInvoiceNo = eod?.firstInvoiceNo ?? '';
  let lastInvoiceNo = eod?.lastInvoiceNo ?? '';
  let startDate = '';
  let startTime = '';
  let endDate = '';
  let endTime = '';
  const dateSet = new Set<string>();

  for (let i = 0; i < matchedInvoices.length; i++) {
    const inv = matchedInvoices[i];
    if (i === 0) {
      firstInvoiceNo = inv.invoiceNo || firstInvoiceNo;
    }
    if (i === matchedInvoices.length - 1) {
      lastInvoiceNo = inv.invoiceNo || lastInvoiceNo;
    }
    if (inv.date) {
      dateSet.add(inv.date);
      const key = `${inv.date}T${inv.time || '00:00:00'}`;
      const curStartKey = startDate ? `${startDate}T${startTime || '00:00:00'}` : '';
      const curEndKey = endDate ? `${endDate}T${endTime || '00:00:00'}` : '';
      if (!curStartKey || key < curStartKey) {
        startDate = inv.date;
        startTime = inv.time;
      }
      if (!curEndKey || key > curEndKey) {
        endDate = inv.date;
        endTime = inv.time;
      }
    }
    matchedUnits += inv.units;
    matchedRevenue += inv.revenue;
    matchedCogs += inv.cogs;
    for (let j = 0; j < inv.lines.length; j++) {
      matchedLines.push(inv.lines[j]);
    }
  }

  const calendarDates = Array.from(dateSet).sort();
  if (!startDate && eod?.date) startDate = eod.date;
  if (!endDate && eod?.date) endDate = eod.date;

  return {
    id,
    isOpenShift,
    label,
    eod,
    matchMethod,
    firstInvoiceNo,
    lastInvoiceNo,
    startDate,
    startTime,
    endDate,
    endTime,
    calendarDates,
    matchedLines,
    matchedInvoiceCount: matchedInvoices.length,
    matchedUnits: Number(matchedUnits.toFixed(3)),
    matchedRevenue: Number(matchedRevenue.toFixed(2)),
    matchedCogs: Number(matchedCogs.toFixed(2)),
  };
}

/**
 * Matches MicroBiz eod.dbf closeout sessions to exact invoice.dbf records using FIRSTINV
 * (and NO_INV + revenue reconciliation on the latest closeout), accurately spanning multi-date
 * late-night shifts (e.g. open until 2:45 AM).
 */
export function buildEodWorkspaceIndex(
  eodRecords: EodRecord[],
  allSales: SalesRecord[]
): EodWorkspaceIndex {
  if (eodRecords.length === 0) {
    return { sessions: [], openShift: null };
  }

  // 1. Group all sales by invoice number
  const invoiceMap = new Map<string, IndexedInvoice>();
  for (let i = 0; i < allSales.length; i++) {
    const s = allSales[i];
    const key = s.invoiceNo || `__row_${i}`;
    let inv = invoiceMap.get(key);
    if (!inv) {
      const num = extractInvoiceNumber(s.invoiceNo);
      inv = {
        invoiceNo: s.invoiceNo,
        num,
        date: s.date,
        time: s.time ?? '',
        epochMs: parseDateEpoch(s.date, s.time),
        lines: [],
        revenue: 0,
        cogs: 0,
        units: 0,
        clerk: s.clerk || 'Unassigned',
        shift: getSaleShift(s),
      };
      invoiceMap.set(key, inv);
    }
    inv.lines.push(s);
    inv.revenue += s.revenue;
    inv.cogs += s.cost;
    inv.units += s.qty;
    if (!inv.time && s.time) {
      inv.time = s.time;
      inv.epochMs = parseDateEpoch(inv.date, s.time);
    }
    if ((!inv.clerk || inv.clerk === 'Unassigned') && s.clerk) {
      inv.clerk = s.clerk;
    }
  }

  const allInvoices = Array.from(invoiceMap.values());
  const numericInvoices = allInvoices
    .filter((inv) => inv.num !== null)
    .sort((a, b) => (a.num as number) - (b.num as number));

  // 2. Sort EOD records chronologically (oldest -> newest)
  const orderedEods = [...eodRecords].sort((a, b) => {
    const dateCmp = (a.date || '').localeCompare(b.date || '');
    if (dateCmp !== 0) return dateCmp;
    const aNum = extractInvoiceNumber(a.firstInvoiceNo) ?? 0;
    const bNum = extractInvoiceNumber(b.firstInvoiceNo) ?? 0;
    if (aNum !== bNum) return aNum - bNum;
    return a.rowIndex - b.rowIndex;
  });

  // Pre-extract numeric FIRSTINV for each ordered EOD
  const firstNums = orderedEods.map((e) => extractInvoiceNumber(e.firstInvoiceNo));

  const sessionsChrono: EodSessionSummary[] = [];
  let latestClosedMaxInvNum: number | null = null;
  let latestClosedDate = '';

  for (let i = 0; i < orderedEods.length; i++) {
    const eod = orderedEods[i];
    const startNum = firstNums[i];
    const explicitEndNum = extractInvoiceNumber(eod.lastInvoiceNo);

    // Find next EOD record with a strictly higher FIRSTINV
    let nextStartNum: number | null = null;
    for (let j = i + 1; j < orderedEods.length; j++) {
      const candidate = firstNums[j];
      if (candidate !== null && startNum !== null && candidate > startNum) {
        nextStartNum = candidate;
        break;
      }
    }

    let matched: IndexedInvoice[] = [];
    let method: EodMatchMethod = 'date_fallback';

    if (startNum !== null && nextStartNum !== null) {
      const lo = lowerBoundByNum(numericInvoices, startNum);
      const hi = lowerBoundByNum(numericInvoices, nextStartNum);
      matched = numericInvoices.slice(lo, hi);
      method = 'invoice_range';
    } else if (startNum !== null && explicitEndNum !== null && explicitEndNum >= startNum) {
      const lo = lowerBoundByNum(numericInvoices, startNum);
      const hi = lowerBoundByNum(numericInvoices, explicitEndNum + 1);
      matched = numericInvoices.slice(lo, hi);
      method = 'invoice_range';
    } else if (startNum !== null) {
      // Latest EOD closeout — no subsequent EOD row yet
      const lo = lowerBoundByNum(numericInvoices, startNum);
      const candidates = numericInvoices.slice(lo);

      // Guard: if EOD date is known, invoices strictly after (eod.date + 1 day) clearly belong to a later open shift
      const maxAllowedDate = eod.date ? addDaysIso(eod.date, 1) : '';
      let dateBounded = candidates;
      if (maxAllowedDate) {
        const firstBeyondIdx = candidates.findIndex(
          (inv) => inv.date && inv.date > maxAllowedDate
        );
        if (firstBeyondIdx !== -1) {
          dateBounded = candidates.slice(0, firstBeyondIdx);
        }
      }

      if (eod.invoiceCount > 0 && dateBounded.length > eod.invoiceCount) {
        // Store has already rung up invoices after the last EOD closeout.
        // Reconcile the exact cutoff around NO_INV using cumulative net sales and shift time gaps.
        const targetIdx = eod.invoiceCount - 1;
        const winStart = Math.max(0, targetIdx - 12);
        const winEnd = Math.min(dateBounded.length - 1, targetIdx + 12);

        const cumRev: number[] = new Array(winEnd + 1);
        let running = 0;
        for (let k = 0; k <= winEnd; k++) {
          running += dateBounded[k].revenue;
          cumRev[k] = running;
        }

        let bestIdx = targetIdx;
        if (eod.sales > 0) {
          let bestScore = Number.POSITIVE_INFINITY;
          for (let k = winStart; k <= winEnd; k++) {
            const revDiff = Math.abs(cumRev[k] - eod.sales);
            // Small bonus when there is a >= 2.5 hour idle gap right after invoice k (overnight close!)
            let gapBonus = 0;
            const curMs = dateBounded[k].epochMs;
            const nextMs = k + 1 < dateBounded.length ? dateBounded[k + 1].epochMs : null;
            if (curMs !== null && nextMs !== null && nextMs - curMs >= 2.5 * 3_600_000) {
              gapBonus = -0.5;
            }
            const score = revDiff + gapBonus;
            if (
              score < bestScore - 0.005 ||
              (Math.abs(score - bestScore) <= 0.005 &&
                Math.abs(k - targetIdx) < Math.abs(bestIdx - targetIdx))
            ) {
              bestScore = score;
              bestIdx = k;
            }
          }
        }
        matched = dateBounded.slice(0, bestIdx + 1);
        method = 'invoice_count';
      } else {
        matched = dateBounded;
        method = 'invoice_open_end';
      }
    } else if (eod.date) {
      // Fallback when FIRSTINV is blank/0: match eod.date plus early morning (<05:00) next day
      const nextDay = addDaysIso(eod.date, 1);
      matched = allInvoices
        .filter((inv) => {
          if (inv.date === eod.date) return true;
          if (nextDay && inv.date === nextDay && inv.time && inv.time < '05:00:00') {
            return true;
          }
          return false;
        })
        .sort((a, b) => {
          const ka = `${a.date}T${a.time || '00:00:00'}`;
          const kb = `${b.date}T${b.time || '00:00:00'}`;
          return ka.localeCompare(kb);
        });
      method = 'date_fallback';
    }

    const baseDateLabel = eod.date ? formatShortDate(eod.date) : `Closeout #${i + 1}`;
    const label = eod.firstInvoiceNo
      ? `${baseDateLabel} · Inv #${eod.firstInvoiceNo}`
      : baseDateLabel;

    const summary = summarizeMatchedInvoices(
      eod.id,
      false,
      label,
      eod,
      method,
      matched
    );
    sessionsChrono.push(summary);

    if (matched.length > 0) {
      const lastNum = matched[matched.length - 1].num;
      if (lastNum !== null && (latestClosedMaxInvNum === null || lastNum > latestClosedMaxInvNum)) {
        latestClosedMaxInvNum = lastNum;
      }
    } else if (startNum !== null && (latestClosedMaxInvNum === null || startNum - 1 > latestClosedMaxInvNum)) {
      latestClosedMaxInvNum = startNum - 1;
    }
    if (eod.date && eod.date > latestClosedDate) {
      latestClosedDate = eod.date;
    }
  }

  // 3. Build optional "Since Last EOD (Open Shift)" session if newer invoices exist
  let openShift: EodSessionSummary | null = null;
  if (latestClosedMaxInvNum !== null) {
    const lo = lowerBoundByNum(numericInvoices, latestClosedMaxInvNum + 1);
    const trailing = numericInvoices.slice(lo);
    if (trailing.length > 0) {
      openShift = summarizeMatchedInvoices(
        '__open_shift__',
        true,
        `Open Shift (Since Last EOD)`,
        null,
        'open_shift',
        trailing
      );
    }
  } else if (latestClosedDate) {
    const trailing = allInvoices
      .filter((inv) => inv.date && inv.date > latestClosedDate)
      .sort((a, b) => {
        const ka = `${a.date}T${a.time || '00:00:00'}`;
        const kb = `${b.date}T${b.time || '00:00:00'}`;
        return ka.localeCompare(kb);
      });
    if (trailing.length > 0) {
      openShift = summarizeMatchedInvoices(
        '__open_shift__',
        true,
        `Open Shift (Since Last EOD)`,
        null,
        'open_shift',
        trailing
      );
    }
  }

  // Return newest closeouts first so index 0 is always the Last End of Day
  sessionsChrono.reverse();

  return {
    sessions: sessionsChrono,
    openShift,
  };
}

/**
 * Builds the full End of Day detail report combining official eod.dbf currency/tender totals
 * with the item-by-item, category, clerk, shift, and invoice breakdown from invoice.dbf.
 */
export function buildEodDetailReport(params: {
  session: EodSessionSummary;
  products: ProductRecord[];
  skuLinks: Record<string, string>;
  vendorNames: Record<string, string>;
}): EodDetailReport {
  const { session, products, skuLinks, vendorNames } = params;
  const eod = session.eod;

  const productBySku = new Map<string, ProductRecord>();
  for (const p of products) {
    productBySku.set(normalizeSkuKey(p.sku), p);
  }

  const resolveCanonicalSku = (rawSku: string): string => {
    let cur = normalizeSkuKey(rawSku);
    const visited = new Set<string>();
    while (cur && skuLinks[cur] && !visited.has(cur)) {
      visited.add(cur);
      cur = normalizeSkuKey(skuLinks[cur]);
    }
    return cur || rawSku;
  };

  // Aggregate products, categories, clerks, invoices, and Day vs Night shift
  const prodAcc = new Map<
    string,
    {
      sku: string;
      name: string;
      category: string;
      liquorType: string;
      vendor: string;
      dayUnits: number;
      nightUnits: number;
      totalUnits: number;
      invoiceSet: Set<string>;
      revenue: number;
      cogs: number;
    }
  >();

  const catAcc = new Map<
    string,
    {
      category: string;
      skuSet: Set<string>;
      units: number;
      revenue: number;
      cogs: number;
    }
  >();

  const clerkAcc = new Map<
    string,
    {
      clerk: string;
      invoiceSet: Set<string>;
      units: number;
      revenue: number;
      cogs: number;
    }
  >();

  const invAcc = new Map<
    string,
    {
      invoiceNo: string;
      date: string;
      time: string;
      shift: SaleShift;
      clerk: string;
      lineCount: number;
      units: number;
      revenue: number;
      cogs: number;
      itemNames: string[];
      itemEntries: Array<{ sku: string; name: string }>;
    }
  >();

  const dayInvoiceSet = new Set<string>();
  const nightInvoiceSet = new Set<string>();
  let dayUnits = 0;
  let dayRevenue = 0;
  let dayCogs = 0;
  let nightUnits = 0;
  let nightRevenue = 0;
  let nightCogs = 0;

  let matchedUnits = 0;
  let matchedRevenue = 0;
  let matchedCogs = 0;

  for (let i = 0; i < session.matchedLines.length; i++) {
    const line = session.matchedLines[i];
    const canonKey = resolveCanonicalSku(line.sku);
    const prod = productBySku.get(canonKey) ?? productBySku.get(normalizeSkuKey(line.sku));
    const displaySku = prod?.sku || line.sku;
    const displayName = prod?.name || formatItemName(line.name) || displaySku;
    const category = prod?.category || 'Uncategorized';
    const liquorType = prod?.liquorType || '';
    const vendor = prod
      ? resolveVendorName(prod.vendorId, prod.vendor, vendorNames) || 'Unassigned'
      : 'Unassigned';
    const shift = getSaleShift(line);
    const clerk = line.clerk?.trim() || 'Unassigned';
    const invKey = line.invoiceNo || `__line_${i}`;

    matchedUnits += line.qty;
    matchedRevenue += line.revenue;
    matchedCogs += line.cost;

    if (shift === 'day') {
      dayInvoiceSet.add(invKey);
      dayUnits += line.qty;
      dayRevenue += line.revenue;
      dayCogs += line.cost;
    } else {
      nightInvoiceSet.add(invKey);
      nightUnits += line.qty;
      nightRevenue += line.revenue;
      nightCogs += line.cost;
    }

    // Product bucket
    let pRow = prodAcc.get(canonKey);
    if (!pRow) {
      pRow = {
        sku: displaySku,
        name: displayName,
        category,
        liquorType,
        vendor,
        dayUnits: 0,
        nightUnits: 0,
        totalUnits: 0,
        invoiceSet: new Set<string>(),
        revenue: 0,
        cogs: 0,
      };
      prodAcc.set(canonKey, pRow);
    }
    if (shift === 'day') {
      pRow.dayUnits += line.qty;
    } else {
      pRow.nightUnits += line.qty;
    }
    pRow.totalUnits += line.qty;
    pRow.invoiceSet.add(invKey);
    pRow.revenue += line.revenue;
    pRow.cogs += line.cost;

    // Category bucket
    let cRow = catAcc.get(category);
    if (!cRow) {
      cRow = {
        category,
        skuSet: new Set<string>(),
        units: 0,
        revenue: 0,
        cogs: 0,
      };
      catAcc.set(category, cRow);
    }
    cRow.skuSet.add(canonKey);
    cRow.units += line.qty;
    cRow.revenue += line.revenue;
    cRow.cogs += line.cost;

    // Clerk bucket
    let kRow = clerkAcc.get(clerk);
    if (!kRow) {
      kRow = {
        clerk,
        invoiceSet: new Set<string>(),
        units: 0,
        revenue: 0,
        cogs: 0,
      };
      clerkAcc.set(clerk, kRow);
    }
    kRow.invoiceSet.add(invKey);
    kRow.units += line.qty;
    kRow.revenue += line.revenue;
    kRow.cogs += line.cost;

    // Invoice bucket
    let iRow = invAcc.get(invKey);
    if (!iRow) {
      iRow = {
        invoiceNo: line.invoiceNo,
        date: line.date,
        time: line.time ?? '',
        shift,
        clerk,
        lineCount: 0,
        units: 0,
        revenue: 0,
        cogs: 0,
        itemNames: [],
        itemEntries: [],
      };
      invAcc.set(invKey, iRow);
    }
    iRow.lineCount += 1;
    iRow.units += line.qty;
    iRow.revenue += line.revenue;
    iRow.cogs += line.cost;
    if (!iRow.time && line.time) iRow.time = line.time;
    if (iRow.itemNames.length < 3) {
      iRow.itemNames.push(displayName);
      iRow.itemEntries.push({ sku: displaySku, name: displayName });
    }
  }

  const matchedGrossProfit = matchedRevenue - matchedCogs;
  const matchedMarginPct = matchedRevenue > 0 ? (matchedGrossProfit / matchedRevenue) * 100 : 0;
  const matchedInvoiceCount = invAcc.size;

  const eodSales = eod ? eod.sales : matchedRevenue;
  const eodTax = eod ? eod.totalTax : 0;
  const eodTotal = eod ? eod.total : matchedRevenue;
  const eodCogs = eod && eod.cogs > 0 ? eod.cogs : matchedCogs;
  const eodGrossProfit = eodSales - eodCogs;
  const eodMarginPct = eodSales > 0 ? (eodGrossProfit / eodSales) * 100 : 0;
  const eodUnits = eod && eod.units !== 0 ? eod.units : matchedUnits;
  const eodInvoiceCount = eod && eod.invoiceCount > 0 ? eod.invoiceCount : matchedInvoiceCount;

  const avgTicket =
    eodInvoiceCount > 0
      ? eodSales / eodInvoiceCount
      : matchedInvoiceCount > 0
        ? matchedRevenue / matchedInvoiceCount
        : 0;

  // Build tender breakdown from eod.dbf
  const rawTenders: Array<{ key: string; label: string; amount: number }> = eod
    ? [
        { key: 'cash', label: 'Cash', amount: eod.cash },
        { key: 'mcVisa', label: 'Visa / Mastercard', amount: eod.mcVisa },
        { key: 'debit', label: 'Debit Card', amount: eod.debit },
        { key: 'amex', label: 'American Express', amount: eod.amex },
        { key: 'discover', label: 'Discover', amount: eod.discover },
        { key: 'check', label: 'Check', amount: eod.check },
        { key: 'charge', label: 'House Charge', amount: eod.charge },
        { key: 'coupon', label: 'Coupons', amount: eod.coupon },
        { key: 'ebt', label: 'EBT', amount: eod.ebt },
        { key: 'onAccount', label: 'On Account', amount: eod.onAccount },
        { key: 'toAccount', label: 'To Account', amount: eod.toAccount },
        { key: 'deposit', label: 'Deposit', amount: eod.deposit },
        { key: 'other', label: 'Other Tender', amount: eod.other },
      ]
    : [];

  const nonZeroTenders = rawTenders.filter((t) => Math.abs(t.amount) >= 0.005);
  const totalTenders = nonZeroTenders.reduce((acc, t) => acc + t.amount, 0);
  const tenders: EodTenderRow[] = nonZeroTenders
    .map((t) => ({
      ...t,
      sharePct: totalTenders > 0 ? (t.amount / totalTenders) * 100 : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const prodRows: EodProductRow[] = Array.from(prodAcc.values())
    .map((r) => {
      const gp = r.revenue - r.cogs;
      return {
        sku: r.sku,
        name: r.name,
        category: r.category,
        liquorType: r.liquorType,
        vendor: r.vendor,
        dayUnits: Number(r.dayUnits.toFixed(3)),
        nightUnits: Number(r.nightUnits.toFixed(3)),
        totalUnits: Number(r.totalUnits.toFixed(3)),
        invoiceCount: r.invoiceSet.size,
        avgUnitPrice: r.totalUnits !== 0 ? r.revenue / r.totalUnits : 0,
        revenue: Number(r.revenue.toFixed(2)),
        cogs: Number(r.cogs.toFixed(2)),
        grossProfit: Number(gp.toFixed(2)),
        marginPct: r.revenue > 0 ? (gp / r.revenue) * 100 : 0,
        revenueSharePct: matchedRevenue > 0 ? (r.revenue / matchedRevenue) * 100 : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const categoryRows: EodCategoryRow[] = Array.from(catAcc.values())
    .map((r) => {
      const gp = r.revenue - r.cogs;
      return {
        category: r.category,
        skuCount: r.skuSet.size,
        units: Number(r.units.toFixed(3)),
        revenue: Number(r.revenue.toFixed(2)),
        cogs: Number(r.cogs.toFixed(2)),
        grossProfit: Number(gp.toFixed(2)),
        marginPct: r.revenue > 0 ? (gp / r.revenue) * 100 : 0,
        revenueSharePct: matchedRevenue > 0 ? (r.revenue / matchedRevenue) * 100 : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const clerkRows: EodClerkRow[] = Array.from(clerkAcc.values())
    .map((r) => {
      const gp = r.revenue - r.cogs;
      const invCnt = r.invoiceSet.size;
      return {
        clerk: r.clerk,
        invoiceCount: invCnt,
        units: Number(r.units.toFixed(3)),
        revenue: Number(r.revenue.toFixed(2)),
        cogs: Number(r.cogs.toFixed(2)),
        grossProfit: Number(gp.toFixed(2)),
        avgTicket: invCnt > 0 ? r.revenue / invCnt : 0,
        revenueSharePct: matchedRevenue > 0 ? (r.revenue / matchedRevenue) * 100 : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const invoiceRows: EodInvoiceRow[] = Array.from(invAcc.values())
    .map((r) => ({
      invoiceNo: r.invoiceNo,
      date: r.date,
      time: r.time,
      shift: r.shift,
      clerk: r.clerk,
      lineCount: r.lineCount,
      units: Number(r.units.toFixed(3)),
      revenue: Number(r.revenue.toFixed(2)),
      cogs: Number(r.cogs.toFixed(2)),
      grossProfit: Number((r.revenue - r.cogs).toFixed(2)),
      itemsPreview:
        r.lineCount > 3
          ? `${r.itemNames.join(', ')} +${r.lineCount - 3} more`
          : r.itemNames.join(', '),
      itemsPreviewEntries: r.itemEntries,
    }))
    .sort((a, b) => {
      const an = extractInvoiceNumber(a.invoiceNo);
      const bn = extractInvoiceNumber(b.invoiceNo);
      if (an !== null && bn !== null && an !== bn) return bn - an;
      const ka = `${a.date}T${a.time || '00:00:00'}`;
      const kb = `${b.date}T${b.time || '00:00:00'}`;
      return kb.localeCompare(ka);
    });

  return {
    session,
    eodSales: Number(eodSales.toFixed(2)),
    eodTax: Number(eodTax.toFixed(2)),
    eodTotal: Number(eodTotal.toFixed(2)),
    eodCogs: Number(eodCogs.toFixed(2)),
    eodGrossProfit: Number(eodGrossProfit.toFixed(2)),
    eodMarginPct: Number(eodMarginPct.toFixed(1)),
    eodUnits: Number(eodUnits.toFixed(3)),
    eodReturns: eod ? eod.returns : 0,
    eodUnitsReturned: eod ? eod.unitsReturned : 0,
    eodInvoiceCount,
    matchedInvoiceCount,
    matchedLineCount: session.matchedLines.length,
    matchedUnits: Number(matchedUnits.toFixed(3)),
    matchedRevenue: Number(matchedRevenue.toFixed(2)),
    matchedCogs: Number(matchedCogs.toFixed(2)),
    matchedGrossProfit: Number(matchedGrossProfit.toFixed(2)),
    matchedMarginPct: Number(matchedMarginPct.toFixed(1)),
    avgTicket: Number(avgTicket.toFixed(2)),
    salesVariance: Number((matchedRevenue - eodSales).toFixed(2)),
    unitsVariance: Number((matchedUnits - eodUnits).toFixed(3)),
    tenders,
    totalTenders: Number(totalTenders.toFixed(2)),
    dayShift: {
      invoiceCount: dayInvoiceSet.size,
      units: Number(dayUnits.toFixed(3)),
      revenue: Number(dayRevenue.toFixed(2)),
      cogs: Number(dayCogs.toFixed(2)),
      grossProfit: Number((dayRevenue - dayCogs).toFixed(2)),
      sharePct: matchedRevenue > 0 ? (dayRevenue / matchedRevenue) * 100 : 0,
    },
    nightShift: {
      invoiceCount: nightInvoiceSet.size,
      units: Number(nightUnits.toFixed(3)),
      revenue: Number(nightRevenue.toFixed(2)),
      cogs: Number(nightCogs.toFixed(2)),
      grossProfit: Number((nightRevenue - nightCogs).toFixed(2)),
      sharePct: matchedRevenue > 0 ? (nightRevenue / matchedRevenue) * 100 : 0,
    },
    products: prodRows,
    categories: categoryRows,
    clerks: clerkRows,
    invoices: invoiceRows,
  };
}
