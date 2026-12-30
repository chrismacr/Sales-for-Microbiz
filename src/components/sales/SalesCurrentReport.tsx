import { useMemo, useState } from 'react';
import {
  Clock,
  Download,
  FileText,
  FolderSync,
  Moon,
  Search,
  Sun,
} from 'lucide-react';
import {
  compareNatural,
  formatCurrency,
  formatNumber,
} from '../../lib/analytics';
import {
  buildEodDetailReport,
  formatClockTime,
  formatShortDate,
  type EodDetailReport,
  type EodWorkspaceIndex,
} from '../../lib/eod';
import { exportEodReportCsv, exportEodReportPdf } from '../../lib/exporters';
import type { ProductRecord } from '../../types/inventory';

type CurrentDetailTab = 'products' | 'categories' | 'clerks' | 'invoices';
type CurrentProductSortField =
  | 'sku'
  | 'name'
  | 'category'
  | 'dayUnits'
  | 'nightUnits'
  | 'totalUnits'
  | 'avgUnitPrice'
  | 'revenue'
  | 'cogs'
  | 'grossProfit'
  | 'marginPct';

interface SalesCurrentReportProps {
  workspace: EodWorkspaceIndex;
  products: ProductRecord[];
  skuLinks: Record<string, string>;
  vendorNames: Record<string, string>;
  onSelectProductSku?: (sku: string) => void;
  onJumpToEod: () => void;
  onGoToSync: () => void;
  onNotify: (msg: string) => void;
}

const PAGE_SIZE = 50;

export function SalesCurrentReport({
  workspace,
  products,
  skuLinks,
  vendorNames,
  onSelectProductSku,
  onJumpToEod,
  onGoToSync,
  onNotify,
}: SalesCurrentReportProps) {
  const { sessions, openShift } = workspace;
  const lastClosed = sessions[0] ?? null;

  const [detailTab, setDetailTab] = useState<CurrentDetailTab>('products');
  const [localShift, setLocalShift] = useState<'all' | 'day' | 'night'>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<CurrentProductSortField>('revenue');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);

  const report: EodDetailReport | null = useMemo(() => {
    if (!openShift) return null;
    return buildEodDetailReport({
      session: openShift,
      products,
      skuLinks,
      vendorNames,
    });
  }, [openShift, products, skuLinks, vendorNames]);

  const handleSort = (field: CurrentProductSortField) => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'sku' || field === 'name' || field === 'category' ? 'asc' : 'desc');
    }
    setPage(0);
  };

  const filteredProducts = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    const list = report.products.filter((row) => {
      if (localShift === 'day' && row.dayUnits === 0) return false;
      if (localShift === 'night' && row.nightUnits === 0) return false;
      if (!q) return true;
      return (
        row.sku.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q) ||
        row.liquorType.toLowerCase().includes(q) ||
        row.vendor.toLowerCase().includes(q)
      );
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'sku':
          return dir * compareNatural(a.sku, b.sku);
        case 'name':
          return dir * a.name.localeCompare(b.name);
        case 'category':
          return dir * a.category.localeCompare(b.category);
        case 'dayUnits':
          return dir * (a.dayUnits - b.dayUnits);
        case 'nightUnits':
          return dir * (a.nightUnits - b.nightUnits);
        case 'totalUnits':
          return dir * (a.totalUnits - b.totalUnits);
        case 'avgUnitPrice':
          return dir * (a.avgUnitPrice - b.avgUnitPrice);
        case 'revenue':
          return dir * (a.revenue - b.revenue);
        case 'cogs':
          return dir * (a.cogs - b.cogs);
        case 'grossProfit':
          return dir * (a.grossProfit - b.grossProfit);
        case 'marginPct':
          return dir * (a.marginPct - b.marginPct);
      }
    });
  }, [report, search, localShift, sortBy, sortDir]);

  const filteredInvoices = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    return report.invoices.filter((inv) => {
      if (localShift !== 'all' && inv.shift !== localShift) return false;
      if (!q) return true;
      return (
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.clerk.toLowerCase().includes(q) ||
        inv.date.includes(q) ||
        inv.itemsPreview.toLowerCase().includes(q)
      );
    });
  }, [report, search, localShift]);

  const filteredCategories = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    if (!q) return report.categories;
    return report.categories.filter((c) => c.category.toLowerCase().includes(q));
  }, [report, search]);

  const filteredClerks = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    if (!q) return report.clerks;
    return report.clerks.filter((c) => c.clerk.toLowerCase().includes(q));
  }, [report, search]);

  const productTotals = useMemo(() => {
    let dayUnits = 0;
    let nightUnits = 0;
    let totalUnits = 0;
    let revenue = 0;
    let cogs = 0;
    for (const r of filteredProducts) {
      dayUnits += r.dayUnits;
      nightUnits += r.nightUnits;
      totalUnits += r.totalUnits;
      revenue += r.revenue;
      cogs += r.cogs;
    }
    const grossProfit = revenue - cogs;
    const marginPct = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
    return { dayUnits, nightUnits, totalUnits, revenue, cogs, grossProfit, marginPct };
  }, [filteredProducts]);

  const categoryTotals = useMemo(() => {
    let skuCount = 0;
    let units = 0;
    let revenue = 0;
    let cogs = 0;
    for (const r of filteredCategories) {
      skuCount += r.skuCount;
      units += r.units;
      revenue += r.revenue;
      cogs += r.cogs;
    }
    const grossProfit = revenue - cogs;
    const marginPct = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
    return { skuCount, units, revenue, cogs, grossProfit, marginPct };
  }, [filteredCategories]);

  const clerkTotals = useMemo(() => {
    let invoiceCount = 0;
    let units = 0;
    let revenue = 0;
    let cogs = 0;
    for (const r of filteredClerks) {
      invoiceCount += r.invoiceCount;
      units += r.units;
      revenue += r.revenue;
      cogs += r.cogs;
    }
    const grossProfit = revenue - cogs;
    const avgTicket = invoiceCount > 0 ? revenue / invoiceCount : 0;
    return { invoiceCount, units, revenue, cogs, grossProfit, avgTicket };
  }, [filteredClerks]);

  const invoiceTotals = useMemo(() => {
    let units = 0;
    let revenue = 0;
    let cogs = 0;
    for (const r of filteredInvoices) {
      units += r.units;
      revenue += r.revenue;
      cogs += r.cogs;
    }
    return { units, revenue, cogs, grossProfit: revenue - cogs };
  }, [filteredInvoices]);

  // Empty state 1: No eod.dbf synced yet
  if (!lastClosed) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
        <h3 className="text-base font-semibold text-slate-900">
          Sync End of Day Data to Track Current Sales
        </h3>
        <p className="text-xs text-slate-500 mt-1.5 max-w-lg mx-auto leading-relaxed">
          Sync your Microbiz folder containing <span className="font-mono text-slate-700">eod.dbf</span>{' '}
          and <span className="font-mono text-slate-700">invoice.dbf</span> so Current Sales can
          automatically isolate every sale rung up since your last End of Day closeout.
        </p>
        <button
          type="button"
          onClick={onGoToSync}
          className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
        >
          <FolderSync className="w-3.5 h-3.5" />
          Go to Local Sync
        </button>
      </div>
    );
  }

  const lastEodDateLabel = lastClosed.eod?.date
    ? formatShortDate(lastClosed.eod.date)
    : lastClosed.endDate
      ? formatShortDate(lastClosed.endDate)
      : '—';
  const lastEodTimeLabel = lastClosed.eod?.closeTime
    ? formatClockTime(lastClosed.eod.closeTime)
    : lastClosed.endTime
      ? formatClockTime(lastClosed.endTime)
      : '';
  const lastEodAmount = lastClosed.eod ? lastClosed.eod.sales : lastClosed.matchedRevenue;

  // Empty state 2: EOD exists, but zero new invoices have been rung up since that closeout
  if (!openShift || !report) {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Current Sales (Since Last End of Day)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Last End of Day closed on{' '}
              <span className="font-medium text-slate-800">{lastEodDateLabel}</span>
              {lastEodTimeLabel ? ` at ${lastEodTimeLabel}` : ''}
              {lastClosed.lastInvoiceNo ? (
                <>
                  {' '}
                  · Final Invoice{' '}
                  <span className="font-mono text-slate-700">#{lastClosed.lastInvoiceNo}</span>
                </>
              ) : null}{' '}
              · Closed Sales{' '}
              <span className="font-mono tabular-nums text-slate-700">
                {formatCurrency(lastEodAmount)}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onJumpToEod}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              View Last End of Day
            </button>
            <button
              type="button"
              onClick={onGoToSync}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              <FolderSync className="w-3.5 h-3.5" />
              Sync Now
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-slate-100 text-slate-500 mb-3">
            <Clock className="w-5 h-5" />
          </div>
          <h4 className="text-base font-semibold text-slate-900">
            No sales recorded since the last End of Day report
          </h4>
          <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto leading-relaxed">
            Your synced <span className="font-mono text-slate-700">invoice.dbf</span> has no
            invoices after the closeout on {lastEodDateLabel}
            {lastClosed.lastInvoiceNo ? ` (Invoice #${lastClosed.lastInvoiceNo})` : ''}. Sync again
            after ringing up new sales to view live open-shift activity here.
          </p>
        </div>
      </div>
    );
  }

  const { session } = report;
  const startSpanLabel = session.startDate
    ? `${formatShortDate(session.startDate)}${session.startTime ? ` ${formatClockTime(session.startTime)}` : ''}`
    : '—';
  const endSpanLabel = session.endDate
    ? `${formatShortDate(session.endDate)}${session.endTime ? ` ${formatClockTime(session.endTime)}` : ''}`
    : '—';
  const spansMultipleDates = session.calendarDates.length > 1;

  const pagedProducts = filteredProducts.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const totalProductPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));

  const pagedInvoices = filteredInvoices.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const totalInvoicePages = Math.max(1, Math.ceil(filteredInvoices.length / PAGE_SIZE));

  const renderSortArrow = (field: CurrentProductSortField) =>
    sortBy === field ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '';

  const handleExportCsv = () => {
    exportEodReportCsv(report);
    onNotify('Exported Current Sales CSV report.');
  };

  const handleExportPdf = () => {
    exportEodReportPdf(report);
    onNotify('Exported Current Sales PDF report.');
  };

  return (
    <div className="space-y-6">
      {/* Top Current Sales Context & Export Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                Current Sales Since Last End of Day
              </h3>
              <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-md">
                Open Shift
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              After End of Day on{' '}
              <span className="font-medium text-slate-700">{lastEodDateLabel}</span>
              {lastEodTimeLabel ? ` (${lastEodTimeLabel})` : ''}
              {lastClosed.lastInvoiceNo ? (
                <>
                  {' '}
                  · Last Closed Invoice{' '}
                  <span className="font-mono text-slate-700">#{lastClosed.lastInvoiceNo}</span>
                </>
              ) : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onJumpToEod}
              className="px-3 py-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 hover:bg-blue-50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              View Last EOD
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Export PDF
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 pt-2 border-t border-slate-100">
          <span className="font-medium text-slate-700">Activity Window:</span>
          <span className="font-mono tabular-nums text-slate-800">
            {startSpanLabel === endSpanLabel
              ? startSpanLabel
              : `${startSpanLabel} → ${endSpanLabel}`}
          </span>
          {spansMultipleDates && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-medium text-blue-700">
                Spans {session.calendarDates.length} calendar dates
              </span>
            </>
          )}
          {session.firstInvoiceNo && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-mono tabular-nums text-slate-600">
                Invoices #{session.firstInvoiceNo}
                {session.lastInvoiceNo && session.lastInvoiceNo !== session.firstInvoiceNo
                  ? ` – #${session.lastInvoiceNo}`
                  : ''}
              </span>
            </>
          )}
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Current Net Sales</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCurrency(report.matchedRevenue)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {report.matchedInvoiceCount.toLocaleString()} invoices · Avg ticket{' '}
            {formatCurrency(report.avgTicket)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Gross Profit</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
            {formatCurrency(report.matchedGrossProfit)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {report.matchedMarginPct.toFixed(1)}% margin · COGS {formatCurrency(report.matchedCogs)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Units Sold</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatNumber(report.matchedUnits, 1)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {report.products.length.toLocaleString()} unique items ·{' '}
            {report.matchedLineCount.toLocaleString()} lines
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Shift Split (Day / Night)</p>
          <div className="mt-1.5 space-y-1 font-mono tabular-nums text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-amber-700 font-sans font-medium">
                <Sun className="w-3.5 h-3.5" />
                Daytime (#6)
              </span>
              <span className="font-semibold text-slate-900">
                {formatCurrency(report.dayShift.revenue)}{' '}
                <span className="text-slate-400 font-normal">
                  ({report.dayShift.sharePct.toFixed(0)}%)
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-blue-700 font-sans font-medium">
                <Moon className="w-3.5 h-3.5" />
                Nighttime
              </span>
              <span className="font-semibold text-slate-900">
                {formatCurrency(report.nightShift.revenue)}{' '}
                <span className="text-slate-400 font-normal">
                  ({report.nightShift.sharePct.toFixed(0)}%)
                </span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Detailed Breakdown Card */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {/* Sub-tab & Filter Toolbar */}
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['products', `Products (${report.products.length})`],
                  ['categories', `Categories (${report.categories.length})`],
                  ['clerks', `Clerks (${report.clerks.length})`],
                  ['invoices', `Invoices (${report.invoices.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setDetailTab(id);
                    setPage(0);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    detailTab === id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {(detailTab === 'products' || detailTab === 'invoices') && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    ['all', 'All'],
                    ['day', 'Day (#6)'],
                    ['night', 'Night'],
                  ] as const
                ).map(([shiftId, label]) => (
                  <button
                    key={shiftId}
                    type="button"
                    onClick={() => {
                      setLocalShift(shiftId);
                      setPage(0);
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      localShift === shiftId
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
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
                detailTab === 'products'
                  ? 'Filter SKU, product, category...'
                  : detailTab === 'invoices'
                    ? 'Filter invoice #, clerk, item...'
                    : `Filter ${detailTab}...`
              }
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Sub-tab 1: Products Sold */}
        {detailTab === 'products' && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('sku')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        SKU{renderSortArrow('sku')}
                      </button>
                    </th>
                    <th className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => handleSort('name')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Item Name{renderSortArrow('name')}
                      </button>
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('category')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Category{renderSortArrow('category')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('dayUnits')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Day{renderSortArrow('dayUnits')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('nightUnits')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Night{renderSortArrow('nightUnits')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('totalUnits')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Qty{renderSortArrow('totalUnits')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('avgUnitPrice')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Avg Price{renderSortArrow('avgUnitPrice')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('revenue')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Revenue{renderSortArrow('revenue')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('cogs')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        COGS{renderSortArrow('cogs')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('grossProfit')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Profit{renderSortArrow('grossProfit')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('marginPct')}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Margin{renderSortArrow('marginPct')}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {pagedProducts.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-xs text-slate-500">
                        No products match the current filter.
                      </td>
                    </tr>
                  ) : (
                    pagedProducts.map((row) => (
                      <tr key={row.sku} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {row.sku}
                        </td>
                        <td className="py-2.5 px-4 max-w-[260px]">
                          {onSelectProductSku ? (
                            <button
                              type="button"
                              onClick={() => onSelectProductSku(row.sku)}
                              className="text-left font-medium text-slate-900 hover:text-blue-700 hover:underline truncate block max-w-full cursor-pointer"
                            >
                              {row.name}
                            </button>
                          ) : (
                            <span className="font-medium text-slate-900 truncate block">
                              {row.name}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {row.category}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                          {row.dayUnits !== 0 ? formatNumber(row.dayUnits, 1) : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                          {row.nightUnits !== 0 ? formatNumber(row.nightUnits, 1) : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                          {formatNumber(row.totalUnits, 1)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                          {formatCurrency(row.avgUnitPrice)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                          {formatCurrency(row.revenue)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                          {formatCurrency(row.cogs)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-emerald-700">
                          {formatCurrency(row.grossProfit)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                          {row.marginPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {filteredProducts.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 text-xs font-semibold text-slate-900">
                      <td className="py-3 px-4" colSpan={3}>
                        Total ({filteredProducts.length.toLocaleString()} products)
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatNumber(productTotals.dayUnits, 1)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatNumber(productTotals.nightUnits, 1)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatNumber(productTotals.totalUnits, 1)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400">
                        —
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatCurrency(productTotals.revenue)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatCurrency(productTotals.cogs)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                        {formatCurrency(productTotals.grossProfit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {productTotals.marginPct.toFixed(1)}%
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {totalProductPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs text-slate-600">
                <span className="font-mono tabular-nums">
                  Page {page + 1} of {totalProductPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalProductPages - 1}
                    onClick={() => setPage((p) => Math.min(totalProductPages - 1, p + 1))}
                    className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Sub-tab 2: Categories */}
        {detailTab === 'categories' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">SKUs</th>
                  <th className="py-3 px-4 text-right">Qty Sold</th>
                  <th className="py-3 px-4 text-right">Revenue</th>
                  <th className="py-3 px-4 text-right">COGS</th>
                  <th className="py-3 px-4 text-right">Gross Profit</th>
                  <th className="py-3 px-4 text-right">Margin</th>
                  <th className="py-3 px-4 text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredCategories.map((row) => (
                  <tr key={row.category} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{row.category}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {row.skuCount}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                      {formatNumber(row.units, 1)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                      {formatCurrency(row.revenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {formatCurrency(row.cogs)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-emerald-700">
                      {formatCurrency(row.grossProfit)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {row.marginPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {row.revenueSharePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              {filteredCategories.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 text-xs font-semibold text-slate-900">
                    <td className="py-3 px-4">Total ({filteredCategories.length} categories)</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {categoryTotals.skuCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatNumber(categoryTotals.units, 1)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatCurrency(categoryTotals.revenue)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatCurrency(categoryTotals.cogs)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {formatCurrency(categoryTotals.grossProfit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {categoryTotals.marginPct.toFixed(1)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      100.0%
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* Sub-tab 3: Clerks */}
        {detailTab === 'clerks' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Clerk</th>
                  <th className="py-3 px-4 text-right">Invoices</th>
                  <th className="py-3 px-4 text-right">Qty Sold</th>
                  <th className="py-3 px-4 text-right">Avg Ticket</th>
                  <th className="py-3 px-4 text-right">Revenue</th>
                  <th className="py-3 px-4 text-right">COGS</th>
                  <th className="py-3 px-4 text-right">Gross Profit</th>
                  <th className="py-3 px-4 text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredClerks.map((row) => (
                  <tr key={row.clerk} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{row.clerk}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {row.invoiceCount}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                      {formatNumber(row.units, 1)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {formatCurrency(row.avgTicket)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                      {formatCurrency(row.revenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {formatCurrency(row.cogs)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-emerald-700">
                      {formatCurrency(row.grossProfit)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {row.revenueSharePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              {filteredClerks.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 text-xs font-semibold text-slate-900">
                    <td className="py-3 px-4">Total ({filteredClerks.length} clerks)</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {clerkTotals.invoiceCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatNumber(clerkTotals.units, 1)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatCurrency(clerkTotals.avgTicket)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatCurrency(clerkTotals.revenue)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatCurrency(clerkTotals.cogs)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {formatCurrency(clerkTotals.grossProfit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      100.0%
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* Sub-tab 4: Invoices */}
        {detailTab === 'invoices' && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Invoice #</th>
                    <th className="py-3 px-4">Date &amp; Time</th>
                    <th className="py-3 px-4">Shift</th>
                    <th className="py-3 px-4">Clerk</th>
                    <th className="py-3 px-4">Items</th>
                    <th className="py-3 px-4 text-right">Qty</th>
                    <th className="py-3 px-4 text-right">Revenue</th>
                    <th className="py-3 px-4 text-right">COGS</th>
                    <th className="py-3 px-4 text-right">Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {pagedInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-xs text-slate-500">
                        No invoices match the current filter.
                      </td>
                    </tr>
                  ) : (
                    pagedInvoices.map((inv) => (
                      <tr key={inv.invoiceNo} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          #{inv.invoiceNo}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                          {formatShortDate(inv.date)}
                          {inv.time ? ` · ${formatClockTime(inv.time)}` : ''}
                        </td>
                        <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                          <span
                            className={
                              inv.shift === 'day'
                                ? 'text-amber-700 font-medium'
                                : 'text-blue-700 font-medium'
                            }
                          >
                            {inv.shift === 'day' ? 'Day (#6)' : 'Night'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {inv.clerk}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 max-w-[300px]">
                          <div className="truncate">
                            {onSelectProductSku && inv.itemsPreviewEntries.length > 0 ? (
                              <>
                                {inv.itemsPreviewEntries.map((entry, idx) => (
                                  <span key={`${inv.invoiceNo}-${entry.sku}-${idx}`}>
                                    {idx > 0 ? ', ' : ''}
                                    <button
                                      type="button"
                                      onClick={() => onSelectProductSku(entry.sku)}
                                      className="hover:text-blue-700 hover:underline cursor-pointer"
                                    >
                                      {entry.name}
                                    </button>
                                  </span>
                                ))}
                                {inv.lineCount > inv.itemsPreviewEntries.length && (
                                  <span className="text-slate-400">
                                    {' '}
                                    +{inv.lineCount - inv.itemsPreviewEntries.length} more
                                  </span>
                                )}
                              </>
                            ) : (
                              inv.itemsPreview
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                          {formatNumber(inv.units, 1)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                          {formatCurrency(inv.revenue)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                          {formatCurrency(inv.cogs)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold text-emerald-700">
                          {formatCurrency(inv.grossProfit)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {filteredInvoices.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 text-xs font-semibold text-slate-900">
                      <td className="py-3 px-4" colSpan={5}>
                        Total ({filteredInvoices.length.toLocaleString()} invoices)
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatNumber(invoiceTotals.units, 1)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatCurrency(invoiceTotals.revenue)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatCurrency(invoiceTotals.cogs)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                        {formatCurrency(invoiceTotals.grossProfit)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {totalInvoicePages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs text-slate-600">
                <span className="font-mono tabular-nums">
                  Page {page + 1} of {totalInvoicePages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalInvoicePages - 1}
                    onClick={() => setPage((p) => Math.min(totalInvoicePages - 1, p + 1))}
                    className="px-3 py-1.5 border border-slate-200 bg-white rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
