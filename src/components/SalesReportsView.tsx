import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileText, FolderSync, Moon, Search, Sun } from 'lucide-react';
import {
  buildClerkSalesBreakdown,
  buildDayNightBreakdown,
  buildDayNightDow,
  buildDayNightSalesSummary,
  buildDayNightTrend,
  buildDayOfWeekSales,
  buildMonthlySalesComparison,
  buildSalesGroupBreakdown,
  buildSalesTimeSeries,
  buildSkuTransactionCounts,
  buildSlowMoverItems,
  buildVendorSalesBreakdown,
  compareAscii,
  compareNatural,
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  getSaleShift,
  type DayNightGroupBy,
  type DayNightSalesSummary,
} from '../lib/analytics';
import {
  exportClerkInvoicesCsv,
  exportClerkInvoicesPdf,
  exportClerkItemsCsv,
  exportClerkItemsPdf,
  exportClerkSalesCsv,
  exportClerkSalesPdf,
  exportDayNightSalesCsv,
  exportDayNightSalesPdf,
  exportPromotionsCsv,
  exportPromotionsPdf,
  exportSalesGroupCsv,
  exportSalesGroupItemsCsv,
  exportSalesGroupItemsPdf,
  exportSalesGroupPdf,
  exportSalesReportCsv,
  exportSalesReportPdf,
  exportSlowMoversCsv,
  exportSlowMoversPdf,
  exportTimeComparisonCsv,
  exportTimeComparisonPdf,
  exportTrendingReportCsv,
  exportTrendingReportPdf,
  exportVendorSalesCsv,
  exportVendorSalesPdf,
} from '../lib/exporters';
import { buildEodWorkspaceIndex } from '../lib/eod';
import { buildPromotionsReport } from '../lib/promotions';
import {
  buildTrendingReport,
  type TrendingReportWindow,
} from '../lib/salesTrend';
import type {
  DateRangeFilter,
  DealPromotion,
  EnrichedSkuItem,
  EodRecord,
  MovementRecord,
  ProductRecord,
  SalesRecord,
  VendorType,
} from '../types/inventory';
import {
  SalesCategoryReport,
  type CategorySortField,
} from './sales/SalesCategoryReport';
import {
  SalesDayNightReport,
  type DayNightSortField,
} from './sales/SalesDayNightReport';
import { SalesEodReport } from './sales/SalesEodReport';
import {
  SalesSlowMoversReport,
  type SlowMoverSortField,
} from './sales/SalesSlowMoversReport';
import { SalesTimeReport } from './sales/SalesTimeReport';
import {
  SalesClerkReport,
  type ClerkSortField,
} from './sales/SalesClerkReport';
import {
  SalesVendorReport,
  type VendorSortField,
} from './sales/SalesVendorReport';
import { SalesPromotionsReport } from './sales/SalesPromotionsReport';
import { SalesCurrentReport } from './sales/SalesCurrentReport';
import {
  SalesTrendingReport,
  type TrendingDirectionFilter,
  type TrendingSortField,
} from './sales/SalesTrendingReport';

type SalesReportTab =
  | 'overview'
  | 'current'
  | 'eod'
  | 'trending'
  | 'dayNight'
  | 'categoryLiquor'
  | 'vendor'
  | 'clerk'
  | 'time'
  | 'slow'
  | 'promotions';

const REPORT_TABS: { id: SalesReportTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'current', label: 'Current Sales' },
  { id: 'eod', label: 'End of Day' },
  { id: 'trending', label: 'Trending' },
  { id: 'dayNight', label: 'Day vs Night' },
  { id: 'categoryLiquor', label: 'Category & Liquor' },
  { id: 'vendor', label: 'By Vendor' },
  { id: 'clerk', label: 'By Clerk' },
  { id: 'time', label: 'Day & Monthly' },
  { id: 'slow', label: 'Slow Movers' },
  { id: 'promotions', label: 'Promotions & Deals' },
];

interface SalesReportsViewProps {
  allPeriodSales: SalesRecord[];
  allPeriodEnrichedItems: EnrichedSkuItem[];
  filteredSales: SalesRecord[];
  enrichedItems: EnrichedSkuItem[];
  allSales: SalesRecord[];
  allMovements: MovementRecord[];
  allProducts: ProductRecord[];
  eodRecords: EodRecord[];
  skuLinks: Record<string, string>;
  promotions: DealPromotion[];
  dateRangeStart: string;
  dateRangeEnd: string;
  shiftFilter: 'all' | 'day' | 'night';
  onChangeShiftFilter: (next: 'all' | 'day' | 'night') => void;
  vendorNames: Record<string, string>;
  vendorTypes: Record<string, VendorType>;
  dateFilter: DateRangeFilter;
  onChangeDateFilter: (next: DateRangeFilter) => void;
  periodLabel: string;
  onSavePromotion: (promo: DealPromotion) => Promise<void> | void;
  onDeletePromotion: (promoId: string) => Promise<void> | void;
  onSelectProductSku?: (sku: string) => void;
  onGoToSync: () => void;
  onNotify: (msg: string) => void;
}

export function SalesReportsView({
  allPeriodSales,
  allPeriodEnrichedItems,
  filteredSales,
  enrichedItems,
  allSales,
  allMovements,
  allProducts,
  eodRecords,
  skuLinks,
  promotions,
  dateRangeStart,
  dateRangeEnd,
  shiftFilter,
  onChangeShiftFilter,
  vendorNames,
  vendorTypes,
  dateFilter,
  onChangeDateFilter,
  periodLabel,
  onSavePromotion,
  onDeletePromotion,
  onSelectProductSku,
  onGoToSync,
  onNotify,
}: SalesReportsViewProps) {
  const [activeReport, setActiveReport] = useState<SalesReportTab>('overview');

  // Overview state
  const [granularity, setGranularity] = useState<'day' | 'week' | 'month'>('day');
  const [tableTab, setTableTab] = useState<'skus' | 'invoices'>('skus');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [skuSortBy, setSkuSortBy] = useState<
    | 'sku'
    | 'name'
    | 'category'
    | 'liquorType'
    | 'abcTier'
    | 'salesUnits'
    | 'salesRevenue'
    | 'salesCogs'
    | 'grossProfit'
    | 'marginPct'
  >('salesRevenue');
  const [skuSortDir, setSkuSortDir] = useState<'asc' | 'desc'>('desc');
  const [invSortBy, setInvSortBy] = useState<
    'date' | 'invoiceNo' | 'shift' | 'sku' | 'name' | 'qty' | 'unitPrice' | 'revenue' | 'clerk'
  >('date');
  const [invSortDir, setInvSortDir] = useState<'asc' | 'desc'>('desc');

  // Day vs Night state
  const [dayNightGranularity, setDayNightGranularity] = useState<'day' | 'week' | 'month'>('day');
  const [dayNightGroupBy, setDayNightGroupBy] = useState<DayNightGroupBy>('category');
  const [dayNightSearch, setDayNightSearch] = useState('');
  const [dayNightSortBy, setDayNightSortBy] = useState<DayNightSortField>('totalRevenue');
  const [dayNightSortDir, setDayNightSortDir] = useState<'asc' | 'desc'>('desc');

  // Category & Liquor Type state
  const [categoryGroupMode, setCategoryGroupMode] = useState<'category' | 'liquorType'>('category');
  const [categorySearch, setCategorySearch] = useState('');
  const [categorySortBy, setCategorySortBy] = useState<CategorySortField>('unitsSold');
  const [categorySortDir, setCategorySortDir] = useState<'asc' | 'desc'>('desc');

  // By Liquor Type state
  const [liquorSearch, setLiquorSearch] = useState('');
  const [liquorSortBy, setLiquorSortBy] = useState<CategorySortField>('unitsSold');
  const [liquorSortDir, setLiquorSortDir] = useState<'asc' | 'desc'>('desc');

  // By Vendor state
  const [vendorScope, setVendorScope] = useState<'all' | 'suppliers'>('all');
  const [vendorSearch, setVendorSearch] = useState('');
  const [vendorSortBy, setVendorSortBy] = useState<VendorSortField>('revenue');
  const [vendorSortDir, setVendorSortDir] = useState<'asc' | 'desc'>('desc');

  // By Clerk state
  const [clerkSearch, setClerkSearch] = useState('');
  const [clerkSortBy, setClerkSortBy] = useState<ClerkSortField>('revenue');
  const [clerkSortDir, setClerkSortDir] = useState<'asc' | 'desc'>('desc');

  // Slow Movers state
  const [slowMaxUnits, setSlowMaxUnits] = useState<number>(0);
  const [slowCategoryFilter, setSlowCategoryFilter] = useState<string>('ALL');
  const [slowLiquorFilter, setSlowLiquorFilter] = useState<string>('ALL');
  const [slowVendorFilter, setSlowVendorFilter] = useState<string>('ALL');
  const [slowSearch, setSlowSearch] = useState('');
  const [slowSortBy, setSlowSortBy] = useState<SlowMoverSortField>('tiedUpValue');
  const [slowSortDir, setSlowSortDir] = useState<'asc' | 'desc'>('desc');

  // Promotions & Deals state
  const [minCostDropPct, setMinCostDropPct] = useState<number>(5);

  // Trending tab state
  const [trendingWindow, setTrendingWindow] = useState<TrendingReportWindow>('60d');
  const [trendingDirection, setTrendingDirection] = useState<TrendingDirectionFilter>('active');
  const [trendingCategoryFilter, setTrendingCategoryFilter] = useState<string>('ALL');
  const [trendingLiquorFilter, setTrendingLiquorFilter] = useState<string>('ALL');
  const [trendingVendorFilter, setTrendingVendorFilter] = useState<string>('ALL');
  const [trendingSearch, setTrendingSearch] = useState('');
  const [trendingSortBy, setTrendingSortBy] = useState<TrendingSortField>('deltaRevenue');
  const [trendingSortDir, setTrendingSortDir] = useState<'asc' | 'desc'>('desc');

  const PAGE_SIZE = 60;

  const EMPTY_DAY_NIGHT_SUMMARY: DayNightSalesSummary = useMemo(
    () => ({
      day: {
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        marginPct: 0,
        units: 0,
        invoiceCount: 0,
        avgBasket: 0,
        revenueSharePct: 0,
      },
      night: {
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        marginPct: 0,
        units: 0,
        invoiceCount: 0,
        avgBasket: 0,
        revenueSharePct: 0,
      },
      totalRevenue: 0,
      totalUnits: 0,
      totalInvoices: 0,
      hasCustNumData: false,
    }),
    []
  );

  // --- Overview derivations (only computed while Overview tab is active) ---
  const totals = useMemo(() => {
    if (activeReport !== 'overview') {
      return { revenue: 0, cogs: 0, grossProfit: 0, marginPct: 0, units: 0, invoiceCount: 0 };
    }
    let revenue = 0;
    let cogs = 0;
    let units = 0;
    const invoices = new Set<string>();
    for (const s of filteredSales) {
      revenue += s.revenue;
      cogs += s.cost;
      units += s.qty;
      if (s.invoiceNo) invoices.add(s.invoiceNo);
    }
    const grossProfit = revenue - cogs;
    const marginPct = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
    return { revenue, cogs, grossProfit, marginPct, units, invoiceCount: invoices.size };
  }, [activeReport, filteredSales]);

  const timeSeries = useMemo(
    () => (activeReport === 'overview' ? buildSalesTimeSeries(filteredSales, granularity) : []),
    [activeReport, filteredSales, granularity]
  );

  const topSkus = useMemo(() => {
    if (activeReport !== 'overview') return [];
    const q = search.trim().toLowerCase();
    const list = enrichedItems.filter((i) => {
      if (i.salesRevenue === 0 && i.salesUnits === 0) return false;
      if (!q) return true;
      return `${i.sku} ${i.name} ${i.category} ${i.liquorType}`.toLowerCase().includes(q);
    });

    const dir = skuSortDir === 'asc' ? 1 : -1;
    const getMargin = (i: EnrichedSkuItem) =>
      i.salesRevenue > 0 ? (i.grossProfit / i.salesRevenue) * 100 : 0;

    return list.sort((a, b) => {
      let cmp = 0;
      switch (skuSortBy) {
        case 'sku':
          cmp = compareNatural(String(a.sku ?? ''), String(b.sku ?? ''));
          break;
        case 'name':
          cmp = compareNatural(String(a.name ?? ''), String(b.name ?? ''));
          break;
        case 'category':
          cmp = compareNatural(String(a.category ?? ''), String(b.category ?? ''));
          break;
        case 'liquorType':
          cmp = compareNatural(
            String(a.liquorType ?? '').trim() || 'Unassigned',
            String(b.liquorType ?? '').trim() || 'Unassigned'
          );
          break;
        case 'abcTier':
          cmp = compareAscii(String(a.abcTier), String(b.abcTier));
          break;
        case 'marginPct':
          cmp = getMargin(a) - getMargin(b);
          break;
        default:
          cmp = a[skuSortBy] - b[skuSortBy];
          break;
      }
      if (cmp !== 0) return cmp * dir;
      const tie =
        compareNatural(String(a.name ?? ''), String(b.name ?? '')) ||
        compareNatural(String(a.sku ?? ''), String(b.sku ?? ''));
      return tie * dir;
    });
  }, [activeReport, enrichedItems, search, skuSortBy, skuSortDir]);

  // Only filter and sort full invoice lines when the user actually opens the Invoice Lines table
  const filteredInvoices = useMemo(() => {
    if (activeReport !== 'overview' || tableTab !== 'invoices') return [];
    const q = search.trim().toLowerCase();
    const list = q
      ? filteredSales.filter((s) => {
          const shiftWord = getSaleShift(s) === 'day' ? 'day daytime' : 'night nighttime';
          return `${s.invoiceNo} ${s.sku} ${s.name} ${s.clerk} ${s.date} ${s.custNum ?? ''} ${shiftWord}`
            .toLowerCase()
            .includes(q);
        })
      : filteredSales.slice();

    const dir = invSortDir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      let cmp = 0;
      switch (invSortBy) {
        case 'date':
          cmp = compareAscii(a.date || '', b.date || '');
          break;
        case 'invoiceNo':
          cmp = compareNatural(a.invoiceNo || '', b.invoiceNo || '');
          break;
        case 'shift':
          cmp =
            compareAscii(getSaleShift(a), getSaleShift(b)) ||
            compareNatural(a.custNum || '', b.custNum || '');
          break;
        case 'sku':
          cmp = compareNatural(a.sku || '', b.sku || '');
          break;
        case 'name':
          cmp = compareNatural(a.name || '', b.name || '');
          break;
        case 'clerk':
          cmp = compareNatural(a.clerk || '', b.clerk || '');
          break;
        case 'unitPrice': {
          const priceA = a.unitPrice > 0 ? a.unitPrice : Number(a.nightPrice) || 0;
          const priceB = b.unitPrice > 0 ? b.unitPrice : Number(b.nightPrice) || 0;
          cmp = priceA - priceB;
          break;
        }
        default:
          cmp = a[invSortBy] - b[invSortBy];
          break;
      }
      if (cmp !== 0) return cmp * dir;
      const tie =
        compareAscii(a.date || '', b.date || '') ||
        compareNatural(a.invoiceNo || '', b.invoiceNo || '') ||
        compareNatural(a.sku || '', b.sku || '');
      return tie * dir;
    });
  }, [activeReport, tableTab, filteredSales, search, invSortBy, invSortDir]);

  // --- Day vs Night derivations (only computed while Day vs Night tab is active) ---
  const dayNightSummary = useMemo(
    () => (activeReport === 'dayNight' ? buildDayNightSalesSummary(allPeriodSales) : EMPTY_DAY_NIGHT_SUMMARY),
    [activeReport, allPeriodSales, EMPTY_DAY_NIGHT_SUMMARY]
  );

  const dayNightTrend = useMemo(
    () => (activeReport === 'dayNight' ? buildDayNightTrend(allPeriodSales, dayNightGranularity) : []),
    [activeReport, allPeriodSales, dayNightGranularity]
  );

  const dayNightDow = useMemo(
    () => (activeReport === 'dayNight' ? buildDayNightDow(allPeriodSales) : []),
    [activeReport, allPeriodSales]
  );

  const rawDayNightRows = useMemo(
    () =>
      activeReport === 'dayNight'
        ? buildDayNightBreakdown(allPeriodSales, allPeriodEnrichedItems, dayNightGroupBy)
        : [],
    [activeReport, allPeriodSales, allPeriodEnrichedItems, dayNightGroupBy]
  );

  const dayNightSkuRows = useMemo(
    () =>
      activeReport !== 'dayNight'
        ? []
        : dayNightGroupBy === 'sku'
          ? rawDayNightRows
          : buildDayNightBreakdown(allPeriodSales, allPeriodEnrichedItems, 'sku'),
    [activeReport, dayNightGroupBy, rawDayNightRows, allPeriodSales, allPeriodEnrichedItems]
  );

  const dayNightRows = useMemo(() => {
    if (activeReport !== 'dayNight') return [];
    const q = dayNightSearch.trim().toLowerCase();
    const filtered = q
      ? rawDayNightRows.filter((r) =>
          `${r.label} ${r.sku ?? ''} ${r.category ?? ''} ${r.liquorType ?? ''}`
            .toLowerCase()
            .includes(q)
        )
      : rawDayNightRows;

    const dir = dayNightSortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const cmp =
        dayNightSortBy === 'label'
          ? compareNatural(String(a.label ?? ''), String(b.label ?? ''))
          : a[dayNightSortBy] - b[dayNightSortBy];
      if (cmp !== 0) return cmp * dir;
      return compareNatural(String(a.label ?? ''), String(b.label ?? '')) * dir;
    });
  }, [activeReport, rawDayNightRows, dayNightSearch, dayNightSortBy, dayNightSortDir]);

  // --- By Category & Liquor derivations (only computed while Category & Liquor tab is active) ---
  const rawCategoryRows = useMemo(
    () => (activeReport === 'categoryLiquor' ? buildSalesGroupBreakdown(enrichedItems, 'category') : []),
    [activeReport, enrichedItems]
  );

  const categoryRows = useMemo(() => {
    if (activeReport !== 'categoryLiquor' || categoryGroupMode !== 'category') return [];
    const q = categorySearch.trim().toLowerCase();
    const filtered = q
      ? rawCategoryRows.filter((r) => r.label.toLowerCase().includes(q))
      : rawCategoryRows;

    const dir = categorySortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const cmp =
        categorySortBy === 'label'
          ? compareNatural(String(a.label ?? ''), String(b.label ?? ''))
          : a[categorySortBy] - b[categorySortBy];
      if (cmp !== 0) return cmp * dir;
      return compareNatural(String(a.label ?? ''), String(b.label ?? '')) * dir;
    });
  }, [activeReport, categoryGroupMode, rawCategoryRows, categorySearch, categorySortBy, categorySortDir]);

  const rawLiquorRows = useMemo(
    () => (activeReport === 'categoryLiquor' ? buildSalesGroupBreakdown(enrichedItems, 'liquorType') : []),
    [activeReport, enrichedItems]
  );

  const liquorRows = useMemo(() => {
    if (activeReport !== 'categoryLiquor' || categoryGroupMode !== 'liquorType') return [];
    const q = liquorSearch.trim().toLowerCase();
    const filtered = q
      ? rawLiquorRows.filter((r) => r.label.toLowerCase().includes(q))
      : rawLiquorRows;

    const dir = liquorSortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const cmp =
        liquorSortBy === 'label'
          ? compareNatural(String(a.label ?? ''), String(b.label ?? ''))
          : a[liquorSortBy] - b[liquorSortBy];
      if (cmp !== 0) return cmp * dir;
      return compareNatural(String(a.label ?? ''), String(b.label ?? '')) * dir;
    });
  }, [activeReport, categoryGroupMode, rawLiquorRows, liquorSearch, liquorSortBy, liquorSortDir]);

  const skuTransactionCounts = useMemo(
    () =>
      activeReport === 'categoryLiquor'
        ? buildSkuTransactionCounts(filteredSales, enrichedItems)
        : {},
    [activeReport, filteredSales, enrichedItems]
  );

  // --- By Vendor derivations (only computed while By Vendor tab is active) ---
  const rawVendorRows = useMemo(
    () =>
      activeReport === 'vendor'
        ? buildVendorSalesBreakdown(enrichedItems, vendorNames, vendorTypes)
        : [],
    [activeReport, enrichedItems, vendorNames, vendorTypes]
  );

  const vendorRows = useMemo(() => {
    if (activeReport !== 'vendor') return [];
    const q = vendorSearch.trim().toLowerCase();
    const filtered = rawVendorRows.filter((r) => {
      if (vendorScope === 'suppliers' && r.vendorType !== 'supplier') return false;
      if (!q) return true;
      return `${r.vendorId} ${r.vendorName}`.toLowerCase().includes(q);
    });

    const dir = vendorSortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (vendorSortBy === 'vendorId') {
        cmp = compareNatural(String(a.vendorId ?? ''), String(b.vendorId ?? ''));
      } else if (vendorSortBy === 'vendorName') {
        cmp = compareNatural(String(a.vendorName ?? ''), String(b.vendorName ?? ''));
      } else {
        cmp = a[vendorSortBy] - b[vendorSortBy];
      }
      if (cmp !== 0) return cmp * dir;
      const tie =
        compareNatural(String(a.vendorName ?? ''), String(b.vendorName ?? '')) ||
        compareNatural(String(a.vendorId ?? ''), String(b.vendorId ?? ''));
      return tie * dir;
    });
  }, [activeReport, rawVendorRows, vendorScope, vendorSearch, vendorSortBy, vendorSortDir]);

  // --- By Clerk derivations (only computed while By Clerk tab is active) ---
  const rawClerkRows = useMemo(
    () => (activeReport === 'clerk' ? buildClerkSalesBreakdown(filteredSales) : []),
    [activeReport, filteredSales]
  );

  const clerkRows = useMemo(() => {
    if (activeReport !== 'clerk') return [];
    const q = clerkSearch.trim().toLowerCase();
    const filtered = q
      ? rawClerkRows.filter((r) => r.clerk.toLowerCase().includes(q))
      : rawClerkRows;

    const dir = clerkSortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const cmp =
        clerkSortBy === 'clerk'
          ? compareNatural(String(a.clerk ?? ''), String(b.clerk ?? ''))
          : a[clerkSortBy] - b[clerkSortBy];
      if (cmp !== 0) return cmp * dir;
      return compareNatural(String(a.clerk ?? ''), String(b.clerk ?? '')) * dir;
    });
  }, [activeReport, rawClerkRows, clerkSearch, clerkSortBy, clerkSortDir]);

  // --- Day-of-Week & Monthly derivations (only computed while Day & Monthly tab is active) ---
  const dayOfWeekRows = useMemo(
    () => (activeReport === 'time' ? buildDayOfWeekSales(filteredSales) : []),
    [activeReport, filteredSales]
  );
  const monthlyRows = useMemo(
    () => (activeReport === 'time' ? buildMonthlySalesComparison(filteredSales) : []),
    [activeReport, filteredSales]
  );

  // --- Slow Movers derivations (only computed while Slow Movers tab is active) ---
  const totalPositiveStockValue = useMemo(
    () =>
      activeReport === 'slow'
        ? enrichedItems.reduce(
            (sum, item) => sum + (item.onHand > 0 ? Math.max(0, item.onHand * item.unitCost) : 0),
            0
          )
        : 0,
    [activeReport, enrichedItems]
  );

  const rawSlowRows = useMemo(
    () =>
      activeReport === 'slow'
        ? buildSlowMoverItems({
            items: enrichedItems,
            maxUnitsSold: slowMaxUnits,
            vendorNames,
          })
        : [],
    [activeReport, enrichedItems, slowMaxUnits, vendorNames]
  );

  const slowCategoryOptions = useMemo(() => {
    if (activeReport !== 'slow') return [];
    const set = new Set<string>();
    for (const r of rawSlowRows) set.add(r.item.category || 'Uncategorized');
    return Array.from(set).sort((a, b) => compareNatural(a, b));
  }, [activeReport, rawSlowRows]);

  const slowLiquorOptions = useMemo(() => {
    if (activeReport !== 'slow') return [];
    const set = new Set<string>();
    for (const r of rawSlowRows) set.add(r.liquorTypeLabel);
    return Array.from(set).sort((a, b) => compareNatural(a, b));
  }, [activeReport, rawSlowRows]);

  const slowVendorOptions = useMemo(() => {
    if (activeReport !== 'slow') return [];
    const map = new Map<string, { key: string; id: string; label: string }>();
    for (const r of rawSlowRows) {
      if (!map.has(r.vendorKey)) {
        const label =
          r.vendorName !== r.vendorId ? `${r.vendorName} (${r.vendorId})` : r.vendorName;
        map.set(r.vendorKey, { key: r.vendorKey, id: r.vendorId, label });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => compareNatural(a.id, b.id))
      .map(({ key, label }) => ({ key, label }));
  }, [activeReport, rawSlowRows]);

  const slowRows = useMemo(() => {
    if (activeReport !== 'slow') return [];
    const q = slowSearch.trim().toLowerCase();
    const filtered = rawSlowRows.filter((r) => {
      if (slowCategoryFilter !== 'ALL' && (r.item.category || 'Uncategorized') !== slowCategoryFilter) {
        return false;
      }
      if (slowLiquorFilter !== 'ALL' && r.liquorTypeLabel !== slowLiquorFilter) return false;
      if (slowVendorFilter !== 'ALL' && r.vendorKey !== slowVendorFilter) return false;
      if (!q) return true;
      return `${r.item.sku} ${r.item.name} ${r.item.category} ${r.liquorTypeLabel} ${r.vendorId} ${r.vendorName}`
        .toLowerCase()
        .includes(q);
    });

    const dir = slowSortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (slowSortBy) {
        case 'name':
          cmp = compareNatural(String(a.item.name ?? ''), String(b.item.name ?? ''));
          break;
        case 'category':
          cmp = compareNatural(
            String(a.item.category || 'Uncategorized'),
            String(b.item.category || 'Uncategorized')
          );
          break;
        case 'liquorType':
          cmp = compareNatural(String(a.liquorTypeLabel ?? ''), String(b.liquorTypeLabel ?? ''));
          break;
        case 'vendorId':
          cmp = compareNatural(String(a.vendorId ?? ''), String(b.vendorId ?? ''));
          break;
        case 'onHand':
          cmp = a.item.onHand - b.item.onHand;
          break;
        case 'salesUnits':
          cmp = a.salesUnits - b.salesUnits;
          break;
        case 'retailPotential':
          cmp = a.retailPotential - b.retailPotential;
          break;
        case 'tiedUpValue':
        default:
          cmp = a.tiedUpValue - b.tiedUpValue;
          break;
      }
      if (cmp !== 0) return cmp * dir;
      const tie =
        compareNatural(String(a.item.name ?? ''), String(b.item.name ?? '')) ||
        compareNatural(String(a.item.sku ?? ''), String(b.item.sku ?? ''));
      return tie * dir;
    });
  }, [
    activeReport,
    rawSlowRows,
    slowCategoryFilter,
    slowLiquorFilter,
    slowVendorFilter,
    slowSearch,
    slowSortBy,
    slowSortDir,
  ]);

  // --- Promotions & Deals derivations (lazy: computed only while Promotions tab is active) ---
  const promotionsBundle = useMemo(() => {
    if (activeReport !== 'promotions') return null;
    return buildPromotionsReport({
      products: allProducts,
      allSales,
      allMovements,
      manualPromotions: promotions,
      skuLinks,
      vendorNames,
      vendorTypes,
      minCostDropPct,
      dateFilterStart: dateRangeStart,
      dateFilterEnd: dateRangeEnd,
    });
  }, [
    activeReport,
    allProducts,
    allSales,
    allMovements,
    promotions,
    skuLinks,
    vendorNames,
    vendorTypes,
    minCostDropPct,
    dateRangeStart,
    dateRangeEnd,
  ]);

  // --- End of Day & Current Sales workspace index (lazy: computed while End of Day or Current Sales tab is active) ---
  const eodWorkspace = useMemo(() => {
    if (activeReport !== 'eod' && activeReport !== 'current') return null;
    return buildEodWorkspaceIndex(eodRecords, allSales);
  }, [activeReport, eodRecords, allSales]);

  // --- Trending tab derivations (lazy: computed only while Trending tab is active) ---
  const trendingSummary = useMemo(() => {
    if (activeReport !== 'trending') return null;
    return buildTrendingReport({
      items: enrichedItems,
      sales: allSales,
      window: trendingWindow,
      skuLinks,
      shiftFilter,
      getShift: getSaleShift,
    });
  }, [activeReport, enrichedItems, allSales, trendingWindow, skuLinks, shiftFilter]);

  const trendingCategoryOptions = useMemo(() => {
    if (!trendingSummary) return [];
    const set = new Set<string>();
    for (const r of trendingSummary.rows) {
      set.add(r.item.category || 'Uncategorized');
    }
    return [...set].sort(compareNatural);
  }, [trendingSummary]);

  const trendingLiquorOptions = useMemo(() => {
    if (!trendingSummary) return [];
    const set = new Set<string>();
    for (const r of trendingSummary.rows) {
      set.add(r.item.liquorType || 'Unassigned');
    }
    return [...set].sort(compareNatural);
  }, [trendingSummary]);

  const trendingVendorOptions = useMemo(() => {
    if (!trendingSummary) return [];
    const map = new Map<string, string>();
    for (const r of trendingSummary.rows) {
      const key = (r.item.vendorId || r.item.vendor || 'UNASSIGNED').toUpperCase();
      if (!map.has(key)) {
        const label =
          r.item.vendorId && r.item.vendorId !== r.item.vendor
            ? `${r.item.vendor} (${r.item.vendorId})`
            : r.item.vendor || 'Unassigned';
        map.set(key, label);
      }
    }
    return [...map.entries()]
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => compareNatural(a.label, b.label));
  }, [trendingSummary]);

  const trendingRows = useMemo(() => {
    if (!trendingSummary) return [];
    const q = trendingSearch.trim().toLowerCase();
    const filtered = trendingSummary.rows.filter((r) => {
      if (trendingDirection === 'active' && r.direction === 'none') return false;
      if (
        (trendingDirection === 'up' ||
          trendingDirection === 'down' ||
          trendingDirection === 'flat') &&
        r.direction !== trendingDirection
      ) {
        return false;
      }
      if (
        trendingCategoryFilter !== 'ALL' &&
        (r.item.category || 'Uncategorized') !== trendingCategoryFilter
      ) {
        return false;
      }
      if (
        trendingLiquorFilter !== 'ALL' &&
        (r.item.liquorType || 'Unassigned') !== trendingLiquorFilter
      ) {
        return false;
      }
      if (trendingVendorFilter !== 'ALL') {
        const vKey = (r.item.vendorId || r.item.vendor || 'UNASSIGNED').toUpperCase();
        if (vKey !== trendingVendorFilter) return false;
      }
      if (q) {
        const hay =
          `${r.item.sku} ${r.item.name} ${r.item.vendor} ${r.item.vendorId ?? ''} ${r.item.category} ${r.item.liquorType ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = trendingSortDir === 'asc' ? 1 : -1;
    const dirRank: Record<string, number> = { up: 3, flat: 2, down: 1, none: 0 };

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (trendingSortBy) {
        case 'direction':
          cmp = (dirRank[a.direction] ?? 0) - (dirRank[b.direction] ?? 0);
          break;
        case 'changePct': {
          const aVal = a.changePct ?? -1e9;
          const bVal = b.changePct ?? -1e9;
          cmp = aVal - bVal;
          break;
        }
        case 'name':
          cmp = compareNatural(a.item.name, b.item.name);
          break;
        case 'category':
          cmp = compareNatural(
            a.item.category || 'Uncategorized',
            b.item.category || 'Uncategorized'
          );
          break;
        case 'priorUnits':
          cmp = a.priorUnits - b.priorUnits;
          break;
        case 'recentUnits':
          cmp = a.recentUnits - b.recentUnits;
          break;
        case 'deltaUnits':
          cmp = a.deltaUnits - b.deltaUnits;
          break;
        case 'onHand':
          cmp = a.item.onHand - b.item.onHand;
          break;
        case 'deltaRevenue':
        default:
          cmp = a.deltaRevenue - b.deltaRevenue;
          break;
      }
      if (cmp !== 0) return cmp * dir;
      return compareNatural(a.item.name, b.item.name);
    });
  }, [
    trendingSummary,
    trendingDirection,
    trendingCategoryFilter,
    trendingLiquorFilter,
    trendingVendorFilter,
    trendingSearch,
    trendingSortBy,
    trendingSortDir,
  ]);

  const handleChangeTrendingDirection = (next: TrendingDirectionFilter) => {
    setTrendingDirection(next);
    if (next === 'down') {
      setTrendingSortBy('deltaRevenue');
      setTrendingSortDir('asc');
    } else if (next === 'up' || next === 'active') {
      setTrendingSortBy('deltaRevenue');
      setTrendingSortDir('desc');
    }
  };

  const toggleTrendingSort = (field: TrendingSortField) => {
    if (trendingSortBy === field) {
      setTrendingSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setTrendingSortBy(field);
      setTrendingSortDir(field === 'name' || field === 'category' ? 'asc' : 'desc');
    }
  };

  // Sort togglers
  const toggleSkuSort = (
    field:
      | 'sku'
      | 'name'
      | 'category'
      | 'liquorType'
      | 'abcTier'
      | 'salesUnits'
      | 'salesRevenue'
      | 'salesCogs'
      | 'grossProfit'
      | 'marginPct'
  ) => {
    if (skuSortBy === field) {
      setSkuSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSkuSortBy(field);
      setSkuSortDir(
        field === 'sku' ||
          field === 'name' ||
          field === 'category' ||
          field === 'liquorType' ||
          field === 'abcTier'
          ? 'asc'
          : 'desc'
      );
    }
    setPage(0);
  };

  const toggleInvSort = (
    field:
      | 'date'
      | 'invoiceNo'
      | 'shift'
      | 'sku'
      | 'name'
      | 'qty'
      | 'unitPrice'
      | 'revenue'
      | 'clerk'
  ) => {
    if (invSortBy === field) {
      setInvSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setInvSortBy(field);
      setInvSortDir(
        field === 'invoiceNo' ||
          field === 'shift' ||
          field === 'sku' ||
          field === 'name' ||
          field === 'clerk'
          ? 'asc'
          : 'desc'
      );
    }
    setPage(0);
  };

  const toggleDayNightSort = (field: DayNightSortField) => {
    if (dayNightSortBy === field) {
      setDayNightSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setDayNightSortBy(field);
      setDayNightSortDir(field === 'label' ? 'asc' : 'desc');
    }
  };

  const toggleCategorySort = (field: CategorySortField) => {
    if (categorySortBy === field) {
      setCategorySortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setCategorySortBy(field);
      setCategorySortDir(field === 'label' ? 'asc' : 'desc');
    }
  };

  const toggleLiquorSort = (field: CategorySortField) => {
    if (liquorSortBy === field) {
      setLiquorSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setLiquorSortBy(field);
      setLiquorSortDir(field === 'label' ? 'asc' : 'desc');
    }
  };

  const toggleVendorSort = (field: VendorSortField) => {
    if (vendorSortBy === field) {
      setVendorSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setVendorSortBy(field);
      setVendorSortDir(field === 'vendorId' || field === 'vendorName' ? 'asc' : 'desc');
    }
  };

  const toggleClerkSort = (field: ClerkSortField) => {
    if (clerkSortBy === field) {
      setClerkSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setClerkSortBy(field);
      setClerkSortDir(field === 'clerk' ? 'asc' : 'desc');
    }
  };

  const toggleSlowSort = (field: SlowMoverSortField) => {
    if (slowSortBy === field) {
      setSlowSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSlowSortBy(field);
      setSlowSortDir(
        field === 'name' || field === 'vendorId' || field === 'category' || field === 'liquorType'
          ? 'asc'
          : 'desc'
      );
    }
  };

  const handleResetDates =
    dateFilter.preset !== 'all'
      ? () => {
          onChangeDateFilter({ preset: 'all', startDate: '', endDate: '' });
          setPage(0);
        }
      : undefined;

  // Contextual Export Dispatchers
  const slowThresholdLabel = slowMaxUnits === 0 ? 'Zero Sales' : `Up to ${slowMaxUnits} Units`;
  const trendingFilterLabel =
    trendingDirection === 'active'
      ? 'All Active'
      : trendingDirection === 'up'
        ? 'Trending Up'
        : trendingDirection === 'down'
          ? 'Trending Down'
          : trendingDirection === 'flat'
            ? 'Flat'
            : 'All SKUs';
  const effectivePeriodLabel =
    activeReport === 'trending' && trendingSummary
      ? shiftFilter !== 'all'
        ? `${trendingSummary.periodDescription} (${shiftFilter === 'day' ? 'Daytime #6' : 'Nighttime'})`
        : trendingSummary.periodDescription
      : activeReport !== 'dayNight' && activeReport !== 'promotions' && shiftFilter !== 'all'
        ? `${periodLabel} (${shiftFilter === 'day' ? 'Daytime #6' : 'Nighttime'})`
        : periodLabel;

  const canExportActive = useMemo(() => {
    switch (activeReport) {
      case 'overview':
        return filteredSales.length > 0 || topSkus.length > 0;
      case 'trending':
        return trendingRows.length > 0 && trendingSummary !== null;
      case 'current':
        return (eodWorkspace?.openShift?.matchedInvoiceCount ?? 0) > 0;
      case 'eod':
        return (eodWorkspace?.sessions.length ?? 0) > 0;
      case 'dayNight':
        return allPeriodSales.length > 0 && dayNightRows.length > 0;
      case 'categoryLiquor':
        return categoryGroupMode === 'category' ? categoryRows.length > 0 : liquorRows.length > 0;
      case 'vendor':
        return vendorRows.length > 0;
      case 'clerk':
        return clerkRows.length > 0;
      case 'time':
        return dayOfWeekRows.some((d) => d.activeDaysCount > 0) || monthlyRows.length > 0;
      case 'slow':
        return slowRows.length > 0;
      case 'promotions':
        return (promotionsBundle?.deals.length ?? 0) > 0;
    }
  }, [
    activeReport,
    categoryGroupMode,
    filteredSales.length,
    allPeriodSales.length,
    dayNightRows.length,
    topSkus.length,
    categoryRows.length,
    liquorRows.length,
    vendorRows.length,
    clerkRows.length,
    dayOfWeekRows,
    monthlyRows.length,
    slowRows.length,
    promotionsBundle,
    eodWorkspace,
    trendingRows.length,
    trendingSummary,
  ]);

  const handleExportCsv = () => {
    if (!canExportActive) return;
    switch (activeReport) {
      case 'overview':
        exportSalesReportCsv(filteredSales, effectivePeriodLabel);
        onNotify('Sales Overview CSV downloaded.');
        break;
      case 'trending':
        if (trendingSummary) {
          exportTrendingReportCsv(trendingRows, trendingSummary, trendingFilterLabel);
          onNotify('Sales Trending CSV downloaded.');
        }
        break;
      case 'dayNight':
        exportDayNightSalesCsv(dayNightSummary, dayNightRows, dayNightGroupBy, periodLabel);
        onNotify('Day vs Night Sales CSV downloaded.');
        break;
      case 'categoryLiquor':
        if (categoryGroupMode === 'category') {
          exportSalesGroupCsv(categoryRows, 'category', effectivePeriodLabel);
          onNotify('Sales by Category CSV downloaded.');
        } else {
          exportSalesGroupCsv(liquorRows, 'liquorType', effectivePeriodLabel);
          onNotify('Sales by Liquor Type CSV downloaded.');
        }
        break;
      case 'vendor':
        exportVendorSalesCsv(vendorRows, effectivePeriodLabel);
        onNotify('Sales by Vendor CSV downloaded.');
        break;
      case 'clerk':
        exportClerkSalesCsv(clerkRows, effectivePeriodLabel);
        onNotify('Sales by Clerk CSV downloaded.');
        break;
      case 'time':
        exportTimeComparisonCsv(dayOfWeekRows, monthlyRows, effectivePeriodLabel);
        onNotify('Day-of-Week & Monthly Comparison CSV downloaded.');
        break;
      case 'slow':
        exportSlowMoversCsv(slowRows, slowThresholdLabel, effectivePeriodLabel);
        onNotify('Slow Movers & Zero-Sale CSV downloaded.');
        break;
      case 'promotions':
        if (promotionsBundle) {
          exportPromotionsCsv(promotionsBundle.deals, periodLabel);
          onNotify('Promotions & Deals CSV downloaded.');
        }
        break;
    }
  };

  const handleExportPdf = () => {
    if (!canExportActive) return;
    switch (activeReport) {
      case 'overview':
        exportSalesReportPdf(filteredSales, topSkus, effectivePeriodLabel);
        onNotify('Sales Overview PDF downloaded.');
        break;
      case 'trending':
        if (trendingSummary) {
          exportTrendingReportPdf(trendingRows, trendingSummary, trendingFilterLabel);
          onNotify('Sales Trending PDF downloaded.');
        }
        break;
      case 'dayNight':
        exportDayNightSalesPdf(dayNightSummary, dayNightRows, dayNightGroupBy, periodLabel);
        onNotify('Day vs Night Sales PDF downloaded.');
        break;
      case 'categoryLiquor':
        if (categoryGroupMode === 'category') {
          exportSalesGroupPdf(categoryRows, 'category', effectivePeriodLabel);
          onNotify('Sales by Category PDF downloaded.');
        } else {
          exportSalesGroupPdf(liquorRows, 'liquorType', effectivePeriodLabel);
          onNotify('Sales by Liquor Type PDF downloaded.');
        }
        break;
      case 'vendor':
        exportVendorSalesPdf(
          vendorRows,
          effectivePeriodLabel,
          vendorScope === 'suppliers' ? 'Suppliers Only' : 'All Vendors'
        );
        onNotify('Sales by Vendor PDF downloaded.');
        break;
      case 'clerk':
        exportClerkSalesPdf(clerkRows, effectivePeriodLabel);
        onNotify('Sales by Clerk PDF downloaded.');
        break;
      case 'time':
        exportTimeComparisonPdf(dayOfWeekRows, monthlyRows, effectivePeriodLabel);
        onNotify('Day-of-Week & Monthly Comparison PDF downloaded.');
        break;
      case 'slow':
        exportSlowMoversPdf(slowRows, slowThresholdLabel, effectivePeriodLabel, totalPositiveStockValue);
        onNotify('Slow Movers & Zero-Sale PDF downloaded.');
        break;
      case 'promotions':
        if (promotionsBundle) {
          exportPromotionsPdf(promotionsBundle, periodLabel);
          onNotify('Promotions & Deals PDF downloaded.');
        }
        break;
    }
  };

  const activeTotal = tableTab === 'skus' ? topSkus.length : filteredInvoices.length;
  const pageCount = Math.max(1, Math.ceil(activeTotal / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);

  if (allPeriodSales.length === 0 && allPeriodEnrichedItems.length === 0 && eodRecords.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto mt-8">
        <h2 className="text-xl font-bold text-slate-900 mb-2">No sales data available</h2>
        <p className="text-sm text-slate-600 leading-relaxed mb-6">
          Sync your local Microbiz folder containing{' '}
          <span className="font-mono text-slate-800">invoice.dbf</span> and{' '}
          <span className="font-mono text-slate-800">product.dbf</span> to generate sales trends,
          category &amp; vendor breakdowns, monthly comparisons, and slow-mover reports.
        </p>
        <div className="flex items-center justify-center gap-3">
          {handleResetDates && (
            <button
              type="button"
              onClick={handleResetDates}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              Show All Dates
            </button>
          )}
          <button
            type="button"
            onClick={onGoToSync}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
          >
            <FolderSync className="w-4 h-4" />
            Configure Local Sync
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Unified Report Tabs + Shared Date Range & Contextual Export Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div
          role="tablist"
          aria-label="Sales reports"
          className="px-4 border-b border-slate-200 flex items-center gap-1 overflow-x-auto"
        >
          {REPORT_TABS.map((tab) => {
            const isActive = activeReport === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                type="button"
                onClick={() => {
                  setActiveReport(tab.id);
                  setPage(0);
                  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                }}
                className={`px-3.5 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 -mb-px ${
                  isActive
                    ? 'border-blue-700 text-blue-800 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {activeReport !== 'eod' && activeReport !== 'current' && (
        <div className="p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            {activeReport === 'trending' ? (
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    ['14d', '14D (7v7)'],
                    ['30d', '30D (15v15)'],
                    ['60d', '60D (30v30)'],
                    ['90d', '90D (45v45)'],
                    ['180d', '6M (90v90)'],
                    ['365d', '1Y (6m v 6m)'],
                  ] as const
                ).map(([win, label]) => (
                  <button
                    key={win}
                    type="button"
                    onClick={() => setTrendingWindow(win)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      trendingWindow === win
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      ['24h', '24H'],
                      ['7d', '7D'],
                      ['30d', '30D'],
                      ['90d', '90D'],
                      ['ytd', 'YTD'],
                      ['all', 'All Time'],
                      ['custom', 'Custom'],
                    ] as const
                  ).map(([preset, label]) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        onChangeDateFilter({ ...dateFilter, preset });
                        setPage(0);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        dateFilter.preset === preset
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {dateFilter.preset === 'custom' && (
                  <div className="flex items-center gap-2 text-xs">
                    <input
                      type="date"
                      aria-label="Start date"
                      value={dateFilter.startDate}
                      onChange={(e) =>
                        onChangeDateFilter({ ...dateFilter, startDate: e.target.value })
                      }
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono text-slate-800"
                    />
                    <span className="text-slate-400">to</span>
                    <input
                      type="date"
                      aria-label="End date"
                      value={dateFilter.endDate}
                      onChange={(e) =>
                        onChangeDateFilter({ ...dateFilter, endDate: e.target.value })
                      }
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono text-slate-800"
                    />
                  </div>
                )}
              </>
            )}

            {activeReport !== 'dayNight' && activeReport !== 'promotions' && (
              <div
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
                role="group"
                aria-label="Filter by customer shift"
              >
                <button
                  type="button"
                  onClick={() => {
                    onChangeShiftFilter('all');
                    setPage(0);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    shiftFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Shifts
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeShiftFilter('day');
                    setPage(0);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    shiftFilter === 'day'
                      ? 'bg-amber-50 text-amber-900 shadow-xs ring-1 ring-amber-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5 text-amber-600" />
                  Daytime (#6)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChangeShiftFilter('night');
                    setPage(0);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    shiftFilter === 'night'
                      ? 'bg-blue-50 text-blue-900 shadow-xs ring-1 ring-blue-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5 text-blue-700" />
                  Nighttime
                </button>
              </div>
            )}

            <span className="text-xs text-slate-500 whitespace-nowrap">
              Period: {effectivePeriodLabel}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={!canExportActive}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              disabled={!canExportActive}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <FileText className="w-3.5 h-3.5" />
              Export PDF
            </button>
          </div>
        </div>
        )}
      </div>

      {/* Trending Products Report */}
      {activeReport === 'trending' && trendingSummary && (
        <SalesTrendingReport
          summary={trendingSummary}
          rows={trendingRows}
          directionFilter={trendingDirection}
          onChangeDirectionFilter={handleChangeTrendingDirection}
          categoryFilter={trendingCategoryFilter}
          onChangeCategoryFilter={setTrendingCategoryFilter}
          categoryOptions={trendingCategoryOptions}
          liquorFilter={trendingLiquorFilter}
          onChangeLiquorFilter={setTrendingLiquorFilter}
          liquorOptions={trendingLiquorOptions}
          vendorFilter={trendingVendorFilter}
          onChangeVendorFilter={setTrendingVendorFilter}
          vendorOptions={trendingVendorOptions}
          search={trendingSearch}
          onChangeSearch={setTrendingSearch}
          sortBy={trendingSortBy}
          sortDir={trendingSortDir}
          onToggleSort={toggleTrendingSort}
          onSelectProductSku={onSelectProductSku}
        />
      )}

      {/* Current Sales (Since Last End of Day) */}
      {activeReport === 'current' && eodWorkspace && (
        <SalesCurrentReport
          workspace={eodWorkspace}
          products={allProducts}
          skuLinks={skuLinks}
          vendorNames={vendorNames}
          onSelectProductSku={onSelectProductSku}
          onJumpToEod={() => {
            setActiveReport('eod');
            window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
          }}
          onGoToSync={onGoToSync}
          onNotify={onNotify}
        />
      )}

      {/* End of Day Closeout & Multi-Date Sales Report */}
      {activeReport === 'eod' && eodWorkspace && (
        <SalesEodReport
          workspace={eodWorkspace}
          products={allProducts}
          skuLinks={skuLinks}
          vendorNames={vendorNames}
          onSelectProductSku={onSelectProductSku}
          onGoToSync={onGoToSync}
          onNotify={onNotify}
        />
      )}

      {/* Tab 1: Overview */}
      {activeReport === 'overview' && (
        <>
          {filteredSales.length === 0 && topSkus.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
              <h3 className="text-base font-semibold text-slate-900">
                {shiftFilter !== 'all'
                  ? `No ${shiftFilter === 'day' ? 'Daytime (#6)' : 'Nighttime'} sales in this date window`
                  : 'No sales recorded in this date window'}
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto">
                {shiftFilter !== 'all'
                  ? 'Try switching back to All Shifts, widening the date window, or re-syncing invoice.dbf so CUST_NUM values are loaded.'
                  : 'Widen the reporting period above, or check the Slow Movers tab to inspect stocked items with zero sales.'}
              </p>
              <div className="mt-4 flex items-center justify-center gap-2.5">
                {shiftFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      onChangeShiftFilter('all');
                      setPage(0);
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    Show All Shifts
                  </button>
                )}
                {handleResetDates && (
                  <button
                    type="button"
                    onClick={handleResetDates}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    Show All Synced Dates
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-lg p-5">
                  <p className="text-xs font-medium text-slate-500">Gross Sales Revenue</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                    {formatCompactCurrency(totals.revenue)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    {totals.invoiceCount.toLocaleString()} invoices · {filteredSales.length.toLocaleString()} lines
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-5">
                  <p className="text-xs font-medium text-slate-500">Estimated COGS</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                    {formatCompactCurrency(totals.cogs)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    {formatCurrency(totals.cogs)} total cost
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-5">
                  <p className="text-xs font-medium text-slate-500">Gross Profit &amp; Margin</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
                    {formatCompactCurrency(totals.grossProfit)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    {totals.marginPct.toFixed(1)}% gross margin
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-5">
                  <p className="text-xs font-medium text-slate-500">Units Sold</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
                    {formatNumber(totals.units, 1)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    Avg {totals.units > 0 ? formatCurrency(totals.revenue / totals.units) : '$0.00'} / unit
                  </p>
                </div>
              </div>

              {/* Revenue & Gross Profit Trend Chart */}
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Revenue &amp; Gross Profit Trend
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Aggregated from invoice.dbf across {timeSeries.length} periods
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {(['day', 'week', 'month'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGranularity(g)}
                        className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors ${
                          granularity === g
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>

                {timeSeries.length === 0 ? (
                  <div className="h-64 flex items-center justify-center text-sm text-slate-500">
                    No dated invoice records found in this range.
                  </div>
                ) : (
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={timeSeries} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="bucket"
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickLine={false}
                          axisLine={{ stroke: '#e2e8f0' }}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickLine={false}
                          axisLine={false}
                          tickFormatter={(v) => formatCompactCurrency(Number(v))}
                          width={68}
                        />
                        <Tooltip
                          formatter={(value: unknown, name: unknown) => [
                            formatCurrency(Number(value)),
                            name === 'revenue' ? 'Sales Revenue' : 'Gross Profit',
                          ]}
                          contentStyle={{
                            backgroundColor: '#ffffff',
                            borderColor: '#e2e8f0',
                            borderRadius: 8,
                            fontSize: 12,
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="revenue"
                          stroke="#1d4ed8"
                          strokeWidth={2}
                          fill="#dbeafe"
                          fillOpacity={0.55}
                          isAnimationActive={timeSeries.length <= 90}
                        />
                        <Area
                          type="monotone"
                          dataKey="grossProfit"
                          stroke="#15803d"
                          strokeWidth={2}
                          fill="#dcfce7"
                          fillOpacity={0.45}
                          isAnimationActive={timeSeries.length <= 90}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              {/* Detailed Sales Table (SKU Breakdown vs Invoice Lines) */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                    <button
                      type="button"
                      onClick={() => {
                        setTableTab('skus');
                        setPage(0);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        tableTab === 'skus'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Top Selling SKUs ({topSkus.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTableTab('invoices');
                        setPage(0);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        tableTab === 'invoices'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Invoice Line Items (
                      {(tableTab === 'invoices'
                        ? filteredInvoices.length
                        : filteredSales.length
                      ).toLocaleString()}
                      )
                    </button>
                  </div>

                  <div className="relative min-w-[220px] max-w-xs w-full">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(0);
                      }}
                      placeholder={
                        tableTab === 'skus' ? 'Filter SKU or item...' : 'Filter invoice #, SKU, clerk...'
                      }
                      className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  {tableTab === 'skus' ? (
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleSkuSort('sku')} className="hover:text-slate-900">
                              SKU{skuSortBy === 'sku' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleSkuSort('name')} className="hover:text-slate-900">
                              Item Description{skuSortBy === 'name' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleSkuSort('category')} className="hover:text-slate-900 whitespace-nowrap">
                              Category{skuSortBy === 'category' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleSkuSort('liquorType')} className="hover:text-slate-900 whitespace-nowrap">
                              Liquor Type{skuSortBy === 'liquorType' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-3 text-center">
                            <button type="button" onClick={() => toggleSkuSort('abcTier')} className="hover:text-slate-900">
                              ABC{skuSortBy === 'abcTier' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4 text-right">
                            <button type="button" onClick={() => toggleSkuSort('salesUnits')} className="hover:text-slate-900 whitespace-nowrap">
                              Units Sold{skuSortBy === 'salesUnits' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4 text-right">
                            <button type="button" onClick={() => toggleSkuSort('salesRevenue')} className="hover:text-slate-900 whitespace-nowrap">
                              Sales Revenue{skuSortBy === 'salesRevenue' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4 text-right">
                            <button type="button" onClick={() => toggleSkuSort('salesCogs')} className="hover:text-slate-900 whitespace-nowrap">
                              COGS{skuSortBy === 'salesCogs' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4 text-right">
                            <button type="button" onClick={() => toggleSkuSort('grossProfit')} className="hover:text-slate-900 whitespace-nowrap">
                              Gross Profit{skuSortBy === 'grossProfit' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4 text-right">
                            <button type="button" onClick={() => toggleSkuSort('marginPct')} className="hover:text-slate-900 whitespace-nowrap">
                              Margin %{skuSortBy === 'marginPct' ? <span className="ml-1 text-blue-700">{skuSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {topSkus
                          .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
                          .map((item) => {
                            const mPct =
                              item.salesRevenue > 0
                                ? (item.grossProfit / item.salesRevenue) * 100
                                : 0;
                            return (
                              <tr key={item.sku} className="hover:bg-slate-50">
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
                                <td className="py-2.5 px-3 text-center font-mono text-xs font-semibold text-slate-800">
                                  {item.abcTier}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                                  {formatNumber(item.salesUnits, 2)}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                                  {formatCurrency(item.salesRevenue)}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                                  {formatCurrency(item.salesCogs)}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                                  {formatCurrency(item.grossProfit)}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                                  {mPct.toFixed(1)}%
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleInvSort('date')} className="hover:text-slate-900">
                              Date{invSortBy === 'date' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleInvSort('invoiceNo')} className="hover:text-slate-900 whitespace-nowrap">
                              Invoice #{invSortBy === 'invoiceNo' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleInvSort('shift')} className="hover:text-slate-900 whitespace-nowrap">
                              Shift{invSortBy === 'shift' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleInvSort('sku')} className="hover:text-slate-900">
                              SKU{invSortBy === 'sku' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleInvSort('name')} className="hover:text-slate-900">
                              Description{invSortBy === 'name' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4 text-right">
                            <button type="button" onClick={() => toggleInvSort('qty')} className="hover:text-slate-900">
                              Qty{invSortBy === 'qty' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4 text-right">
                            <button type="button" onClick={() => toggleInvSort('unitPrice')} className="hover:text-slate-900 whitespace-nowrap">
                              Unit Price{invSortBy === 'unitPrice' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4 text-right">
                            <button type="button" onClick={() => toggleInvSort('revenue')} className="hover:text-slate-900">
                              Revenue{invSortBy === 'revenue' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                          <th className="py-3 px-4">
                            <button type="button" onClick={() => toggleInvSort('clerk')} className="hover:text-slate-900">
                              Clerk{invSortBy === 'clerk' ? <span className="ml-1 text-blue-700">{invSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {filteredInvoices
                          .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
                          .map((inv, idx) => {
                            const shift = getSaleShift(inv);
                            const custTag = (inv.custNum ?? '').trim();
                            const soldPrice =
                              inv.unitPrice > 0 ? inv.unitPrice : Number(inv.nightPrice) || 0;
                            return (
                              <tr key={`${inv.invoiceNo}-${inv.sku}-${idx}`} className="hover:bg-slate-50">
                                <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                                  {inv.date || '—'}
                                </td>
                                <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                                  {inv.invoiceNo}
                                </td>
                                <td className="py-2.5 px-4 whitespace-nowrap">
                                  {shift === 'day' ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                      <Sun className="w-3 h-3" />
                                      Day {custTag ? `#${custTag}` : '#6'}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded">
                                      <Moon className="w-3 h-3" />
                                      Night{custTag ? ` #${custTag}` : ''}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                                  {inv.sku}
                                </td>
                                <td className="py-2.5 px-4 max-w-[260px]">
                                  {onSelectProductSku && inv.sku ? (
                                    <button
                                      type="button"
                                      onClick={() => onSelectProductSku(inv.sku)}
                                      className="text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                                    >
                                      {inv.name}
                                    </button>
                                  ) : (
                                    <span className="text-slate-900 truncate block">{inv.name}</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                                  {formatNumber(inv.qty, 2)}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                  {soldPrice > 0 ? formatCurrency(soldPrice) : '—'}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                                  {formatCurrency(inv.revenue)}
                                </td>
                                <td className="py-2.5 px-4 text-xs text-slate-500 whitespace-nowrap">
                                  {inv.clerk || '—'}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  )}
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
            </>
          )}
        </>
      )}

      {/* Tab 2: Day vs Night Comparison */}
      {activeReport === 'dayNight' && (
        <SalesDayNightReport
          summary={dayNightSummary}
          trend={dayNightTrend}
          dowData={dayNightDow}
          rows={dayNightRows}
          skuRows={dayNightSkuRows}
          granularity={dayNightGranularity}
          onChangeGranularity={setDayNightGranularity}
          groupBy={dayNightGroupBy}
          onChangeGroupBy={setDayNightGroupBy}
          search={dayNightSearch}
          onChangeSearch={setDayNightSearch}
          sortBy={dayNightSortBy}
          sortDir={dayNightSortDir}
          onToggleSort={toggleDayNightSort}
          onSelectProductSku={onSelectProductSku}
          onGoToSync={onGoToSync}
        />
      )}

      {/* Tab 3: Sales by Category & Liquor Type */}
      {activeReport === 'categoryLiquor' && (
        <SalesCategoryReport
          groupMode={categoryGroupMode}
          onChangeGroupMode={setCategoryGroupMode}
          categoryCount={rawCategoryRows.length}
          liquorCount={rawLiquorRows.length}
          rows={categoryGroupMode === 'category' ? categoryRows : liquorRows}
          allItems={enrichedItems}
          skuTransactionCounts={skuTransactionCounts}
          search={categoryGroupMode === 'category' ? categorySearch : liquorSearch}
          onChangeSearch={categoryGroupMode === 'category' ? setCategorySearch : setLiquorSearch}
          sortBy={categoryGroupMode === 'category' ? categorySortBy : liquorSortBy}
          sortDir={categoryGroupMode === 'category' ? categorySortDir : liquorSortDir}
          onToggleSort={categoryGroupMode === 'category' ? toggleCategorySort : toggleLiquorSort}
          onExportGroupItemsCsv={(groupLabel, groupItems) => {
            exportSalesGroupItemsCsv(
              groupLabel,
              categoryGroupMode,
              groupItems,
              skuTransactionCounts,
              effectivePeriodLabel
            );
            onNotify(`Exported ${groupItems.length} items in "${groupLabel}" to CSV.`);
          }}
          onExportGroupItemsPdf={(groupLabel, groupItems) => {
            exportSalesGroupItemsPdf(
              groupLabel,
              categoryGroupMode,
              groupItems,
              skuTransactionCounts,
              effectivePeriodLabel
            );
            onNotify(`Exported ${groupItems.length} items in "${groupLabel}" to PDF.`);
          }}
          onSelectProductSku={onSelectProductSku}
          onResetDates={handleResetDates}
        />
      )}

      {/* Tab 4: Sales by Vendor */}
      {activeReport === 'vendor' && (
        <SalesVendorReport
          rows={vendorRows}
          scope={vendorScope}
          onChangeScope={setVendorScope}
          search={vendorSearch}
          onChangeSearch={setVendorSearch}
          sortBy={vendorSortBy}
          sortDir={vendorSortDir}
          onToggleSort={toggleVendorSort}
          onSelectProductSku={onSelectProductSku}
          onResetDates={handleResetDates}
        />
      )}

      {/* Tab 5: Sales by Clerk */}
      {activeReport === 'clerk' && (
        <SalesClerkReport
          rows={clerkRows}
          search={clerkSearch}
          onChangeSearch={setClerkSearch}
          sortBy={clerkSortBy}
          sortDir={clerkSortDir}
          onToggleSort={toggleClerkSort}
          onExportClerkItemsCsv={(clerkLabel, items) => {
            exportClerkItemsCsv(clerkLabel, items, effectivePeriodLabel);
            onNotify(`Exported ${items.length} items sold by "${clerkLabel}" to CSV.`);
          }}
          onExportClerkItemsPdf={(clerkLabel, items) => {
            exportClerkItemsPdf(clerkLabel, items, effectivePeriodLabel);
            onNotify(`Exported ${items.length} items sold by "${clerkLabel}" to PDF.`);
          }}
          onExportClerkInvoicesCsv={(clerkLabel, sales) => {
            exportClerkInvoicesCsv(clerkLabel, sales, effectivePeriodLabel);
            onNotify(`Exported ${sales.length} invoice lines for "${clerkLabel}" to CSV.`);
          }}
          onExportClerkInvoicesPdf={(clerkLabel, sales) => {
            exportClerkInvoicesPdf(clerkLabel, sales, effectivePeriodLabel);
            onNotify(`Exported ${sales.length} invoice lines for "${clerkLabel}" to PDF.`);
          }}
          onSelectProductSku={onSelectProductSku}
          onResetDates={handleResetDates}
        />
      )}

      {/* Tab 5: Day-of-Week & Monthly Comparison */}
      {activeReport === 'time' && (
        <SalesTimeReport
          dayRows={dayOfWeekRows}
          monthRows={monthlyRows}
          onResetDates={handleResetDates}
        />
      )}

      {/* Tab 6: Slow Movers & Zero-Sale Stock */}
      {activeReport === 'slow' && (
        <SalesSlowMoversReport
          rows={slowRows}
          totalStockValue={totalPositiveStockValue}
          maxUnitsSold={slowMaxUnits}
          onChangeMaxUnitsSold={setSlowMaxUnits}
          categoryFilter={slowCategoryFilter}
          onChangeCategoryFilter={setSlowCategoryFilter}
          categoryOptions={slowCategoryOptions}
          liquorFilter={slowLiquorFilter}
          onChangeLiquorFilter={setSlowLiquorFilter}
          liquorOptions={slowLiquorOptions}
          vendorFilter={slowVendorFilter}
          onChangeVendorFilter={setSlowVendorFilter}
          vendorOptions={slowVendorOptions}
          search={slowSearch}
          onChangeSearch={setSlowSearch}
          sortBy={slowSortBy}
          sortDir={slowSortDir}
          onToggleSort={toggleSlowSort}
          periodLabel={periodLabel}
          onSelectProductSku={onSelectProductSku}
        />
      )}

      {/* Tab 8: Promotions & Deals */}
      {activeReport === 'promotions' && promotionsBundle && (
        <SalesPromotionsReport
          bundle={promotionsBundle}
          products={allProducts}
          vendorNames={vendorNames}
          minCostDropPct={minCostDropPct}
          onChangeMinCostDropPct={setMinCostDropPct}
          onSavePromotion={onSavePromotion}
          onDeletePromotion={onDeletePromotion}
          onSelectProductSku={onSelectProductSku}
          onResetDates={handleResetDates}
        />
      )}
    </div>
  );
}
