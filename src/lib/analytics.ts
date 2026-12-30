import type {
  AbcTier,
  DateRangeFilter,
  EnrichedSkuItem,
  LinkedSkuRef,
  MovementRecord,
  ProductOverride,
  ProductRecord,
  SaleShift,
  SalesRecord,
  StockHealth,
  VendorType,
} from '../types/inventory';
import { computeBulkSalesTrends } from './salesTrend';

export function normalizeSkuKey(sku: string): string {
  return sku.trim().toUpperCase();
}

export function formatItemName(raw: string): string {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  // 1. Title-case alphabetic words (supporting accented Latin letters)
  let result = cleaned.replace(/[A-Za-zÀ-ÖØ-öø-ÿ]+/g, (word) => {
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  });

  // 2. Keep common English possessive & contraction suffixes lowercase (e.g. Tito's, Maker's, Don't)
  //    while leaving prefixes like O'Reilly or D'Usse capitalized.
  result = result.replace(
    /([A-Za-zÀ-ÖØ-öø-ÿ])'(S|T|D|M|Ll|Re|Ve)(?![A-Za-zÀ-ÖØ-öø-ÿ])/g,
    (_, prev: string, suffix: string) => `${prev}'${suffix.toLowerCase()}`
  );

  // 3. Milliliters -> mL (e.g. 750ml, 750 ML, 750mL, standalone ml)
  result = result.replace(/(\d+(?:\.\d+)?)(\s*)ml(?![A-Za-zÀ-ÖØ-öø-ÿ])/gi, '$1$2mL');
  result = result.replace(/(^|[^A-Za-zÀ-ÖØ-öø-ÿ])ml(?![A-Za-zÀ-ÖØ-öø-ÿ])/gi, '$1mL');

  // 4. Liters -> L (e.g. 1.75l, 1 L, 1.5l, standalone l)
  result = result.replace(/(\d+(?:\.\d+)?)(\s*)l(?![A-Za-zÀ-ÖØ-öø-ÿ])/gi, '$1$2L');
  result = result.replace(/(^|[^A-Za-zÀ-ÖØ-öø-ÿ])l(?![A-Za-zÀ-ÖØ-öø-ÿ])/gi, '$1L');

  return result;
}

export function resolveCanonicalSkuKey(
  rawSku: string,
  skuLinks: Record<string, string>
): string {
  let cur = normalizeSkuKey(rawSku);
  if (!cur) return '';
  const visited = new Set<string>([cur]);
  while (skuLinks[cur]) {
    const next = normalizeSkuKey(skuLinks[cur]);
    if (!next || visited.has(next)) break;
    visited.add(next);
    cur = next;
  }
  return cur;
}

export function buildSkuAliasMap(
  products: ProductRecord[],
  skuLinks: Record<string, string> = {}
): Map<string, string> {
  const aliasMap = new Map<string, string>();

  // 1. Direct linked SKU mappings (resolved through chains)
  for (const rawOld of Object.keys(skuLinks)) {
    const oldKey = normalizeSkuKey(rawOld);
    const primaryKey = resolveCanonicalSkuKey(oldKey, skuLinks);
    if (oldKey && primaryKey && oldKey !== primaryKey) {
      aliasMap.set(oldKey, primaryKey);
    }
  }

  // 2. Alternate SKUs attached to any product -> resolve to that product's canonical primary SKU
  for (const prod of products) {
    const prodKey = normalizeSkuKey(prod.sku);
    const primaryKey = resolveCanonicalSkuKey(prodKey, skuLinks);
    if (!primaryKey) continue;
    for (const alt of prod.alternateSkus ?? []) {
      const altKey = normalizeSkuKey(alt);
      if (altKey && altKey !== primaryKey && !aliasMap.has(altKey)) {
        aliasMap.set(altKey, primaryKey);
      }
    }
  }

  return aliasMap;
}

export function getDefaultPrice(item: { retailPrice: number; nightPrice?: number }): number {
  const night = Number(item.nightPrice) || 0;
  if (night > 0) return night;
  return Number(item.retailPrice) || 0;
}

export function applyProductOverrides(
  products: ProductRecord[],
  overrides: Record<string, ProductOverride>
): ProductRecord[] {
  if (!overrides || Object.keys(overrides).length === 0) {
    return products.map((p) => ({
      ...p,
      name: formatItemName(p.name) || p.name,
      liquorType: p.liquorType ?? '',
      nightPrice: Number(p.nightPrice) || 0,
      caseSize: normalizeCaseSize(p.caseSize),
      alternateSkus: p.alternateSkus ?? [],
      discontinued: Boolean(p.discontinued),
    }));
  }
  return products.map((p) => {
    const key = p.sku.trim().toUpperCase();
    const ov = overrides[key];
    const baseNightPrice = Number(p.nightPrice) || 0;
    const baseCaseSize = normalizeCaseSize(p.caseSize);
    if (!ov) {
      return {
        ...p,
        name: formatItemName(p.name) || p.name,
        liquorType: p.liquorType ?? '',
        nightPrice: baseNightPrice,
        caseSize: baseCaseSize,
        alternateSkus: p.alternateSkus ?? [],
        discontinued: Boolean(p.discontinued),
      };
    }
    const rawName = ov.name !== undefined ? ov.name : p.name;
    return {
      ...p,
      name: formatItemName(rawName) || rawName,
      liquorType: ov.liquorType !== undefined ? ov.liquorType : (p.liquorType ?? ''),
      category: ov.category !== undefined ? ov.category : p.category,
      vendorId: ov.vendorId !== undefined ? ov.vendorId : p.vendorId,
      vendor: ov.vendor !== undefined ? ov.vendor : p.vendor,
      onHand: ov.onHand !== undefined ? ov.onHand : p.onHand,
      unitCost: ov.unitCost !== undefined ? ov.unitCost : p.unitCost,
      retailPrice: ov.retailPrice !== undefined ? ov.retailPrice : p.retailPrice,
      nightPrice: ov.nightPrice !== undefined ? ov.nightPrice : baseNightPrice,
      reorderPoint: ov.reorderPoint !== undefined ? ov.reorderPoint : p.reorderPoint,
      minStock: ov.minStock !== undefined ? ov.minStock : p.minStock,
      shelfCapacity: ov.shelfCapacity !== undefined ? ov.shelfCapacity : p.shelfCapacity,
      caseSize: ov.caseSize !== undefined ? normalizeCaseSize(ov.caseSize) : baseCaseSize,
      upc: ov.upc !== undefined ? ov.upc : p.upc,
      alternateSkus: ov.alternateSkus !== undefined ? ov.alternateSkus : (p.alternateSkus ?? []),
      discontinued: ov.discontinued !== undefined ? ov.discontinued : Boolean(p.discontinued),
    };
  });
}

export function normalizeCaseSize(val: number | null | undefined): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 1) return 1;
  return Math.max(1, Math.round(num));
}

export function normalizeVendorKey(vendorIdOrName: string): string {
  return vendorIdOrName.trim().toUpperCase();
}

export function inferDefaultVendorType(
  vendorName: string,
  hasNegativeOnly = false
): VendorType {
  const lower = vendorName.trim().toLowerCase();
  if (/(theft|stolen|shrink|pilfer|missing)/.test(lower)) return 'theft';
  if (/(break|spoil|damage|waste|spill|broken|loss)/.test(lower)) return 'breakage';
  if (/(bar|rest|kitchen|dining|lounge|banquet|patio|dept|house|cafe|grill|pub)/.test(lower)) {
    return 'department';
  }
  if (hasNegativeOnly) return 'department';
  return 'supplier';
}

export function resolveVendorName(
  vendorId: string,
  fallbackName: string,
  vendorNames: Record<string, string>
): string {
  const idKey = normalizeVendorKey(vendorId);
  if (idKey && vendorNames[idKey]) return vendorNames[idKey];
  const nameKey = normalizeVendorKey(fallbackName);
  if (nameKey && vendorNames[nameKey]) return vendorNames[nameKey];
  return fallbackName.trim() || vendorId.trim() || 'General';
}

export function resolveVendorType(
  vendorId: string,
  vendorName: string,
  vendorTypes: Record<string, VendorType>,
  hasNegativeOnly = false
): VendorType {
  const idKey = normalizeVendorKey(vendorId);
  if (idKey && vendorTypes[idKey]) return vendorTypes[idKey];
  const nameKey = normalizeVendorKey(vendorName);
  if (nameKey && vendorTypes[nameKey]) return vendorTypes[nameKey];
  return inferDefaultVendorType(`${vendorId} ${vendorName}`, hasNegativeOnly);
}

export interface VendorSummaryRow {
  vendorKey: string;
  vendorId: string;
  vendorName: string;
  vendorType: VendorType;
  skuCount: number;
  receivedUnits: number;
  receivedCost: number;
  outgoingUnits: number;
  outgoingCost: number;
  transactionCount: number;
}

export function buildVendorSummary(
  products: ProductRecord[],
  movements: MovementRecord[],
  vendorTypes: Record<string, VendorType>,
  vendorNames: Record<string, string> = {}
): VendorSummaryRow[] {
  const map = new Map<
    string,
    {
      vendorId: string;
      vendorName: string;
      skus: Set<string>;
      receivedUnits: number;
      receivedCost: number;
      outgoingUnits: number;
      outgoingCost: number;
      transactionCount: number;
    }
  >();

  const ensure = (rawId: string, rawName: string) => {
    const cleanId = rawId.trim();
    const cleanName = rawName.trim() || cleanId || 'General';
    const key = normalizeVendorKey(cleanId || cleanName);
    let entry = map.get(key);
    if (!entry) {
      entry = {
        vendorId: cleanId || key,
        vendorName: cleanName,
        skus: new Set<string>(),
        receivedUnits: 0,
        receivedCost: 0,
        outgoingUnits: 0,
        outgoingCost: 0,
        transactionCount: 0,
      };
      map.set(key, entry);
    } else {
      if (cleanId && (!entry.vendorId || entry.vendorId === entry.vendorName.toUpperCase())) {
        entry.vendorId = cleanId;
      }
      if (cleanName && cleanName.toUpperCase() !== entry.vendorId.toUpperCase()) {
        entry.vendorName = cleanName;
      }
    }
    return { key, entry };
  };

  for (const p of products) {
    if (!p.vendorId && !p.vendor) continue;
    const { entry } = ensure(p.vendorId ?? '', p.vendor);
    entry.skus.add(p.sku.toUpperCase());
  }

  for (const m of movements) {
    const { entry } = ensure(m.vendorId ?? '', m.source);
    entry.transactionCount += 1;
    entry.skus.add(m.sku.toUpperCase());
    if (m.qty >= 0) {
      entry.receivedUnits += m.qty;
      entry.receivedCost += m.extCost;
    } else {
      entry.outgoingUnits += Math.abs(m.qty);
      entry.outgoingCost += m.extCost;
    }
  }

  const rows: VendorSummaryRow[] = [];
  for (const [key, entry] of map.entries()) {
    const hasNegativeOnly = entry.outgoingUnits > 0 && entry.receivedUnits === 0;
    const displayName = resolveVendorName(entry.vendorId, entry.vendorName, vendorNames);
    rows.push({
      vendorKey: key,
      vendorId: entry.vendorId,
      vendorName: displayName,
      vendorType: resolveVendorType(entry.vendorId, displayName, vendorTypes, hasNegativeOnly),
      skuCount: entry.skus.size,
      receivedUnits: Number(entry.receivedUnits.toFixed(2)),
      receivedCost: Number(entry.receivedCost.toFixed(2)),
      outgoingUnits: Number(entry.outgoingUnits.toFixed(2)),
      outgoingCost: Number(entry.outgoingCost.toFixed(2)),
      transactionCount: entry.transactionCount,
    });
  }

  return rows.sort(
    (a, b) =>
      b.receivedCost + b.outgoingCost - (a.receivedCost + a.outgoingCost) ||
      a.vendorId.localeCompare(b.vendorId)
  );
}

export function resolveDateBounds(
  filter: DateRangeFilter,
  referenceDates: string[]
): { start: string; end: string; spanDays: number } {
  let earliestDataDate = '';
  let latestDataDate = '';
  for (let i = 0; i < referenceDates.length; i++) {
    const d = referenceDates[i];
    if (d.length === 10 && d.charCodeAt(4) === 45 && d.charCodeAt(7) === 45 && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
      if (!earliestDataDate || d < earliestDataDate) earliestDataDate = d;
      if (!latestDataDate || d > latestDataDate) latestDataDate = d;
    }
  }
  if (!latestDataDate) {
    latestDataDate = new Date().toISOString().slice(0, 10);
    earliestDataDate = latestDataDate;
  }

  if (filter.preset === 'custom') {
    const start = filter.startDate || earliestDataDate;
    const end = filter.endDate || latestDataDate;
    const span = Math.max(1, daysBetween(start, end) + 1);
    return { start, end, spanDays: span };
  }

  if (filter.preset === 'all') {
    const span = Math.max(1, daysBetween(earliestDataDate, latestDataDate) + 1);
    return { start: '', end: '', spanDays: span };
  }

  const end = latestDataDate;
  const endObj = new Date(`${end}T00:00:00Z`);

  if (filter.preset === 'ytd') {
    const start = `${endObj.getUTCFullYear()}-01-01`;
    return { start, end, spanDays: Math.max(1, daysBetween(start, end) + 1) };
  }

  const daysBack =
    filter.preset === '24h' ? 0 : filter.preset === '7d' ? 6 : filter.preset === '30d' ? 29 : 89;
  const startObj = new Date(endObj.getTime() - daysBack * 86400000);
  const start = startObj.toISOString().slice(0, 10);
  return { start, end, spanDays: daysBack + 1 };
}

export function daysBetween(startIso: string, endIso: string): number {
  const s = Date.parse(`${startIso}T00:00:00Z`);
  const e = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 30;
  return Math.max(0, Math.round((e - s) / 86400000));
}

export function filterByDateRange<T extends { date: string }>(
  records: T[],
  start: string,
  end: string
): T[] {
  if (!start && !end) return records;
  return records.filter((rec) => {
    if (!rec.date) return false;
    if (start && rec.date < start) return false;
    if (end && rec.date > end) return false;
    return true;
  });
}

function getSaleTimestampMs(sale: SalesRecord): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sale.date)) return null;
  if (!sale.time || !/^\d{2}:\d{2}:\d{2}$/.test(sale.time)) return null;
  const ts = Date.parse(`${sale.date}T${sale.time}Z`);
  return Number.isFinite(ts) ? ts : null;
}

function formatUtcTimestampCompact(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function filterSalesByDateFilter(
  sales: SalesRecord[],
  filter: DateRangeFilter,
  bounds: { start: string; end: string }
): SalesRecord[] {
  if (filter.preset !== '24h') {
    return filterByDateRange(sales, bounds.start, bounds.end);
  }

  let latestTs: number | null = null;
  let latestDate = '';
  for (const s of sales) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(s.date) && s.date > latestDate) {
      latestDate = s.date;
    }
    const ts = getSaleTimestampMs(s);
    if (ts !== null && (latestTs === null || ts > latestTs)) {
      latestTs = ts;
    }
  }

  if (latestTs !== null) {
    const cutoffTs = latestTs - 86400000;
    const latestTsDate = new Date(latestTs).toISOString().slice(0, 10);
    return sales.filter((s) => {
      const ts = getSaleTimestampMs(s);
      if (ts !== null) {
        return ts >= cutoffTs && ts <= latestTs!;
      }
      return s.date === latestTsDate;
    });
  }

  const targetDate = latestDate || bounds.end;
  if (!targetDate) return sales;
  return sales.filter((s) => s.date === targetDate);
}

export function resolveSales24hWindowLabel(
  sales: SalesRecord[],
  bounds: { start: string; end: string }
): string {
  let latestTs: number | null = null;
  let latestDate = '';
  for (const s of sales) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(s.date) && s.date > latestDate) {
      latestDate = s.date;
    }
    const ts = getSaleTimestampMs(s);
    if (ts !== null && (latestTs === null || ts > latestTs)) {
      latestTs = ts;
    }
  }

  if (latestTs !== null) {
    return `Last 24 Hours (${formatUtcTimestampCompact(latestTs - 86400000)} to ${formatUtcTimestampCompact(latestTs)})`;
  }
  const targetDate = latestDate || bounds.end;
  return targetDate ? `Last 24 Hours (${targetDate})` : 'Last 24 Hours';
}


export function computeStockHealth(
  onHand: number,
  reorderPoint: number,
  defaultLowStockThreshold: number,
  minStock?: number
): StockHealth {
  if (onHand < 0) return 'negative';
  if (onHand === 0) return 'out_of_stock';
  const effectiveMin = typeof minStock === 'number' && minStock > 0 ? minStock : 0;
  const threshold =
    effectiveMin > 0
      ? effectiveMin
      : reorderPoint > 0
        ? reorderPoint
        : defaultLowStockThreshold;
  if (onHand <= threshold) return 'low_stock';
  return 'in_stock';
}

export function buildEnrichedInventory(params: {
  products: ProductRecord[];
  sales: SalesRecord[];
  trendSales?: SalesRecord[];
  movements: MovementRecord[];
  vendorLookupMovements?: MovementRecord[];
  vendorTypes?: Record<string, VendorType>;
  vendorNames?: Record<string, string>;
  classAMaxPct: number;
  classBMaxPct: number;
  lowStockThreshold: number;
  periodDays: number;
  skuLinks?: Record<string, string>;
  deletedSkus?: string[];
  archivedSkus?: string[];
}): EnrichedSkuItem[] {
  const {
    products,
    sales,
    trendSales,
    movements,
    vendorLookupMovements,
    vendorTypes = {},
    vendorNames = {},
    classAMaxPct,
    classBMaxPct,
    lowStockThreshold,
    periodDays,
    skuLinks = {},
    deletedSkus = [],
    archivedSkus = [],
  } = params;

  const deletedSet = new Set<string>(deletedSkus.map((s) => normalizeSkuKey(s)).filter(Boolean));
  const archivedSet = new Set<string>(archivedSkus.map((s) => normalizeSkuKey(s)).filter(Boolean));
  const activeProducts =
    deletedSet.size > 0
      ? products.filter((p) => !deletedSet.has(normalizeSkuKey(p.sku)))
      : products;

  const aliasMap = buildSkuAliasMap(activeProducts, skuLinks);

  // First pass: index all active raw products by normalized SKU
  const rawProdByKey = new Map<string, ProductRecord>();
  for (const p of activeProducts) {
    rawProdByKey.set(normalizeSkuKey(p.sku), p);
  }

  // Second pass: build primary catalog map & fold linked old items into their primary SKU
  const skuMap = new Map<string, ProductRecord>();
  const linkedByPrimary = new Map<string, LinkedSkuRef[]>();
  const altSkusByPrimary = new Map<string, Set<string>>();

  const addAlt = (primaryKey: string, altSku: string) => {
    const clean = altSku.trim();
    if (!clean || normalizeSkuKey(clean) === primaryKey) return;
    let set = altSkusByPrimary.get(primaryKey);
    if (!set) {
      set = new Set<string>();
      altSkusByPrimary.set(primaryKey, set);
    }
    const upper = normalizeSkuKey(clean);
    for (const existing of set) {
      if (normalizeSkuKey(existing) === upper) return;
    }
    set.add(clean);
  };

  for (const p of activeProducts) {
    const key = normalizeSkuKey(p.sku);
    const targetKey = aliasMap.get(key);
    // Only merge into targetKey if the target product actually exists in the catalog
    if (targetKey && targetKey !== key && rawProdByKey.has(targetKey)) {
      const list = linkedByPrimary.get(targetKey) ?? [];
      list.push({ sku: p.sku, name: formatItemName(p.name) || p.name, onHand: p.onHand });
      linkedByPrimary.set(targetKey, list);
      for (const alt of p.alternateSkus ?? []) {
        addAlt(targetKey, alt);
      }
      continue;
    }

    skuMap.set(key, {
      ...p,
      name: formatItemName(p.name) || p.name,
      liquorType: p.liquorType ?? '',
      alternateSkus: [...(p.alternateSkus ?? [])],
    });
    for (const alt of p.alternateSkus ?? []) {
      addAlt(key, alt);
    }
  }

  // Merge on-hand quantities and fallback cost/liquorType from linked old items into primary SKU
  for (const [primaryKey, linkedList] of linkedByPrimary.entries()) {
    const primary = skuMap.get(primaryKey);
    if (!primary) continue;
    let combinedOnHand = primary.onHand;
    for (const ref of linkedList) {
      combinedOnHand += ref.onHand;
      const oldProd = rawProdByKey.get(normalizeSkuKey(ref.sku));
      if (oldProd) {
        if (primary.unitCost <= 0 && oldProd.unitCost > 0) primary.unitCost = oldProd.unitCost;
        if (primary.retailPrice <= 0 && oldProd.retailPrice > 0) {
          primary.retailPrice = oldProd.retailPrice;
        }
        if ((Number(primary.nightPrice) || 0) <= 0 && (Number(oldProd.nightPrice) || 0) > 0) {
          primary.nightPrice = Number(oldProd.nightPrice) || 0;
        }
        if (!primary.liquorType && oldProd.liquorType) primary.liquorType = oldProd.liquorType;
      }
    }
    primary.onHand = Number(combinedOnHand.toFixed(3));
  }

  // Also ensure any manually linked old SKU whose source isn't in product.dbf still appears in linkedItems
  for (const [rawOld, rawTarget] of Object.entries(skuLinks)) {
    const oldKey = normalizeSkuKey(rawOld);
    const primaryKey = resolveCanonicalSkuKey(rawTarget, skuLinks);
    if (!oldKey || !primaryKey || oldKey === primaryKey) continue;
    if (!skuMap.has(primaryKey)) continue;
    if (rawProdByKey.has(oldKey)) continue;
    const list = linkedByPrimary.get(primaryKey) ?? [];
    if (!list.some((r) => normalizeSkuKey(r.sku) === oldKey)) {
      list.push({ sku: oldKey, name: 'Historical SKU', onHand: 0 });
      linkedByPrimary.set(primaryKey, list);
    }
  }

  // Aggregate sales by canonical SKU (rolling up linked old SKUs & alternate SKUs)
  const salesAgg = new Map<string, { units: number; revenue: number; cogs: number; name: string }>();
  for (const s of sales) {
    const rawKey = normalizeSkuKey(s.sku);
    const mapped = aliasMap.get(rawKey);
    const key = mapped && skuMap.has(mapped) ? mapped : rawKey;

    const cur = salesAgg.get(key) ?? { units: 0, revenue: 0, cogs: 0, name: s.name };
    cur.units += s.qty;
    cur.revenue += s.revenue;
    cur.cogs += s.cost;
    salesAgg.set(key, cur);

    // Ensure SKUs seen in invoice.dbf but missing from product.dbf still appear in analytics
    if (s.sku !== 'UNASSIGNED' && !deletedSet.has(key) && !deletedSet.has(rawKey)) {
      const soldPrice = s.unitPrice > 0 ? s.unitPrice : Number(s.nightPrice) || 0;
      const isDaySale = getSaleShift(s) === 'day';
      const existingUncat = skuMap.get(key);
      if (!existingUncat) {
        skuMap.set(key, {
          sku: s.sku,
          name: formatItemName(s.name) || s.name,
          liquorType: '',
          category: 'Uncataloged',
          vendorId: '',
          vendor: 'Unknown',
          onHand: 0,
          unitCost: s.unitCost,
          retailPrice: isDaySale ? soldPrice : 0,
          nightPrice: isDaySale ? 0 : soldPrice,
          reorderPoint: 0,
          caseSize: 1,
          upc: '',
          alternateSkus: [],
        });
      } else if (existingUncat.category === 'Uncataloged') {
        if (isDaySale && existingUncat.retailPrice <= 0 && soldPrice > 0) {
          existingUncat.retailPrice = soldPrice;
        } else if (!isDaySale && (existingUncat.nightPrice || 0) <= 0 && soldPrice > 0) {
          existingUncat.nightPrice = soldPrice;
        }
      }
    }
  }

  // Determine whether each vendor key only has negative (outgoing) movements across all synced data,
  // matching buildVendorSummaries so default department classification stays consistent.
  const vendorSourceMovements = vendorLookupMovements ?? movements;
  const vendorDirectionMap = new Map<string, { received: number; outgoing: number }>();
  for (const m of vendorSourceMovements) {
    const rawId = (m.vendorId || m.source || 'GENERAL').trim();
    const vKey = normalizeVendorKey(rawId) || 'GENERAL';
    let dir = vendorDirectionMap.get(vKey);
    if (!dir) {
      dir = { received: 0, outgoing: 0 };
      vendorDirectionMap.set(vKey, dir);
    }
    if (m.qty >= 0) dir.received += m.qty;
    else dir.outgoing += Math.abs(m.qty);
  }

  // Aggregate movements (po_hi.dbf) by canonical SKU: positive = received, negative = transferred/loss
  const moveAgg = new Map<
    string,
    {
      receivedUnits: number;
      receivedCost: number;
      transferOutUnits: number;
      transferOutCost: number;
      deptTransferOutUnits: number;
      deptTransferOutCost: number;
    }
  >();
  for (const m of movements) {
    const rawKey = normalizeSkuKey(m.sku);
    const mapped = aliasMap.get(rawKey);
    const key = mapped && skuMap.has(mapped) ? mapped : rawKey;

    const cur = moveAgg.get(key) ?? {
      receivedUnits: 0,
      receivedCost: 0,
      transferOutUnits: 0,
      transferOutCost: 0,
      deptTransferOutUnits: 0,
      deptTransferOutCost: 0,
    };
    if (m.qty >= 0) {
      cur.receivedUnits += m.qty;
      cur.receivedCost += m.extCost;
    } else {
      const outQty = Math.abs(m.qty);
      const outCost = Math.abs(m.extCost);
      cur.transferOutUnits += outQty;
      cur.transferOutCost += outCost;

      const rawId = (m.vendorId || m.source || 'GENERAL').trim();
      const vKey = normalizeVendorKey(rawId) || 'GENERAL';
      const dir = vendorDirectionMap.get(vKey);
      const hasNegativeOnly = Boolean(dir && dir.outgoing > 0 && dir.received === 0);
      const displayName = resolveVendorName(rawId, m.source || rawId, vendorNames);
      const vType = resolveVendorType(rawId, displayName, vendorTypes, hasNegativeOnly);
      if (vType === 'department') {
        cur.deptTransferOutUnits += outQty;
        cur.deptTransferOutCost += outCost;
      }
    }
    moveAgg.set(key, cur);
  }

  // Track latest positive receipt vendor across all synced movements (not limited to current date window)
  const vendorBackfill = new Map<
    string,
    { lastVendorId: string; lastVendorSource: string; lastVendorDate: string }
  >();
  for (const m of vendorSourceMovements) {
    if (m.qty <= 0) continue;
    const mVid = String(m.vendorId ?? '').trim();
    const mSrc = String(m.source ?? '').trim();
    if (!mVid && !mSrc) continue;
    const rawKey = normalizeSkuKey(m.sku);
    const mapped = aliasMap.get(rawKey);
    const key = mapped && skuMap.has(mapped) ? mapped : rawKey;
    const existing = vendorBackfill.get(key);
    if (!existing || (m.date && m.date >= existing.lastVendorDate)) {
      vendorBackfill.set(key, {
        lastVendorId: mVid || mSrc,
        lastVendorSource: mSrc || mVid,
        lastVendorDate: m.date || existing?.lastVendorDate || '',
      });
    }
  }

  // Pre-compute bulk recent-vs-prior sales trends across synced sales (single linear pass)
  const { trendsBySku, windowDays: defaultTrendWindowDays } = computeBulkSalesTrends(
    trendSales ?? sales,
    (rawSku) => {
      const rk = normalizeSkuKey(rawSku);
      const mapped = aliasMap.get(rk);
      return mapped && skuMap.has(mapped) ? mapped : rk;
    }
  );

  const rawItems: EnrichedSkuItem[] = [];
  let totalRevenue = 0;

  const safePeriodDays = Math.max(1, periodDays);
  const annualizationFactor = 365 / safePeriodDays;

  for (const [key, prod] of skuMap.entries()) {
    const s = salesAgg.get(key) ?? { units: 0, revenue: 0, cogs: 0, name: prod.name };
    const mv = moveAgg.get(key) ?? {
      receivedUnits: 0,
      receivedCost: 0,
      transferOutUnits: 0,
      transferOutCost: 0,
      deptTransferOutUnits: 0,
      deptTransferOutCost: 0,
    };
    const vb = vendorBackfill.get(key);
    const trend = trendsBySku.get(key);

    const existingVendorId = String(prod.vendorId ?? '').trim();
    const existingVendor = String(prod.vendor ?? '').trim();
    const isGenericVendor =
      !existingVendor ||
      existingVendor.toLowerCase() === 'general' ||
      existingVendor.toLowerCase() === 'unknown';
    const effectiveVendorId =
      existingVendorId ||
      (!isGenericVendor ? existingVendor.toUpperCase().slice(0, 48) : '') ||
      vb?.lastVendorId ||
      '';
    const effectiveVendor =
      (!isGenericVendor ? existingVendor : '') ||
      vb?.lastVendorSource ||
      effectiveVendorId ||
      'General';

    const inventoryValue = prod.onHand * prod.unitCost;
    const positiveInvValue = Math.max(0, inventoryValue);
    const effectiveCogs = s.cogs > 0 ? s.cogs : s.units * prod.unitCost;
    const grossProfit = s.revenue - effectiveCogs;
    const nightPrice = Number(prod.nightPrice) || 0;
    const defaultPrice = getDefaultPrice({ retailPrice: prod.retailPrice, nightPrice });
    const marginPct = defaultPrice > 0 ? ((defaultPrice - prod.unitCost) / defaultPrice) * 100 : 0;

    // Annualized inventory turnover:
    // Primary formula: Annualized COGS / On-hand Inventory Value
    // Fallback if cost is 0: Annualized Units Sold / On-hand Units
    let turnoverRate = 0;
    if (positiveInvValue > 0 && effectiveCogs > 0) {
      turnoverRate = (effectiveCogs * annualizationFactor) / positiveInvValue;
    } else if (prod.onHand > 0 && s.units > 0) {
      turnoverRate = (s.units * annualizationFactor) / prod.onHand;
    }

    const daysOnHand = turnoverRate > 0.01 ? Math.min(9999, Math.round(365 / turnoverRate)) : null;

    totalRevenue += Math.max(0, s.revenue);

    rawItems.push({
      ...prod,
      archived: archivedSet.has(key),
      nightPrice,
      vendorId: effectiveVendorId,
      vendor: effectiveVendor,
      alternateSkus: Array.from(altSkusByPrimary.get(key) ?? []),
      linkedItems: linkedByPrimary.get(key) ?? [],
      inventoryValue: Number(inventoryValue.toFixed(2)),
      marginPct: Number(marginPct.toFixed(1)),
      stockHealth: computeStockHealth(prod.onHand, prod.reorderPoint, lowStockThreshold, prod.minStock),
      salesUnits: Number(s.units.toFixed(2)),
      salesRevenue: Number(s.revenue.toFixed(2)),
      salesCogs: Number(effectiveCogs.toFixed(2)),
      grossProfit: Number(grossProfit.toFixed(2)),
      receivedUnits: Number(mv.receivedUnits.toFixed(2)),
      receivedCost: Number(mv.receivedCost.toFixed(2)),
      transferOutUnits: Number(mv.transferOutUnits.toFixed(2)),
      transferOutCost: Number(mv.transferOutCost.toFixed(2)),
      deptTransferOutUnits: Number(mv.deptTransferOutUnits.toFixed(2)),
      deptTransferOutCost: Number(mv.deptTransferOutCost.toFixed(2)),
      abcTier: 'C',
      revenueSharePct: 0,
      cumulativeRevenuePct: 100,
      turnoverRate: Number(turnoverRate.toFixed(2)),
      daysOnHand,
      salesTrend: trend?.direction ?? 'none',
      salesTrendPct: trend?.changePct ?? null,
      salesTrendRecentUnits: trend?.recentUnits ?? 0,
      salesTrendPriorUnits: trend?.priorUnits ?? 0,
      salesTrendWindowDays: trend?.windowDays ?? defaultTrendWindowDays,
    });
  }

  // Sort descending by salesRevenue for Pareto ABC classification
  rawItems.sort((a, b) => b.salesRevenue - a.salesRevenue || b.inventoryValue - a.inventoryValue);

  let cumulative = 0;
  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    const positiveRev = Math.max(0, item.salesRevenue);
    const share = totalRevenue > 0 ? (positiveRev / totalRevenue) * 100 : 0;
    const prevCumulative = cumulative;
    cumulative = Math.min(100, cumulative + share);

    let tier: AbcTier = 'C';
    if (totalRevenue > 0 && positiveRev > 0) {
      if (prevCumulative < classAMaxPct) {
        tier = 'A';
      } else if (prevCumulative < classBMaxPct) {
        tier = 'B';
      } else {
        tier = 'C';
      }
    }

    item.abcTier = tier;
    item.revenueSharePct = Number(share.toFixed(2));
    item.cumulativeRevenuePct = Number(cumulative.toFixed(2));
  }

  return rawItems;
}

export interface TimeSeriesPoint {
  bucket: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  units: number;
}

const ISO_DOW_CACHE = new Map<string, number>();
const ISO_WEEK_MONDAY_CACHE = new Map<string, string>();

function getCachedIsoDow(dateStr: string): number {
  let cached = ISO_DOW_CACHE.get(dateStr);
  if (cached !== undefined) return cached;
  if (dateStr.length !== 10 || dateStr.charCodeAt(4) !== 45 || dateStr.charCodeAt(7) !== 45) {
    ISO_DOW_CACHE.set(dateStr, -1);
    return -1;
  }
  const dt = new Date(`${dateStr}T00:00:00Z`);
  const dow = Number.isNaN(dt.getTime()) ? -1 : dt.getUTCDay();
  ISO_DOW_CACHE.set(dateStr, dow);
  return dow;
}

function getCachedIsoWeekMonday(dateStr: string): string {
  let cached = ISO_WEEK_MONDAY_CACHE.get(dateStr);
  if (cached !== undefined) return cached;
  const dt = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) {
    ISO_WEEK_MONDAY_CACHE.set(dateStr, dateStr);
    return dateStr;
  }
  const day = dt.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  const monday = new Date(dt.getTime() - diff * 86400000);
  cached = monday.toISOString().slice(0, 10);
  ISO_WEEK_MONDAY_CACHE.set(dateStr, cached);
  return cached;
}

export function buildSalesTimeSeries(
  sales: SalesRecord[],
  granularity: 'day' | 'week' | 'month'
): TimeSeriesPoint[] {
  const buckets = new Map<string, TimeSeriesPoint>();

  for (const s of sales) {
    if (!s.date) continue;
    let key = s.date;
    if (granularity === 'month') {
      key = s.date.slice(0, 7);
    } else if (granularity === 'week') {
      key = getCachedIsoWeekMonday(s.date);
    }

    let cur = buckets.get(key);
    if (!cur) {
      cur = {
        bucket: key,
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        units: 0,
      };
      buckets.set(key, cur);
    }
    cur.revenue += s.revenue;
    cur.cogs += s.cost;
    cur.grossProfit += s.revenue - s.cost;
    cur.units += s.qty;
  }

  return Array.from(buckets.values())
    .sort((a, b) => compareAscii(a.bucket, b.bucket))
    .map((pt) => ({
      bucket: pt.bucket,
      revenue: Number(pt.revenue.toFixed(2)),
      cogs: Number(pt.cogs.toFixed(2)),
      grossProfit: Number(pt.grossProfit.toFixed(2)),
      units: Number(pt.units.toFixed(2)),
    }));
}

export function formatCurrency(value: number): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return value < 0 ? `-${formatted}` : formatted;
}

export function formatCompactCurrency(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return formatCurrency(value);
}

export function formatNumber(value: number, maxDecimals = 2): string {
  return value.toLocaleString('en-US', {
    maximumFractionDigits: maxDecimals,
  });
}

export type OrderPriority = 'urgent' | 'soon' | 'planned';

export interface OrderSuggestionItem {
  item: EnrichedSkuItem;
  vendorKey: string;
  vendorId: string;
  vendorName: string;
  vendorType: VendorType;
  dailySalesRate: number;
  dailyTransferRate: number;
  dailyDemand: number;
  daysUntilStockout: number | null;
  targetStock: number;
  caseSize: number;
  rawNeededQty: number;
  suggestedQty: number;
  estimatedCost: number;
  priority: OrderPriority;
  reason: string;
}

export function buildOrderSuggestions(params: {
  items: EnrichedSkuItem[];
  periodDays: number;
  targetDaysCover: number;
  leadTimeDays: number;
  includeTransfersInDemand: boolean;
  includeNonSuppliers: boolean;
  vendorTypes: Record<string, VendorType>;
  vendorNames: Record<string, string>;
}): OrderSuggestionItem[] {
  const {
    items,
    periodDays,
    targetDaysCover,
    leadTimeDays,
    includeTransfersInDemand,
    includeNonSuppliers,
    vendorTypes,
    vendorNames,
  } = params;

  const safePeriod = Math.max(1, periodDays);
  const safeCover = Math.max(1, targetDaysCover);
  const safeLead = Math.max(0, leadTimeDays);
  const totalCoverDays = safeCover + safeLead;

  const suggestions: OrderSuggestionItem[] = [];

  for (const item of items) {
    if (item.discontinued || item.archived) continue;

    const rawVendorId = (item.vendorId ?? '').trim();
    const displayVendor = resolveVendorName(rawVendorId, item.vendor, vendorNames);
    const vKey = normalizeVendorKey(rawVendorId || displayVendor);
    const vType = resolveVendorType(rawVendorId, displayVendor, vendorTypes);

    if (!includeNonSuppliers && vType !== 'supplier') continue;

    const dailySalesRate = Math.max(0, item.salesUnits) / safePeriod;
    const dailyTransferRate = Math.max(0, item.transferOutUnits) / safePeriod;
    const dailyDemand = includeTransfersInDemand
      ? dailySalesRate + dailyTransferRate
      : dailySalesRate;

    const velocityTarget = dailyDemand > 0 ? Math.ceil(dailyDemand * totalCoverDays) : 0;
    const configuredMin = Math.max(
      typeof item.minStock === 'number' && item.minStock > 0 ? item.minStock : 0,
      item.reorderPoint > 0 ? item.reorderPoint : 0
    );
    const parTarget = configuredMin > 0 ? Math.ceil(configuredMin) : 0;
    const targetStock = Math.max(velocityTarget, parTarget);

    // Also flag negative/out-of-stock items that had reorder point or demand, or negative stock needing replenishment
    const needed = targetStock - item.onHand;
    const rawNeededQty = needed > 0 ? Math.ceil(needed) : 0;

    if (rawNeededQty <= 0) continue;

    // Case size acts as minimum order amount and rounds up to full cases
    const caseSize = normalizeCaseSize(item.caseSize);
    const suggestedQty = Math.max(caseSize, Math.ceil(rawNeededQty / caseSize) * caseSize);

    const daysUntilStockout =
      dailyDemand > 0.001 ? Math.max(0, Math.floor(item.onHand / dailyDemand)) : null;

    let priority: OrderPriority = 'planned';
    let reason = `Cover ${safeCover}d + ${safeLead}d lead`;

    if (item.onHand <= 0) {
      priority = 'urgent';
      reason = item.onHand < 0 ? 'Negative stock balance' : 'Out of stock';
    } else if (daysUntilStockout !== null && daysUntilStockout <= safeLead) {
      priority = 'urgent';
      reason = `Stockout in ~${daysUntilStockout}d (≤ ${safeLead}d lead)`;
    } else if (
      item.stockHealth === 'low_stock' ||
      (daysUntilStockout !== null && daysUntilStockout <= safeLead + 7)
    ) {
      priority = 'soon';
      reason =
        daysUntilStockout !== null
          ? `~${daysUntilStockout}d of stock left`
          : typeof item.minStock === 'number' && item.minStock > 0 && item.onHand <= item.minStock
            ? 'At or below minimum stock'
            : 'At or below reorder point';
    }

    suggestions.push({
      item,
      vendorKey: vKey || 'GENERAL',
      vendorId: rawVendorId || vKey || 'GENERAL',
      vendorName: displayVendor,
      vendorType: vType,
      dailySalesRate: Number(dailySalesRate.toFixed(2)),
      dailyTransferRate: Number(dailyTransferRate.toFixed(2)),
      dailyDemand: Number(dailyDemand.toFixed(2)),
      daysUntilStockout,
      targetStock,
      caseSize,
      rawNeededQty,
      suggestedQty,
      estimatedCost: Number((suggestedQty * item.unitCost).toFixed(2)),
      priority,
      reason,
    });
  }

  const priorityRank: Record<OrderPriority, number> = { urgent: 0, soon: 1, planned: 2 };
  const abcRank: Record<string, number> = { A: 0, B: 1, C: 2 };

  return suggestions.sort(
    (a, b) =>
      priorityRank[a.priority] - priorityRank[b.priority] ||
      (abcRank[a.item.abcTier] ?? 3) - (abcRank[b.item.abcTier] ?? 3) ||
      b.estimatedCost - a.estimatedCost
  );
}

const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareAscii(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function compareNatural(a: string, b: string): number {
  if (a === b) return 0;
  return NATURAL_COLLATOR.compare(a, b);
}

export interface SalesGroupBreakdownRow {
  groupKey: string;
  label: string;
  skuCount: number;
  unitsSold: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  revenueSharePct: number;
  items: EnrichedSkuItem[];
}

export function buildSalesGroupBreakdown(
  items: EnrichedSkuItem[],
  groupBy: 'liquorType' | 'category'
): SalesGroupBreakdownRow[] {
  const map = new Map<
    string,
    {
      label: string;
      unitsSold: number;
      revenue: number;
      cogs: number;
      grossProfit: number;
      items: EnrichedSkuItem[];
    }
  >();

  let totalPositiveRevenue = 0;

  for (const item of items) {
    if (item.salesRevenue === 0 && item.salesUnits === 0) continue;

    const rawLabel =
      groupBy === 'liquorType'
        ? (item.liquorType ?? '').trim() || 'Unassigned'
        : (item.category ?? '').trim() || 'Uncategorized';
    const key = rawLabel.toUpperCase();

    let entry = map.get(key);
    if (!entry) {
      entry = {
        label: rawLabel,
        unitsSold: 0,
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        items: [],
      };
      map.set(key, entry);
    }

    entry.unitsSold += item.salesUnits;
    entry.revenue += item.salesRevenue;
    entry.cogs += item.salesCogs;
    entry.grossProfit += item.grossProfit;
    entry.items.push(item);

    if (item.salesRevenue > 0) {
      totalPositiveRevenue += item.salesRevenue;
    }
  }

  const rows: SalesGroupBreakdownRow[] = [];
  for (const [key, entry] of map.entries()) {
    const marginPct = entry.revenue > 0 ? (entry.grossProfit / entry.revenue) * 100 : 0;
    const revenueSharePct =
      totalPositiveRevenue > 0 ? (Math.max(0, entry.revenue) / totalPositiveRevenue) * 100 : 0;
    entry.items.sort(
      (a, b) =>
        b.salesUnits - a.salesUnits ||
        b.salesRevenue - a.salesRevenue ||
        compareNatural(String(a.name ?? ''), String(b.name ?? ''))
    );

    rows.push({
      groupKey: key,
      label: entry.label,
      skuCount: entry.items.length,
      unitsSold: Number(entry.unitsSold.toFixed(2)),
      revenue: Number(entry.revenue.toFixed(2)),
      cogs: Number(entry.cogs.toFixed(2)),
      grossProfit: Number(entry.grossProfit.toFixed(2)),
      marginPct: Number(marginPct.toFixed(1)),
      revenueSharePct: Number(revenueSharePct.toFixed(1)),
      items: entry.items,
    });
  }

  return rows.sort((a, b) => b.revenue - a.revenue || a.label.localeCompare(b.label));
}

export function buildSkuTransactionCounts(
  sales: SalesRecord[],
  items: EnrichedSkuItem[]
): Record<string, number> {
  const aliasToCanonical = new Map<string, string>();
  for (const item of items) {
    const canonical = normalizeSkuKey(item.sku);
    if (!canonical) continue;
    aliasToCanonical.set(canonical, canonical);
    for (const alt of item.alternateSkus ?? []) {
      const k = normalizeSkuKey(alt);
      if (k) aliasToCanonical.set(k, canonical);
    }
    for (const linked of item.linkedItems ?? []) {
      const k = normalizeSkuKey(linked.sku);
      if (k) aliasToCanonical.set(k, canonical);
    }
  }

  const invoiceSets = new Map<string, Set<string>>();
  const lineFallbacks = new Map<string, number>();

  for (const s of sales) {
    const rawKey = normalizeSkuKey(s.sku);
    if (!rawKey) continue;
    const key = aliasToCanonical.get(rawKey) ?? rawKey;
    const inv = String(s.invoiceNo ?? '').trim();
    if (inv) {
      let set = invoiceSets.get(key);
      if (!set) {
        set = new Set<string>();
        invoiceSets.set(key, set);
      }
      set.add(inv);
    } else {
      lineFallbacks.set(key, (lineFallbacks.get(key) ?? 0) + 1);
    }
  }

  const out: Record<string, number> = {};
  const allKeys = new Set<string>([...invoiceSets.keys(), ...lineFallbacks.keys()]);
  for (const key of allKeys) {
    out[key] = (invoiceSets.get(key)?.size ?? 0) + (lineFallbacks.get(key) ?? 0);
  }
  return out;
}

export interface VendorSalesBreakdownRow {
  vendorKey: string;
  vendorId: string;
  vendorName: string;
  vendorType: VendorType;
  skuCount: number;
  unitsSold: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  revenueSharePct: number;
  items: EnrichedSkuItem[];
}

export function buildVendorSalesBreakdown(
  items: EnrichedSkuItem[],
  vendorNames: Record<string, string>,
  vendorTypes: Record<string, VendorType>
): VendorSalesBreakdownRow[] {
  const map = new Map<
    string,
    {
      vendorId: string;
      vendorName: string;
      vendorType: VendorType;
      unitsSold: number;
      revenue: number;
      cogs: number;
      grossProfit: number;
      items: EnrichedSkuItem[];
    }
  >();

  let totalPositiveRevenue = 0;

  for (const item of items) {
    if (item.salesRevenue === 0 && item.salesUnits === 0) continue;

    const rawVendorId = (item.vendorId ?? '').trim();
    const displayName = resolveVendorName(rawVendorId, item.vendor, vendorNames);
    const vKey = normalizeVendorKey(rawVendorId || displayName) || 'GENERAL';
    const vType = resolveVendorType(rawVendorId, displayName, vendorTypes);

    let entry = map.get(vKey);
    if (!entry) {
      entry = {
        vendorId: rawVendorId || vKey,
        vendorName: displayName,
        vendorType: vType,
        unitsSold: 0,
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        items: [],
      };
      map.set(vKey, entry);
    }

    entry.unitsSold += item.salesUnits;
    entry.revenue += item.salesRevenue;
    entry.cogs += item.salesCogs;
    entry.grossProfit += item.grossProfit;
    entry.items.push(item);

    if (item.salesRevenue > 0) {
      totalPositiveRevenue += item.salesRevenue;
    }
  }

  const rows: VendorSalesBreakdownRow[] = [];
  for (const [key, entry] of map.entries()) {
    const marginPct = entry.revenue > 0 ? (entry.grossProfit / entry.revenue) * 100 : 0;
    const revenueSharePct =
      totalPositiveRevenue > 0 ? (Math.max(0, entry.revenue) / totalPositiveRevenue) * 100 : 0;
    entry.items.sort((a, b) => b.salesRevenue - a.salesRevenue || b.salesUnits - a.salesUnits);

    rows.push({
      vendorKey: key,
      vendorId: entry.vendorId,
      vendorName: entry.vendorName,
      vendorType: entry.vendorType,
      skuCount: entry.items.length,
      unitsSold: Number(entry.unitsSold.toFixed(2)),
      revenue: Number(entry.revenue.toFixed(2)),
      cogs: Number(entry.cogs.toFixed(2)),
      grossProfit: Number(entry.grossProfit.toFixed(2)),
      marginPct: Number(marginPct.toFixed(1)),
      revenueSharePct: Number(revenueSharePct.toFixed(1)),
      items: entry.items,
    });
  }

  return rows.sort((a, b) => b.revenue - a.revenue || compareNatural(a.vendorId, b.vendorId));
}

export interface DayOfWeekSalesRow {
  dayIndex: number; // 0=Sun..6=Sat
  dayLabel: string;
  shortLabel: string;
  activeDaysCount: number;
  totalRevenue: number;
  avgDailyRevenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  unitsSold: number;
  invoiceCount: number;
  avgBasket: number;
}

const WEEKDAY_META: { dayLabel: string; shortLabel: string }[] = [
  { dayLabel: 'Sunday', shortLabel: 'Sun' },
  { dayLabel: 'Monday', shortLabel: 'Mon' },
  { dayLabel: 'Tuesday', shortLabel: 'Tue' },
  { dayLabel: 'Wednesday', shortLabel: 'Wed' },
  { dayLabel: 'Thursday', shortLabel: 'Thu' },
  { dayLabel: 'Friday', shortLabel: 'Fri' },
  { dayLabel: 'Saturday', shortLabel: 'Sat' },
];

export function buildDayOfWeekSales(sales: SalesRecord[]): DayOfWeekSalesRow[] {
  const buckets = WEEKDAY_META.map((meta, idx) => ({
    dayIndex: idx,
    dayLabel: meta.dayLabel,
    shortLabel: meta.shortLabel,
    dates: new Set<string>(),
    invoices: new Set<string>(),
    revenue: 0,
    cogs: 0,
    unitsSold: 0,
  }));

  for (const s of sales) {
    if (!s.date) continue;
    const dow = getCachedIsoDow(s.date);
    if (dow < 0 || dow > 6) continue;
    const b = buckets[dow];
    b.dates.add(s.date);
    if (s.invoiceNo) b.invoices.add(`${s.date}|${s.invoiceNo}`);
    b.revenue += s.revenue;
    b.cogs += s.cost;
    b.unitsSold += s.qty;
  }

  return buckets.map((b) => {
    const activeDaysCount = b.dates.size;
    const invoiceCount = b.invoices.size;
    const grossProfit = b.revenue - b.cogs;
    const marginPct = b.revenue > 0 ? (grossProfit / b.revenue) * 100 : 0;
    const avgDailyRevenue = activeDaysCount > 0 ? b.revenue / activeDaysCount : 0;
    const avgBasket = invoiceCount > 0 ? b.revenue / invoiceCount : 0;

    return {
      dayIndex: b.dayIndex,
      dayLabel: b.dayLabel,
      shortLabel: b.shortLabel,
      activeDaysCount,
      totalRevenue: Number(b.revenue.toFixed(2)),
      avgDailyRevenue: Number(avgDailyRevenue.toFixed(2)),
      cogs: Number(b.cogs.toFixed(2)),
      grossProfit: Number(grossProfit.toFixed(2)),
      marginPct: Number(marginPct.toFixed(1)),
      unitsSold: Number(b.unitsSold.toFixed(2)),
      invoiceCount,
      avgBasket: Number(avgBasket.toFixed(2)),
    };
  });
}

export interface MonthlySalesRow {
  monthKey: string; // YYYY-MM
  monthLabel: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  unitsSold: number;
  invoiceCount: number;
  avgBasket: number;
  momRevenueDeltaPct: number | null;
}

const MONTH_SHORT_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function buildMonthlySalesComparison(sales: SalesRecord[]): MonthlySalesRow[] {
  const map = new Map<
    string,
    {
      revenue: number;
      cogs: number;
      unitsSold: number;
      invoices: Set<string>;
    }
  >();

  for (const s of sales) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date)) continue;
    const monthKey = s.date.slice(0, 7);
    let entry = map.get(monthKey);
    if (!entry) {
      entry = { revenue: 0, cogs: 0, unitsSold: 0, invoices: new Set<string>() };
      map.set(monthKey, entry);
    }
    entry.revenue += s.revenue;
    entry.cogs += s.cost;
    entry.unitsSold += s.qty;
    if (s.invoiceNo) entry.invoices.add(`${s.date}|${s.invoiceNo}`);
  }

  const sortedKeys = Array.from(map.keys()).sort((a, b) => a.localeCompare(b));
  const rows: MonthlySalesRow[] = [];

  for (let i = 0; i < sortedKeys.length; i++) {
    const key = sortedKeys[i];
    const entry = map.get(key)!;
    const [yearStr, monthStr] = key.split('-');
    const monthIdx = Math.max(0, Math.min(11, Number(monthStr) - 1));
    const monthLabel = `${MONTH_SHORT_NAMES[monthIdx]} ${yearStr}`;

    const grossProfit = entry.revenue - entry.cogs;
    const marginPct = entry.revenue > 0 ? (grossProfit / entry.revenue) * 100 : 0;
    const invoiceCount = entry.invoices.size;
    const avgBasket = invoiceCount > 0 ? entry.revenue / invoiceCount : 0;

    let momRevenueDeltaPct: number | null = null;
    if (i > 0) {
      const prevRev = rows[i - 1].revenue;
      if (prevRev > 0) {
        momRevenueDeltaPct = Number((((entry.revenue - prevRev) / prevRev) * 100).toFixed(1));
      }
    }

    rows.push({
      monthKey: key,
      monthLabel,
      revenue: Number(entry.revenue.toFixed(2)),
      cogs: Number(entry.cogs.toFixed(2)),
      grossProfit: Number(grossProfit.toFixed(2)),
      marginPct: Number(marginPct.toFixed(1)),
      unitsSold: Number(entry.unitsSold.toFixed(2)),
      invoiceCount,
      avgBasket: Number(avgBasket.toFixed(2)),
      momRevenueDeltaPct,
    });
  }

  return rows;
}

export interface SlowMoverRow {
  item: EnrichedSkuItem;
  vendorKey: string;
  vendorId: string;
  vendorName: string;
  liquorTypeLabel: string;
  tiedUpValue: number;
  retailPotential: number;
  salesUnits: number;
  salesRevenue: number;
}

export function buildSlowMoverItems(params: {
  items: EnrichedSkuItem[];
  maxUnitsSold: number;
  vendorNames: Record<string, string>;
}): SlowMoverRow[] {
  const { items, maxUnitsSold, vendorNames } = params;
  const rows: SlowMoverRow[] = [];

  for (const item of items) {
    if (item.archived) continue;
    if (item.onHand <= 0) continue;
    if (item.salesUnits > maxUnitsSold) continue;

    const rawVendorId = (item.vendorId ?? '').trim();
    const displayVendor = resolveVendorName(rawVendorId, item.vendor, vendorNames);
    const vKey = normalizeVendorKey(rawVendorId || displayVendor) || 'GENERAL';
    const tiedUpValue = Math.max(0, item.onHand * item.unitCost);
    const retailPotential = Math.max(0, item.onHand * getDefaultPrice(item));

    rows.push({
      item,
      vendorKey: vKey,
      vendorId: rawVendorId || vKey,
      vendorName: displayVendor,
      liquorTypeLabel: (item.liquorType ?? '').trim() || 'Unassigned',
      tiedUpValue: Number(tiedUpValue.toFixed(2)),
      retailPotential: Number(retailPotential.toFixed(2)),
      salesUnits: item.salesUnits,
      salesRevenue: item.salesRevenue,
    });
  }

  return rows.sort((a, b) => b.tiedUpValue - a.tiedUpValue || b.item.onHand - a.item.onHand);
}

export function getSaleShift(s: SalesRecord): SaleShift {
  if (s.saleShift === 'day' || s.saleShift === 'night') return s.saleShift;
  const trimmed = String(s.custNum ?? '').trim();
  if (trimmed && Number.isFinite(Number(trimmed)) && Number(trimmed) === 6) return 'day';
  return 'night';
}

export interface ShiftSummaryStats {
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  units: number;
  invoiceCount: number;
  avgBasket: number;
  revenueSharePct: number;
}

export interface DayNightSalesSummary {
  day: ShiftSummaryStats;
  night: ShiftSummaryStats;
  totalRevenue: number;
  totalUnits: number;
  totalInvoices: number;
  hasCustNumData: boolean;
}

export function buildDayNightSalesSummary(sales: SalesRecord[]): DayNightSalesSummary {
  const dayInv = new Set<string>();
  const nightInv = new Set<string>();
  const allInv = new Set<string>();
  let dayRev = 0;
  let dayCogs = 0;
  let dayUnits = 0;
  let nightRev = 0;
  let nightCogs = 0;
  let nightUnits = 0;
  let hasCustNumData = false;

  for (const s of sales) {
    if (String(s.custNum ?? '').trim() !== '' || s.saleShift === 'day') {
      hasCustNumData = true;
    }
    const shift = getSaleShift(s);
    if (s.invoiceNo) allInv.add(s.invoiceNo);
    if (shift === 'day') {
      dayRev += s.revenue;
      dayCogs += s.cost;
      dayUnits += s.qty;
      if (s.invoiceNo) dayInv.add(s.invoiceNo);
    } else {
      nightRev += s.revenue;
      nightCogs += s.cost;
      nightUnits += s.qty;
      if (s.invoiceNo) nightInv.add(s.invoiceNo);
    }
  }

  const totalRevenue = dayRev + nightRev;
  const buildSide = (
    revenue: number,
    cogs: number,
    units: number,
    invoiceCount: number
  ): ShiftSummaryStats => {
    const grossProfit = revenue - cogs;
    const marginPct = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
    const avgBasket = invoiceCount > 0 ? revenue / invoiceCount : 0;
    const revenueSharePct = totalRevenue > 0 ? (revenue / totalRevenue) * 100 : 0;
    return {
      revenue: Number(revenue.toFixed(2)),
      cogs: Number(cogs.toFixed(2)),
      grossProfit: Number(grossProfit.toFixed(2)),
      marginPct: Number(marginPct.toFixed(1)),
      units: Number(units.toFixed(2)),
      invoiceCount,
      avgBasket: Number(avgBasket.toFixed(2)),
      revenueSharePct: Number(revenueSharePct.toFixed(1)),
    };
  };

  return {
    day: buildSide(dayRev, dayCogs, dayUnits, dayInv.size),
    night: buildSide(nightRev, nightCogs, nightUnits, nightInv.size),
    totalRevenue: Number(totalRevenue.toFixed(2)),
    totalUnits: Number((dayUnits + nightUnits).toFixed(2)),
    totalInvoices: allInv.size,
    hasCustNumData,
  };
}

export interface DayNightTrendPoint {
  bucket: string;
  dayRevenue: number;
  nightRevenue: number;
  dayUnits: number;
  nightUnits: number;
  totalRevenue: number;
}

export function buildDayNightTrend(
  sales: SalesRecord[],
  granularity: 'day' | 'week' | 'month'
): DayNightTrendPoint[] {
  const map = new Map<
    string,
    { dayRevenue: number; nightRevenue: number; dayUnits: number; nightUnits: number }
  >();

  for (const s of sales) {
    if (!s.date) continue;
    let bucket = s.date;
    if (granularity === 'month') {
      bucket = s.date.slice(0, 7);
    } else if (granularity === 'week') {
      bucket = getCachedIsoWeekMonday(s.date);
    }

    let cur = map.get(bucket);
    if (!cur) {
      cur = {
        dayRevenue: 0,
        nightRevenue: 0,
        dayUnits: 0,
        nightUnits: 0,
      };
      map.set(bucket, cur);
    }
    if (getSaleShift(s) === 'day') {
      cur.dayRevenue += s.revenue;
      cur.dayUnits += s.qty;
    } else {
      cur.nightRevenue += s.revenue;
      cur.nightUnits += s.qty;
    }
  }

  return Array.from(map.entries())
    .sort((a, b) => compareAscii(a[0], b[0]))
    .map(([bucket, v]) => ({
      bucket,
      dayRevenue: Number(v.dayRevenue.toFixed(2)),
      nightRevenue: Number(v.nightRevenue.toFixed(2)),
      dayUnits: Number(v.dayUnits.toFixed(2)),
      nightUnits: Number(v.nightUnits.toFixed(2)),
      totalRevenue: Number((v.dayRevenue + v.nightRevenue).toFixed(2)),
    }));
}

export interface DayNightDowPoint {
  dayIndex: number;
  dayLabel: string;
  dayRevenue: number;
  nightRevenue: number;
  totalRevenue: number;
}

export function buildDayNightDow(sales: SalesRecord[]): DayNightDowPoint[] {
  const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const buckets = labels.map((dayLabel, dayIndex) => ({
    dayIndex,
    dayLabel,
    dayRevenue: 0,
    nightRevenue: 0,
  }));

  for (const s of sales) {
    if (!s.date) continue;
    const dow = getCachedIsoDow(s.date);
    if (dow < 0 || dow > 6) continue;
    const b = buckets[dow];
    if (getSaleShift(s) === 'day') {
      b.dayRevenue += s.revenue;
    } else {
      b.nightRevenue += s.revenue;
    }
  }

  return buckets.map((b) => ({
    ...b,
    dayRevenue: Number(b.dayRevenue.toFixed(2)),
    nightRevenue: Number(b.nightRevenue.toFixed(2)),
    totalRevenue: Number((b.dayRevenue + b.nightRevenue).toFixed(2)),
  }));
}

export type DayNightGroupBy = 'sku' | 'category' | 'liquorType';

export interface DayNightBreakdownRow {
  key: string;
  label: string;
  sku?: string;
  category?: string;
  liquorType?: string;
  dayUnits: number;
  dayRevenue: number;
  daySharePct: number;
  nightUnits: number;
  nightRevenue: number;
  nightSharePct: number;
  totalUnits: number;
  totalRevenue: number;
  grossProfit: number;
  marginPct: number;
}

export function buildDayNightBreakdown(
  sales: SalesRecord[],
  enrichedItems: EnrichedSkuItem[],
  groupBy: DayNightGroupBy
): DayNightBreakdownRow[] {
  // Resolve every SKU / alternate SKU / linked old SKU to its enriched product metadata
  const itemByKey = new Map<string, EnrichedSkuItem>();
  for (const item of enrichedItems) {
    itemByKey.set(normalizeSkuKey(item.sku), item);
    for (const alt of item.alternateSkus ?? []) {
      const altKey = normalizeSkuKey(alt);
      if (altKey && !itemByKey.has(altKey)) itemByKey.set(altKey, item);
    }
    for (const linked of item.linkedItems ?? []) {
      const lKey = normalizeSkuKey(linked.sku);
      if (lKey && !itemByKey.has(lKey)) itemByKey.set(lKey, item);
    }
  }

  const acc = new Map<
    string,
    {
      label: string;
      sku?: string;
      category?: string;
      liquorType?: string;
      dayUnits: number;
      dayRevenue: number;
      nightUnits: number;
      nightRevenue: number;
      totalCost: number;
    }
  >();

  for (const s of sales) {
    const prod = itemByKey.get(normalizeSkuKey(s.sku));
    const cat = (prod?.category ?? '').trim() || 'Uncategorized';
    const liq = (prod?.liquorType ?? '').trim() || 'Unassigned';

    let key = '';
    let label = '';
    if (groupBy === 'category') {
      key = cat.toUpperCase();
      label = cat;
    } else if (groupBy === 'liquorType') {
      key = liq.toUpperCase();
      label = liq;
    } else {
      const canonicalSku = prod?.sku ?? s.sku;
      key = normalizeSkuKey(canonicalSku);
      label = prod?.name ?? (formatItemName(s.name) || s.name);
    }

    const cur = acc.get(key) ?? {
      label,
      sku: groupBy === 'sku' ? (prod?.sku ?? s.sku) : undefined,
      category: groupBy === 'sku' ? cat : undefined,
      liquorType: groupBy === 'sku' ? liq : undefined,
      dayUnits: 0,
      dayRevenue: 0,
      nightUnits: 0,
      nightRevenue: 0,
      totalCost: 0,
    };

    if (getSaleShift(s) === 'day') {
      cur.dayUnits += s.qty;
      cur.dayRevenue += s.revenue;
    } else {
      cur.nightUnits += s.qty;
      cur.nightRevenue += s.revenue;
    }
    cur.totalCost += s.cost;
    acc.set(key, cur);
  }

  return Array.from(acc.entries())
    .map(([key, v]) => {
      const totalRevenue = v.dayRevenue + v.nightRevenue;
      const totalUnits = v.dayUnits + v.nightUnits;
      const grossProfit = totalRevenue - v.totalCost;
      const marginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
      const daySharePct = totalRevenue > 0 ? (v.dayRevenue / totalRevenue) * 100 : 0;
      const nightSharePct = totalRevenue > 0 ? (v.nightRevenue / totalRevenue) * 100 : 0;
      return {
        key,
        label: v.label,
        sku: v.sku,
        category: v.category,
        liquorType: v.liquorType,
        dayUnits: Number(v.dayUnits.toFixed(2)),
        dayRevenue: Number(v.dayRevenue.toFixed(2)),
        daySharePct: Number(daySharePct.toFixed(1)),
        nightUnits: Number(v.nightUnits.toFixed(2)),
        nightRevenue: Number(v.nightRevenue.toFixed(2)),
        nightSharePct: Number(nightSharePct.toFixed(1)),
        totalUnits: Number(totalUnits.toFixed(2)),
        totalRevenue: Number(totalRevenue.toFixed(2)),
        grossProfit: Number(grossProfit.toFixed(2)),
        marginPct: Number(marginPct.toFixed(1)),
      };
    })
    .sort((a, b) => b.totalRevenue - a.totalRevenue);
}

export interface ClerkSkuItem {
  sku: string;
  name: string;
  unitsSold: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  invoiceCount: number;
}

export interface ClerkSalesBreakdownRow {
  clerkKey: string;
  clerk: string;
  invoiceCount: number;
  lineCount: number;
  skuCount: number;
  unitsSold: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
  revenueSharePct: number;
  avgTicket: number;
  avgUnitsPerInvoice: number;
  dayRevenue: number;
  nightRevenue: number;
  dayUnits: number;
  nightUnits: number;
  dayInvoices: number;
  nightInvoices: number;
  items: ClerkSkuItem[];
  salesRecords: SalesRecord[];
}

export function buildClerkSalesBreakdown(sales: SalesRecord[]): ClerkSalesBreakdownRow[] {
  const map = new Map<
    string,
    {
      clerk: string;
      invoiceSet: Set<string>;
      blankInvoiceLines: number;
      dayInvoiceSet: Set<string>;
      dayBlankLines: number;
      nightInvoiceSet: Set<string>;
      nightBlankLines: number;
      lineCount: number;
      unitsSold: number;
      revenue: number;
      cogs: number;
      dayRevenue: number;
      nightRevenue: number;
      dayUnits: number;
      nightUnits: number;
      skuMap: Map<
        string,
        {
          sku: string;
          name: string;
          unitsSold: number;
          revenue: number;
          cogs: number;
          invoiceSet: Set<string>;
          blankInvoiceLines: number;
        }
      >;
      salesRecords: SalesRecord[];
    }
  >();

  let totalPositiveRevenue = 0;

  for (const s of sales) {
    const rawClerk = String(s.clerk ?? '').trim();
    const displayClerk = rawClerk || 'Unassigned';
    const key = displayClerk.toUpperCase();

    let entry = map.get(key);
    if (!entry) {
      entry = {
        clerk: displayClerk,
        invoiceSet: new Set<string>(),
        blankInvoiceLines: 0,
        dayInvoiceSet: new Set<string>(),
        dayBlankLines: 0,
        nightInvoiceSet: new Set<string>(),
        nightBlankLines: 0,
        lineCount: 0,
        unitsSold: 0,
        revenue: 0,
        cogs: 0,
        dayRevenue: 0,
        nightRevenue: 0,
        dayUnits: 0,
        nightUnits: 0,
        skuMap: new Map(),
        salesRecords: [],
      };
      map.set(key, entry);
    }

    const invNo = String(s.invoiceNo ?? '').trim();
    if (invNo) {
      entry.invoiceSet.add(invNo);
    } else {
      entry.blankInvoiceLines += 1;
    }

    const isDay = getSaleShift(s) === 'day';
    if (isDay) {
      entry.dayRevenue += s.revenue;
      entry.dayUnits += s.qty;
      if (invNo) entry.dayInvoiceSet.add(invNo);
      else entry.dayBlankLines += 1;
    } else {
      entry.nightRevenue += s.revenue;
      entry.nightUnits += s.qty;
      if (invNo) entry.nightInvoiceSet.add(invNo);
      else entry.nightBlankLines += 1;
    }

    entry.lineCount += 1;
    entry.unitsSold += s.qty;
    entry.revenue += s.revenue;
    entry.cogs += s.cost;
    entry.salesRecords.push(s);

    if (s.revenue > 0) {
      totalPositiveRevenue += s.revenue;
    }

    const skuRaw = String(s.sku ?? '').trim() || 'UNKNOWN';
    const skuKey = normalizeSkuKey(skuRaw) || skuRaw.toUpperCase();
    let skuEntry = entry.skuMap.get(skuKey);
    if (!skuEntry) {
      skuEntry = {
        sku: skuRaw,
        name: String(s.name ?? '').trim() || skuRaw,
        unitsSold: 0,
        revenue: 0,
        cogs: 0,
        invoiceSet: new Set<string>(),
        blankInvoiceLines: 0,
      };
      entry.skuMap.set(skuKey, skuEntry);
    }
    skuEntry.unitsSold += s.qty;
    skuEntry.revenue += s.revenue;
    skuEntry.cogs += s.cost;
    if (invNo) {
      skuEntry.invoiceSet.add(invNo);
    } else {
      skuEntry.blankInvoiceLines += 1;
    }
  }

  const rows: ClerkSalesBreakdownRow[] = [];
  for (const [key, entry] of map.entries()) {
    const grossProfit = entry.revenue - entry.cogs;
    const marginPct = entry.revenue > 0 ? (grossProfit / entry.revenue) * 100 : 0;
    const revenueSharePct =
      totalPositiveRevenue > 0 ? (Math.max(0, entry.revenue) / totalPositiveRevenue) * 100 : 0;
    const invoiceCount = entry.invoiceSet.size + entry.blankInvoiceLines;
    const dayInvoices = entry.dayInvoiceSet.size + entry.dayBlankLines;
    const nightInvoices = entry.nightInvoiceSet.size + entry.nightBlankLines;
    const avgTicket = invoiceCount > 0 ? entry.revenue / invoiceCount : 0;
    const avgUnitsPerInvoice = invoiceCount > 0 ? entry.unitsSold / invoiceCount : 0;

    const items: ClerkSkuItem[] = Array.from(entry.skuMap.values())
      .map((item) => {
        const itemProfit = item.revenue - item.cogs;
        const itemMargin = item.revenue > 0 ? (itemProfit / item.revenue) * 100 : 0;
        return {
          sku: item.sku,
          name: item.name,
          unitsSold: Number(item.unitsSold.toFixed(2)),
          revenue: Number(item.revenue.toFixed(2)),
          cogs: Number(item.cogs.toFixed(2)),
          grossProfit: Number(itemProfit.toFixed(2)),
          marginPct: Number(itemMargin.toFixed(1)),
          invoiceCount: item.invoiceSet.size + item.blankInvoiceLines,
        };
      })
      .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold);

    entry.salesRecords.sort(
      (a, b) =>
        compareAscii(b.date || '', a.date || '') ||
        compareNatural(b.invoiceNo || '', a.invoiceNo || '') ||
        compareNatural(a.sku || '', b.sku || '')
    );

    rows.push({
      clerkKey: key,
      clerk: entry.clerk,
      invoiceCount,
      lineCount: entry.lineCount,
      skuCount: items.length,
      unitsSold: Number(entry.unitsSold.toFixed(2)),
      revenue: Number(entry.revenue.toFixed(2)),
      cogs: Number(entry.cogs.toFixed(2)),
      grossProfit: Number(grossProfit.toFixed(2)),
      marginPct: Number(marginPct.toFixed(1)),
      revenueSharePct: Number(revenueSharePct.toFixed(1)),
      avgTicket: Number(avgTicket.toFixed(2)),
      avgUnitsPerInvoice: Number(avgUnitsPerInvoice.toFixed(2)),
      dayRevenue: Number(entry.dayRevenue.toFixed(2)),
      nightRevenue: Number(entry.nightRevenue.toFixed(2)),
      dayUnits: Number(entry.dayUnits.toFixed(2)),
      nightUnits: Number(entry.nightUnits.toFixed(2)),
      dayInvoices,
      nightInvoices,
      items,
      salesRecords: entry.salesRecords,
    });
  }

  return rows.sort((a, b) => b.revenue - a.revenue || compareNatural(a.clerk, b.clerk));
}
