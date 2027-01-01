import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  formatCurrency,
  formatNumber,
  normalizeCaseSize,
  normalizeSkuKey,
  resolveVendorName,
  type ClerkSalesBreakdownRow,
  type ClerkSkuItem,
  type DayNightBreakdownRow,
  type DayNightGroupBy,
  type DayNightSalesSummary,
  type DayOfWeekSalesRow,
  type MonthlySalesRow,
  type OrderSuggestionItem,
  type SalesGroupBreakdownRow,
  type SlowMoverRow,
  type VendorSalesBreakdownRow,
} from './analytics';
import type { EodDetailReport } from './eod';
import type { EvaluatedDeal, PromotionsReportBundle } from './promotions';
import type {
  DetectedPriceChangeRow,
  DetectedPriceChangesSummary,
  EvaluatedPriceStrategy,
} from './priceStrategies';
import type { TrendingReportSummary, TrendingSkuRow } from './salesTrend';
import { VENDOR_TYPE_META, type EnrichedSkuItem, type MovementRecord, type SalesRecord } from '../types/inventory';

function escapeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCsv(
  headers: string[],
  rows: (string | number | null | undefined)[][],
  filename: string
): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerFileDownload(blob, filename);
}

function initPdfDocument(title: string, subtitle: string, summaryItems: { label: string; value: string }[]): jsPDF {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });

  // Crisp header band
  pdf.setFillColor(15, 23, 42);
  pdf.rect(0, 0, pdf.internal.pageSize.getWidth(), 56, 'F');

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  pdf.text(`Sales for Microbiz — ${title}`, 36, 26);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(203, 213, 225);
  pdf.text(subtitle, 36, 43);

  const generatedAt = `Generated ${new Date().toLocaleString('en-US')}`;
  pdf.text(generatedAt, pdf.internal.pageSize.getWidth() - 36, 43, { align: 'right' });

  // KPI strip
  const pageWidth = pdf.internal.pageSize.getWidth();
  const usableWidth = pageWidth - 72;
  const colWidth = usableWidth / Math.max(1, summaryItems.length);

  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(226, 232, 240);
  pdf.roundedRect(36, 70, usableWidth, 46, 4, 4, 'FD');

  summaryItems.forEach((item, idx) => {
    const x = 48 + idx * colWidth;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    pdf.text(item.label, x, 86);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12);
    pdf.setTextColor(15, 23, 42);
    pdf.text(item.value, x, 105);
  });

  return pdf;
}

export function exportSalesReportCsv(sales: SalesRecord[], periodLabel: string): void {
  const headers = [
    'Date',
    'Invoice #',
    'Customer #',
    'Shift',
    'SKU',
    'Description',
    'Qty Sold',
    'Unit Price',
    'Revenue',
    'COGS',
    'Gross Profit',
    'Clerk',
  ];
  const rows = sales.map((s) => {
    const isDay = s.saleShift === 'day' || Number(String(s.custNum ?? '').trim()) === 6;
    const soldPrice = s.unitPrice > 0 ? s.unitPrice : Number(s.nightPrice) || 0;
    return [
      s.date || 'N/A',
      s.invoiceNo,
      s.custNum || '',
      isDay ? 'Daytime' : 'Nighttime',
      s.sku,
      s.name,
      s.qty,
      soldPrice.toFixed(2),
      s.revenue.toFixed(2),
      s.cost.toFixed(2),
      (s.revenue - s.cost).toFixed(2),
      s.clerk,
    ];
  });
  const safePeriod = periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
  exportCsv(headers, rows, `sales_for_microbiz_sales_report_${safePeriod}.csv`);
}

export function exportSalesReportPdf(
  sales: SalesRecord[],
  topSkus: EnrichedSkuItem[],
  periodLabel: string
): void {
  const totalRevenue = sales.reduce((sum, s) => sum + s.revenue, 0);
  const totalCogs = sales.reduce((sum, s) => sum + s.cost, 0);
  const grossProfit = totalRevenue - totalCogs;
  const marginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
  const totalUnits = sales.reduce((sum, s) => sum + s.qty, 0);

  const pdf = initPdfDocument('Sales Performance Report', `Reporting Period: ${periodLabel} · ${sales.length.toLocaleString()} line items`, [
    { label: 'Gross Sales Revenue', value: formatCurrency(totalRevenue) },
    { label: 'Estimated COGS', value: formatCurrency(totalCogs) },
    { label: 'Gross Profit', value: `${formatCurrency(grossProfit)} (${marginPct.toFixed(1)}%)` },
    { label: 'Total Units Sold', value: formatNumber(totalUnits, 1) },
  ]);

  autoTable(pdf, {
    startY: 130,
    head: [['SKU', 'Item Description', 'ABC', 'Units Sold', 'Sales Revenue', 'COGS', 'Gross Profit', 'Margin %']],
    body: topSkus.slice(0, 150).map((item) => {
      const mPct = item.salesRevenue > 0 ? ((item.grossProfit / item.salesRevenue) * 100).toFixed(1) : '0.0';
      return [
        item.sku,
        item.name.slice(0, 42),
        item.abcTier,
        formatNumber(item.salesUnits, 1),
        formatCurrency(item.salesRevenue),
        formatCurrency(item.salesCogs),
        formatCurrency(item.grossProfit),
        `${mPct}%`,
      ];
    }),
    styles: { fontSize: 8.5, cellPadding: 5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      2: { halign: 'center' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  const safePeriod = periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
  pdf.save(`sales_for_microbiz_sales_report_${safePeriod}.pdf`);
}

export function exportAbcReportCsv(
  items: EnrichedSkuItem[],
  classAMaxPct: number,
  classBMaxPct: number
): void {
  const headers = [
    'ABC Tier',
    'SKU',
    'Description',
    'Category',
    'On Hand',
    'Unit Cost',
    'Inventory Value',
    'Sales Units',
    'Dept Transfers Out',
    'Sales Revenue',
    'Revenue Share %',
    'Cumulative %',
    'Annualized Turnover',
    'Days On Hand',
  ];
  const rows = items.map((item) => [
    item.abcTier,
    item.sku,
    item.name,
    item.category,
    item.onHand,
    item.unitCost.toFixed(2),
    item.inventoryValue.toFixed(2),
    item.salesUnits,
    item.deptTransferOutUnits,
    item.salesRevenue.toFixed(2),
    item.revenueSharePct.toFixed(2),
    item.cumulativeRevenuePct.toFixed(2),
    item.turnoverRate.toFixed(2),
    item.daysOnHand ?? 'N/A',
  ]);
  exportCsv(headers, rows, `sales_for_microbiz_abc_analysis_${classAMaxPct}_${classBMaxPct}.csv`);
}

export function exportAbcReportPdf(
  items: EnrichedSkuItem[],
  classAMaxPct: number,
  classBMaxPct: number,
  periodLabel: string,
  options?: { title?: string; subtitle?: string; fileSlug?: string }
): void {
  const classA = items.filter((i) => i.abcTier === 'A');
  const classB = items.filter((i) => i.abcTier === 'B');
  const classC = items.filter((i) => i.abcTier === 'C');
  const totalSales = items.reduce((sum, i) => sum + Math.max(0, i.salesRevenue), 0);
  const totalInv = items.reduce((sum, i) => sum + Math.max(0, i.inventoryValue), 0);
  const avgTurnover =
    items.length > 0
      ? items.reduce((sum, i) => sum + i.turnoverRate, 0) / Math.max(1, items.filter((i) => i.turnoverRate > 0).length)
      : 0;

  const isCustom = Boolean(options?.title);
  const pdf = initPdfDocument(
    options?.title ?? 'ABC Classification & Turnover Report',
    options?.subtitle ??
      `Cutoffs: Class A ≤ ${classAMaxPct}% · Class B ≤ ${classBMaxPct}% · Class C > ${classBMaxPct}% · Period: ${periodLabel}`,
    isCustom
      ? [
          { label: 'Matched SKUs', value: `${items.length.toLocaleString()} SKUs` },
          { label: 'Sales Revenue', value: formatCurrency(totalSales) },
          { label: 'Inventory Value', value: formatCurrency(totalInv) },
          { label: 'Avg Active Turnover', value: `${avgTurnover.toFixed(2)}x / yr` },
        ]
      : [
          { label: 'Class A Items', value: `${classA.length} SKUs` },
          { label: 'Class B Items', value: `${classB.length} SKUs` },
          { label: 'Class C Items', value: `${classC.length} SKUs` },
          { label: 'Avg Active Turnover', value: `${avgTurnover.toFixed(2)}x / yr` },
        ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [
      ['Tier', 'SKU', 'Description', 'On Hand', 'Inv. Value', 'Sales Rev.', 'Rev. Share', 'Cumul. %', 'Turnover', 'DOH'],
    ],
    body: items.slice(0, 250).map((item) => [
      item.abcTier,
      item.sku,
      item.name.slice(0, 36),
      formatNumber(item.onHand, 1),
      formatCurrency(item.inventoryValue),
      formatCurrency(item.salesRevenue),
      `${item.revenueSharePct.toFixed(1)}%`,
      `${item.cumulativeRevenuePct.toFixed(1)}%`,
      `${item.turnoverRate.toFixed(2)}x`,
      item.daysOnHand !== null ? `${item.daysOnHand}d` : '—',
    ]),
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { halign: 'center', fontStyle: 'bold' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  const slug = options?.fileSlug
    ? sanitizeFileSlug(options.fileSlug)
    : `abc_analysis_${classAMaxPct}_${classBMaxPct}`;
  pdf.save(`sales_for_microbiz_${slug}.pdf`);
}

export function exportStockCsv(
  items: EnrichedSkuItem[],
  vendorNames: Record<string, string> = {}
): void {
  const headers = [
    'SKU',
    'Alternate SKUs',
    'Linked Old SKUs',
    'Description',
    'Liquor Type',
    'Category',
    'Vendor ID',
    'Vendor',
    'Status',
    'ABC Tier',
    'On Hand',
    'Minimum Stock',
    'Shelf Capacity',
    'Reorder Point',
    'Case Size',
    'Unit Cost',
    'Daytime Price',
    'Nighttime Price',
    'Inventory Value',
    'Received Units',
    'Bar/Rest. Transfers',
  ];
  const rows = items.map((item) => [
    item.sku,
    (item.alternateSkus ?? []).join('; '),
    (item.linkedItems ?? []).map((l) => `${l.sku} (${l.name})`).join('; '),
    item.name,
    item.liquorType || '',
    item.category,
    item.vendorId || '',
    resolveVendorName(item.vendorId ?? '', item.vendor, vendorNames),
    item.stockHealth,
    item.abcTier,
    item.onHand,
    item.minStock ?? '',
    item.shelfCapacity ?? '',
    item.reorderPoint,
    normalizeCaseSize(item.caseSize),
    item.unitCost.toFixed(2),
    item.retailPrice.toFixed(2),
    (item.nightPrice || 0).toFixed(2),
    item.inventoryValue.toFixed(2),
    item.receivedUnits,
    item.transferOutUnits,
  ]);
  exportCsv(headers, rows, `sales_for_microbiz_stock_levels_${new Date().toISOString().slice(0, 10)}.csv`);
}

export function exportStockPdf(
  items: EnrichedSkuItem[],
  vendorNames: Record<string, string> = {},
  options?: { title?: string; subtitle?: string; fileSlug?: string }
): void {
  const totalValue = items.reduce((sum, i) => sum + i.inventoryValue, 0);
  const totalUnits = items.reduce((sum, i) => sum + i.onHand, 0);
  const lowOrOut = items.filter((i) => i.stockHealth !== 'in_stock').length;

  const statusText: Record<EnrichedSkuItem['stockHealth'], string> = {
    in_stock: 'In Stock',
    low_stock: 'Low Stock',
    out_of_stock: 'Out of Stock',
    negative: 'Negative',
  };

  const pdf = initPdfDocument(
    options?.title ?? 'Stock Levels & Inventory Valuation Report',
    options?.subtitle ??
      `Exported ${items.length.toLocaleString()} products · ${new Date().toLocaleDateString('en-US')}`,
    [
      { label: 'Tracked SKUs', value: `${items.length.toLocaleString()} SKUs` },
      { label: 'Total On Hand', value: `${formatNumber(totalUnits, 1)} units` },
      { label: 'Inventory Value', value: formatCurrency(totalValue) },
      { label: 'Low / Out / Neg', value: `${lowOrOut.toLocaleString()} SKUs` },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [
      ['SKU', 'Description', 'Category', 'Vendor', 'Tier', 'Status', 'On Hand', 'Reorder', 'Case', 'Unit Cost', 'Inv. Value'],
    ],
    body: items.slice(0, 250).map((item) => [
      item.sku,
      item.name.slice(0, 30),
      (item.category || 'Uncategorized').slice(0, 16),
      resolveVendorName(item.vendorId ?? '', item.vendor, vendorNames).slice(0, 18),
      item.abcTier,
      statusText[item.stockHealth],
      formatNumber(item.onHand, 1),
      item.reorderPoint > 0 ? formatNumber(item.reorderPoint, 1) : '—',
      formatNumber(normalizeCaseSize(item.caseSize), 0),
      formatCurrency(item.unitCost),
      formatCurrency(item.inventoryValue),
    ]),
    styles: { fontSize: 7.8, cellPadding: 4, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      4: { halign: 'center', fontStyle: 'bold' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
      10: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  const slug = options?.fileSlug
    ? sanitizeFileSlug(options.fileSlug)
    : `stock_levels_${new Date().toISOString().slice(0, 10)}`;
  pdf.save(`sales_for_microbiz_${slug}.pdf`);
}

export function exportMovementsCsv(
  movements: MovementRecord[],
  resolveType: (m: MovementRecord) => string
): void {
  const headers = [
    'Date',
    'PO / Ref #',
    'Direction',
    'Vendor ID',
    'Vendor / Destination',
    'Vendor Classification',
    'SKU',
    'Description',
    'Quantity',
    'Unit Cost',
    'Extended Cost',
    'Note',
  ];
  const rows = movements.map((m) => [
    m.date || 'N/A',
    m.poNo,
    m.qty >= 0 ? 'Receipt (+)' : 'Outflow (-)',
    m.vendorId || '',
    m.source,
    resolveType(m),
    m.sku,
    m.name,
    m.qty,
    m.unitCost.toFixed(2),
    m.extCost.toFixed(2),
    m.note,
  ]);
  exportCsv(headers, rows, `sales_for_microbiz_receiving_transfers_${new Date().toISOString().slice(0, 10)}.csv`);
}

export function exportMovementsPdf(
  movements: MovementRecord[],
  periodLabel: string,
  resolveTypeKey: (m: MovementRecord) => 'supplier' | 'department' | 'breakage' | 'theft',
  resolveTypeLabel: (m: MovementRecord) => string,
  options?: { title?: string; fileSlug?: string }
): void {
  let supplierCost = 0;
  let departmentCost = 0;
  let breakageCost = 0;
  let theftCost = 0;

  for (const m of movements) {
    const t = resolveTypeKey(m);
    if (t === 'supplier') supplierCost += m.extCost;
    else if (t === 'department') departmentCost += m.extCost;
    else if (t === 'breakage') breakageCost += m.extCost;
    else if (t === 'theft') theftCost += m.extCost;
  }

  const pdf = initPdfDocument(
    options?.title ?? 'Receiving, Department Transfers & Loss Report',
    `Source: po_hi.dbf · Period: ${periodLabel} · ${movements.length.toLocaleString()} records`,
    [
      { label: 'Supplier Receipts', value: formatCurrency(supplierCost) },
      { label: 'Department (At Cost)', value: formatCurrency(departmentCost) },
      { label: 'Breakage Loss', value: formatCurrency(breakageCost) },
      { label: 'Theft Loss', value: formatCurrency(theftCost) },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [['Date', 'PO / Ref', 'Vendor', 'Vendor Type', 'SKU', 'Description', 'Qty', 'Unit Cost', 'Ext. Cost']],
    body: movements.slice(0, 250).map((m) => [
      m.date || '—',
      m.poNo,
      (m.vendorId && m.source && m.source !== m.vendorId
        ? `${m.source} (${m.vendorId})`
        : m.source || m.vendorId
      ).slice(0, 24),
      resolveTypeLabel(m),
      m.sku,
      m.name.slice(0, 28),
      m.qty >= 0 ? `+${formatNumber(m.qty, 1)}` : formatNumber(m.qty, 1),
      formatCurrency(m.unitCost),
      formatCurrency(m.extCost),
    ]),
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  const slug = options?.fileSlug
    ? sanitizeFileSlug(options.fileSlug)
    : `receiving_transfers_${new Date().toISOString().slice(0, 10)}`;
  pdf.save(`sales_for_microbiz_${slug}.pdf`);
}

export function exportOrderSuggestionsCsv(
  rows: { suggestion: OrderSuggestionItem; orderQty: number }[],
  vendorLabel: string
): void {
  const active = rows.filter((r) => r.orderQty > 0);
  const headers = [
    'Priority',
    'Vendor ID',
    'Vendor Name',
    'SKU',
    'Alternate SKUs',
    'Product Name',
    'Liquor Type',
    'ABC Tier',
    'On Hand',
    'Reorder Point',
    'Daily Usage',
    'Days Left',
    'Case Size',
    'Order Qty',
    'Cases',
    'Unit Cost',
    'Est. Line Cost',
    'Reason',
  ];
  const csvRows = active.map(({ suggestion: s, orderQty }) => [
    s.priority.toUpperCase(),
    s.vendorId,
    s.vendorName,
    s.item.sku,
    (s.item.alternateSkus ?? []).join('; '),
    s.item.name,
    s.item.liquorType || '',
    s.item.abcTier,
    s.item.onHand,
    s.item.reorderPoint,
    s.dailyDemand.toFixed(2),
    s.daysUntilStockout !== null ? s.daysUntilStockout : 'N/A',
    s.caseSize,
    orderQty,
    s.caseSize > 1 ? Number((orderQty / s.caseSize).toFixed(2)) : orderQty,
    s.item.unitCost.toFixed(2),
    (orderQty * s.item.unitCost).toFixed(2),
    s.reason,
  ]);
  const safeVendor = vendorLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
  exportCsv(
    headers,
    csvRows,
    `sales_for_microbiz_order_sheet_${safeVendor}_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

export function exportOrderSuggestionsPdf(
  rows: { suggestion: OrderSuggestionItem; orderQty: number }[],
  vendorLabel: string,
  coverLabel: string
): void {
  const active = rows.filter((r) => r.orderQty > 0);
  const totalUnits = active.reduce((sum, r) => sum + r.orderQty, 0);
  const totalCost = active.reduce((sum, r) => sum + r.orderQty * r.suggestion.item.unitCost, 0);
  const urgentCount = active.filter((r) => r.suggestion.priority === 'urgent').length;

  const pdf = initPdfDocument(
    'Purchase Order Suggestions',
    `Vendor Filter: ${vendorLabel} · Target Coverage: ${coverLabel}`,
    [
      { label: 'SKUs to Order', value: `${active.length.toLocaleString()} items` },
      { label: 'Urgent Items', value: `${urgentCount.toLocaleString()} urgent` },
      { label: 'Total Order Units', value: formatNumber(totalUnits, 0) },
      { label: 'Estimated PO Cost', value: formatCurrency(totalCost) },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [
      [
        'Priority',
        'Vendor',
        'SKU',
        'Product Name',
        'Liquor Type',
        'On Hand',
        'Daily Use',
        'Case',
        'Order Qty',
        'Unit Cost',
        'Ext. Cost',
      ],
    ],
    body: active.slice(0, 250).map(({ suggestion: s, orderQty }) => [
      s.priority.toUpperCase(),
      (s.vendorName !== s.vendorId ? `${s.vendorName} (${s.vendorId})` : s.vendorId).slice(0, 20),
      s.item.sku,
      s.item.name.slice(0, 28),
      (s.item.liquorType || '—').slice(0, 15),
      formatNumber(s.item.onHand, 1),
      s.dailyDemand > 0 ? s.dailyDemand.toFixed(2) : '—',
      formatNumber(s.caseSize, 0),
      s.caseSize > 1
        ? `${formatNumber(orderQty, 0)} (${Number((orderQty / s.caseSize).toFixed(1))} cs)`
        : formatNumber(orderQty, 0),
      formatCurrency(s.item.unitCost),
      formatCurrency(orderQty * s.item.unitCost),
    ]),
    styles: { fontSize: 7.8, cellPadding: 4.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right', fontStyle: 'bold' },
      9: { halign: 'right' },
      10: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 36, right: 36 },
  });

  const safeVendor = vendorLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
  pdf.save(`sales_for_microbiz_order_sheet_${safeVendor}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

function sanitizeFileSlug(label: string): string {
  return label.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'report';
}

export function exportSalesGroupCsv(
  rows: SalesGroupBreakdownRow[],
  groupMode: 'liquorType' | 'category',
  periodLabel: string
): void {
  const groupTitle = groupMode === 'liquorType' ? 'Liquor Type' : 'Category';
  const headers = [
    groupTitle,
    'Active SKUs',
    'Units Sold',
    'Sales Revenue',
    'COGS',
    'Gross Profit',
    'Margin %',
    'Revenue Share %',
  ];
  const csvRows = rows.map((r) => [
    r.label,
    r.skuCount,
    r.unitsSold,
    r.revenue.toFixed(2),
    r.cogs.toFixed(2),
    r.grossProfit.toFixed(2),
    r.marginPct.toFixed(1),
    r.revenueSharePct.toFixed(1),
  ]);
  const slug = groupMode === 'liquorType' ? 'liquor_type' : 'category';
  exportCsv(headers, csvRows, `sales_for_microbiz_sales_by_${slug}_${sanitizeFileSlug(periodLabel)}.csv`);
}

export function exportSalesGroupPdf(
  rows: SalesGroupBreakdownRow[],
  groupMode: 'liquorType' | 'category',
  periodLabel: string
): void {
  const groupTitle = groupMode === 'liquorType' ? 'Liquor Type' : 'Product Category';
  const totalRevenue = rows.reduce((sum, r) => sum + r.revenue, 0);
  const totalProfit = rows.reduce((sum, r) => sum + r.grossProfit, 0);
  const totalUnits = rows.reduce((sum, r) => sum + r.unitsSold, 0);
  const topGroup = rows[0]?.label ?? '—';

  const pdf = initPdfDocument(
    `Sales by ${groupTitle}`,
    `Period: ${periodLabel} · ${rows.length} active groups`,
    [
      { label: `Top ${groupTitle}`, value: topGroup.slice(0, 22) },
      { label: 'Total Revenue', value: formatCurrency(totalRevenue) },
      { label: 'Gross Profit', value: formatCurrency(totalProfit) },
      { label: 'Units Sold', value: formatNumber(totalUnits, 1) },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [[groupTitle, 'Active SKUs', 'Units Sold', 'Sales Revenue', 'COGS', 'Gross Profit', 'Margin %', 'Share %']],
    body: rows.map((r) => [
      r.label,
      r.skuCount.toLocaleString(),
      formatNumber(r.unitsSold, 1),
      formatCurrency(r.revenue),
      formatCurrency(r.cogs),
      formatCurrency(r.grossProfit),
      `${r.marginPct.toFixed(1)}%`,
      `${r.revenueSharePct.toFixed(1)}%`,
    ]),
    styles: { fontSize: 8.5, cellPadding: 5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  const slug = groupMode === 'liquorType' ? 'liquor_type' : 'category';
  pdf.save(`sales_for_microbiz_sales_by_${slug}_${sanitizeFileSlug(periodLabel)}.pdf`);
}

export function exportSalesGroupItemsCsv(
  groupLabel: string,
  groupMode: 'liquorType' | 'category',
  items: EnrichedSkuItem[],
  txCounts: Record<string, number>,
  periodLabel: string
): void {
  const headers = [
    'Rank',
    'SKU',
    'Product Name',
    'Category',
    'Liquor Type',
    'Units Sold',
    'Invoices',
    'Sales Revenue',
    'COGS',
    'Gross Profit',
    'Margin %',
    'On Hand',
  ];
  const csvRows = items.map((item, idx) => {
    const mPct = item.salesRevenue > 0 ? (item.grossProfit / item.salesRevenue) * 100 : 0;
    const invoices = txCounts[normalizeSkuKey(item.sku)] ?? 0;
    return [
      idx + 1,
      item.sku,
      item.name,
      item.category || 'Uncategorized',
      item.liquorType || 'Unassigned',
      item.salesUnits,
      invoices,
      item.salesRevenue.toFixed(2),
      item.salesCogs.toFixed(2),
      item.grossProfit.toFixed(2),
      mPct.toFixed(1),
      item.onHand,
    ];
  });
  const slug = groupMode === 'liquorType' ? 'liquor_type' : 'category';
  exportCsv(
    headers,
    csvRows,
    `sales_for_microbiz_${slug}_${sanitizeFileSlug(groupLabel)}_items_${sanitizeFileSlug(periodLabel)}.csv`
  );
}

export function exportSalesGroupItemsPdf(
  groupLabel: string,
  groupMode: 'liquorType' | 'category',
  items: EnrichedSkuItem[],
  txCounts: Record<string, number>,
  periodLabel: string
): void {
  const modeTitle = groupMode === 'liquorType' ? 'Liquor Type' : 'Category';
  const totalUnits = items.reduce((sum, i) => sum + i.salesUnits, 0);
  const totalRev = items.reduce((sum, i) => sum + i.salesRevenue, 0);
  const totalProfit = items.reduce((sum, i) => sum + i.grossProfit, 0);
  const marginPct = totalRev > 0 ? (totalProfit / totalRev) * 100 : 0;

  const pdf = initPdfDocument(
    `${modeTitle} Item Sales: ${groupLabel}`,
    `Period: ${periodLabel} · ${items.length.toLocaleString()} items`,
    [
      { label: 'Items Listed', value: items.length.toLocaleString() },
      { label: 'Units Sold', value: formatNumber(totalUnits, 1) },
      { label: 'Sales Revenue', value: formatCurrency(totalRev) },
      { label: 'Gross Profit', value: `${formatCurrency(totalProfit)} (${marginPct.toFixed(1)}%)` },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [['#', 'SKU', 'Product Name', 'Units Sold', 'Invoices', 'Revenue', 'Gross Profit', 'Margin', 'On Hand']],
    body: items.slice(0, 250).map((item, idx) => {
      const mPct = item.salesRevenue > 0 ? (item.grossProfit / item.salesRevenue) * 100 : 0;
      const invoices = txCounts[normalizeSkuKey(item.sku)] ?? 0;
      return [
        String(idx + 1),
        item.sku,
        item.name.slice(0, 38),
        formatNumber(item.salesUnits, 1),
        invoices.toLocaleString(),
        formatCurrency(item.salesRevenue),
        formatCurrency(item.grossProfit),
        `${mPct.toFixed(1)}%`,
        formatNumber(item.onHand, 1),
      ];
    }),
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  const slug = groupMode === 'liquorType' ? 'liquor_type' : 'category';
  pdf.save(
    `sales_for_microbiz_${slug}_${sanitizeFileSlug(groupLabel)}_items_${sanitizeFileSlug(periodLabel)}.pdf`
  );
}

export function exportVendorSalesCsv(
  rows: VendorSalesBreakdownRow[],
  periodLabel: string
): void {
  const headers = [
    'Vendor ID',
    'Vendor Name',
    'Classification',
    'Active SKUs',
    'Units Sold',
    'Sales Revenue',
    'COGS',
    'Gross Profit',
    'Margin %',
    'Revenue Share %',
  ];
  const csvRows = rows.map((r) => [
    r.vendorId,
    r.vendorName,
    VENDOR_TYPE_META[r.vendorType].shortLabel,
    r.skuCount,
    r.unitsSold,
    r.revenue.toFixed(2),
    r.cogs.toFixed(2),
    r.grossProfit.toFixed(2),
    r.marginPct.toFixed(1),
    r.revenueSharePct.toFixed(1),
  ]);
  exportCsv(headers, csvRows, `sales_for_microbiz_sales_by_vendor_${sanitizeFileSlug(periodLabel)}.csv`);
}

export function exportVendorSalesPdf(
  rows: VendorSalesBreakdownRow[],
  periodLabel: string,
  filterLabel: string
): void {
  const totalRevenue = rows.reduce((sum, r) => sum + r.revenue, 0);
  const totalProfit = rows.reduce((sum, r) => sum + r.grossProfit, 0);
  const marginPct = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;
  const topVendor = rows[0]?.vendorName ?? '—';

  const pdf = initPdfDocument(
    'Sales by Vendor Report',
    `Period: ${periodLabel} · Scope: ${filterLabel} · ${rows.length} vendors`,
    [
      { label: 'Top Vendor', value: topVendor.slice(0, 22) },
      { label: 'Total Revenue', value: formatCurrency(totalRevenue) },
      { label: 'Gross Profit', value: `${formatCurrency(totalProfit)} (${marginPct.toFixed(1)}%)` },
      { label: 'Active Vendors', value: rows.length.toLocaleString() },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [['Vendor ID', 'Vendor Name', 'Type', 'SKUs', 'Units Sold', 'Revenue', 'COGS', 'Gross Profit', 'Margin %', 'Share %']],
    body: rows.slice(0, 200).map((r) => [
      r.vendorId,
      r.vendorName.slice(0, 28),
      VENDOR_TYPE_META[r.vendorType].shortLabel,
      r.skuCount.toLocaleString(),
      formatNumber(r.unitsSold, 1),
      formatCurrency(r.revenue),
      formatCurrency(r.cogs),
      formatCurrency(r.grossProfit),
      `${r.marginPct.toFixed(1)}%`,
      `${r.revenueSharePct.toFixed(1)}%`,
    ]),
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save(`sales_for_microbiz_sales_by_vendor_${sanitizeFileSlug(periodLabel)}.pdf`);
}

export function exportTimeComparisonCsv(
  dayRows: DayOfWeekSalesRow[],
  monthRows: MonthlySalesRow[],
  periodLabel: string
): void {
  const headers = [
    'Section',
    'Period',
    'Active Days',
    'Invoices',
    'Avg Basket',
    'Units Sold',
    'Total Revenue',
    'Avg Daily Revenue',
    'COGS',
    'Gross Profit',
    'Margin %',
    'MoM Delta %',
  ];
  const rows: (string | number)[][] = [
    ...dayRows.map((d) => [
      'Day of Week',
      d.dayLabel,
      d.activeDaysCount,
      d.invoiceCount,
      d.avgBasket.toFixed(2),
      d.unitsSold,
      d.totalRevenue.toFixed(2),
      d.avgDailyRevenue.toFixed(2),
      d.cogs.toFixed(2),
      d.grossProfit.toFixed(2),
      d.marginPct.toFixed(1),
      '',
    ]),
    ...monthRows.map((m) => [
      'Monthly',
      m.monthLabel,
      '',
      m.invoiceCount,
      m.avgBasket.toFixed(2),
      m.unitsSold,
      m.revenue.toFixed(2),
      '',
      m.cogs.toFixed(2),
      m.grossProfit.toFixed(2),
      m.marginPct.toFixed(1),
      m.momRevenueDeltaPct !== null ? `${m.momRevenueDeltaPct > 0 ? '+' : ''}${m.momRevenueDeltaPct.toFixed(1)}%` : '',
    ]),
  ];
  exportCsv(headers, rows, `sales_for_microbiz_day_monthly_comparison_${sanitizeFileSlug(periodLabel)}.csv`);
}

export function exportTimeComparisonPdf(
  dayRows: DayOfWeekSalesRow[],
  monthRows: MonthlySalesRow[],
  periodLabel: string
): void {
  const activeDays = dayRows.filter((d) => d.activeDaysCount > 0);
  const busiestDay = [...activeDays].sort((a, b) => b.avgDailyRevenue - a.avgDailyRevenue)[0];
  const bestMonth = [...monthRows].sort((a, b) => b.revenue - a.revenue)[0];
  const totalRevenue = monthRows.reduce((sum, m) => sum + m.revenue, 0);
  const totalInvoices = monthRows.reduce((sum, m) => sum + m.invoiceCount, 0);
  const avgBasket = totalInvoices > 0 ? totalRevenue / totalInvoices : 0;

  const pdf = initPdfDocument(
    'Day-of-Week & Monthly Comparison',
    `Period: ${periodLabel} · ${monthRows.length} month(s)`,
    [
      { label: 'Busiest Day (Avg)', value: busiestDay ? `${busiestDay.dayLabel} (${formatCurrency(busiestDay.avgDailyRevenue)})` : '—' },
      { label: 'Peak Month', value: bestMonth ? `${bestMonth.monthLabel} (${formatCurrency(bestMonth.revenue)})` : '—' },
      { label: 'Avg Invoice Basket', value: formatCurrency(avgBasket) },
      { label: 'Total Invoices', value: totalInvoices.toLocaleString() },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [['Day of Week', 'Active Days', 'Invoices', 'Avg Basket', 'Units Sold', 'Total Revenue', 'Avg / Day', 'Gross Profit', 'Margin %']],
    body: dayRows.map((d) => [
      d.dayLabel,
      d.activeDaysCount.toLocaleString(),
      d.invoiceCount.toLocaleString(),
      formatCurrency(d.avgBasket),
      formatNumber(d.unitsSold, 1),
      formatCurrency(d.totalRevenue),
      formatCurrency(d.avgDailyRevenue),
      formatCurrency(d.grossProfit),
      `${d.marginPct.toFixed(1)}%`,
    ]),
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  const lastY = (pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 310;

  if (monthRows.length > 0) {
    autoTable(pdf, {
      startY: lastY + 20,
      head: [['Month', 'Invoices', 'Avg Basket', 'Units Sold', 'Revenue', 'COGS', 'Gross Profit', 'Margin %', 'MoM Delta']],
      body: monthRows.map((m) => [
        m.monthLabel,
        m.invoiceCount.toLocaleString(),
        formatCurrency(m.avgBasket),
        formatNumber(m.unitsSold, 1),
        formatCurrency(m.revenue),
        formatCurrency(m.cogs),
        formatCurrency(m.grossProfit),
        `${m.marginPct.toFixed(1)}%`,
        m.momRevenueDeltaPct !== null
          ? `${m.momRevenueDeltaPct > 0 ? '+' : ''}${m.momRevenueDeltaPct.toFixed(1)}%`
          : '—',
      ]),
      styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right', fontStyle: 'bold' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
      },
      margin: { left: 36, right: 36 },
    });
  }

  pdf.save(`sales_for_microbiz_day_monthly_comparison_${sanitizeFileSlug(periodLabel)}.pdf`);
}

export function exportSlowMoversCsv(
  rows: SlowMoverRow[],
  thresholdLabel: string,
  periodLabel: string
): void {
  const headers = [
    'SKU',
    'Product Name',
    'Liquor Type',
    'Category',
    'Vendor ID',
    'Vendor Name',
    'On Hand',
    'Units Sold',
    'Unit Cost',
    'Tied-Up Cost Value',
    'Daytime Price',
    'Nighttime Price',
    'Retail Value On Hand',
    'Sales Revenue',
  ];
  const csvRows = rows.map((r) => [
    r.item.sku,
    r.item.name,
    r.liquorTypeLabel,
    r.item.category,
    r.vendorId,
    r.vendorName,
    r.item.onHand,
    r.salesUnits,
    r.item.unitCost.toFixed(2),
    r.tiedUpValue.toFixed(2),
    r.item.retailPrice.toFixed(2),
    (r.item.nightPrice || 0).toFixed(2),
    r.retailPotential.toFixed(2),
    r.salesRevenue.toFixed(2),
  ]);
  exportCsv(
    headers,
    csvRows,
    `sales_for_microbiz_slow_movers_${sanitizeFileSlug(thresholdLabel)}_${sanitizeFileSlug(periodLabel)}.csv`
  );
}

export function exportSlowMoversPdf(
  rows: SlowMoverRow[],
  thresholdLabel: string,
  periodLabel: string,
  totalStockValue: number
): void {
  const tiedUpTotal = rows.reduce((sum, r) => sum + r.tiedUpValue, 0);
  const idleUnits = rows.reduce((sum, r) => sum + r.item.onHand, 0);
  const idleSharePct = totalStockValue > 0 ? (tiedUpTotal / totalStockValue) * 100 : 0;

  const pdf = initPdfDocument(
    'Slow Movers & Zero-Sale Stock Report',
    `Criteria: On Hand > 0 & ${thresholdLabel} · Period: ${periodLabel}`,
    [
      { label: 'Slow / Zero-Sale SKUs', value: rows.length.toLocaleString() },
      { label: 'Tied-Up Capital (Cost)', value: formatCurrency(tiedUpTotal) },
      { label: '% of Stock Value', value: `${idleSharePct.toFixed(1)}%` },
      { label: 'Idle Units On Hand', value: formatNumber(idleUnits, 1) },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [['SKU', 'Product Name', 'Liquor Type', 'Vendor', 'On Hand', 'Sold', 'Unit Cost', 'Tied-Up Value', 'Retail Value']],
    body: rows.slice(0, 250).map((r) => [
      r.item.sku,
      r.item.name.slice(0, 32),
      r.liquorTypeLabel.slice(0, 16),
      (r.vendorName !== r.vendorId ? `${r.vendorName} (${r.vendorId})` : r.vendorId).slice(0, 22),
      formatNumber(r.item.onHand, 1),
      formatNumber(r.salesUnits, 1),
      formatCurrency(r.item.unitCost),
      formatCurrency(r.tiedUpValue),
      formatCurrency(r.retailPotential),
    ]),
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right', fontStyle: 'bold' },
      8: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save(
    `sales_for_microbiz_slow_movers_${sanitizeFileSlug(thresholdLabel)}_${sanitizeFileSlug(periodLabel)}.pdf`
  );
}

export function exportDayNightSalesCsv(
  summary: DayNightSalesSummary,
  rows: DayNightBreakdownRow[],
  groupBy: DayNightGroupBy,
  periodLabel: string
): void {
  const groupLabel =
    groupBy === 'category' ? 'Category' : groupBy === 'liquorType' ? 'Liquor Type' : 'Product Name';
  const headers =
    groupBy === 'sku'
      ? [
          'SKU',
          'Product Name',
          'Category',
          'Liquor Type',
          'Day Units',
          'Day Revenue',
          'Day %',
          'Night Units',
          'Night Revenue',
          'Night %',
          'Total Units',
          'Total Revenue',
          'Gross Profit',
          'Margin %',
        ]
      : [
          groupLabel,
          'Day Units',
          'Day Revenue',
          'Day %',
          'Night Units',
          'Night Revenue',
          'Night %',
          'Total Units',
          'Total Revenue',
          'Gross Profit',
          'Margin %',
        ];

  const csvRows = rows.map((r) =>
    groupBy === 'sku'
      ? [
          r.sku || '',
          r.label,
          r.category || '',
          r.liquorType || '',
          r.dayUnits,
          r.dayRevenue.toFixed(2),
          `${r.daySharePct.toFixed(1)}%`,
          r.nightUnits,
          r.nightRevenue.toFixed(2),
          `${r.nightSharePct.toFixed(1)}%`,
          r.totalUnits,
          r.totalRevenue.toFixed(2),
          r.grossProfit.toFixed(2),
          `${r.marginPct.toFixed(1)}%`,
        ]
      : [
          r.label,
          r.dayUnits,
          r.dayRevenue.toFixed(2),
          `${r.daySharePct.toFixed(1)}%`,
          r.nightUnits,
          r.nightRevenue.toFixed(2),
          `${r.nightSharePct.toFixed(1)}%`,
          r.totalUnits,
          r.totalRevenue.toFixed(2),
          r.grossProfit.toFixed(2),
          `${r.marginPct.toFixed(1)}%`,
        ]
  );

  // Append totals row
  const totalProfit = summary.day.grossProfit + summary.night.grossProfit;
  const totalMargin = summary.totalRevenue > 0 ? (totalProfit / summary.totalRevenue) * 100 : 0;
  csvRows.push(
    groupBy === 'sku'
      ? [
          'TOTAL',
          `${rows.length} SKUs`,
          '',
          '',
          summary.day.units,
          summary.day.revenue.toFixed(2),
          `${summary.day.revenueSharePct.toFixed(1)}%`,
          summary.night.units,
          summary.night.revenue.toFixed(2),
          `${summary.night.revenueSharePct.toFixed(1)}%`,
          summary.totalUnits,
          summary.totalRevenue.toFixed(2),
          totalProfit.toFixed(2),
          `${totalMargin.toFixed(1)}%`,
        ]
      : [
          'TOTAL',
          summary.day.units,
          summary.day.revenue.toFixed(2),
          `${summary.day.revenueSharePct.toFixed(1)}%`,
          summary.night.units,
          summary.night.revenue.toFixed(2),
          `${summary.night.revenueSharePct.toFixed(1)}%`,
          summary.totalUnits,
          summary.totalRevenue.toFixed(2),
          totalProfit.toFixed(2),
          `${totalMargin.toFixed(1)}%`,
        ]
  );

  exportCsv(
    headers,
    csvRows,
    `sales_for_microbiz_day_vs_night_${groupBy}_${sanitizeFileSlug(periodLabel)}.csv`
  );
}

export function exportDayNightSalesPdf(
  summary: DayNightSalesSummary,
  rows: DayNightBreakdownRow[],
  groupBy: DayNightGroupBy,
  periodLabel: string
): void {
  const groupLabel =
    groupBy === 'category' ? 'Category' : groupBy === 'liquorType' ? 'Liquor Type' : 'Product';

  const pdf = initPdfDocument(
    `Daytime vs Nighttime Sales Report (${groupLabel})`,
    `Daytime = Customer #6 · Nighttime = All Other Customers · Period: ${periodLabel}`,
    [
      {
        label: 'Daytime Sales (#6)',
        value: `${formatCurrency(summary.day.revenue)} (${summary.day.revenueSharePct.toFixed(1)}%)`,
      },
      {
        label: 'Nighttime Sales',
        value: `${formatCurrency(summary.night.revenue)} (${summary.night.revenueSharePct.toFixed(1)}%)`,
      },
      {
        label: 'Day / Night Invoices',
        value: `${summary.day.invoiceCount.toLocaleString()} / ${summary.night.invoiceCount.toLocaleString()}`,
      },
      {
        label: 'Total Revenue',
        value: formatCurrency(summary.totalRevenue),
      },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [
      groupBy === 'sku'
        ? ['SKU', 'Product', 'Day Qty', 'Day Rev', 'Day %', 'Night Qty', 'Night Rev', 'Night %', 'Total Rev']
        : [groupLabel, 'Day Qty', 'Day Rev', 'Day %', 'Night Qty', 'Night Rev', 'Night %', 'Total Rev', 'Margin %'],
    ],
    body: rows.slice(0, 200).map((r) =>
      groupBy === 'sku'
        ? [
            r.sku || '',
            r.label.slice(0, 28),
            formatNumber(r.dayUnits, 1),
            formatCurrency(r.dayRevenue),
            `${r.daySharePct.toFixed(0)}%`,
            formatNumber(r.nightUnits, 1),
            formatCurrency(r.nightRevenue),
            `${r.nightSharePct.toFixed(0)}%`,
            formatCurrency(r.totalRevenue),
          ]
        : [
            r.label.slice(0, 28),
            formatNumber(r.dayUnits, 1),
            formatCurrency(r.dayRevenue),
            `${r.daySharePct.toFixed(1)}%`,
            formatNumber(r.nightUnits, 1),
            formatCurrency(r.nightRevenue),
            `${r.nightSharePct.toFixed(1)}%`,
            formatCurrency(r.totalRevenue),
            `${r.marginPct.toFixed(1)}%`,
          ]
    ),
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles:
      groupBy === 'sku'
        ? {
            2: { halign: 'right' },
            3: { halign: 'right' },
            4: { halign: 'right' },
            5: { halign: 'right' },
            6: { halign: 'right' },
            7: { halign: 'right' },
            8: { halign: 'right', fontStyle: 'bold' },
          }
        : {
            1: { halign: 'right' },
            2: { halign: 'right' },
            3: { halign: 'right' },
            4: { halign: 'right' },
            5: { halign: 'right' },
            6: { halign: 'right' },
            7: { halign: 'right', fontStyle: 'bold' },
            8: { halign: 'right' },
          },
    margin: { left: 36, right: 36 },
  });

  pdf.save(
    `sales_for_microbiz_day_vs_night_${groupBy}_${sanitizeFileSlug(periodLabel)}.pdf`
  );
}

export function exportClerkSalesCsv(
  rows: ClerkSalesBreakdownRow[],
  periodLabel: string
): void {
  const headers = [
    'Clerk',
    'Invoices',
    'Line Items',
    'Unique SKUs',
    'Units Sold',
    'Sales Revenue',
    'COGS',
    'Gross Profit',
    'Margin %',
    'Avg Ticket',
    'Avg Units / Invoice',
    'Day Revenue',
    'Night Revenue',
    'Revenue Share %',
  ];
  const csvRows = rows.map((r) => [
    r.clerk,
    r.invoiceCount,
    r.lineCount,
    r.skuCount,
    r.unitsSold,
    r.revenue.toFixed(2),
    r.cogs.toFixed(2),
    r.grossProfit.toFixed(2),
    r.marginPct.toFixed(1),
    r.avgTicket.toFixed(2),
    r.avgUnitsPerInvoice.toFixed(2),
    r.dayRevenue.toFixed(2),
    r.nightRevenue.toFixed(2),
    r.revenueSharePct.toFixed(1),
  ]);
  exportCsv(
    headers,
    csvRows,
    `sales_for_microbiz_sales_by_clerk_${sanitizeFileSlug(periodLabel)}.csv`
  );
}

export function exportClerkSalesPdf(
  rows: ClerkSalesBreakdownRow[],
  periodLabel: string
): void {
  const totalRevenue = rows.reduce((sum, r) => sum + r.revenue, 0);
  const totalProfit = rows.reduce((sum, r) => sum + r.grossProfit, 0);
  const totalInvoices = rows.reduce((sum, r) => sum + r.invoiceCount, 0);
  const marginPct = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;
  const avgTicket = totalInvoices > 0 ? totalRevenue / totalInvoices : 0;
  const topClerk = [...rows].sort((a, b) => b.revenue - a.revenue)[0]?.clerk ?? '—';

  const pdf = initPdfDocument(
    'Sales by Clerk Report',
    `Period: ${periodLabel} · ${rows.length} clerk${rows.length === 1 ? '' : 's'} · ${totalInvoices.toLocaleString()} invoices`,
    [
      { label: 'Top Clerk', value: topClerk.slice(0, 22) },
      { label: 'Total Revenue', value: formatCurrency(totalRevenue) },
      { label: 'Gross Profit', value: `${formatCurrency(totalProfit)} (${marginPct.toFixed(1)}%)` },
      { label: 'Avg Ticket', value: formatCurrency(avgTicket) },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [
      [
        'Clerk',
        'Invoices',
        'SKUs',
        'Units',
        'Revenue',
        'COGS',
        'Gross Profit',
        'Margin %',
        'Avg Ticket',
        'Day Rev',
        'Night Rev',
        'Share %',
      ],
    ],
    body: rows.slice(0, 200).map((r) => [
      r.clerk.slice(0, 22),
      r.invoiceCount.toLocaleString(),
      r.skuCount.toLocaleString(),
      formatNumber(r.unitsSold, 1),
      formatCurrency(r.revenue),
      formatCurrency(r.cogs),
      formatCurrency(r.grossProfit),
      `${r.marginPct.toFixed(1)}%`,
      formatCurrency(r.avgTicket),
      formatCurrency(r.dayRevenue),
      formatCurrency(r.nightRevenue),
      `${r.revenueSharePct.toFixed(1)}%`,
    ]),
    styles: { fontSize: 7.4, cellPadding: 3.8, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right', fontStyle: 'bold' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
      10: { halign: 'right' },
      11: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save(`sales_for_microbiz_sales_by_clerk_${sanitizeFileSlug(periodLabel)}.pdf`);
}

export function exportClerkItemsCsv(
  clerkLabel: string,
  items: ClerkSkuItem[],
  periodLabel: string
): void {
  const headers = [
    'Clerk',
    'SKU',
    'Description',
    'Invoices',
    'Units Sold',
    'Sales Revenue',
    'COGS',
    'Gross Profit',
    'Margin %',
  ];
  const csvRows = items.map((item) => [
    clerkLabel,
    item.sku,
    item.name,
    item.invoiceCount,
    item.unitsSold,
    item.revenue.toFixed(2),
    item.cogs.toFixed(2),
    item.grossProfit.toFixed(2),
    item.marginPct.toFixed(1),
  ]);
  exportCsv(
    headers,
    csvRows,
    `sales_for_microbiz_clerk_${sanitizeFileSlug(clerkLabel)}_items_${sanitizeFileSlug(periodLabel)}.csv`
  );
}

export function exportClerkItemsPdf(
  clerkLabel: string,
  items: ClerkSkuItem[],
  periodLabel: string
): void {
  const totalRevenue = items.reduce((s, i) => s + i.revenue, 0);
  const totalProfit = items.reduce((s, i) => s + i.grossProfit, 0);
  const totalUnits = items.reduce((s, i) => s + i.unitsSold, 0);
  const marginPct = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;

  const pdf = initPdfDocument(
    `Clerk Sales Items: ${clerkLabel}`,
    `Period: ${periodLabel} · ${items.length.toLocaleString()} unique SKUs`,
    [
      { label: 'Sales Revenue', value: formatCurrency(totalRevenue) },
      { label: 'Gross Profit', value: `${formatCurrency(totalProfit)} (${marginPct.toFixed(1)}%)` },
      { label: 'Units Sold', value: formatNumber(totalUnits, 1) },
      { label: 'Unique SKUs', value: items.length.toLocaleString() },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [['SKU', 'Item Description', 'Invoices', 'Units Sold', 'Revenue', 'COGS', 'Gross Profit', 'Margin %']],
    body: items.slice(0, 200).map((item) => [
      item.sku,
      item.name.slice(0, 38),
      item.invoiceCount.toLocaleString(),
      formatNumber(item.unitsSold, 1),
      formatCurrency(item.revenue),
      formatCurrency(item.cogs),
      formatCurrency(item.grossProfit),
      `${item.marginPct.toFixed(1)}%`,
    ]),
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right', fontStyle: 'bold' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save(
    `sales_for_microbiz_clerk_${sanitizeFileSlug(clerkLabel)}_items_${sanitizeFileSlug(periodLabel)}.pdf`
  );
}

export function exportClerkInvoicesCsv(
  clerkLabel: string,
  sales: SalesRecord[],
  periodLabel: string
): void {
  const headers = [
    'Date',
    'Invoice #',
    'Customer #',
    'Shift',
    'SKU',
    'Description',
    'Qty Sold',
    'Unit Price',
    'Revenue',
    'COGS',
    'Gross Profit',
    'Clerk',
  ];
  const rows = sales.map((s) => {
    const isDay = s.saleShift === 'day' || Number(String(s.custNum ?? '').trim()) === 6;
    const soldPrice = s.unitPrice > 0 ? s.unitPrice : Number(s.nightPrice) || 0;
    return [
      s.date || 'N/A',
      s.invoiceNo,
      s.custNum || '',
      isDay ? 'Daytime' : 'Nighttime',
      s.sku,
      s.name,
      s.qty,
      soldPrice.toFixed(2),
      s.revenue.toFixed(2),
      s.cost.toFixed(2),
      (s.revenue - s.cost).toFixed(2),
      s.clerk || clerkLabel,
    ];
  });
  exportCsv(
    headers,
    rows,
    `sales_for_microbiz_clerk_${sanitizeFileSlug(clerkLabel)}_invoices_${sanitizeFileSlug(periodLabel)}.csv`
  );
}

export function exportClerkInvoicesPdf(
  clerkLabel: string,
  sales: SalesRecord[],
  periodLabel: string
): void {
  const totalRevenue = sales.reduce((sum, s) => sum + s.revenue, 0);
  const totalCogs = sales.reduce((sum, s) => sum + s.cost, 0);
  const grossProfit = totalRevenue - totalCogs;
  const marginPct = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
  const invoices = new Set(sales.map((s) => s.invoiceNo).filter(Boolean));

  const pdf = initPdfDocument(
    `Clerk Invoice Lines: ${clerkLabel}`,
    `Period: ${periodLabel} · ${sales.length.toLocaleString()} lines · ${invoices.size.toLocaleString()} invoices`,
    [
      { label: 'Sales Revenue', value: formatCurrency(totalRevenue) },
      { label: 'Estimated COGS', value: formatCurrency(totalCogs) },
      { label: 'Gross Profit', value: `${formatCurrency(grossProfit)} (${marginPct.toFixed(1)}%)` },
      { label: 'Invoices', value: invoices.size.toLocaleString() },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [['Date', 'Invoice #', 'Shift', 'SKU', 'Description', 'Qty', 'Price', 'Revenue']],
    body: sales.slice(0, 250).map((s) => {
      const isDay = s.saleShift === 'day' || Number(String(s.custNum ?? '').trim()) === 6;
      const soldPrice = s.unitPrice > 0 ? s.unitPrice : Number(s.nightPrice) || 0;
      return [
        s.date || '—',
        s.invoiceNo,
        isDay ? 'Day' : 'Night',
        s.sku,
        s.name.slice(0, 34),
        formatNumber(s.qty, 2),
        soldPrice > 0 ? formatCurrency(soldPrice) : '—',
        formatCurrency(s.revenue),
      ];
    }),
    styles: { fontSize: 7.8, cellPadding: 3.8, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save(
    `sales_for_microbiz_clerk_${sanitizeFileSlug(clerkLabel)}_invoices_${sanitizeFileSlug(periodLabel)}.pdf`
  );
}

export function exportPromotionsCsv(deals: EvaluatedDeal[], periodLabel: string): void {
  const headers = [
    'Origin',
    'Deal Name',
    'SKU',
    'Product Name',
    'Liquor Type',
    'Vendor',
    'PO #',
    'Start Date',
    'End Date',
    'Regular Cost',
    'Deal Cost',
    'Cost Drop %',
    'Avg Promo Price',
    'Regular Price',
    'Deal Qty Bought',
    'Buy-In Cost',
    'Units Sold',
    'Sell-Through %',
    'Remaining Deal Units',
    'Deal Revenue',
    'Deal Gross Profit',
    'Margin %',
    'Baseline Units/Day',
    'Deal Units/Day',
    'Velocity Lift %',
    'Baseline Profit/Day',
    'Deal Profit/Day',
    'Profit/Day Lift %',
    'Payback %',
    'Days to Payback',
    'Avg Deal Basket',
    'Basket Lift %',
    'Status',
    'Price Reset Alert',
  ];

  const rows = deals.map((d) => [
    d.origin === 'auto' ? 'Auto-Detected PO' : 'Manual Logged',
    d.name,
    d.sku,
    d.productName,
    d.liquorType || d.category || '',
    d.vendor,
    d.poNo,
    d.startDate,
    d.endDate,
    d.regularUnitCost.toFixed(2),
    d.dealUnitCost.toFixed(2),
    d.costDropPct.toFixed(1),
    d.avgPromoPrice.toFixed(2),
    d.regularPrice.toFixed(2),
    d.dealQty,
    d.buyInCost.toFixed(2),
    d.unitsSold,
    d.sellThroughPct.toFixed(1),
    d.remainingDealUnits,
    d.revenue.toFixed(2),
    d.grossProfit.toFixed(2),
    d.marginPct.toFixed(1),
    d.baselineUnitsPerDay.toFixed(2),
    d.promoUnitsPerDay.toFixed(2),
    d.velocityLiftPct !== null ? d.velocityLiftPct.toFixed(1) : '',
    d.baselineProfitPerDay.toFixed(2),
    d.promoProfitPerDay.toFixed(2),
    d.profitPerDayLiftPct !== null ? d.profitPerDayLiftPct.toFixed(1) : '',
    d.paybackPct.toFixed(1),
    d.daysToPayback !== null ? d.daysToPayback : '',
    d.avgDealBasket.toFixed(2),
    d.basketLiftPct !== null ? d.basketLiftPct.toFixed(1) : '',
    d.status,
    d.priceResetReason || '',
  ]);

  exportCsv(
    headers,
    rows,
    `sales_for_microbiz_promotions_deals_${sanitizeFileSlug(periodLabel)}.csv`
  );
}

export function exportPromotionsPdf(
  bundle: PromotionsReportBundle,
  periodLabel: string
): void {
  const { summary, deals, vendorScorecard } = bundle;
  const velLabel =
    summary.avgVelocityLiftPct !== null
      ? `${summary.avgVelocityLiftPct > 0 ? '+' : ''}${summary.avgVelocityLiftPct.toFixed(0)}%`
      : '—';

  const pdf = initPdfDocument(
    'Promotions & Vendor Deals Effectiveness Report',
    `Period: ${periodLabel} · ${summary.totalDeals} deals (${summary.autoDetectedCount} auto-detected, ${summary.manualCount} manual)`,
    [
      { label: 'Tracked Deals', value: `${summary.totalDeals} (${summary.soldThroughCount} sold through)` },
      { label: 'Total Deal Buy-In', value: `${formatCurrency(summary.totalBuyIn)} (${summary.overallPaybackPct.toFixed(0)}% paid back)` },
      { label: 'Deal Gross Profit', value: formatCurrency(summary.totalGrossProfit) },
      { label: 'Avg Velocity Lift / Alerts', value: `${velLabel} · ${summary.priceAlertCount} price alerts` },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [
      [
        'SKU',
        'Product / Vendor',
        'Start',
        'Cost Drop',
        'Sell-Through',
        'Vel Lift',
        'Profit/Day',
        'Deal Profit',
        'Payback',
        'Status',
      ],
    ],
    body: deals.slice(0, 180).map((d) => [
      d.sku,
      `${d.productName.slice(0, 26)} (${d.vendor.slice(0, 14)})`,
      d.startDate,
      `-${d.costDropPct.toFixed(0)}%`,
      d.dealQty > 0
        ? `${d.sellThroughPct.toFixed(0)}% (${formatNumber(d.unitsSold, 0)}/${formatNumber(d.dealQty, 0)})`
        : `${formatNumber(d.unitsSold, 1)} sold`,
      d.velocityLiftPct !== null
        ? `${d.velocityLiftPct > 0 ? '+' : ''}${d.velocityLiftPct.toFixed(0)}%`
        : '—',
      `${d.incrementalProfitPerDay >= 0 ? '+' : '-'}${formatCurrency(Math.abs(d.incrementalProfitPerDay))}/d`,
      formatCurrency(d.grossProfit),
      d.daysToPayback !== null ? `${d.daysToPayback}d` : `${d.paybackPct.toFixed(0)}%`,
      d.status === 'price_alert'
        ? 'Check Price'
        : d.status === 'sold_through'
          ? 'Sold Through'
          : d.status === 'slow'
            ? 'Slow'
            : 'Active',
    ]),
    styles: { fontSize: 7.5, cellPadding: 4, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right', fontStyle: 'bold' },
      8: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  if (vendorScorecard.length > 0) {
    const lastY = (pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 320;
    autoTable(pdf, {
      startY: lastY + 20,
      head: [['Vendor / Distributor', 'Deals', 'Avg Drop', 'Total Buy-In', 'Avg Sell-Through', 'Avg Vel Lift', 'Avg Payback', 'Deal Profit']],
      body: vendorScorecard.slice(0, 40).map((v) => [
        v.vendor.slice(0, 30),
        String(v.dealCount),
        `-${v.avgCostDropPct.toFixed(1)}%`,
        formatCurrency(v.totalBuyIn),
        `${v.avgSellThroughPct.toFixed(0)}%`,
        v.avgVelocityLiftPct !== null
          ? `${v.avgVelocityLiftPct > 0 ? '+' : ''}${v.avgVelocityLiftPct.toFixed(0)}%`
          : '—',
        v.avgDaysToPayback !== null ? `${v.avgDaysToPayback}d` : '—',
        formatCurrency(v.totalGrossProfit),
      ]),
      styles: { fontSize: 7.8, cellPadding: 4, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right', fontStyle: 'bold' },
      },
      margin: { left: 36, right: 36 },
    });
  }

  pdf.save(`sales_for_microbiz_promotions_deals_${sanitizeFileSlug(periodLabel)}.pdf`);
}

export function exportEodReportCsv(report: EodDetailReport): void {
  const slug = sanitizeFileSlug(report.session.eod?.date || report.session.endDate || 'eod');
  const headers = [
    'Section',
    'SKU / Tender',
    'Product / Label',
    'Category',
    'Liquor Type',
    'Day Qty',
    'Night Qty',
    'Total Qty',
    'Avg Price',
    'Revenue / Amount',
    'COGS',
    'Gross Profit',
    'Margin %',
  ];

  const rows: (string | number)[][] = [
    ...report.tenders.map((t) => [
      'Tender Total',
      t.key,
      t.label,
      '',
      '',
      '',
      '',
      '',
      '',
      t.amount.toFixed(2),
      '',
      '',
      `${t.sharePct.toFixed(1)}%`,
    ]),
    ...report.products.map((p) => [
      'Product Sold',
      p.sku,
      p.name,
      p.category,
      p.liquorType,
      p.dayUnits,
      p.nightUnits,
      p.totalUnits,
      p.avgUnitPrice.toFixed(2),
      p.revenue.toFixed(2),
      p.cogs.toFixed(2),
      p.grossProfit.toFixed(2),
      `${p.marginPct.toFixed(1)}%`,
    ]),
    [
      'Total',
      '',
      `Total (${report.products.length} products)`,
      '',
      '',
      report.dayShift.units,
      report.nightShift.units,
      report.matchedUnits,
      '',
      report.matchedRevenue.toFixed(2),
      report.matchedCogs.toFixed(2),
      report.matchedGrossProfit.toFixed(2),
      `${report.matchedMarginPct.toFixed(1)}%`,
    ],
  ];

  exportCsv(headers, rows, `sales_for_microbiz_eod_${slug}.csv`);
}

export function exportEodReportPdf(report: EodDetailReport): void {
  const { session } = report;
  const slug = sanitizeFileSlug(session.eod?.date || session.endDate || 'eod');
  const span =
    session.startDate && session.endDate && session.startDate !== session.endDate
      ? `${session.startDate} to ${session.endDate}`
      : session.eod?.date || session.startDate || 'End of Day';
  const invRange = session.firstInvoiceNo
    ? ` · Invoices #${session.firstInvoiceNo}${session.lastInvoiceNo ? `–#${session.lastInvoiceNo}` : ''}`
    : '';

  const pdf = initPdfDocument(
    session.isOpenShift ? 'Open Shift Sales Report' : 'End of Day Sales & Closeout Report',
    `Window: ${span}${invRange} · ${report.products.length} SKUs sold`,
    [
      { label: 'Net Sales', value: formatCurrency(report.eodSales) },
      { label: 'Gross Total (w/ Tax)', value: formatCurrency(report.eodTotal) },
      { label: 'Gross Profit', value: `${formatCurrency(report.eodGrossProfit)} (${report.eodMarginPct.toFixed(1)}%)` },
      { label: 'Units / Invoices', value: `${formatNumber(report.eodUnits, 1)} / ${report.eodInvoiceCount.toLocaleString()}` },
    ]
  );

  let cursorY = 130;

  if (report.tenders.length > 0) {
    autoTable(pdf, {
      startY: cursorY,
      head: [['Tender Type (eod.dbf)', 'Amount', '% of Tenders']],
      body: report.tenders.map((t) => [t.label, formatCurrency(t.amount), `${t.sharePct.toFixed(1)}%`]),
      styles: { fontSize: 8.2, cellPadding: 4, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        1: { halign: 'right', fontStyle: 'bold' },
        2: { halign: 'right' },
      },
      margin: { left: 36, right: 36 },
    });
    cursorY = ((pdf as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 220) + 18;
  }

  autoTable(pdf, {
    startY: cursorY,
    head: [['SKU', 'Product', 'Category', 'Day', 'Night', 'Total Qty', 'Revenue', 'COGS', 'Profit', 'Margin']],
    body: report.products.slice(0, 200).map((p) => [
      p.sku,
      p.name.slice(0, 30),
      p.category.slice(0, 16),
      p.dayUnits !== 0 ? formatNumber(p.dayUnits, 1) : '—',
      p.nightUnits !== 0 ? formatNumber(p.nightUnits, 1) : '—',
      formatNumber(p.totalUnits, 1),
      formatCurrency(p.revenue),
      formatCurrency(p.cogs),
      formatCurrency(p.grossProfit),
      `${p.marginPct.toFixed(1)}%`,
    ]),
    foot: [
      [
        'Total',
        `${report.products.length} products`,
        '',
        formatNumber(report.dayShift.units, 1),
        formatNumber(report.nightShift.units, 1),
        formatNumber(report.matchedUnits, 1),
        formatCurrency(report.matchedRevenue),
        formatCurrency(report.matchedCogs),
        formatCurrency(report.matchedGrossProfit),
        `${report.matchedMarginPct.toFixed(1)}%`,
      ],
    ],
    styles: { fontSize: 7.4, cellPadding: 3.6, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
      6: { halign: 'right', fontStyle: 'bold' },
      7: { halign: 'right' },
      8: { halign: 'right', fontStyle: 'bold' },
      9: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save(`sales_for_microbiz_eod_${slug}.pdf`);
}

function trendDirectionLabel(direction: TrendingSkuRow['direction']): string {
  switch (direction) {
    case 'up':
      return 'Trending Up';
    case 'down':
      return 'Trending Down';
    case 'flat':
      return 'Flat';
    default:
      return 'No Sales';
  }
}

export function exportTrendingReportCsv(
  rows: TrendingSkuRow[],
  summary: TrendingReportSummary,
  filterLabel: string
): void {
  const headers = [
    'Trend',
    'Change %',
    'SKU',
    'Item Name',
    'Category',
    'Liquor Type',
    'Vendor',
    `${summary.priorLabel} Units`,
    `${summary.recentLabel} Units`,
    'Unit Change',
    `${summary.priorLabel} Revenue`,
    `${summary.recentLabel} Revenue`,
    'Revenue Change',
    'On Hand',
  ];

  const csvRows = rows.map((r) => [
    trendDirectionLabel(r.direction),
    r.changePct !== null ? `${r.changePct > 0 ? '+' : ''}${r.changePct.toFixed(1)}%` : '',
    r.item.sku,
    r.item.name,
    r.item.category || 'Uncategorized',
    r.item.liquorType || 'Unassigned',
    r.item.vendor,
    r.priorUnits,
    r.recentUnits,
    r.deltaUnits,
    r.priorRevenue.toFixed(2),
    r.recentRevenue.toFixed(2),
    r.deltaRevenue.toFixed(2),
    r.item.onHand,
  ]);

  exportCsv(
    headers,
    csvRows,
    `sales_for_microbiz_trending_${sanitizeFileSlug(summary.periodDescription)}_${sanitizeFileSlug(filterLabel)}.csv`
  );
}

export function exportTrendingReportPdf(
  rows: TrendingSkuRow[],
  summary: TrendingReportSummary,
  filterLabel: string
): void {
  const subtitle = `${summary.periodDescription}${summary.anchorDate ? ` (ending ${summary.anchorDate})` : ''} · ${filterLabel} · ${rows.length.toLocaleString()} items`;

  const pdf = initPdfDocument('Sales Trending Report', subtitle, [
    { label: 'Trending Up', value: `${summary.upCount.toLocaleString()} SKUs` },
    { label: 'Trending Down', value: `${summary.downCount.toLocaleString()} SKUs` },
    { label: 'Flat / Steady', value: `${summary.flatCount.toLocaleString()} SKUs` },
    {
      label: 'Net Rev Change',
      value: `${summary.netDeltaRevenue >= 0 ? '+' : ''}${formatCurrency(summary.netDeltaRevenue)}`,
    },
  ]);

  autoTable(pdf, {
    startY: 130,
    head: [
      [
        'Trend',
        'Chg %',
        'SKU',
        'Item Name',
        'Category',
        summary.priorLabel,
        summary.recentLabel,
        'Unit Δ',
        'Rev Δ',
        'On Hand',
      ],
    ],
    body: rows.slice(0, 200).map((r) => [
      trendDirectionLabel(r.direction),
      r.changePct !== null ? `${r.changePct > 0 ? '+' : ''}${r.changePct.toFixed(1)}%` : '—',
      r.item.sku,
      r.item.name.slice(0, 30),
      (r.item.category || 'Uncategorized').slice(0, 16),
      formatNumber(r.priorUnits, 1),
      formatNumber(r.recentUnits, 1),
      `${r.deltaUnits > 0 ? '+' : ''}${formatNumber(r.deltaUnits, 1)}`,
      `${r.deltaRevenue >= 0 ? '+' : ''}${formatCurrency(r.deltaRevenue)}`,
      formatNumber(r.item.onHand, 1),
    ]),
    styles: { fontSize: 7.4, cellPadding: 3.6, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      1: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
      7: { halign: 'right', fontStyle: 'bold' },
      8: { halign: 'right', fontStyle: 'bold' },
      9: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save(
    `sales_for_microbiz_trending_${sanitizeFileSlug(summary.periodDescription)}_${sanitizeFileSlug(filterLabel)}.pdf`
  );
}

export function exportPriceStrategiesCsv(evaluated: EvaluatedPriceStrategy[]): void {
  const headers = [
    'Strategy Name',
    'Status',
    'Verdict',
    'Scope',
    'Shift',
    'Start Date',
    'End Date',
    'Baseline Days',
    'Active Days',
    'Before Avg Price',
    'After Avg Price',
    'Price Change %',
    'Before Units/Day',
    'After Units/Day',
    'Units/Day Change %',
    'Before Margin %',
    'After Margin %',
    'Margin Δ (pts)',
    'Before Profit/Day',
    'After Profit/Day',
    'Profit/Day Δ',
    '30-Day Profit Impact',
    'Notes',
  ];

  const rows = evaluated.map((ev) => [
    ev.strategy.name,
    ev.strategy.status,
    ev.verdict,
    ev.scopeDisplay,
    ev.strategy.shift === 'day' ? 'Daytime (#6)' : ev.strategy.shift === 'night' ? 'Nighttime' : 'All Shifts',
    ev.activeStartDate,
    ev.strategy.endDate ?? 'Ongoing',
    ev.baselineDaysUsed,
    ev.activeDaysElapsed,
    ev.beforeAvgPrice.toFixed(2),
    ev.afterAvgPrice.toFixed(2),
    ev.priceDeltaPct !== null ? `${ev.priceDeltaPct > 0 ? '+' : ''}${ev.priceDeltaPct.toFixed(1)}%` : '',
    ev.beforeUnitsPerDay.toFixed(2),
    ev.afterUnitsPerDay.toFixed(2),
    ev.unitsPerDayDeltaPct !== null
      ? `${ev.unitsPerDayDeltaPct > 0 ? '+' : ''}${ev.unitsPerDayDeltaPct.toFixed(1)}%`
      : '',
    ev.beforeMarginPct.toFixed(1),
    ev.afterMarginPct.toFixed(1),
    ev.marginDeltaPts.toFixed(1),
    ev.beforeProfitPerDay.toFixed(2),
    ev.afterProfitPerDay.toFixed(2),
    ev.profitPerDayDelta.toFixed(2),
    ev.projected30DayProfitImpact.toFixed(2),
    ev.strategy.notes ?? '',
  ]);

  exportCsv(headers, rows, 'sales_for_microbiz_price_strategies.csv');
}

export function exportPriceStrategiesPdf(evaluated: EvaluatedPriceStrategy[]): void {
  const winning = evaluated.filter((e) => e.verdict === 'winning').length;
  const underperforming = evaluated.filter((e) => e.verdict === 'underperforming').length;
  const net30d = evaluated.reduce((sum, e) => sum + e.projected30DayProfitImpact, 0);

  const pdf = initPdfDocument(
    'Price Strategies Report',
    `${evaluated.length} logged pricing ${evaluated.length === 1 ? 'strategy' : 'strategies'}`,
    [
      { label: 'Total Strategies', value: String(evaluated.length) },
      { label: 'Winning', value: String(winning) },
      { label: 'Underperforming', value: String(underperforming) },
      { label: 'Est. 30d Profit Impact', value: `${net30d >= 0 ? '+' : ''}${formatCurrency(net30d)}` },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [
      [
        'Strategy',
        'Scope',
        'Start',
        'Price Δ',
        'Units/d Δ',
        'Margin',
        'Profit/d Δ',
        '30d Impact',
        'Verdict',
      ],
    ],
    body: evaluated.map((ev) => [
      ev.strategy.name.slice(0, 26),
      ev.scopeDisplay.slice(0, 22),
      ev.activeStartDate,
      ev.priceDeltaPct !== null ? `${ev.priceDeltaPct > 0 ? '+' : ''}${ev.priceDeltaPct.toFixed(1)}%` : '—',
      ev.unitsPerDayDeltaPct !== null
        ? `${ev.unitsPerDayDeltaPct > 0 ? '+' : ''}${ev.unitsPerDayDeltaPct.toFixed(1)}%`
        : '—',
      `${ev.beforeMarginPct.toFixed(1)}%→${ev.afterMarginPct.toFixed(1)}%`,
      `${ev.profitPerDayDelta >= 0 ? '+' : ''}${formatCurrency(ev.profitPerDayDelta)}`,
      `${ev.projected30DayProfitImpact >= 0 ? '+' : ''}${formatCurrency(ev.projected30DayProfitImpact)}`,
      ev.verdict,
    ]),
    styles: { fontSize: 7.5, cellPadding: 3.8, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
      7: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save('sales_for_microbiz_price_strategies.pdf');
}

export function exportDetectedPriceChangesCsv(
  rows: DetectedPriceChangeRow[],
  summary: DetectedPriceChangesSummary
): void {
  const headers = [
    'SKU',
    'Item Name',
    'Category',
    'Liquor Type',
    'Vendor',
    `${summary.priorLabel} Avg Price`,
    `${summary.recentLabel} Avg Price`,
    'Price Change $',
    'Price Change %',
    'Prior Units/Day',
    'Recent Units/Day',
    'Units/Day Change %',
    'Prior Margin %',
    'Recent Margin %',
    'Margin Δ (pts)',
    'Profit/Day Δ',
    'Est. 30-Day Profit Impact',
  ];

  const csvRows = rows.map((r) => [
    r.sku,
    r.name,
    r.category,
    r.liquorType,
    r.vendor,
    r.priorAvgPrice.toFixed(2),
    r.recentAvgPrice.toFixed(2),
    r.priceDelta.toFixed(2),
    `${r.priceDeltaPct > 0 ? '+' : ''}${r.priceDeltaPct.toFixed(1)}%`,
    r.priorUnitsPerDay.toFixed(2),
    r.recentUnitsPerDay.toFixed(2),
    r.unitsDeltaPct !== null ? `${r.unitsDeltaPct > 0 ? '+' : ''}${r.unitsDeltaPct.toFixed(1)}%` : '',
    r.priorMarginPct.toFixed(1),
    r.recentMarginPct.toFixed(1),
    r.marginDeltaPts.toFixed(1),
    r.profitPerDayDelta.toFixed(2),
    r.projected30DayProfitImpact.toFixed(2),
  ]);

  exportCsv(
    headers,
    csvRows,
    `sales_for_microbiz_detected_price_changes_${summary.window}.csv`
  );
}

export function exportDetectedPriceChangesPdf(
  rows: DetectedPriceChangeRow[],
  summary: DetectedPriceChangesSummary
): void {
  const pdf = initPdfDocument(
    'Auto-Detected Price Changes Report',
    `${summary.priorLabel} vs ${summary.recentLabel}${summary.anchorDate ? ` (ending ${summary.anchorDate})` : ''} · ${rows.length} items`,
    [
      { label: 'Prices Raised', value: String(summary.priceUpCount) },
      { label: 'Prices Lowered', value: String(summary.priceDownCount) },
      { label: 'Profit Improved', value: String(summary.profitImprovedCount) },
      {
        label: 'Net 30d Profit Impact',
        value: `${summary.netMonthlyProfitImpact >= 0 ? '+' : ''}${formatCurrency(summary.netMonthlyProfitImpact)}`,
      },
    ]
  );

  autoTable(pdf, {
    startY: 130,
    head: [
      [
        'SKU',
        'Item Name',
        'Prior Price',
        'Recent Price',
        'Price Δ',
        'Units/d Δ',
        'Margin Δ',
        '30d Profit Δ',
      ],
    ],
    body: rows.slice(0, 200).map((r) => [
      r.sku,
      r.name.slice(0, 30),
      formatCurrency(r.priorAvgPrice),
      formatCurrency(r.recentAvgPrice),
      `${r.priceDeltaPct > 0 ? '+' : ''}${r.priceDeltaPct.toFixed(1)}%`,
      r.unitsDeltaPct !== null ? `${r.unitsDeltaPct > 0 ? '+' : ''}${r.unitsDeltaPct.toFixed(1)}%` : '—',
      `${r.marginDeltaPts > 0 ? '+' : ''}${r.marginDeltaPts.toFixed(1)} pts`,
      `${r.projected30DayProfitImpact >= 0 ? '+' : ''}${formatCurrency(r.projected30DayProfitImpact)}`,
    ]),
    styles: { fontSize: 7.6, cellPadding: 3.8, textColor: [15, 23, 42] },
    headStyles: { fillColor: [29, 78, 216], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' },
      4: { halign: 'right', fontStyle: 'bold' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 36, right: 36 },
  });

  pdf.save(`sales_for_microbiz_detected_price_changes_${summary.window}.pdf`);
}




