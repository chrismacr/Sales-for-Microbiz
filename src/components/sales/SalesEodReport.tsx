import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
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

type EodDetailTab = 'products' | 'categories' | 'clerks' | 'invoices';
type EodProductSortField =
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

interface SalesEodReportProps {
  workspace: EodWorkspaceIndex;
  products: ProductRecord[];
  skuLinks: Record<string, string>;
  vendorNames: Record<string, string>;
  onSelectProductSku?: (sku: string) => void;
  onGoToSync: () => void;
  onNotify: (msg: string) => void;
}

const PAGE_SIZE = 50;

export function SalesEodReport({
  workspace,
  products,
  skuLinks,
  vendorNames,
  onSelectProductSku,
  onGoToSync,
  onNotify,
}: SalesEodReportProps) {
  const { sessions, openShift } = workspace;

  // Default to the latest closed End of Day (sessions[0])
  const [selectedId, setSelectedId] = useState<string>('');
  const [detailTab, setDetailTab] = useState<EodDetailTab>('products');
  const [localShift, setLocalShift] = useState<'all' | 'day' | 'night'>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<EodProductSortField>('revenue');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);

  const allOptions = useMemo(() => {
    return openShift ? [openShift, ...sessions] : sessions;
  }, [openShift, sessions]);

  const activeSession = useMemo(() => {
    if (selectedId) {
      const hit = allOptions.find((s) => s.id === selectedId);
      if (hit) return hit;
    }
    return sessions[0] ?? openShift ?? null;
  }, [allOptions, selectedId, sessions, openShift]);

  const activeIndex = useMemo(() => {
    if (!activeSession) return -1;
    return allOptions.findIndex((s) => s.id === activeSession.id);
  }, [allOptions, activeSession]);

  const report: EodDetailReport | null = useMemo(() => {
    if (!activeSession) return null;
    return buildEodDetailReport({
      session: activeSession,
      products,
      skuLinks,
      vendorNames,
    });
  }, [activeSession, products, skuLinks, vendorNames]);

  const selectSession = (nextId: string) => {
    setSelectedId(nextId);
    setPage(0);
  };

  const handleSort = (field: EodProductSortField) => {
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
    const grossProfit = revenue - cogs;
    return { units, revenue, cogs, grossProfit };
  }, [filteredInvoices]);

  if (!report) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center max-w-xl mx-auto">
        <h3 className="text-base font-semibold text-slate-900">
          No End of Day records loaded yet
        </h3>
        <p className="text-xs text-slate-600 mt-2 leading-relaxed">
          Sync your Microbiz folder (or upload <span className="font-mono">eod.dbf</span> alongside{' '}
          <span className="font-mono">invoice.dbf</span>) to inspect each official End of Day
          closeout—automatically grouping late-night sales past midnight into the right business day
          with full tender totals and item breakdowns.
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

  const { session } = report;
  const eod = session.eod;

  const startSpanLabel = session.startDate
    ? `${formatShortDate(session.startDate)}${session.startTime ? ` ${formatClockTime(session.startTime)}` : ''}`
    : '—';
  const endSpanLabel = session.endDate
    ? `${formatShortDate(session.endDate)}${session.endTime ? ` ${formatClockTime(session.endTime)}` : ''}`
    : '—';
  const spansMultipleDates = session.calendarDates.length > 1;
  const hasSignificantVariance =
    !session.isOpenShift &&
    eod !== null &&
    session.matchedInvoiceCount > 0 &&
    Math.abs(report.salesVariance) >= 0.5;

  const pagedProducts = filteredProducts.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const totalProductPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));

  const pagedInvoices = filteredInvoices.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const totalInvoicePages = Math.max(1, Math.ceil(filteredInvoices.length / PAGE_SIZE));

  const renderSortArrow = (field: EodProductSortField) =>
    sortBy === field ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '';

  const handleExportCsv = () => {
    exportEodReportCsv(report);
    onNotify('Exported End of Day CSV report.');
  };

  const handleExportPdf = () => {
    exportEodReportPdf(report);
    onNotify('Exported End of Day PDF report.');
  };

  return (
    <div className="space-y-6">
      {/* Top End of Day Selector & Export Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
              Closeout Session
            </span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={activeIndex >= allOptions.length - 1}
                onClick={() => {
                  const next = allOptions[activeIndex + 1];
                  if (next) selectSession(next.id);
                }}
                title="Previous (older) End of Day"
                className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <select
                aria-label="Select End of Day closeout"
                value={activeSession?.id ?? ''}
                onChange={(e) => selectSession(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none max-w-[360px]"
              >
                {allOptions.map((opt, idx) => {
                  const isLastClosed = !opt.isOpenShift && sessions[0]?.id === opt.id;
                  const amt = opt.eod ? opt.eod.sales : opt.matchedRevenue;
                  const invCnt =
                    opt.eod && opt.eod.invoiceCount > 0
                      ? opt.eod.invoiceCount
                      : opt.matchedInvoiceCount;
                  const prefix = opt.isOpenShift
                    ? 'Open Shift — '
                    : isLastClosed
                      ? 'Last EOD — '
                      : '';
                  return (
                    <option key={`${opt.id}_${idx}`} value={opt.id}>
                      {`${prefix}${opt.label} (${formatCurrency(amt)} · ${invCnt} inv)`}
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                disabled={activeIndex <= 0}
                onClick={() => {
                  const next = allOptions[activeIndex - 1];
                  if (next) selectSession(next.id);
                }}
                title="Next (newer) End of Day"
                className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            {sessions[0] && activeSession?.id !== sessions[0].id && (
              <button
                type="button"
                onClick={() => selectSession(sessions[0].id)}
                className="px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 hover:bg-blue-50 rounded-md whitespace-nowrap cursor-pointer"
              >
                Jump to Last EOD
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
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

        {/* Clean Unboxed Multi-Date Window Metadata */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 pt-2 border-t border-slate-100">
          <span className="font-semibold text-slate-900">
            {session.isOpenShift
              ? 'Live Open Shift (Not Yet Closed)'
              : eod?.date
                ? `EOD Closeout ${formatShortDate(eod.date)}`
                : 'EOD Closeout'}
          </span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className="font-mono tabular-nums text-slate-700">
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
          {eod?.workers && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>Workers: {eod.workers}</span>
            </>
          )}
          {eod?.site && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>Site {eod.site}</span>
            </>
          )}
        </div>

        {hasSignificantVariance && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
            Reconciliation note: <span className="font-mono">eod.dbf</span> reports{' '}
            <span className="font-mono font-semibold">{formatCurrency(report.eodSales)}</span> net
            sales while matched <span className="font-mono">invoice.dbf</span> line items total{' '}
            <span className="font-mono font-semibold">{formatCurrency(report.matchedRevenue)}</span>{' '}
            (difference of{' '}
            <span className="font-mono font-semibold">
              {report.salesVariance >= 0 ? '+' : '-'}
              {formatCurrency(Math.abs(report.salesVariance))}
            </span>
            , typically from returns, voids, discounts, or non-item charges).
          </p>
        )}
      </div>

      {/* 5-Column KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">
            {session.isOpenShift ? 'Open Shift Net Sales' : 'EOD Net Sales'}
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(report.eodSales)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Items matched: {formatCurrency(report.matchedRevenue)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Gross Total &amp; Tax</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatCurrency(report.eodTotal)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {eod ? `Tax collected: ${formatCurrency(report.eodTax)}` : 'Tax recorded at closeout'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Gross Profit</p>
          <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatCurrency(report.eodGrossProfit)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {report.eodMarginPct.toFixed(1)}% margin · COGS {formatCurrency(report.eodCogs)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Units Sold</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatNumber(report.eodUnits, 1)}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {report.products.length.toLocaleString()} SKUs
            {report.eodReturns !== 0 ? ` · Ret ${formatCurrency(Math.abs(report.eodReturns))}` : ''}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Invoices &amp; Avg Ticket</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {report.eodInvoiceCount.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Avg {formatCurrency(report.avgTicket)}
            {eod && report.matchedInvoiceCount !== report.eodInvoiceCount
              ? ` · ${report.matchedInvoiceCount} matched`
              : ''}
          </p>
        </div>
      </div>

      {/* Middle 2-Column Section: Tender Totals (eod.dbf) + Shift Split & Top Categories */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Official EOD Currency & Tender Breakdown */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Currency &amp; Tender Totals
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {session.isOpenShift
                    ? 'Payment tender totals populate once End of Day is closed in Microbiz.'
                    : 'Recorded directly from eod.dbf for this closeout.'}
                </p>
              </div>
              {report.totalTenders > 0 && (
                <span className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                  {formatCurrency(report.totalTenders)}
                </span>
              )}
            </div>

            {report.tenders.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                {session.isOpenShift
                  ? 'No closeout tender totals yet for the current open shift.'
                  : 'No non-zero tender amounts were recorded on this eod.dbf row.'}
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {report.tenders.map((t) => (
                  <div key={t.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">{t.label}</span>
                      <span className="font-mono tabular-nums text-slate-900">
                        {formatCurrency(t.amount)}{' '}
                        <span className="text-slate-400">({t.sharePct.toFixed(1)}%)</span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-600 rounded-full"
                        style={{ width: `${Math.max(2, Math.min(100, t.sharePct))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {eod && (eod.totalTax !== 0 || eod.returns !== 0 || eod.notes) && (
            <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
              {eod.totalTax !== 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-500">Tax Breakdown</span>
                  <span className="font-mono tabular-nums text-slate-700">
                    {[
                      eod.tax1 !== 0 ? `Tax 1: ${formatCurrency(eod.tax1)}` : '',
                      eod.tax2 !== 0 ? `Tax 2: ${formatCurrency(eod.tax2)}` : '',
                      eod.tax3 !== 0 ? `Tax 3: ${formatCurrency(eod.tax3)}` : '',
                      eod.tax4 !== 0 ? `Tax 4: ${formatCurrency(eod.tax4)}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || formatCurrency(eod.totalTax)}
                  </span>
                </div>
              )}
              {(eod.returns !== 0 || eod.unitsReturned !== 0) && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Returns</span>
                  <span className="font-mono tabular-nums text-red-700">
                    {formatCurrency(Math.abs(eod.returns))}
                    {eod.unitsReturned !== 0
                      ? ` (${formatNumber(Math.abs(eod.unitsReturned), 1)} units)`
                      : ''}
                  </span>
                </div>
              )}
              {eod.notes && (
                <div className="pt-1 text-slate-600">
                  <span className="font-medium text-slate-700">Notes: </span>
                  {eod.notes}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Day vs Night Shift Split + Top Categories Sold */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Day vs. Night Shift Split
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Matched sales from <span className="font-mono">invoice.dbf</span> across this closeout
              window.
            </p>

            <div className="grid grid-cols-2 gap-4 mt-3 pt-3 border-t border-slate-100">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700">
                  <Sun className="w-3.5 h-3.5" />
                  <span>Day Shift</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    ({report.dayShift.sharePct.toFixed(0)}%)
                  </span>
                </div>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatCurrency(report.dayShift.revenue)}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  {formatNumber(report.dayShift.units, 1)} units ·{' '}
                  {report.dayShift.invoiceCount.toLocaleString()} inv
                </p>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-indigo-700">
                  <Moon className="w-3.5 h-3.5" />
                  <span>Night Shift</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    ({report.nightShift.sharePct.toFixed(0)}%)
                  </span>
                </div>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatCurrency(report.nightShift.revenue)}
                </p>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  {formatNumber(report.nightShift.units, 1)} units ·{' '}
                  {report.nightShift.invoiceCount.toLocaleString()} inv
                </p>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <div className="flex items-baseline justify-between mb-2.5">
              <h4 className="text-xs font-semibold text-slate-800">Top Categories Sold</h4>
              <span className="text-xs text-slate-400">
                {report.categories.length} categories
              </span>
            </div>
            {report.categories.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                No matching line items found in <span className="font-mono">invoice.dbf</span> for
                this closeout range.
              </p>
            ) : (
              <div className="space-y-2">
                {report.categories.slice(0, 6).map((cat) => (
                  <div
                    key={cat.category}
                    className="flex items-center justify-between text-xs gap-3"
                  >
                    <span className="text-slate-700 truncate font-medium">{cat.category}</span>
                    <span className="font-mono tabular-nums text-slate-600 shrink-0">
                      {formatNumber(cat.units, 1)} u ·{' '}
                      <span className="font-semibold text-slate-900">
                        {formatCurrency(cat.revenue)}
                      </span>{' '}
                      <span className="text-slate-400">({cat.revenueSharePct.toFixed(0)}%)</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Full-Width "What Was Sold" Detail Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {(
                [
                  ['products', `Products Sold (${report.products.length})`],
                  ['categories', `Categories (${report.categories.length})`],
                  ['clerks', `Clerks (${report.clerks.length})`],
                  ['invoices', `Invoices (${report.invoices.length})`],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => {
                    setDetailTab(tabId);
                    setPage(0);
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                    detailTab === tabId
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {(detailTab === 'products' || detailTab === 'invoices') && (
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                {(
                  [
                    ['all', 'All Shifts'],
                    ['day', 'Day'],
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
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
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

          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder={
                detailTab === 'invoices'
                  ? 'Filter invoice #, clerk, or item...'
                  : 'Filter SKU, product, or category...'
              }
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Products Sold Table */}
        {detailTab === 'products' && (
          <>
            {pagedProducts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {report.products.length === 0
                  ? 'No matching product sales found in invoice.dbf for this End of Day closeout.'
                  : 'No products match your current search or shift filter.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleSort('sku')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          SKU{renderSortArrow('sku')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleSort('name')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Product{renderSortArrow('name')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleSort('category')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Category{renderSortArrow('category')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSort('dayUnits')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Day{renderSortArrow('dayUnits')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSort('nightUnits')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Night{renderSortArrow('nightUnits')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSort('totalUnits')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Total Qty{renderSortArrow('totalUnits')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSort('avgUnitPrice')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Avg Price{renderSortArrow('avgUnitPrice')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSort('revenue')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Revenue{renderSortArrow('revenue')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSort('cogs')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          COGS{renderSortArrow('cogs')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSort('grossProfit')}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Profit{renderSortArrow('grossProfit')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right">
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
                  <tbody className="divide-y divide-slate-100">
                    {pagedProducts.map((row) => (
                      <tr key={row.sku} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {row.sku}
                        </td>
                        <td className="py-2 px-3 max-w-[260px]">
                          {onSelectProductSku ? (
                            <button
                              type="button"
                              onClick={() => onSelectProductSku(row.sku)}
                              className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                            >
                              {row.name}
                            </button>
                          ) : (
                            <span className="font-medium text-slate-900 truncate block">
                              {row.name}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                          {row.category}
                          {row.liquorType ? (
                            <span className="text-slate-400"> · {row.liquorType}</span>
                          ) : null}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-700">
                          {row.dayUnits !== 0 ? formatNumber(row.dayUnits, 1) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-indigo-700">
                          {row.nightUnits !== 0 ? formatNumber(row.nightUnits, 1) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatNumber(row.totalUnits, 1)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                          {formatCurrency(row.avgUnitPrice)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatCurrency(row.revenue)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                          {formatCurrency(row.cogs)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-emerald-700">
                          {formatCurrency(row.grossProfit)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                          {row.marginPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                      <td className="py-2.5 px-3 whitespace-nowrap" colSpan={3}>
                        Total ({filteredProducts.length.toLocaleString()}{' '}
                        {filteredProducts.length === 1 ? 'product' : 'products'})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                        {formatNumber(productTotals.dayUnits, 1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">
                        {formatNumber(productTotals.nightUnits, 1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatNumber(productTotals.totalUnits, 1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-400">
                        —
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatCurrency(productTotals.revenue)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {formatCurrency(productTotals.cogs)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                        {formatCurrency(productTotals.grossProfit)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {productTotals.marginPct.toFixed(1)}%
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {totalProductPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 bg-slate-50/50">
                <span className="font-mono tabular-nums">
                  Showing {page * PAGE_SIZE + 1}–
                  {Math.min((page + 1) * PAGE_SIZE, filteredProducts.length)} of{' '}
                  {filteredProducts.length.toLocaleString()} products
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="px-2.5 py-1 border border-slate-300 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <span className="font-mono tabular-nums">
                    {page + 1} / {totalProductPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalProductPages - 1}
                    onClick={() => setPage((p) => Math.min(totalProductPages - 1, p + 1))}
                    className="px-2.5 py-1 border border-slate-300 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Categories Table */}
        {detailTab === 'categories' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4 text-right">SKUs</th>
                  <th className="py-2.5 px-4 text-right">Units Sold</th>
                  <th className="py-2.5 px-4 text-right">Revenue</th>
                  <th className="py-2.5 px-4 text-right">COGS</th>
                  <th className="py-2.5 px-4 text-right">Gross Profit</th>
                  <th className="py-2.5 px-4 text-right">Margin %</th>
                  <th className="py-2.5 px-4 text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCategories.map((cat) => (
                  <tr key={cat.category} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{cat.category}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {cat.skuCount.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {formatNumber(cat.units, 1)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatCurrency(cat.revenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatCurrency(cat.cogs)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {formatCurrency(cat.grossProfit)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {cat.marginPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      {cat.revenueSharePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              {filteredCategories.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                    <td className="py-2.5 px-4">
                      Total ({filteredCategories.length.toLocaleString()}{' '}
                      {filteredCategories.length === 1 ? 'category' : 'categories'})
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {categoryTotals.skuCount.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatNumber(categoryTotals.units, 1)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatCurrency(categoryTotals.revenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatCurrency(categoryTotals.cogs)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {formatCurrency(categoryTotals.grossProfit)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {categoryTotals.marginPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      100.0%
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* Clerks Table */}
        {detailTab === 'clerks' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Clerk / Register</th>
                  <th className="py-2.5 px-4 text-right">Invoices</th>
                  <th className="py-2.5 px-4 text-right">Units Sold</th>
                  <th className="py-2.5 px-4 text-right">Revenue</th>
                  <th className="py-2.5 px-4 text-right">COGS</th>
                  <th className="py-2.5 px-4 text-right">Avg Ticket</th>
                  <th className="py-2.5 px-4 text-right">Gross Profit</th>
                  <th className="py-2.5 px-4 text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredClerks.map((c) => (
                  <tr key={c.clerk} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{c.clerk}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {c.invoiceCount.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {formatNumber(c.units, 1)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatCurrency(c.revenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatCurrency(c.cogs)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatCurrency(c.avgTicket)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {formatCurrency(c.grossProfit)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      {c.revenueSharePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              {filteredClerks.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                    <td className="py-2.5 px-4">
                      Total ({filteredClerks.length.toLocaleString()}{' '}
                      {filteredClerks.length === 1 ? 'clerk' : 'clerks'})
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {clerkTotals.invoiceCount.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatNumber(clerkTotals.units, 1)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatCurrency(clerkTotals.revenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatCurrency(clerkTotals.cogs)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {formatCurrency(clerkTotals.avgTicket)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {formatCurrency(clerkTotals.grossProfit)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      100.0%
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* Invoices Table */}
        {detailTab === 'invoices' && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-2.5 px-3">Invoice #</th>
                    <th className="py-2.5 px-3">Date &amp; Time</th>
                    <th className="py-2.5 px-3">Shift</th>
                    <th className="py-2.5 px-3">Clerk</th>
                    <th className="py-2.5 px-3">Items Sold</th>
                    <th className="py-2.5 px-3 text-right">Units</th>
                    <th className="py-2.5 px-3 text-right">Revenue</th>
                    <th className="py-2.5 px-3 text-right">COGS</th>
                    <th className="py-2.5 px-3 text-right">Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedInvoices.map((inv) => (
                    <tr key={`${inv.invoiceNo}_${inv.date}`} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                        #{inv.invoiceNo}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatShortDate(inv.date)}
                        {inv.time ? ` · ${formatClockTime(inv.time)}` : ''}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span
                          className={
                            inv.shift === 'day'
                              ? 'text-amber-700 font-medium'
                              : 'text-indigo-700 font-medium'
                          }
                        >
                          {inv.shift === 'day' ? 'Day' : 'Night'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-700 whitespace-nowrap">{inv.clerk}</td>
                      <td className="py-2 px-3 text-slate-600 max-w-[320px] truncate">
                        {onSelectProductSku && inv.itemsPreviewEntries?.length > 0 ? (
                          <span className="truncate block">
                            {inv.itemsPreviewEntries.map((entry, eIdx) => (
                              <span key={`${entry.sku}-${eIdx}`}>
                                {eIdx > 0 ? ', ' : ''}
                                <button
                                  type="button"
                                  onClick={() => onSelectProductSku(entry.sku)}
                                  className="text-slate-700 hover:text-blue-700 hover:underline cursor-pointer"
                                >
                                  {entry.name}
                                </button>
                              </span>
                            ))}
                            {inv.lineCount > inv.itemsPreviewEntries.length
                              ? ` +${inv.lineCount - inv.itemsPreviewEntries.length} more`
                              : ''}
                          </span>
                        ) : (
                          inv.itemsPreview
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                        {formatNumber(inv.units, 1)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(inv.revenue)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                        {formatCurrency(inv.cogs)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">
                        {formatCurrency(inv.grossProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                {filteredInvoices.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                      <td className="py-2.5 px-3" colSpan={5}>
                        Total ({filteredInvoices.length.toLocaleString()}{' '}
                        {filteredInvoices.length === 1 ? 'invoice' : 'invoices'})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatNumber(invoiceTotals.units, 1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatCurrency(invoiceTotals.revenue)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {formatCurrency(invoiceTotals.cogs)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                        {formatCurrency(invoiceTotals.grossProfit)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {totalInvoicePages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 bg-slate-50/50">
                <span className="font-mono tabular-nums">
                  Showing {page * PAGE_SIZE + 1}–
                  {Math.min((page + 1) * PAGE_SIZE, filteredInvoices.length)} of{' '}
                  {filteredInvoices.length.toLocaleString()} invoices
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="px-2.5 py-1 border border-slate-300 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <span className="font-mono tabular-nums">
                    {page + 1} / {totalInvoicePages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalInvoicePages - 1}
                    onClick={() => setPage((p) => Math.min(totalInvoicePages - 1, p + 1))}
                    className="px-2.5 py-1 border border-slate-300 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom End of Day Totals Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-3 border-b border-slate-100">
          <h3 className="text-sm font-semibold text-slate-900">
            {search.trim() || localShift !== 'all'
              ? 'Filtered End of Day Totals'
              : 'End of Day Totals'}
          </h3>
          <span className="text-xs text-slate-500">
            {search.trim() || localShift !== 'all'
              ? `Showing totals for active filter · Full EOD matched: ${formatNumber(report.matchedUnits, 1)} qty · ${formatCurrency(report.matchedRevenue)} revenue`
              : `${report.matchedInvoiceCount.toLocaleString()} matched invoices · ${report.products.length.toLocaleString()} products sold`}
          </span>
        </div>

        {(() => {
          const isFiltered = Boolean(search.trim()) || localShift !== 'all';
          const qty = isFiltered
            ? detailTab === 'products'
              ? productTotals.totalUnits
              : detailTab === 'categories'
                ? categoryTotals.units
                : detailTab === 'clerks'
                  ? clerkTotals.units
                  : invoiceTotals.units
            : report.matchedUnits;
          const rev = isFiltered
            ? detailTab === 'products'
              ? productTotals.revenue
              : detailTab === 'categories'
                ? categoryTotals.revenue
                : detailTab === 'clerks'
                  ? clerkTotals.revenue
                  : invoiceTotals.revenue
            : report.matchedRevenue;
          const cogs = isFiltered
            ? detailTab === 'products'
              ? productTotals.cogs
              : detailTab === 'categories'
                ? categoryTotals.cogs
                : detailTab === 'clerks'
                  ? clerkTotals.cogs
                  : invoiceTotals.cogs
            : report.matchedCogs;
          const profit = rev - cogs;
          const margin = rev > 0 ? (profit / rev) * 100 : 0;

          return (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4">
              <div>
                <p className="text-xs font-medium text-slate-500">Total Quantity Sold</p>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatNumber(qty, 1)}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Total Revenue</p>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatCurrency(rev)}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Total COGS</p>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-700 mt-1">
                  {formatCurrency(cogs)}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Total Profit</p>
                <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                  {formatCurrency(profit)}
                  <span className="text-xs font-medium text-slate-500 ml-1.5">
                    ({margin.toFixed(1)}%)
                  </span>
                </p>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
