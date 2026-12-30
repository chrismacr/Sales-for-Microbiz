import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  Download,
  FileText,
  FolderSync,
  Info,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';
import {
  compareNatural,
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
} from '../lib/analytics';
import { exportAbcReportCsv, exportAbcReportPdf } from '../lib/exporters';
import type { AbcTier, EnrichedSkuItem } from '../types/inventory';

type AbcSortField =
  | 'salesRevenue'
  | 'salesUnits'
  | 'deptTransferOutUnits'
  | 'inventoryValue'
  | 'onHand'
  | 'turnoverRate'
  | 'daysOnHand'
  | 'name'
  | 'sku'
  | 'category'
  | 'liquorType';

interface AbcAnalysisViewProps {
  items: EnrichedSkuItem[];
  classAMaxPct: number;
  classBMaxPct: number;
  liquorTypes: string[];
  periodDays: number;
  periodLabel: string;
  onSaveCutoffs: (classAMaxPct: number, classBMaxPct: number) => Promise<void>;
  onSelectProductSku?: (sku: string) => void;
  onGoToSync: () => void;
  onNotify: (msg: string) => void;
}

type HealthReportKind = 'top10' | 'classA' | 'classARisk' | 'classCStock' | 'zeroSales';

export function AbcAnalysisView({
  items,
  classAMaxPct,
  classBMaxPct,
  liquorTypes,
  periodDays,
  periodLabel,
  onSaveCutoffs,
  onSelectProductSku,
  onGoToSync,
  onNotify,
}: AbcAnalysisViewProps) {
  const [draftA, setDraftA] = useState(classAMaxPct);
  const [draftB, setDraftB] = useState(classBMaxPct);
  const [includeDeptTransfers, setIncludeDeptTransfers] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [tierFilter, setTierFilter] = useState<'all' | AbcTier>('all');
  const [quickFilter, setQuickFilter] = useState<'none' | 'stock_risk' | 'zero_sales'>('none');
  const [activeHealthReport, setActiveHealthReport] = useState<HealthReportKind | null>(null);
  const [riskModalFilter, setRiskModalFilter] = useState<'all' | 'out' | 'low'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [liquorFilter, setLiquorFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<AbcSortField>('salesRevenue');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);

  const PAGE_SIZE = 75;

  const toggleSort = (field: AbcSortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(
        field === 'name' ||
          field === 'sku' ||
          field === 'category' ||
          field === 'liquorType' ||
          field === 'daysOnHand'
      );
    }
    setPage(0);
  };

  const sortArrow = (field: AbcSortField) => {
    if (sortField !== field) return null;
    return <span className="ml-1 text-blue-700">{sortAsc ? '↑' : '↓'}</span>;
  };

  useEffect(() => {
    setDraftA(classAMaxPct);
    setDraftB(classBMaxPct);
  }, [classAMaxPct, classBMaxPct]);

  useEffect(() => {
    if (!activeHealthReport) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveHealthReport(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeHealthReport]);

  // Live preview items with draft cutoffs & optional department transfers in Turnover / Days On Hand
  const deptTransferSummary = useMemo(() => {
    let totalUnits = 0;
    let skuCount = 0;
    for (const item of items) {
      if (item.deptTransferOutUnits > 0) {
        totalUnits += item.deptTransferOutUnits;
        skuCount += 1;
      }
    }
    return { totalUnits, skuCount };
  }, [items]);

  const previewItems = useMemo(() => {
    const totalRev = items.reduce((sum, i) => sum + Math.max(0, i.salesRevenue), 0);
    const annualizationFactor = 365 / Math.max(1, periodDays);
    let cumulative = 0;
    return items.map((item) => {
      const rev = Math.max(0, item.salesRevenue);
      const share = totalRev > 0 ? (rev / totalRev) * 100 : 0;
      const prevCum = cumulative;
      cumulative = Math.min(100, cumulative + share);
      let abcTier: AbcTier = 'C';
      if (totalRev > 0 && rev > 0) {
        if (prevCum < draftA) abcTier = 'A';
        else if (prevCum < draftB) abcTier = 'B';
      }

      const retailCogs = item.salesCogs > 0 ? item.salesCogs : item.salesUnits * item.unitCost;
      const deptCost =
        item.deptTransferOutCost > 0
          ? item.deptTransferOutCost
          : item.deptTransferOutUnits * item.unitCost;
      const outflowCost = includeDeptTransfers ? retailCogs + deptCost : retailCogs;
      const outflowUnits = includeDeptTransfers
        ? item.salesUnits + item.deptTransferOutUnits
        : item.salesUnits;
      const positiveInvValue = Math.max(0, item.inventoryValue);

      let turnoverRate = 0;
      if (positiveInvValue > 0 && outflowCost > 0) {
        turnoverRate = (outflowCost * annualizationFactor) / positiveInvValue;
      } else if (item.onHand > 0 && outflowUnits > 0) {
        turnoverRate = (outflowUnits * annualizationFactor) / item.onHand;
      }
      const daysOnHand =
        turnoverRate > 0.01 ? Math.min(9999, Math.round(365 / turnoverRate)) : null;

      return {
        ...item,
        abcTier,
        revenueSharePct: Number(share.toFixed(2)),
        cumulativeRevenuePct: Number(cumulative.toFixed(2)),
        turnoverRate: Number(turnoverRate.toFixed(2)),
        daysOnHand,
      };
    });
  }, [items, draftA, draftB, includeDeptTransfers, periodDays]);

  const tierSummary = useMemo(() => {
    const build = (tier: AbcTier) => {
      const group = previewItems.filter((i) => i.abcTier === tier);
      const revenue = group.reduce((s, i) => s + i.salesRevenue, 0);
      const invValue = group.reduce((s, i) => s + i.inventoryValue, 0);
      const activeTurnover = group.filter((i) => i.turnoverRate > 0);
      const avgTurnover =
        activeTurnover.length > 0
          ? activeTurnover.reduce((s, i) => s + i.turnoverRate, 0) / activeTurnover.length
          : 0;
      return { count: group.length, revenue, invValue, avgTurnover };
    };
    const totalRev = previewItems.reduce((s, i) => s + Math.max(0, i.salesRevenue), 0);
    return {
      A: build('A'),
      B: build('B'),
      C: build('C'),
      totalRev,
    };
  }, [previewItems]);

  const paretoData = useMemo(() => {
    return previewItems.slice(0, 30).map((item) => ({
      sku: item.sku.slice(0, 12),
      fullSku: item.sku,
      name: item.name,
      revenue: item.salesRevenue,
      cumulativePct: item.cumulativeRevenuePct,
      tier: item.abcTier,
    }));
  }, [previewItems]);

  const paretoHealth = useMemo(() => {
    const sellingItems = previewItems.filter((i) => i.salesRevenue > 0);
    const totalInvValue = previewItems.reduce(
      (sum, i) => sum + Math.max(0, i.inventoryValue),
      0
    );
    const classAPosInv = previewItems
      .filter((i) => i.abcTier === 'A')
      .reduce((sum, i) => sum + Math.max(0, i.inventoryValue), 0);
    const classCPosInv = previewItems
      .filter((i) => i.abcTier === 'C')
      .reduce((sum, i) => sum + Math.max(0, i.inventoryValue), 0);

    const classASellingPct =
      sellingItems.length > 0 ? (tierSummary.A.count / sellingItems.length) * 100 : 0;
    const classARevPct =
      tierSummary.totalRev > 0 ? (tierSummary.A.revenue / tierSummary.totalRev) * 100 : 0;
    const classCInvPct = totalInvValue > 0 ? (classCPosInv / totalInvValue) * 100 : 0;
    const classAInvPct = totalInvValue > 0 ? (classAPosInv / totalInvValue) * 100 : 0;

    const top1RevPct =
      tierSummary.totalRev > 0 && sellingItems.length > 0
        ? (Math.max(0, sellingItems[0].salesRevenue) / tierSummary.totalRev) * 100
        : 0;
    const top10Items = sellingItems.slice(0, 10);
    const top10Rev = top10Items.reduce((sum, i) => sum + Math.max(0, i.salesRevenue), 0);
    const top10RevPct = tierSummary.totalRev > 0 ? (top10Rev / tierSummary.totalRev) * 100 : 0;

    const classAItems = previewItems.filter((i) => i.abcTier === 'A');
    const classCStockItems = previewItems
      .filter((i) => i.abcTier === 'C' && i.inventoryValue > 0)
      .sort((a, b) => b.inventoryValue - a.inventoryValue);

    const classAStockRiskItems = previewItems
      .filter(
        (i) =>
          i.abcTier === 'A' &&
          (i.stockHealth === 'low_stock' ||
            i.stockHealth === 'out_of_stock' ||
            i.stockHealth === 'negative')
      )
      .sort((a, b) => b.salesRevenue - a.salesRevenue);
    const classAStockRiskCount = classAStockRiskItems.length;
    const classAOutCount = classAStockRiskItems.filter(
      (i) => i.stockHealth === 'out_of_stock' || i.stockHealth === 'negative'
    ).length;
    const classALowCount = classAStockRiskItems.filter(
      (i) => i.stockHealth === 'low_stock'
    ).length;
    const classARiskRevenue = classAStockRiskItems.reduce(
      (sum, i) => sum + Math.max(0, i.salesRevenue),
      0
    );

    const zeroSaleStockedItems = previewItems
      .filter((i) => i.salesRevenue <= 0 && i.onHand > 0)
      .sort((a, b) => b.inventoryValue - a.inventoryValue);
    const zeroSaleStockedValue = zeroSaleStockedItems.reduce(
      (sum, i) => sum + Math.max(0, i.inventoryValue),
      0
    );

    type HealthTone = 'good' | 'warn' | 'info';
    let statusLabel = 'Healthy & Balanced';
    let statusTone: HealthTone = 'good';
    let headline = '';
    let recommendation = '';

    if (tierSummary.totalRev <= 0 || sellingItems.length === 0) {
      statusLabel = 'No Sales Data';
      statusTone = 'info';
      headline = 'No sales revenue recorded in the current reporting period.';
      recommendation =
        'Sync invoice.dbf or widen your date range in Sales Reports to evaluate your Pareto curve.';
    } else if (classASellingPct < 10 || top1RevPct >= 20 || top10RevPct >= 55) {
      statusLabel = 'Steep / Concentrated';
      statusTone = 'warn';
      headline = `Only ${classASellingPct.toFixed(0)}% of your selling items (${tierSummary.A.count} SKUs) generate ${classARevPct.toFixed(0)}% of your revenue, and your top 10 bottles alone make up ${top10RevPct.toFixed(0)}%.`;
      recommendation =
        'Your revenue depends heavily on a small core of top sellers—keep generous safety stock on Class A items so distributor shortages never stall sales.';
    } else if (classASellingPct > 35) {
      statusLabel = 'Flat / Spread Out';
      statusTone = 'info';
      headline = `Revenue is spread evenly across ${classASellingPct.toFixed(0)}% of selling items (${tierSummary.A.count} Class A SKUs) to reach ${classARevPct.toFixed(0)}% of sales.`;
      recommendation =
        'Sales are not heavily dependent on just a few items, but check for overlapping sizes or brands in Class C that may be splitting demand and shelf space.';
    } else if (classCInvPct >= 45) {
      statusLabel = 'Heavy Class C Stock';
      statusTone = 'warn';
      headline = `Your sales curve is well balanced (${classASellingPct.toFixed(0)}% of selling SKUs drive ${classARevPct.toFixed(0)}% of sales), but ${classCInvPct.toFixed(0)}% of your inventory cash sits in Class C.`;
      recommendation =
        'Focus on trimming or discounting slow-moving Class C bottles to free up cash for your fastest-turning Class A & B items.';
    } else {
      statusLabel = 'Healthy & Balanced';
      statusTone = 'good';
      headline = `Your top ${tierSummary.A.count} products (${classASellingPct.toFixed(0)}% of selling SKUs) generate ${classARevPct.toFixed(0)}% of revenue—right in the healthy retail Pareto range.`;
      recommendation =
        'Keep Class A items tightly in stock, review Class B par levels monthly, and periodically clear out zero-sale Class C bottles.';
    }

    return {
      statusLabel,
      statusTone,
      headline,
      recommendation,
      sellingCount: sellingItems.length,
      classASellingPct,
      classARevPct,
      top10Items,
      top10Rev,
      top10RevPct,
      classAItems,
      classAInvPct,
      classCInvPct,
      classCPosInv,
      classCStockItems,
      classAStockRiskCount,
      classAStockRiskItems,
      classAOutCount,
      classALowCount,
      classARiskRevenue,
      zeroSaleStockedItems,
      zeroSaleStockedCount: zeroSaleStockedItems.length,
      zeroSaleStockedValue,
      hasSales: tierSummary.totalRev > 0 && sellingItems.length > 0,
    };
  }, [previewItems, tierSummary]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of previewItems) {
      const cat = (item.category || '').trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => compareNatural(a, b));
  }, [previewItems]);

  const liquorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const lt of liquorTypes) {
      const clean = lt.trim();
      if (clean && !map.has(clean.toUpperCase())) map.set(clean.toUpperCase(), clean);
    }
    for (const item of previewItems) {
      const lt = (item.liquorType || '').trim();
      if (lt && !map.has(lt.toUpperCase())) map.set(lt.toUpperCase(), lt);
    }
    return Array.from(map.values()).sort((a, b) => compareNatural(a, b));
  }, [previewItems, liquorTypes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = previewItems.filter((item) => {
      if (tierFilter !== 'all' && item.abcTier !== tierFilter) return false;
      if (
        quickFilter === 'stock_risk' &&
        item.stockHealth !== 'low_stock' &&
        item.stockHealth !== 'out_of_stock' &&
        item.stockHealth !== 'negative'
      ) {
        return false;
      }
      if (quickFilter === 'zero_sales' && !(item.salesRevenue <= 0 && item.onHand > 0)) {
        return false;
      }
      if (categoryFilter !== 'all' && (item.category || '').trim() !== categoryFilter) return false;
      if (liquorFilter === '__unassigned__') {
        if ((item.liquorType || '').trim()) return false;
      } else if (
        liquorFilter !== 'all' &&
        (item.liquorType || '').trim().toUpperCase() !== liquorFilter.toUpperCase()
      ) {
        return false;
      }
      if (q) {
        const hay =
          `${item.sku} ${item.name} ${item.category} ${item.liquorType || ''} ${item.vendor}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (
        sortField === 'name' ||
        sortField === 'sku' ||
        sortField === 'category' ||
        sortField === 'liquorType'
      ) {
        cmp = compareNatural(String(a[sortField] ?? '').trim(), String(b[sortField] ?? '').trim());
      } else if (sortField === 'daysOnHand') {
        const aDoh = a.daysOnHand;
        const bDoh = b.daysOnHand;
        if (aDoh === null && bDoh === null) cmp = 0;
        else if (aDoh === null) return 1;
        else if (bDoh === null) return -1;
        else cmp = aDoh - bDoh;
      } else {
        cmp = a[sortField] - b[sortField];
      }

      if (cmp !== 0) {
        return sortAsc ? cmp : -cmp;
      }

      const tie =
        compareNatural(String(a.name ?? '').trim(), String(b.name ?? '').trim()) ||
        compareNatural(String(a.sku ?? '').trim(), String(b.sku ?? '').trim());
      return sortAsc ? tie : -tie;
    });

    return list;
  }, [previewItems, tierFilter, quickFilter, categoryFilter, liquorFilter, search, sortField, sortAsc]);

  const modalRiskItems = useMemo(() => {
    if (riskModalFilter === 'out') {
      return paretoHealth.classAStockRiskItems.filter(
        (i) => i.stockHealth === 'out_of_stock' || i.stockHealth === 'negative'
      );
    }
    if (riskModalFilter === 'low') {
      return paretoHealth.classAStockRiskItems.filter((i) => i.stockHealth === 'low_stock');
    }
    return paretoHealth.classAStockRiskItems;
  }, [paretoHealth.classAStockRiskItems, riskModalFilter]);

  const activeReportMeta = useMemo(() => {
    if (!activeHealthReport) return null;
    if (activeHealthReport === 'top10') {
      return {
        title: 'Top 10 Revenue SKUs',
        subtitle: `Highest-grossing products making up ${paretoHealth.top10RevPct.toFixed(1)}% of total sales (${periodLabel})`,
        items: paretoHealth.top10Items,
        exportItems: paretoHealth.top10Items,
        csvNotice: 'Top 10 revenue SKUs CSV downloaded.',
        pdfNotice: 'Top 10 revenue SKUs PDF downloaded.',
        fileSlug: 'top_10_revenue_skus',
        summaryLabel: 'Combined top 10 sales',
        summaryValue: formatCurrency(paretoHealth.top10Rev),
        badgeTone: 'bg-blue-50 text-blue-800 border-blue-200',
        mode: 'revenue' as const,
      };
    }
    if (activeHealthReport === 'classA') {
      return {
        title: `Class A Products (Top ${draftA}% Revenue)`,
        subtitle: `${paretoHealth.classASellingPct.toFixed(1)}% of selling SKUs generating ${paretoHealth.classARevPct.toFixed(1)}% of sales (${periodLabel})`,
        items: paretoHealth.classAItems,
        exportItems: paretoHealth.classAItems,
        csvNotice: 'Class A products CSV downloaded.',
        pdfNotice: 'Class A products PDF downloaded.',
        fileSlug: `class_a_products_top_${draftA}pct`,
        summaryLabel: 'Combined Class A sales',
        summaryValue: formatCurrency(tierSummary.A.revenue),
        badgeTone: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        mode: 'revenue' as const,
      };
    }
    if (activeHealthReport === 'classARisk') {
      return {
        title: 'Class A Products at Stock Risk',
        subtitle: `Top-revenue items currently low, out of stock, or negative · Ranked by period sales revenue (${periodLabel})`,
        items: modalRiskItems,
        exportItems: paretoHealth.classAStockRiskItems,
        csvNotice: 'Class A stock risk CSV downloaded.',
        pdfNotice: 'Class A stock risk PDF downloaded.',
        fileSlug: 'class_a_stock_risk',
        summaryLabel: 'Combined period sales',
        summaryValue: formatCurrency(paretoHealth.classARiskRevenue),
        badgeTone: 'bg-amber-50 text-amber-800 border-amber-200',
        mode: 'risk' as const,
      };
    }
    if (activeHealthReport === 'classCStock') {
      return {
        title: 'Cash in Class C Stock',
        subtitle: `Slow-moving Class C items holding ${paretoHealth.classCInvPct.toFixed(0)}% of inventory value · Ranked by highest inventory value (${periodLabel})`,
        items: paretoHealth.classCStockItems,
        exportItems: paretoHealth.classCStockItems,
        csvNotice: 'Class C inventory stock CSV downloaded.',
        pdfNotice: 'Class C inventory stock PDF downloaded.',
        fileSlug: 'class_c_inventory_stock',
        summaryLabel: 'Total Class C stock value',
        summaryValue: formatCurrency(paretoHealth.classCPosInv),
        badgeTone: 'bg-amber-50 text-amber-800 border-amber-200',
        mode: 'stock' as const,
      };
    }
    return {
      title: 'Stocked Items with 0 Sales',
      subtitle: `Items with positive stock on hand and no retail sales in this period · Ranked by highest inventory value (${periodLabel})`,
      items: paretoHealth.zeroSaleStockedItems,
      exportItems: paretoHealth.zeroSaleStockedItems,
      csvNotice: 'Zero-sale stocked items CSV downloaded.',
      pdfNotice: 'Zero-sale stocked items PDF downloaded.',
      fileSlug: 'stocked_zero_sales',
      summaryLabel: 'Total zero-sale stock value',
      summaryValue: formatCurrency(paretoHealth.zeroSaleStockedValue),
      badgeTone: 'bg-slate-100 text-slate-700 border-slate-200',
      mode: 'stock' as const,
    };
  }, [
    activeHealthReport,
    draftA,
    modalRiskItems,
    paretoHealth,
    periodLabel,
    tierSummary.A.revenue,
  ]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visibleRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const isDirty = draftA !== classAMaxPct || draftB !== classBMaxPct;

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSaveCutoffs(draftA, draftB);
      onNotify(`Saved ABC cutoffs (A ≤ ${draftA}%, B ≤ ${draftB}%).`);
    } finally {
      setIsSaving(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto mt-8">
        <h2 className="text-xl font-bold text-slate-900 mb-2">ABC Classification awaiting data</h2>
        <p className="text-sm text-slate-600 leading-relaxed mb-6">
          Select your local Microbiz folder with{' '}
          <span className="font-mono text-slate-800">product.dbf</span> and{' '}
          <span className="font-mono text-slate-800">invoice.dbf</span> to compute Pareto revenue
          tiers, annualized turnover rates, and days of inventory on hand.
        </p>
        <button
          type="button"
          onClick={onGoToSync}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
        >
          <FolderSync className="w-4 h-4" />
          Open Local Sync
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cutoff Controls + Exports */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Revenue Pareto Cutoffs
            </h2>
            <p className="text-xs text-slate-500">
              Customize cumulative revenue thresholds for Class A, B, and C items · Period: {periodLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2.5">
              <label htmlFor="cutoff-a" className="text-xs font-medium text-slate-700 whitespace-nowrap">
                Class A ≤
              </label>
              <input
                id="cutoff-a"
                type="range"
                min={50}
                max={90}
                value={draftA}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDraftA(val);
                  if (draftB <= val) setDraftB(Math.min(99, val + 5));
                }}
                className="w-24 accent-blue-700"
              />
              <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 w-9">
                {draftA}%
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <label htmlFor="cutoff-b" className="text-xs font-medium text-slate-700 whitespace-nowrap">
                Class B ≤
              </label>
              <input
                id="cutoff-b"
                type="range"
                min={Math.min(98, draftA + 1)}
                max={99}
                value={draftB}
                onChange={(e) => setDraftB(Number(e.target.value))}
                className="w-24 accent-blue-700"
              />
              <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 w-9">
                {draftB}%
              </span>
            </div>

            <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
              Class C: {100 - draftB}%
            </span>

            {isDirty && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraftA(80);
                    setDraftB(95);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  80/95
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSave}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isSaving ? 'Saving...' : 'Save Cutoffs'}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeDeptTransfers}
              onChange={(e) => setIncludeDeptTransfers(e.target.checked)}
              className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600 accent-blue-700"
            />
            <span className="font-medium">
              Include transfers to departments (bar / restaurant) in Turnover &amp; Days On Hand
            </span>
          </label>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {deptTransferSummary.totalUnits > 0
              ? `${formatNumber(deptTransferSummary.totalUnits, 1)} dept units across ${deptTransferSummary.skuCount.toLocaleString()} SKUs`
              : 'No department transfers in this period'}
          </span>
        </div>
      </div>

      {/* Tier Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(
          [
            {
              tier: 'A' as AbcTier,
              title: `Class A (Top ${draftA}% Revenue)`,
              accent: 'text-emerald-700',
              subtitle: 'Core high-value drivers — tight stock control',
            },
            {
              tier: 'B' as AbcTier,
              title: `Class B (Next ${draftB - draftA}% Revenue)`,
              accent: 'text-amber-700',
              subtitle: 'Moderate velocity — periodic par review',
            },
            {
              tier: 'C' as AbcTier,
              title: `Class C (Bottom ${100 - draftB}% Revenue)`,
              accent: 'text-slate-700',
              subtitle: 'Long-tail / slow movers — minimize excess stock',
            },
          ] as const
        ).map(({ tier, title, accent, subtitle }) => {
          const stat = tierSummary[tier];
          const revPct =
            tierSummary.totalRev > 0 ? (stat.revenue / tierSummary.totalRev) * 100 : 0;
          return (
            <div key={tier} className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-baseline justify-between gap-2">
                <p className={`text-xs font-semibold ${accent}`}>{title}</p>
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {stat.count.toLocaleString()} SKUs
                </span>
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                {formatCompactCurrency(stat.revenue)}
              </p>
              <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 font-mono tabular-nums">
                <span>{revPct.toFixed(1)}% of sales</span>
                <span>Inv {formatCompactCurrency(stat.invValue)}</span>
                <span>Avg {stat.avgTurnover.toFixed(1)}x</span>
              </div>
              <p className="text-xs text-slate-500 mt-1.5">{subtitle}</p>
            </div>
          );
        })}
      </div>

      {/* Pareto Curve Chart + Live Health Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-lg p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Top 30 SKU Revenue Pareto Curve
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Individual SKU sales revenue (blue bars) against cumulative revenue share (orange line)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  exportAbcReportCsv(filtered, draftA, draftB);
                  onNotify('ABC classification CSV downloaded.');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  exportAbcReportPdf(filtered, draftA, draftB, periodLabel);
                  onNotify('ABC classification PDF downloaded.');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Export PDF
              </button>
            </div>
          </div>

          <div className="h-72 w-full flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={paretoData} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="sku"
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={{ stroke: '#e2e8f0' }}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatCompactCurrency(Number(v))}
                  width={66}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  domain={[0, 100]}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${v}%`}
                  width={42}
                />
                <Tooltip
                  labelFormatter={(label, payload) => {
                    const point = payload?.[0]?.payload as
                      | { name?: string; fullSku?: string; tier?: string }
                      | undefined;
                    if (point?.name) {
                      return `${point.name} (SKU ${point.fullSku ?? String(label ?? '')})`;
                    }
                    return String(label ?? '');
                  }}
                  labelStyle={{ fontWeight: 600, color: '#0f172a', marginBottom: 4 }}
                  formatter={(value: unknown, name: unknown) => [
                    name === 'revenue'
                      ? formatCurrency(Number(value))
                      : `${Number(value).toFixed(1)}%`,
                    name === 'revenue' ? 'Sales Revenue' : 'Cumulative %',
                  ]}
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar yAxisId="left" dataKey="revenue" fill="#1d4ed8" radius={[3, 3, 0, 0]} />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="cumulativePct"
                  stroke="#b45309"
                  strokeWidth={2}
                  dot={{ r: 2.5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Pareto Health Summary Card */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Pareto Health Summary</h2>
                <p className="text-xs text-slate-500 mt-0.5">Live curve &amp; inventory balance</p>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border whitespace-nowrap shrink-0 ${
                  paretoHealth.statusTone === 'good'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : paretoHealth.statusTone === 'warn'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-blue-50 text-blue-800 border-blue-200'
                }`}
              >
                {paretoHealth.statusTone === 'good' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : paretoHealth.statusTone === 'warn' ? (
                  <AlertTriangle className="w-3.5 h-3.5" />
                ) : (
                  <Info className="w-3.5 h-3.5" />
                )}
                {paretoHealth.statusLabel}
              </span>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">{paretoHealth.headline}</p>
            <p className="text-xs text-slate-500 leading-relaxed bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              {paretoHealth.recommendation}
            </p>
          </div>

          {paretoHealth.hasSales && (
            <div className="pt-3.5 border-t border-slate-100 text-sm text-left">
              <div className="grid grid-cols-[auto_minmax(0,auto)] justify-start items-baseline gap-x-4 gap-y-2.5">
                <button
                  type="button"
                  onClick={() => setActiveHealthReport('top10')}
                  className="inline-flex items-center gap-1 text-left font-medium text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                >
                  <span>Top 10 SKUs share</span>
                </button>
                <span className="font-mono font-semibold tabular-nums text-slate-900 text-left">
                  {paretoHealth.top10RevPct.toFixed(1)}% of revenue
                </span>

                <button
                  type="button"
                  onClick={() => setActiveHealthReport('classA')}
                  className="inline-flex items-center gap-1 text-left font-medium text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                >
                  <span>Class A concentration</span>
                </button>
                <span className="font-mono font-semibold tabular-nums text-slate-900 text-left">
                  {paretoHealth.classASellingPct.toFixed(1)}% of selling SKUs
                </span>

                <button
                  type="button"
                  onClick={() => {
                    setRiskModalFilter('all');
                    setActiveHealthReport('classARisk');
                  }}
                  className="inline-flex items-center gap-1 text-left font-medium text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                >
                  <span>Class A stock risk</span>
                </button>
                {paretoHealth.classAStockRiskCount > 0 ? (
                  <span className="font-mono font-semibold tabular-nums text-amber-700 text-left">
                    {paretoHealth.classAStockRiskCount} low / out of stock
                  </span>
                ) : (
                  <span className="font-mono font-semibold text-emerald-700 text-left">
                    All in stock
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setActiveHealthReport('classCStock')}
                  className="inline-flex items-center gap-1 text-left font-medium text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                >
                  <span>Cash in Class C stock</span>
                </button>
                <span
                  className={`font-mono font-semibold tabular-nums text-left ${
                    paretoHealth.classCInvPct >= 45 ? 'text-amber-700' : 'text-slate-900'
                  }`}
                >
                  {paretoHealth.classCInvPct.toFixed(0)}% ({formatCompactCurrency(paretoHealth.classCPosInv)})
                </span>

                {paretoHealth.zeroSaleStockedCount > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveHealthReport('zeroSales')}
                      className="inline-flex items-center gap-1 text-left font-medium text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                    >
                      <span>Stocked with 0 sales</span>
                    </button>
                    <span className="font-mono font-semibold tabular-nums text-slate-800 text-left">
                      {paretoHealth.zeroSaleStockedCount.toLocaleString()} SKUs (
                      {formatCompactCurrency(paretoHealth.zeroSaleStockedValue)})
                    </span>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Item-Level ABC & Turnover Table */}
      <div ref={tableRef} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              {(
                [
                  ['all', `All (${previewItems.length})`],
                  ['A', `Class A (${tierSummary.A.count})`],
                  ['B', `Class B (${tierSummary.B.count})`],
                  ['C', `Class C (${tierSummary.C.count})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setTierFilter(key);
                    setPage(0);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tierFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {quickFilter !== 'none' && (
              <button
                type="button"
                onClick={() => {
                  setQuickFilter('none');
                  setPage(0);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>
                  {quickFilter === 'stock_risk'
                    ? `Low / Out of Stock (${filtered.length})`
                    : `Stocked with 0 Sales (${filtered.length})`}
                </span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[200px] sm:w-52">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Search SKU, item, category, liquor..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
              />
            </div>

            {categoryOptions.length > 0 && (
              <select
                aria-label="Filter ABC items by category"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(0);
                }}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none max-w-[175px]"
              >
                <option value="all">All Categories</option>
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter ABC items by liquor type"
              value={liquorFilter}
              onChange={(e) => {
                setLiquorFilter(e.target.value);
                setPage(0);
              }}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none max-w-[175px]"
            >
              <option value="all">All Liquor Types</option>
              <option value="__unassigned__">Unassigned Liquor Type</option>
              {liquorOptions.map((lt) => (
                <option key={lt} value={lt}>
                  {lt}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 whitespace-nowrap">Sort by</span>
              <select
                aria-label="Sort ABC items by"
                value={sortField}
                onChange={(e) => {
                  const next = e.target.value as AbcSortField;
                  setSortField(next);
                  setSortAsc(
                    next === 'name' ||
                      next === 'sku' ||
                      next === 'category' ||
                      next === 'liquorType' ||
                      next === 'daysOnHand'
                  );
                  setPage(0);
                }}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-blue-600 focus:outline-none cursor-pointer"
              >
                <option value="salesRevenue">Sales Revenue</option>
                <option value="salesUnits">Units Sold</option>
                <option value="deptTransferOutUnits">Dept Transfers Out</option>
                <option value="inventoryValue">Inv. Value</option>
                <option value="onHand">On Hand</option>
                <option value="turnoverRate">Turnover / yr</option>
                <option value="daysOnHand">Days On Hand</option>
                <option value="name">Item Name</option>
                <option value="category">Category</option>
                <option value="liquorType">Liquor Type</option>
                <option value="sku">SKU</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setSortAsc((prev) => !prev);
                  setPage(0);
                }}
                aria-label={sortAsc ? 'Sort descending' : 'Sort ascending'}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <ArrowDownUp className="w-3.5 h-3.5" />
                {sortAsc ? 'Asc' : 'Desc'}
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-3 text-center">Class</th>
                <th className="py-3 px-4">
                  <button type="button" onClick={() => toggleSort('sku')} className="hover:text-slate-900">
                    SKU{sortArrow('sku')}
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button type="button" onClick={() => toggleSort('name')} className="hover:text-slate-900">
                    Item Description{sortArrow('name')}
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button type="button" onClick={() => toggleSort('category')} className="hover:text-slate-900 whitespace-nowrap">
                    Category{sortArrow('category')}
                  </button>
                </th>
                <th className="py-3 px-4">
                  <button type="button" onClick={() => toggleSort('liquorType')} className="hover:text-slate-900 whitespace-nowrap">
                    Liquor Type{sortArrow('liquorType')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => toggleSort('onHand')} className="hover:text-slate-900 whitespace-nowrap">
                    On Hand{sortArrow('onHand')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => toggleSort('inventoryValue')} className="hover:text-slate-900 whitespace-nowrap">
                    Inv. Value{sortArrow('inventoryValue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => toggleSort('salesUnits')} className="hover:text-slate-900 whitespace-nowrap">
                    Units Sold{sortArrow('salesUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => toggleSort('deptTransferOutUnits')} className="hover:text-slate-900 whitespace-nowrap">
                    Dept Out{sortArrow('deptTransferOutUnits')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => toggleSort('salesRevenue')} className="hover:text-slate-900 whitespace-nowrap">
                    Sales Revenue{sortArrow('salesRevenue')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">Rev. Share</th>
                <th className="py-3 px-4 text-right">Cumul. %</th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => toggleSort('turnoverRate')} className="hover:text-slate-900 whitespace-nowrap">
                    Turnover / yr{sortArrow('turnoverRate')}
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button type="button" onClick={() => toggleSort('daysOnHand')} className="hover:text-slate-900 whitespace-nowrap">
                    Days On Hand{sortArrow('daysOnHand')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {visibleRows.map((item) => (
                <tr key={item.sku} className="hover:bg-slate-50">
                  <td
                    className={`py-2.5 px-3 text-center font-mono text-xs font-bold ${
                      item.abcTier === 'A'
                        ? 'text-emerald-700'
                        : item.abcTier === 'B'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                    }`}
                  >
                    {item.abcTier}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                    {item.sku}
                  </td>
                  <td className="py-2.5 px-4 max-w-[240px]">
                    {onSelectProductSku ? (
                      <button
                        type="button"
                        onClick={() => onSelectProductSku(item.sku)}
                        className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                      >
                        {item.name}
                      </button>
                    ) : (
                      <div className="font-medium text-slate-900 truncate">{item.name}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                    {item.category || 'Uncategorized'}
                  </td>
                  <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                    <span className={item.liquorType ? 'text-slate-700' : 'text-slate-400'}>
                      {item.liquorType || 'Unassigned'}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                    {formatNumber(item.onHand, 1)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {formatCurrency(item.inventoryValue)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                    {formatNumber(item.salesUnits, 1)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {item.deptTransferOutUnits > 0 ? (
                      <span className={includeDeptTransfers ? 'text-blue-700 font-medium' : 'text-slate-400'}>
                        {formatNumber(item.deptTransferOutUnits, 1)}
                      </span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                    {formatCurrency(item.salesRevenue)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                    {item.revenueSharePct.toFixed(2)}%
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                    {item.cumulativeRevenuePct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                    {item.turnoverRate > 0 ? `${item.turnoverRate.toFixed(2)}x` : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {item.daysOnHand !== null ? `${item.daysOnHand}d` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {pageCount > 1 && (
          <div className="border-t border-slate-200 px-4 py-3 flex items-center justify-between text-xs text-slate-600 bg-slate-50">
            <span className="font-mono tabular-nums">
              Page {safePage + 1} of {pageCount}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => {
                  setPage((p) => Math.max(0, p - 1));
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safePage >= pageCount - 1}
                onClick={() => {
                  setPage((p) => Math.min(pageCount - 1, p + 1));
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Pareto Health Summary Drill-Down Report Modal */}
      {activeHealthReport && activeReportMeta && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4"
          onClick={() => setActiveHealthReport(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="health-report-modal-title"
        >
          <div
            className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  {activeReportMeta.mode === 'risk' && (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <h3 id="health-report-modal-title" className="text-base font-semibold text-slate-900">
                    {activeReportMeta.title}
                  </h3>
                  <span
                    className={`font-mono text-xs font-semibold px-2 py-0.5 rounded border ${activeReportMeta.badgeTone}`}
                  >
                    {activeReportMeta.exportItems.length.toLocaleString()} SKUs
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">{activeReportMeta.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveHealthReport(null)}
                aria-label="Close modal"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Summary & Filter Bar */}
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              {activeReportMeta.mode === 'risk' ? (
                <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                  {(
                    [
                      ['all', `All at Risk (${paretoHealth.classAStockRiskCount})`],
                      ['out', `Out / Negative (${paretoHealth.classAOutCount})`],
                      ['low', `Low Stock (${paretoHealth.classALowCount})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setRiskModalFilter(key)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        riskModalFilter === key
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500">
                  Showing{' '}
                  <span className="font-mono font-semibold text-slate-800">
                    {activeReportMeta.items.length.toLocaleString()}
                  </span>{' '}
                  {activeReportMeta.items.length === 1 ? 'product' : 'products'}
                </div>
              )}
              <div className="text-xs text-slate-600">
                {activeReportMeta.summaryLabel}:{' '}
                <span className="font-mono font-semibold tabular-nums text-slate-900">
                  {activeReportMeta.summaryValue}
                </span>
              </div>
            </div>

            {/* Products Table */}
            <div className="flex-1 overflow-auto">
              {activeReportMeta.items.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  {activeReportMeta.mode === 'risk'
                    ? paretoHealth.classAStockRiskCount === 0
                      ? 'All Class A products are currently in stock.'
                      : 'No Class A products match this stock status filter.'
                    : 'No products match this report in the selected period.'}
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                    <tr className="text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4">Product</th>
                      {activeReportMeta.mode === 'risk' && (
                        <>
                          <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">On Hand</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Reorder Pt</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Units Sold</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Sales Revenue</th>
                          <th className="py-2.5 px-4 text-right whitespace-nowrap">Days On Hand</th>
                        </>
                      )}
                      {activeReportMeta.mode === 'revenue' && (
                        <>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">On Hand</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Units Sold</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Dept Out</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Sales Revenue</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Rev. Share</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Cumul. %</th>
                          <th className="py-2.5 px-4 text-right whitespace-nowrap">Days On Hand</th>
                        </>
                      )}
                      {activeReportMeta.mode === 'stock' && (
                        <>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">On Hand</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Unit Cost</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Inv. Value</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Units Sold</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Dept Out</th>
                          <th className="py-2.5 px-4 text-right whitespace-nowrap">Days On Hand</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {activeReportMeta.items.map((item) => (
                      <tr key={item.sku} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 max-w-[300px]">
                          {onSelectProductSku ? (
                            <button
                              type="button"
                              onClick={() => onSelectProductSku(item.sku)}
                              className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                            >
                              {item.name}
                            </button>
                          ) : (
                            <div className="font-medium text-slate-900 truncate">{item.name}</div>
                          )}
                          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                            <span className="font-mono">{item.sku}</span>
                            {item.category && <span>· {item.category}</span>}
                            {item.liquorType && <span>· {item.liquorType}</span>}
                            {item.vendor && <span>· {item.vendor}</span>}
                          </div>
                        </td>

                        {activeReportMeta.mode === 'risk' && (
                          <>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {item.stockHealth === 'negative' ? (
                                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded bg-rose-50 text-rose-800 border border-rose-200">
                                  Negative
                                </span>
                              ) : item.stockHealth === 'out_of_stock' ? (
                                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded bg-red-50 text-red-700 border border-red-200">
                                  Out of Stock
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200">
                                  Low Stock
                                </span>
                              )}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                item.onHand <= 0 ? 'text-red-700' : 'text-amber-700'
                              }`}
                            >
                              {formatNumber(item.onHand, 1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {item.reorderPoint > 0 ? formatNumber(item.reorderPoint, 1) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                              {formatNumber(item.salesUnits, 1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                              {formatCurrency(item.salesRevenue)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {item.daysOnHand !== null ? `${item.daysOnHand}d` : '—'}
                            </td>
                          </>
                        )}

                        {activeReportMeta.mode === 'revenue' && (
                          <>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                              {formatNumber(item.onHand, 1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                              {formatNumber(item.salesUnits, 1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {item.deptTransferOutUnits > 0 ? (
                                <span className={includeDeptTransfers ? 'text-blue-700 font-medium' : 'text-slate-400'}>
                                  {formatNumber(item.deptTransferOutUnits, 1)}
                                </span>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                              {formatCurrency(item.salesRevenue)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {item.revenueSharePct.toFixed(2)}%
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {item.cumulativeRevenuePct.toFixed(1)}%
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {item.daysOnHand !== null ? `${item.daysOnHand}d` : '—'}
                            </td>
                          </>
                        )}

                        {activeReportMeta.mode === 'stock' && (
                          <>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                              {formatNumber(item.onHand, 1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {formatCurrency(item.unitCost)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatCurrency(item.inventoryValue)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                              {formatNumber(item.salesUnits, 1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {item.deptTransferOutUnits > 0 ? (
                                <span className={includeDeptTransfers ? 'text-blue-700 font-medium' : 'text-slate-400'}>
                                  {formatNumber(item.deptTransferOutUnits, 1)}
                                </span>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {item.daysOnHand !== null ? `${item.daysOnHand}d` : '—'}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={activeReportMeta.exportItems.length === 0}
                  onClick={() => {
                    exportAbcReportCsv(activeReportMeta.exportItems, draftA, draftB);
                    onNotify(activeReportMeta.csvNotice);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
                <button
                  type="button"
                  disabled={activeReportMeta.exportItems.length === 0}
                  onClick={() => {
                    exportAbcReportPdf(
                      activeReportMeta.exportItems,
                      draftA,
                      draftB,
                      periodLabel,
                      {
                        title: activeReportMeta.title,
                        subtitle: activeReportMeta.subtitle,
                        fileSlug: activeReportMeta.fileSlug,
                      }
                    );
                    onNotify(activeReportMeta.pdfNotice);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-40"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Export PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter('all');
                    setLiquorFilter('all');
                    setSearch('');
                    setPage(0);
                    if (activeHealthReport === 'top10') {
                      setTierFilter('all');
                      setQuickFilter('none');
                      setSortField('salesRevenue');
                      setSortAsc(false);
                    } else if (activeHealthReport === 'classA') {
                      setTierFilter('A');
                      setQuickFilter('none');
                      setSortField('salesRevenue');
                      setSortAsc(false);
                    } else if (activeHealthReport === 'classARisk') {
                      setTierFilter('A');
                      setQuickFilter('stock_risk');
                      setSortField('salesRevenue');
                      setSortAsc(false);
                    } else if (activeHealthReport === 'classCStock') {
                      setTierFilter('C');
                      setQuickFilter('none');
                      setSortField('inventoryValue');
                      setSortAsc(false);
                    } else if (activeHealthReport === 'zeroSales') {
                      setTierFilter('all');
                      setQuickFilter('zero_sales');
                      setSortField('inventoryValue');
                      setSortAsc(false);
                    }
                    setActiveHealthReport(null);
                    setTimeout(() => {
                      tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }, 50);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg cursor-pointer"
                >
                  Filter Main Table
                </button>
              </div>
              <button
                type="button"
                onClick={() => setActiveHealthReport(null)}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
