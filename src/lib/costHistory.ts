import { normalizeSkuKey, resolveVendorName } from './analytics';
import type {
  CostHistoryEntry,
  CostHistorySource,
  EnrichedSkuItem,
  MovementRecord,
  SalesRecord,
} from '../types/inventory';

export interface ComputedCostPoint extends CostHistoryEntry {
  delta: number | null; // Difference vs immediately preceding point
  deltaPct: number | null;
}

export interface ItemCostHistorySummary {
  points: ComputedCostPoint[]; // Chronological (oldest -> newest)
  currentCost: number;
  minCost: number | null;
  maxCost: number | null;
  firstCost: number | null;
  latestCost: number | null;
  overallDelta: number | null;
  overallDeltaPct: number | null;
  poCount: number;
  trackedCount: number;
  invoiceCount: number;
}

const SOURCE_ORDER: Record<CostHistorySource, number> = {
  po_received: 0,
  invoice: 1,
  dbf_sync: 2,
  manual_edit: 3,
};

export const COST_SOURCE_LABEL: Record<CostHistorySource, string> = {
  po_received: 'PO Received',
  dbf_sync: 'DBF Sync',
  manual_edit: 'Manual Edit',
  invoice: 'Sales Cost',
};

/**
 * Computes a unified, chronological cost history for a single SKU (and its linked old SKUs)
 * on demand from:
 *   1. PO receiving rows (po_hi.dbf, qty > 0)
 *   2. Tracked cost changes (product.dbf syncs & manual edits saved in IndexedDB)
 *   3. Invoice cost transitions (invoice.dbf — only recording dates where cost shifted,
 *      so large sales histories remain compact and meaningful)
 */
export function buildItemCostHistory(params: {
  item: EnrichedSkuItem;
  movements: MovementRecord[];
  sales: SalesRecord[];
  trackedHistory: Record<string, CostHistoryEntry[]>;
  vendorNames: Record<string, string>;
}): ItemCostHistorySummary {
  const { item, movements, sales, trackedHistory, vendorNames } = params;

  const primaryKey = normalizeSkuKey(item.sku);
  const skuKeySet = new Set<string>([primaryKey]);
  for (const ref of item.linkedItems ?? []) {
    const k = normalizeSkuKey(ref.sku);
    if (k) skuKeySet.add(k);
  }

  const rawEntries: CostHistoryEntry[] = [];
  let poCount = 0;
  let trackedCount = 0;
  let invoiceCount = 0;

  // 1. Receiving PO history (po_hi.dbf)
  for (const m of movements) {
    if (m.qty <= 0 || !Number.isFinite(m.unitCost) || m.unitCost <= 0) continue;
    const mKey = normalizeSkuKey(m.sku);
    if (!skuKeySet.has(mKey)) continue;
    const date = (m.date || '').trim();
    if (!date) continue;

    const resolvedVendor = resolveVendorName(m.vendorId ?? '', m.source, vendorNames);
    rawEntries.push({
      date,
      unitCost: Number(m.unitCost.toFixed(4)),
      source: 'po_received',
      vendor: resolvedVendor || undefined,
      ref: m.poNo ? `PO ${m.poNo}` : undefined,
      qty: m.qty,
      sku: mKey !== primaryKey ? m.sku : undefined,
    });
    poCount++;
  }

  // 2. Tracked DBF sync & manual edit changes (IndexedDB)
  for (const skuKey of skuKeySet) {
    const entries = trackedHistory[skuKey];
    if (!entries || entries.length === 0) continue;
    for (const entry of entries) {
      if (!entry || !entry.date || !Number.isFinite(entry.unitCost) || entry.unitCost <= 0) continue;
      rawEntries.push({
        ...entry,
        unitCost: Number(entry.unitCost.toFixed(4)),
        sku: skuKey !== primaryKey ? skuKey : entry.sku,
      });
      trackedCount++;
    }
  }

  // 3. Invoice cost transitions (invoice.dbf) — scan chronologically by date, keep only cost shifts
  const invoiceByDate = new Map<string, { unitCost: number; sku?: string }>();
  for (const s of sales) {
    if (!Number.isFinite(s.unitCost) || s.unitCost <= 0) continue;
    const sKey = normalizeSkuKey(s.sku);
    if (!skuKeySet.has(sKey)) continue;
    const date = (s.date || '').trim();
    if (!date) continue;
    // Keep the latest recorded unitCost for that day
    invoiceByDate.set(date, {
      unitCost: Number(s.unitCost.toFixed(4)),
      sku: sKey !== primaryKey ? s.sku : undefined,
    });
  }

  if (invoiceByDate.size > 0) {
    const sortedInvDates = Array.from(invoiceByDate.keys()).sort();
    // Collect dates that already have a PO entry with virtually the same cost to avoid duplicate dots
    const poCostByDate = new Map<string, number>();
    for (const e of rawEntries) {
      if (e.source === 'po_received') {
        poCostByDate.set(e.date, e.unitCost);
      }
    }

    let lastRecordedInvCost: number | null = null;
    for (let i = 0; i < sortedInvDates.length; i++) {
      const date = sortedInvDates[i];
      const inv = invoiceByDate.get(date)!;
      const isFirst = lastRecordedInvCost === null;
      const costChanged =
        lastRecordedInvCost !== null && Math.abs(inv.unitCost - lastRecordedInvCost) >= 0.005;

      // Always record the first invoice cost (if no PO exists on that date) and every cost change
      if (isFirst || costChanged) {
        const poSameDay = poCostByDate.get(date);
        const duplicatedByPo =
          poSameDay !== undefined && Math.abs(poSameDay - inv.unitCost) < 0.005;
        if (!duplicatedByPo) {
          rawEntries.push({
            date,
            unitCost: inv.unitCost,
            source: 'invoice',
            ref: isFirst ? 'Earliest invoice cost' : 'Cost shift on invoice',
            sku: inv.sku,
          });
          invoiceCount++;
        }
        lastRecordedInvCost = inv.unitCost;
      }
    }
  }

  // Sort chronologically (oldest -> newest), breaking same-day ties cleanly by source priority
  rawEntries.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source];
  });

  // Deduplicate exact same-day identical-cost non-PO entries (keep PO entries since each PO has its own ref/qty)
  const deduped: CostHistoryEntry[] = [];
  for (const entry of rawEntries) {
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      prev.date === entry.date &&
      Math.abs(prev.unitCost - entry.unitCost) < 0.005 &&
      entry.source !== 'po_received'
    ) {
      continue;
    }
    deduped.push(entry);
  }

  // Compute point-to-point deltas and summary stats
  let minCost: number | null = null;
  let maxCost: number | null = null;
  const points: ComputedCostPoint[] = deduped.map((entry, idx) => {
    if (minCost === null || entry.unitCost < minCost) minCost = entry.unitCost;
    if (maxCost === null || entry.unitCost > maxCost) maxCost = entry.unitCost;

    if (idx === 0) {
      return { ...entry, delta: null, deltaPct: null };
    }
    const prevCost = deduped[idx - 1].unitCost;
    const rawDelta = entry.unitCost - prevCost;
    const delta = Math.abs(rawDelta) < 0.005 ? 0 : Number(rawDelta.toFixed(4));
    const deltaPct = prevCost > 0 && delta !== 0 ? (delta / prevCost) * 100 : 0;
    return { ...entry, delta, deltaPct };
  });

  const firstCost = points.length > 0 ? points[0].unitCost : null;
  const latestCost = points.length > 0 ? points[points.length - 1].unitCost : null;
  const compareEnd = item.unitCost > 0 ? item.unitCost : latestCost;

  let overallDelta: number | null = null;
  let overallDeltaPct: number | null = null;
  if (firstCost !== null && compareEnd !== null && points.length >= 2) {
    const diff = compareEnd - firstCost;
    overallDelta = Math.abs(diff) < 0.005 ? 0 : Number(diff.toFixed(4));
    overallDeltaPct = firstCost > 0 && overallDelta !== 0 ? (overallDelta / firstCost) * 100 : 0;
  }

  return {
    points,
    currentCost: item.unitCost,
    minCost,
    maxCost,
    firstCost,
    latestCost,
    overallDelta,
    overallDeltaPct,
    poCount,
    trackedCount,
    invoiceCount,
  };
}
