export type ActiveTab = 'stock' | 'ordering' | 'sales' | 'pricing' | 'abc' | 'transfers' | 'settings';
export type SettingsSubTab = 'local-sync' | 'liquor-types' | 'defaults' | 'archived' | 'updates';

export type SyncTrigger = 'drive_manual' | 'drive_auto' | 'local_upload';
export type SyncStatus = 'success' | 'partial' | 'error';

export type AbcTier = 'A' | 'B' | 'C';
export type SaleShift = 'day' | 'night';
export type StockHealth = 'in_stock' | 'low_stock' | 'out_of_stock' | 'negative';
export type SalesTrendDirection = 'up' | 'down' | 'flat' | 'none';
export type MovementDirection = 'received' | 'transfer_out';
export type VendorType = 'supplier' | 'department' | 'breakage' | 'theft';

export const VENDOR_TYPE_META: Record<
  VendorType,
  { label: string; shortLabel: string; description: string; isLoss: boolean }
> = {
  supplier: {
    label: 'Supplier',
    shortLabel: 'Supplier',
    description: 'Vendor where products are purchased',
    isLoss: false,
  },
  department: {
    label: 'Department (At Cost)',
    shortLabel: 'Department',
    description: 'Bar or restaurant receiving items at cost',
    isLoss: false,
  },
  breakage: {
    label: 'Breakage (Loss)',
    shortLabel: 'Breakage',
    description: 'Inventory loss due to breakage or spoilage',
    isLoss: true,
  },
  theft: {
    label: 'Theft (Loss)',
    shortLabel: 'Theft',
    description: 'Inventory loss due to theft or shrinkage',
    isLoss: true,
  },
};

export const LIQUOR_TYPES = [
  'Vodka',
  'Whiskey / Bourbon',
  'Scotch',
  'Rye Whiskey',
  'Irish Whiskey',
  'Tequila / Mezcal',
  'Rum',
  'Gin',
  'Brandy / Cognac',
  'Liqueur / Cordial',
  'Red Wine',
  'White Wine',
  'Rosé / Sparkling',
  'Beer / Cider',
  'RTD / Seltzer',
  'Non-Alcoholic / Mixer',
  'Other',
] as const;

export interface LinkedSkuRef {
  sku: string;
  name: string;
  onHand: number;
}

export interface ProductRecord {
  sku: string;
  name: string;
  liquorType: string;
  category: string;
  vendorId: string;
  vendor: string;
  onHand: number;
  unitCost: number;
  retailPrice: number; // Daytime Price
  nightPrice: number; // Nighttime Price (used for default calculations)
  reorderPoint: number;
  minStock?: number;
  shelfCapacity?: number;
  caseSize?: number;
  upc: string;
  alternateSkus?: string[];
  discontinued?: boolean;
  archived?: boolean;
}

export interface ProductOverride {
  name?: string;
  liquorType?: string;
  category?: string;
  vendorId?: string;
  vendor?: string;
  onHand?: number;
  unitCost?: number;
  retailPrice?: number;
  nightPrice?: number;
  reorderPoint?: number;
  minStock?: number;
  shelfCapacity?: number;
  caseSize?: number;
  upc?: string;
  alternateSkus?: string[];
  discontinued?: boolean;
}

export interface SalesRecord {
  invoiceNo: string;
  date: string; // YYYY-MM-DD
  time?: string; // HH:MM:SS (24-hour, optional from invoice.dbf)
  sku: string;
  name: string;
  qty: number;
  unitPrice: number; // Sold unit price from invoice.dbf
  nightPrice?: number; // Legacy optional field for backward compatibility with cached snapshots
  revenue: number;
  unitCost: number;
  cost: number;
  clerk: string;
  custNum?: string;
  saleShift?: SaleShift;
}

export type CostHistorySource = 'po_received' | 'dbf_sync' | 'manual_edit' | 'invoice';

export interface CostHistoryEntry {
  date: string; // YYYY-MM-DD
  unitCost: number;
  source: CostHistorySource;
  vendor?: string;
  ref?: string;
  qty?: number;
  sku?: string;
}

export interface DealPromotion {
  id: string;
  name: string;
  sku: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD (optional)
  dealQty: number; // units bought on deal (0 = open-ended promo)
  dealUnitCost: number;
  regularUnitCost: number;
  promoPrice?: number;
  vendor?: string;
  poNo?: string;
  notes?: string;
}

export interface MovementRecord {
  poNo: string;
  date: string; // YYYY-MM-DD
  sku: string;
  name: string;
  qty: number; // positive = received from vendor, negative = transferred to restaurant/bar
  unitCost: number;
  extCost: number;
  vendorId: string; // Vendor ID matched in po_hi.dbf
  source: string; // vendor or destination name
  note: string;
}

export interface EodRecord {
  id: string;
  rowIndex: number;
  date: string; // YYYY-MM-DD (EOD closeout date)
  firstInvoiceNo: string; // FIRSTINV — starting invoice # for this EOD closeout
  lastInvoiceNo?: string; // Optional explicit ending invoice # if present in DBF
  invoiceCount: number; // NO_INV — number of invoices in this EOD
  sales: number; // SALES — net sales
  tax1: number;
  tax2: number;
  tax3: number;
  tax4: number;
  totalTax: number;
  total: number; // TOTAL — gross total
  cogs: number; // COG — cost of goods sold
  units: number; // UNITS — units sold
  unitsReturned: number; // UNITS_RET — units returned
  returns: number; // RETURNS — $ returns
  cash: number;
  check: number;
  mcVisa: number;
  amex: number;
  discover: number;
  debit: number;
  charge: number;
  coupon: number;
  ebt: number;
  other: number;
  onAccount: number;
  toAccount: number;
  deposit: number;
  workers: string;
  notes: string;
  site: string;
  openTime?: string;
  closeTime?: string;
}

export interface ProductFieldMapping {
  sku: string;
  name: string;
  liquorType: string;
  category: string;
  vendorId: string;
  vendor: string;
  onHand: string;
  unitCost: string;
  retailPrice: string;
  nightPrice: string;
  reorderPoint: string;
  caseSize: string;
  upc: string;
}

export interface InvoiceFieldMapping {
  invoiceNo: string;
  date: string;
  time: string;
  sku: string;
  name: string;
  qty: string;
  unitPrice: string;
  revenue: string;
  unitCost: string;
  clerk: string;
  custNum: string;
}

export interface PoHiFieldMapping {
  poNo: string;
  date: string;
  sku: string;
  name: string;
  qty: string;
  unitCost: string;
  extCost: string;
  vendorId: string;
  source: string;
  note: string;
}

export interface EodFieldMapping {
  date: string;
  firstInvoiceNo: string;
  invoiceCount: string;
  sales: string;
  total: string;
  cogs: string;
  units: string;
  cash: string;
  mcVisa: string;
  debit: string;
  amex: string;
  discover: string;
  check: string;
  workers: string;
  notes: string;
}

export interface DbfIncrementalWatermark {
  headerLength: number;
  recordLength: number;
  rawRecordCount: number;
  firstRecordFingerprint: string;
  lastRecordFingerprint: string;
}

export interface DbfFileMeta {
  name: string;
  modifiedTime: string;
  size: number;
  rowCount: number;
  columns: string[];
  watermark?: DbfIncrementalWatermark;
}

export interface UserPreferences {
  ownerId: string;
  driveFolderId: string;
  driveFolderName: string;
  autoSyncMinutes: number;
  classAMaxPct: number;
  classBMaxPct: number;
  lowStockThreshold: number;
  productMapping: ProductFieldMapping;
  invoiceMapping: InvoiceFieldMapping;
  poHiMapping: PoHiFieldMapping;
  eodMapping: EodFieldMapping;
  vendorTypes: Record<string, VendorType>;
  vendorNames: Record<string, string>;
  productOverrides: Record<string, ProductOverride>;
  skuLinks: Record<string, string>; // OLD_SKU_UPPER -> PRIMARY_SKU_UPPER
  liquorTypes: string[];
  deletedSkus: string[]; // Uppercase SKU keys deleted by the user
  archivedSkus: string[]; // Uppercase SKU keys archived by the user (hidden from stock/ordering, kept in sales history)
  githubRepo: string; // Optional GitHub owner/repo for checking app releases (e.g. myuser/sales-for-microbiz)
  promotions: DealPromotion[]; // Manually logged / named vendor deals & sales promotions
  priceStrategies: PriceStrategy[]; // Logged pricing strategy experiments & price change tests
}

export type PriceStrategyType =
  | 'price_increase'
  | 'price_decrease'
  | 'price_ending'
  | 'shift_pricing'
  | 'bundle_promo'
  | 'margin_target'
  | 'other';

export type PriceStrategyScope = 'store' | 'category' | 'liquorType' | 'vendor' | 'sku';
export type PriceStrategyStatus = 'active' | 'completed' | 'reverted';

export interface PriceStrategy {
  id: string;
  name: string;
  strategyType: PriceStrategyType;
  scope: PriceStrategyScope;
  scopeValue: string; // Empty for 'store'; category name, liquorType, vendor key/name, or SKU
  scopeLabel?: string; // Friendly display label (e.g. product name or vendor display name)
  shift: 'all' | 'day' | 'night';
  startDate: string; // YYYY-MM-DD when the price change took effect
  endDate?: string; // Optional YYYY-MM-DD if the test ended
  baselineDays: number; // Days before startDate used for baseline comparison (e.g. 14, 30, 60, 90)
  status: PriceStrategyStatus;
  notes?: string;
  createdAt?: string;
}

export interface InventorySnapshotMeta {
  ownerId: string;
  syncTrigger: SyncTrigger;
  folderId: string;
  folderName: string;
  productFileMeta: DbfFileMeta;
  invoiceFileMeta: DbfFileMeta;
  poHiFileMeta: DbfFileMeta;
  eodFileMeta?: DbfFileMeta;
  productChunkCount: number;
  salesChunkCount: number;
  movementChunkCount: number;
  totalSkus: number;
  totalInventoryValue: number;
  totalSalesRevenue: number;
  totalReceivedUnits: number;
  totalTransferOutUnits: number;
  syncedAtIso: string;
}

export interface SyncLogEntry {
  id: string;
  ownerId: string;
  trigger: SyncTrigger;
  status: SyncStatus;
  folderName: string;
  productRows: number;
  invoiceRows: number;
  poHiRows: number;
  eodRows?: number;
  durationMs: number;
  message: string;
  createdAtIso: string;
}

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
}

export interface EnrichedSkuItem extends ProductRecord {
  alternateSkus: string[];
  linkedItems: LinkedSkuRef[];
  inventoryValue: number;
  marginPct: number;
  stockHealth: StockHealth;
  salesUnits: number;
  salesRevenue: number;
  salesCogs: number;
  grossProfit: number;
  receivedUnits: number;
  receivedCost: number;
  transferOutUnits: number; // positive count of units sent out (all negative movements)
  transferOutCost: number;
  deptTransferOutUnits: number; // positive count of units transferred out to 'department' destinations
  deptTransferOutCost: number;
  abcTier: AbcTier;
  revenueSharePct: number;
  cumulativeRevenuePct: number;
  turnoverRate: number; // annualized COGS / Inventory Value (or units ratio)
  daysOnHand: number | null;
  salesTrend: SalesTrendDirection;
  salesTrendPct: number | null;
  salesTrendRecentUnits: number;
  salesTrendPriorUnits: number;
  salesTrendWindowDays: number;
}

export interface ParsedDbfTable {
  fileName: string;
  columns: string[];
  rows: Record<string, string | number | boolean | null>[];
  deletedSkipped: number;
  versionByte: number;
}

export interface DateRangeFilter {
  preset: '24h' | '7d' | '30d' | '90d' | 'ytd' | 'all' | 'custom';
  startDate: string; // YYYY-MM-DD or ''
  endDate: string; // YYYY-MM-DD or ''
}

export const EMPTY_FILE_META: DbfFileMeta = {
  name: '',
  modifiedTime: '',
  size: 0,
  rowCount: 0,
  columns: [],
};

export const DBF_MAPPING_NONE = '__none__';

export const DEFAULT_PRODUCT_MAPPING: ProductFieldMapping = {
  sku: '',
  name: '',
  liquorType: '',
  category: '',
  vendorId: '',
  vendor: '',
  onHand: '',
  unitCost: '',
  retailPrice: '',
  nightPrice: '',
  reorderPoint: '',
  caseSize: '',
  upc: '',
};

export const DEFAULT_INVOICE_MAPPING: InvoiceFieldMapping = {
  invoiceNo: '',
  date: '',
  time: '',
  sku: '',
  name: '',
  qty: '',
  unitPrice: '',
  revenue: '',
  unitCost: '',
  clerk: '',
  custNum: '',
};

export const DEFAULT_POHI_MAPPING: PoHiFieldMapping = {
  poNo: '',
  date: '',
  sku: '',
  name: '',
  qty: '',
  unitCost: '',
  extCost: '',
  vendorId: '',
  source: '',
  note: '',
};

export const DEFAULT_EOD_MAPPING: EodFieldMapping = {
  date: '',
  firstInvoiceNo: '',
  invoiceCount: '',
  sales: '',
  total: '',
  cogs: '',
  units: '',
  cash: '',
  mcVisa: '',
  debit: '',
  amex: '',
  discover: '',
  check: '',
  workers: '',
  notes: '',
};
