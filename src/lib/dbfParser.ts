import {
  DBF_MAPPING_NONE,
  type DbfIncrementalWatermark,
  type EodFieldMapping,
  type EodRecord,
  type InvoiceFieldMapping,
  type MovementRecord,
  type ParsedDbfTable,
  type PoHiFieldMapping,
  type ProductFieldMapping,
  type ProductRecord,
  type SaleShift,
  type SalesRecord,
} from '../types/inventory';
import { formatItemName } from './analytics';

interface DbfFieldDescriptor {
  name: string;
  type: string;
  length: number;
  decimals: number;
  offset: number;
}

const textDecoder = new TextDecoder('windows-1252');

function decodeString(bytes: Uint8Array): string {
  // Trim trailing nulls and whitespace
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 0x20)) {
    end--;
  }
  let start = 0;
  while (start < end && bytes[start] === 0x20) {
    start++;
  }
  if (start >= end) return '';
  return textDecoder.decode(bytes.subarray(start, end)).replace(/\0/g, '').trim();
}

function julianDayToIsoDate(jdn: number): string {
  if (!Number.isFinite(jdn) || jdn < 1721426 || jdn > 5373484) return '';
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + d - 4800 + Math.floor(m / 10);
  if (year < 1970 || year > 2100) return '';
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDbfDateString(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{8}$/.test(trimmed)) {
    const y = trimmed.slice(0, 4);
    const m = trimmed.slice(4, 6);
    const d = trimmed.slice(6, 8);
    if (Number(y) >= 1970 && Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${y}-${m}-${d}`;
    }
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (slashMatch) {
    const m = slashMatch[1].padStart(2, '0');
    const d = slashMatch[2].padStart(2, '0');
    const y = slashMatch[3].length === 2 ? `20${slashMatch[3]}` : slashMatch[3];
    return `${y}-${m}-${d}`;
  }
  return '';
}

function parseDbfTimeString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Match HH:MM(:SS)? with optional AM/PM (standalone or trailing after a date)
  const match = trimmed.match(/(?:^|[\sT])(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|A|P)?$/i);
  if (!match) return '';

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] ? Number(match[3]) : 0;
  const meridiem = (match[4] ?? '').toUpperCase();

  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return '';
  }
  if (minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) return '';

  if (meridiem === 'PM' || meridiem === 'P') {
    if (hours < 1 || hours > 12) return '';
    if (hours !== 12) hours += 12;
  } else if (meridiem === 'AM' || meridiem === 'A') {
    if (hours < 1 || hours > 12) return '';
    if (hours === 12) hours = 0;
  } else if (hours < 0 || hours > 23) {
    return '';
  }

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export interface DbfHeaderInfo {
  versionByte: number;
  recordCount: number;
  headerLength: number;
  recordLength: number;
  fields: DbfFieldDescriptor[];
  columns: string[];
}

export interface ParsedDbfTableWithWatermark extends ParsedDbfTable {
  watermark?: DbfIncrementalWatermark;
  rawRecordsProcessed: number;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    for (let j = 0; j < sub.length; j++) {
      binary += String.fromCharCode(sub[j]);
    }
  }
  return btoa(binary);
}

export function parseDbfHeaderInfo(buffer: ArrayBuffer, fileName: string): DbfHeaderInfo {
  if (buffer.byteLength < 34) {
    throw new Error(`File "${fileName}" is too small to be a valid DBF database.`);
  }

  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const versionByte = view.getUint8(0);
  const recordCount = view.getUint32(4, true);
  const headerLength = view.getUint16(8, true);
  const recordLength = view.getUint16(10, true);

  if (headerLength < 33 || headerLength > buffer.byteLength || recordLength < 2) {
    throw new Error(
      `File "${fileName}" has an invalid DBF header (headerLength=${headerLength}, recordLength=${recordLength}).`
    );
  }

  const fields: DbfFieldDescriptor[] = [];
  let cursor = 32;
  let fieldOffset = 1; // Byte 0 of each record is deletion flag (0x20 active, 0x2A deleted)

  while (cursor + 32 <= headerLength && bytes[cursor] !== 0x0d) {
    const nameBytes = bytes.subarray(cursor, cursor + 11);
    let nullIdx = nameBytes.indexOf(0);
    if (nullIdx === -1) nullIdx = 11;
    const rawName = textDecoder.decode(nameBytes.subarray(0, nullIdx)).trim();
    const fieldType = String.fromCharCode(bytes[cursor + 11]).toUpperCase();
    const fieldLen = bytes[cursor + 16];
    const decimals = bytes[cursor + 17];

    if (rawName && fieldLen > 0) {
      fields.push({
        name: rawName,
        type: fieldType,
        length: fieldLen,
        decimals,
        offset: fieldOffset,
      });
    }

    fieldOffset += fieldLen;
    cursor += 32;
  }

  if (fields.length === 0) {
    throw new Error(`No columns were detected in "${fileName}".`);
  }

  return {
    versionByte,
    recordCount,
    headerLength,
    recordLength,
    fields,
    columns: fields.map((f) => f.name),
  };
}

function decodeDbfRecords(
  bytes: Uint8Array,
  view: DataView,
  fields: DbfFieldDescriptor[],
  recordLength: number,
  startOffset: number,
  recordCount: number
): {
  rows: Record<string, string | number | boolean | null>[];
  deletedSkipped: number;
  rawRecordsProcessed: number;
} {
  const rows: Record<string, string | number | boolean | null>[] = [];
  let deletedSkipped = 0;
  let rawRecordsProcessed = 0;

  for (let i = 0; i < recordCount; i++) {
    const recStart = startOffset + i * recordLength;
    if (recStart + recordLength > bytes.byteLength) break;
    const marker = bytes[recStart];

    // 0x1A is EOF marker
    if (marker === 0x1a) break;
    rawRecordsProcessed = i + 1;

    // 0x2A ('*') means record is marked deleted in xBase
    if (marker === 0x2a) {
      deletedSkipped++;
      continue;
    }

    const row: Record<string, string | number | boolean | null> = {};

    for (const field of fields) {
      const start = recStart + field.offset;
      const end = start + field.length;
      if (end > bytes.byteLength) {
        row[field.name] = null;
        continue;
      }

      const slice = bytes.subarray(start, end);

      switch (field.type) {
        case 'C': {
          row[field.name] = decodeString(slice);
          break;
        }
        case 'N':
        case 'F': {
          const str = decodeString(slice).replace(/,/g, '');
          if (!str) {
            row[field.name] = 0;
          } else {
            const num = Number(str);
            row[field.name] = Number.isFinite(num) ? num : 0;
          }
          break;
        }
        case 'I': {
          row[field.name] = field.length >= 4 ? view.getInt32(start, true) : 0;
          break;
        }
        case 'B': {
          const dbl = field.length >= 8 ? view.getFloat64(start, true) : 0;
          row[field.name] = Number.isFinite(dbl) ? dbl : 0;
          break;
        }
        case 'Y': {
          if (field.length >= 8) {
            const low = view.getUint32(start, true);
            const high = view.getInt32(start + 4, true);
            const value = (high * 4294967296 + low) / 10000;
            row[field.name] = Number.isFinite(value) ? value : 0;
          } else {
            row[field.name] = 0;
          }
          break;
        }
        case 'D': {
          row[field.name] = parseDbfDateString(decodeString(slice));
          break;
        }
        case 'T': {
          if (field.length >= 8) {
            const jdn = view.getInt32(start, true);
            const ms = view.getInt32(start + 4, true);
            const isoDate = julianDayToIsoDate(jdn);
            if (isoDate && ms >= 0 && ms < 86400000) {
              const totalSec = Math.floor(ms / 1000);
              const hh = String(Math.floor(totalSec / 3600)).padStart(2, '0');
              const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
              const ss = String(totalSec % 60).padStart(2, '0');
              row[field.name] = `${isoDate}T${hh}:${mm}:${ss}`;
            } else {
              row[field.name] = isoDate;
            }
          } else {
            row[field.name] = '';
          }
          break;
        }
        case 'L': {
          const ch = String.fromCharCode(bytes[start]).toUpperCase();
          row[field.name] = ch === 'T' || ch === 'Y' || ch === '1';
          break;
        }
        default: {
          row[field.name] = decodeString(slice);
          break;
        }
      }
    }

    rows.push(row);
  }

  return { rows, deletedSkipped, rawRecordsProcessed };
}

/**
 * Parses binary xBase / dBase III-V / Visual FoxPro (.dbf) ArrayBuffer into columns & rows,
 * plus an incremental watermark for safe tail-only future syncs.
 */
export function parseDbfBuffer(buffer: ArrayBuffer, fileName: string): ParsedDbfTableWithWatermark {
  const header = parseDbfHeaderInfo(buffer, fileName);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const maxRecordsAvailable = Math.floor((buffer.byteLength - header.headerLength) / header.recordLength);
  const safeRecordCount = Math.min(header.recordCount, maxRecordsAvailable);

  const { rows, deletedSkipped, rawRecordsProcessed } = decodeDbfRecords(
    bytes,
    view,
    header.fields,
    header.recordLength,
    header.headerLength,
    safeRecordCount
  );

  let watermark: DbfIncrementalWatermark | undefined;
  if (rawRecordsProcessed >= 1) {
    const firstSlice = bytes.subarray(
      header.headerLength,
      header.headerLength + header.recordLength
    );
    const lastOffset = header.headerLength + (rawRecordsProcessed - 1) * header.recordLength;
    const lastSlice = bytes.subarray(lastOffset, lastOffset + header.recordLength);
    watermark = {
      headerLength: header.headerLength,
      recordLength: header.recordLength,
      rawRecordCount: rawRecordsProcessed,
      firstRecordFingerprint: uint8ArrayToBase64(firstSlice),
      lastRecordFingerprint: uint8ArrayToBase64(lastSlice),
    };
  }

  return {
    fileName,
    columns: header.columns,
    rows,
    deletedSkipped,
    versionByte: header.versionByte,
    watermark,
    rawRecordsProcessed,
  };
}

/**
 * Parses ONLY the newly appended tail bytes of a DBF file using its header + tail slice.
 */
export function parseDbfTailBuffer(params: {
  headerBuffer: ArrayBuffer;
  tailBuffer: ArrayBuffer;
  fileName: string;
  startRecordIndex: number;
  firstRecordFingerprint: string;
  prevLastRecordFingerprint?: string;
}): ParsedDbfTableWithWatermark {
  const {
    headerBuffer,
    tailBuffer,
    fileName,
    startRecordIndex,
    firstRecordFingerprint,
    prevLastRecordFingerprint,
  } = params;

  const header = parseDbfHeaderInfo(headerBuffer, fileName);
  const tailView = new DataView(tailBuffer);
  const tailBytes = new Uint8Array(tailBuffer);

  const tailCapacity = Math.floor(tailBuffer.byteLength / header.recordLength);
  const expectedNew = Math.max(0, header.recordCount - startRecordIndex);
  const countToParse = Math.min(tailCapacity, expectedNew);

  const { rows, deletedSkipped, rawRecordsProcessed } = decodeDbfRecords(
    tailBytes,
    tailView,
    header.fields,
    header.recordLength,
    0,
    countToParse
  );

  const totalRawRecordCount = startRecordIndex + rawRecordsProcessed;
  let lastRecordFingerprint = prevLastRecordFingerprint ?? '';
  if (rawRecordsProcessed >= 1) {
    const lastOffset = (rawRecordsProcessed - 1) * header.recordLength;
    lastRecordFingerprint = uint8ArrayToBase64(
      tailBytes.subarray(lastOffset, lastOffset + header.recordLength)
    );
  }

  const watermark: DbfIncrementalWatermark | undefined =
    totalRawRecordCount >= 1 && firstRecordFingerprint && lastRecordFingerprint
      ? {
          headerLength: header.headerLength,
          recordLength: header.recordLength,
          rawRecordCount: totalRawRecordCount,
          firstRecordFingerprint,
          lastRecordFingerprint,
        }
      : undefined;

  return {
    fileName,
    columns: header.columns,
    rows,
    deletedSkipped,
    versionByte: header.versionByte,
    watermark,
    rawRecordsProcessed,
  };
}

/**
 * Checks whether a full in-memory DBF buffer is a pure append on top of `prevWatermark`.
 * If so, slices ONLY the header + newly appended tail without parsing historical rows.
 */
export function tryExtractIncrementalTailFromBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  prevWatermark: DbfIncrementalWatermark | undefined
):
  | { mode: 'unchanged' }
  | {
      mode: 'incremental';
      headerBuffer: ArrayBuffer;
      tailBuffer: ArrayBuffer;
      startRecordIndex: number;
      firstRecordFingerprint: string;
    }
  | { mode: 'full' } {
  if (!prevWatermark || prevWatermark.rawRecordCount < 1 || buffer.byteLength < 34) {
    return { mode: 'full' };
  }

  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const recordCount = view.getUint32(4, true);
  const headerLength = view.getUint16(8, true);
  const recordLength = view.getUint16(10, true);

  if (
    headerLength !== prevWatermark.headerLength ||
    recordLength !== prevWatermark.recordLength ||
    headerLength > buffer.byteLength
  ) {
    return { mode: 'full' };
  }

  const maxRecordsAvailable = Math.floor((buffer.byteLength - headerLength) / recordLength);
  const safeRecordCount = Math.min(recordCount, maxRecordsAvailable);
  if (safeRecordCount < prevWatermark.rawRecordCount) {
    return { mode: 'full' };
  }

  const firstSlice = bytes.subarray(headerLength, headerLength + recordLength);
  if (uint8ArrayToBase64(firstSlice) !== prevWatermark.firstRecordFingerprint) {
    return { mode: 'full' };
  }

  const prevLastOffset = headerLength + (prevWatermark.rawRecordCount - 1) * recordLength;
  const prevLastSlice = bytes.subarray(prevLastOffset, prevLastOffset + recordLength);
  if (uint8ArrayToBase64(prevLastSlice) !== prevWatermark.lastRecordFingerprint) {
    return { mode: 'full' };
  }

  if (safeRecordCount === prevWatermark.rawRecordCount) {
    return { mode: 'unchanged' };
  }

  // Verify header is still parseable
  try {
    parseDbfHeaderInfo(buffer.slice(0, headerLength), fileName);
  } catch {
    return { mode: 'full' };
  }

  const tailStart = headerLength + prevWatermark.rawRecordCount * recordLength;
  const tailEnd = headerLength + safeRecordCount * recordLength;
  return {
    mode: 'incremental',
    headerBuffer: buffer.slice(0, headerLength),
    tailBuffer: buffer.slice(tailStart, tailEnd),
    startRecordIndex: prevWatermark.rawRecordCount,
    firstRecordFingerprint: prevWatermark.firstRecordFingerprint,
  };
}

function findColumn(columns: string[], candidates: string[], existing?: string): string {
  if (existing === DBF_MAPPING_NONE) return DBF_MAPPING_NONE;
  if (existing && columns.includes(existing)) return existing;
  const upperMap = new Map<string, string>();
  for (const col of columns) {
    upperMap.set(col.toUpperCase(), col);
  }

  // Pass 1: exact uppercase match
  for (const cand of candidates) {
    const match = upperMap.get(cand.toUpperCase());
    if (match) return match;
  }

  // Pass 2: prefix / substring match
  for (const cand of candidates) {
    const upperCand = cand.toUpperCase();
    for (const [upperCol, original] of upperMap.entries()) {
      if (upperCol.includes(upperCand)) return original;
    }
  }

  return '';
}

export function autoMapProductFields(
  columns: string[],
  saved?: Partial<ProductFieldMapping>
): ProductFieldMapping {
  const retailPrice = findColumn(
    columns,
    ['PRICE', 'PRICE_A', 'PRICE1', 'PRICE_1', 'DAY_PRICE', 'RETAIL', 'SELL_PRICE', 'UNIT_PRICE', 'LIST_PRICE', 'MSRP'],
    saved?.retailPrice
  );
  const nightCandidates = columns.filter((col) => col !== retailPrice);
  const nightPrice =
    saved?.nightPrice === DBF_MAPPING_NONE
      ? DBF_MAPPING_NONE
      : saved?.nightPrice && columns.includes(saved.nightPrice)
        ? saved.nightPrice
        : findColumn(nightCandidates, [
            'NIGHT_PRICE',
            'NIGHTPRICE',
            'PRICE_N',
            'PRICE_B',
            'PRICE2',
            'PRICE_2',
            'LEVEL2',
            'PRICE_LVL2',
            'ALT_PRICE',
          ]);

  return {
    sku: findColumn(columns, ['SKU', 'ITEMNUM', 'ITEM_NO', 'PROD_ID', 'PRODUCT_ID', 'PARTNO', 'ITEM', 'CODE'], saved?.sku),
    name: findColumn(columns, ['DESC', 'DESCRIPT', 'DESCRIPTION', 'NAME', 'PROD_NAME', 'ITEMDESC', 'TITLE', 'PROD_DESC'], saved?.name),
    liquorType: findColumn(columns, ['LIQUOR', 'LIQ_TYPE', 'LIQUOR_TYPE', 'SPIRIT', 'SUBCAT', 'SUB_CAT', 'SUBTYPE', 'STYLE', 'VARIETAL'], saved?.liquorType),
    category: findColumn(columns, ['CATEGORY', 'DEPT', 'DEPARTMENT', 'CAT', 'CLASS', 'GROUP', 'TYPE', 'SECTION'], saved?.category),
    vendorId: findColumn(columns, ['VEND_ID', 'VENDOR_ID', 'VENDNO', 'VEND_NO', 'VEND_CODE', 'SUPP_ID', 'V_ID', 'VENDORID'], saved?.vendorId),
    vendor: findColumn(columns, ['VENDOR', 'VEND_NAME', 'SUPPLIER', 'VEND', 'BRAND', 'MFG'], saved?.vendor),
    onHand: findColumn(columns, ['ON_HAND', 'ONHAND', 'QTY_OH', 'QOH', 'STOCK', 'IN_STOCK', 'QTY', 'QUANTITY', 'COUNT', 'BALANCE'], saved?.onHand),
    unitCost: findColumn(columns, ['COST', 'AVG_COST', 'UNIT_COST', 'LAST_COST', 'STD_COST', 'BUY_COST', 'WCOST'], saved?.unitCost),
    retailPrice,
    nightPrice,
    reorderPoint: findColumn(columns, ['REORDER', 'REORD_LVL', 'MIN_QTY', 'MIN_STOCK', 'PAR', 'PAR_LEVEL', 'LOW_STOCK'], saved?.reorderPoint),
    caseSize: findColumn(
      columns,
      ['CASE_SIZE', 'CASESIZE', 'CASE_QTY', 'CASEQTY', 'CASE_PACK', 'CASEPACK', 'PACK_SIZE', 'PACKSIZE', 'PACK_QTY', 'UNITS_CASE', 'CS_QTY', 'CASE'],
      saved?.caseSize
    ),
    upc: findColumn(columns, ['UPC', 'BARCODE', 'EAN', 'GTIN', 'ALT_SKU', 'SCAN_CODE'], saved?.upc),
  };
}

export function autoMapInvoiceFields(
  columns: string[],
  saved?: Partial<InvoiceFieldMapping>
): InvoiceFieldMapping {
  return {
    invoiceNo: findColumn(columns, ['INVOICE', 'INV_NO', 'INVNUM', 'INV_NUM', 'TRANS_NO', 'RECEIPT', 'DOC_NO', 'ORDER_NO', 'ID'], saved?.invoiceNo),
    date: findColumn(columns, ['DATE', 'INV_DATE', 'SALE_DATE', 'TRANS_DATE', 'SOLD_DATE', 'POST_DATE', 'CREATED'], saved?.date),
    time: findColumn(columns, ['TIME', 'INV_TIME', 'SALE_TIME', 'TRANS_TIME', 'SOLD_TIME', 'POST_TIME', 'CLOCK', 'TIMESTAMP'], saved?.time),
    sku: findColumn(columns, ['SKU', 'ITEMNUM', 'ITEM_NO', 'PROD_ID', 'PARTNO', 'ITEM', 'CODE'], saved?.sku),
    name: findColumn(columns, ['DESC', 'DESCRIPT', 'DESCRIPTION', 'NAME', 'ITEMDESC', 'PROD_NAME'], saved?.name),
    qty: findColumn(columns, ['QTY', 'QTY_SOLD', 'QUANTITY', 'SOLD', 'UNITS', 'COUNT'], saved?.qty),
    unitPrice: findColumn(columns, ['PRICE', 'UNIT_PRICE', 'SELL_PRICE', 'SOLD_PRICE', 'PRICE_A', 'PRICE1', 'PRICE_1', 'RATE'], saved?.unitPrice),
    revenue: findColumn(columns, ['EXT_PRICE', 'TOTAL', 'LINE_TOTAL', 'AMOUNT', 'REVENUE', 'SUBTOTAL', 'EXTENDED', 'NET_SALES', 'SALES'], saved?.revenue),
    unitCost: findColumn(columns, ['COST', 'UNIT_COST', 'AVG_COST', 'EXT_COST', 'COGS'], saved?.unitCost),
    clerk: findColumn(columns, ['CLERK', 'CLERKP', 'CASHIER', 'SALESREP', 'USER', 'STATION', 'REGISTER'], saved?.clerk),
    custNum: findColumn(columns, ['CUST_NUM', 'CUSTNUM', 'CUST_NO', 'CUSTNO', 'CUST_ID', 'CUSTOMER', 'CUST'], saved?.custNum),
  };
}

export function resolveSaleShift(custNum: string | number | null | undefined): SaleShift {
  const trimmed = String(custNum ?? '').trim();
  if (!trimmed) return 'night';
  const num = Number(trimmed);
  if (Number.isFinite(num) && num === 6) return 'day';
  return trimmed === '6' ? 'day' : 'night';
}

export function autoMapPoHiFields(
  columns: string[],
  saved?: Partial<PoHiFieldMapping>
): PoHiFieldMapping {
  return {
    poNo: findColumn(columns, ['PO_NO', 'PONUM', 'PO_NUM', 'PO_NUMBER', 'PO', 'DOC_NO', 'REF_NO', 'TRANS_NO', 'BATCH'], saved?.poNo),
    date: findColumn(columns, ['DATE', 'REC_DATE', 'RECV_DATE', 'PO_DATE', 'TRANS_DATE', 'POST_DATE', 'SHIP_DATE'], saved?.date),
    sku: findColumn(columns, ['SKU', 'ITEMNUM', 'ITEM_NO', 'PROD_ID', 'PARTNO', 'ITEM', 'CODE'], saved?.sku),
    name: findColumn(columns, ['DESC', 'DESCRIPT', 'DESCRIPTION', 'NAME', 'ITEMDESC', 'PROD_NAME'], saved?.name),
    qty: findColumn(columns, ['QTY_REC', 'QTY_RECV', 'QTY', 'RECEIVED', 'QUANTITY', 'UNITS', 'QTY_ORD', 'DELTA'], saved?.qty),
    unitCost: findColumn(columns, ['COST', 'UNIT_COST', 'PO_COST', 'PRICE', 'BUY_COST', 'LAST_COST'], saved?.unitCost),
    extCost: findColumn(columns, ['EXT_COST', 'TOTAL', 'AMOUNT', 'EXTENDED', 'LINE_TOTAL'], saved?.extCost),
    vendorId: findColumn(columns, ['VEND_ID', 'VENDOR_ID', 'VENDNO', 'VEND_NO', 'VEND_CODE', 'SUPP_ID', 'V_ID', 'VENDORID', 'VENDOR', 'VEND'], saved?.vendorId),
    source: findColumn(columns, ['VEND_NAME', 'VENDOR_NAME', 'VENDOR', 'VEND', 'SUPPLIER', 'DEST', 'LOCATION', 'DEPT', 'OUTLET', 'ACCOUNT'], saved?.source),
    note: findColumn(columns, ['NOTE', 'NOTES', 'MEMO', 'COMMENT', 'REASON', 'TYPE', 'STATUS', 'REF'], saved?.note),
  };
}

export function autoMapEodFields(
  columns: string[],
  saved?: Partial<EodFieldMapping>
): EodFieldMapping {
  return {
    date: findColumn(columns, ['DATE', 'EOD_DATE', 'CLOSE_DATE', 'CLOS_DATE', 'TRANS_DATE'], saved?.date),
    firstInvoiceNo: findColumn(
      columns,
      ['FIRSTINV', 'FIRST_INV', 'STARTINV', 'START_INV', 'BEGIN_INV', 'INV_START'],
      saved?.firstInvoiceNo
    ),
    invoiceCount: findColumn(
      columns,
      ['NO_INV', 'NO_INVOIC', 'NO_INVOICE', 'NO_I', 'NUM_INV', 'INV_COUNT', 'INVOICES', 'NOINV'],
      saved?.invoiceCount
    ),
    sales: findColumn(columns, ['SALES', 'NET_SALES', 'SUBTOTAL', 'MERCH_SALE'], saved?.sales),
    total: findColumn(columns, ['TOTAL', 'GROSS', 'GRAND_TOT', 'TOTAL_SALE'], saved?.total),
    cogs: findColumn(columns, ['COG', 'COGS', 'COST', 'TOT_COST', 'COST_GOODS'], saved?.cogs),
    units: findColumn(columns, ['UNITS', 'QTY', 'QTY_SOLD', 'UNITS_SOLD', 'ITEMS'], saved?.units),
    cash: findColumn(columns, ['CASH', 'CASH_TOT', 'CASH_TEND'], saved?.cash),
    mcVisa: findColumn(columns, ['MC_VISA', 'MCVISA', 'VISA_MC', 'CREDIT', 'CARD'], saved?.mcVisa),
    debit: findColumn(columns, ['DEBIT_CARD', 'DEBIT_CAR', 'DEBIT', 'ATM', 'PIN_DEBIT'], saved?.debit),
    amex: findColumn(columns, ['AM_EXP', 'AMEX', 'AM_EX', 'AMERICAN'], saved?.amex),
    discover: findColumn(columns, ['DISCOVER', 'DISC', 'NOVUS'], saved?.discover),
    check: findColumn(columns, ['CHECK', 'CHECKS', 'CHK'], saved?.check),
    workers: findColumn(columns, ['WORKERS', 'WORKER', 'CLERKS', 'CLERK', 'CASHIER', 'USER'], saved?.workers),
    notes: findColumn(columns, ['NOTES', 'NOTE', 'MEMO', 'COMMENT'], saved?.notes),
  };
}

function asString(val: string | number | boolean | null | undefined, maxLen = 140): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}

function asNumber(val: string | number | boolean | null | undefined): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[$,\s]/g, '');
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function asDate(val: string | number | boolean | null | undefined): string {
  if (val === null || val === undefined) return '';
  return parseDbfDateString(String(val));
}

export function normalizeProducts(
  table: ParsedDbfTable,
  mapping: ProductFieldMapping
): ProductRecord[] {
  const bySku = new Map<string, ProductRecord>();

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const sku = asString(mapping.sku ? row[mapping.sku] : '', 64) || `ROW-${i + 1}`;
    const rawName = asString(mapping.name ? row[mapping.name] : '', 140);
    const name = rawName ? formatItemName(rawName) : sku;
    const liquorType =
      mapping.liquorType && mapping.liquorType !== DBF_MAPPING_NONE
        ? asString(row[mapping.liquorType], 60)
        : '';
    const category = asString(mapping.category ? row[mapping.category] : '', 80) || 'Uncategorized';
    const vendorId = asString(mapping.vendorId ? row[mapping.vendorId] : '', 48);
    const rawVendor = asString(mapping.vendor ? row[mapping.vendor] : '', 80);
    const vendor = rawVendor || vendorId || 'General';
    const onHand = asNumber(mapping.onHand ? row[mapping.onHand] : 0);
    const unitCost = Math.max(0, asNumber(mapping.unitCost ? row[mapping.unitCost] : 0));
    const retailPrice =
      mapping.retailPrice && mapping.retailPrice !== DBF_MAPPING_NONE
        ? Math.max(0, asNumber(row[mapping.retailPrice]))
        : 0;
    const nightPrice =
      mapping.nightPrice && mapping.nightPrice !== DBF_MAPPING_NONE
        ? Math.max(0, asNumber(row[mapping.nightPrice]))
        : 0;
    const reorderPoint = Math.max(0, asNumber(mapping.reorderPoint ? row[mapping.reorderPoint] : 0));
    const rawCaseSize =
      mapping.caseSize && mapping.caseSize !== DBF_MAPPING_NONE
        ? Math.round(asNumber(row[mapping.caseSize]))
        : 0;
    const caseSize = rawCaseSize >= 1 ? rawCaseSize : 1;
    const upc = asString(mapping.upc ? row[mapping.upc] : '', 48);

    const existing = bySku.get(sku);
    if (existing) {
      existing.onHand += onHand;
      if (unitCost > 0) existing.unitCost = unitCost;
      if (retailPrice > 0) existing.retailPrice = retailPrice;
      if (nightPrice > 0) existing.nightPrice = nightPrice;
      if (caseSize > 1 && (!existing.caseSize || existing.caseSize <= 1)) {
        existing.caseSize = caseSize;
      }
      if (!existing.liquorType && liquorType) existing.liquorType = liquorType;
    } else {
      bySku.set(sku, {
        sku,
        name,
        liquorType,
        category,
        vendorId: vendorId || (rawVendor ? rawVendor.toUpperCase().slice(0, 48) : ''),
        vendor,
        onHand: Number(onHand.toFixed(3)),
        unitCost: Number(unitCost.toFixed(4)),
        retailPrice: Number(retailPrice.toFixed(4)),
        nightPrice: Number(nightPrice.toFixed(4)),
        reorderPoint: Number(reorderPoint.toFixed(2)),
        caseSize,
        upc,
        alternateSkus: [],
      });
    }
  }

  return Array.from(bySku.values());
}

export function normalizeSales(
  table: ParsedDbfTable,
  mapping: InvoiceFieldMapping,
  productLookup: Map<string, ProductRecord>,
  startRowIndex = 0
): SalesRecord[] {
  const records: SalesRecord[] = [];

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const sku = asString(mapping.sku ? row[mapping.sku] : '', 64);
    const product = sku ? productLookup.get(sku.toUpperCase()) : undefined;
    const invoiceNo =
      asString(mapping.invoiceNo ? row[mapping.invoiceNo] : '', 48) ||
      `INV-${startRowIndex + i + 1}`;
    const rawDateVal = mapping.date ? row[mapping.date] : '';
    const date = asDate(rawDateVal);
    const rawTimeVal =
      mapping.time && mapping.time !== DBF_MAPPING_NONE ? row[mapping.time] : '';
    const time =
      (rawTimeVal !== null && rawTimeVal !== undefined ? parseDbfTimeString(String(rawTimeVal)) : '') ||
      (mapping.time !== DBF_MAPPING_NONE && rawDateVal !== null && rawDateVal !== undefined
        ? parseDbfTimeString(String(rawDateVal))
        : '');
    const rawSaleName = asString(mapping.name ? row[mapping.name] : '', 140);
    const name =
      (rawSaleName ? formatItemName(rawSaleName) : '') ||
      product?.name ||
      sku ||
      'Line Item';
    const rawQty = mapping.qty ? asNumber(row[mapping.qty]) : 1;
    const custNum =
      mapping.custNum && mapping.custNum !== DBF_MAPPING_NONE
        ? asString(row[mapping.custNum], 32)
        : '';
    const saleShift = resolveSaleShift(custNum);
    const rawUnitPrice =
      mapping.unitPrice && mapping.unitPrice !== DBF_MAPPING_NONE
        ? asNumber(row[mapping.unitPrice])
        : 0;
    const rawRevenue = mapping.revenue ? asNumber(row[mapping.revenue]) : 0;

    let qty = rawQty;
    let unitPrice = rawUnitPrice;
    let revenue = rawRevenue;

    if (revenue === 0 && unitPrice !== 0) {
      revenue = qty * unitPrice;
    } else if (unitPrice === 0 && revenue !== 0 && qty !== 0) {
      unitPrice = revenue / qty;
    } else if (qty === 0 && revenue !== 0 && unitPrice !== 0) {
      qty = revenue / unitPrice;
    }

    const rowUnitCost = mapping.unitCost ? asNumber(row[mapping.unitCost]) : 0;
    const unitCost = rowUnitCost > 0 ? rowUnitCost : product?.unitCost ?? 0;
    const cost = qty * unitCost;
    const clerk = asString(mapping.clerk ? row[mapping.clerk] : '', 48);

    // Skip completely empty rows
    if (!sku && revenue === 0 && qty === 0) continue;

    records.push({
      invoiceNo,
      date,
      ...(time ? { time } : {}),
      sku: sku || 'UNASSIGNED',
      name,
      qty: Number(qty.toFixed(3)),
      unitPrice: Number(unitPrice.toFixed(4)),
      revenue: Number(revenue.toFixed(2)),
      unitCost: Number(unitCost.toFixed(4)),
      cost: Number(cost.toFixed(2)),
      clerk,
      custNum,
      saleShift,
    });
  }

  return records;
}

export function normalizeMovements(
  table: ParsedDbfTable,
  mapping: PoHiFieldMapping,
  productLookup: Map<string, ProductRecord>,
  startRowIndex = 0
): MovementRecord[] {
  const records: MovementRecord[] = [];
  const vendorNameById = new Map<string, string>();
  for (const prod of productLookup.values()) {
    if (prod.vendorId && prod.vendor && prod.vendor !== prod.vendorId) {
      vendorNameById.set(prod.vendorId.toUpperCase(), prod.vendor);
    }
  }

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const sku = asString(mapping.sku ? row[mapping.sku] : '', 64);
    const product = sku ? productLookup.get(sku.toUpperCase()) : undefined;
    const poNo =
      asString(mapping.poNo ? row[mapping.poNo] : '', 48) ||
      `PO-${startRowIndex + i + 1}`;
    const date = asDate(mapping.date ? row[mapping.date] : '');
    const rawMoveName = asString(mapping.name ? row[mapping.name] : '', 140);
    const name =
      (rawMoveName ? formatItemName(rawMoveName) : '') ||
      product?.name ||
      sku ||
      'Inventory Item';
    const qty = mapping.qty ? asNumber(row[mapping.qty]) : 0;

    if (!sku && qty === 0) continue;

    const rowUnitCost = mapping.unitCost ? asNumber(row[mapping.unitCost]) : 0;
    const unitCost = rowUnitCost > 0 ? rowUnitCost : product?.unitCost ?? 0;
    const rawExtCost = mapping.extCost ? asNumber(row[mapping.extCost]) : 0;
    const extCost = rawExtCost !== 0 ? Math.abs(rawExtCost) : Math.abs(qty * unitCost);
    const rawVendorId = asString(mapping.vendorId ? row[mapping.vendorId] : '', 48);
    const rawSource = asString(mapping.source ? row[mapping.source] : '', 80);
    const vendorId = rawVendorId || rawSource || product?.vendorId || '';
    const resolvedName =
      (rawSource && rawSource !== rawVendorId ? rawSource : '') ||
      (vendorId ? vendorNameById.get(vendorId.toUpperCase()) : '') ||
      rawSource ||
      vendorId ||
      (qty < 0 ? 'Restaurant / Bar' : product?.vendor || 'Vendor');
    const note = asString(mapping.note ? row[mapping.note] : '', 140);

    records.push({
      poNo,
      date,
      sku: sku || 'UNASSIGNED',
      name,
      qty: Number(qty.toFixed(3)),
      unitCost: Number(unitCost.toFixed(4)),
      extCost: Number(extCost.toFixed(2)),
      vendorId,
      source: resolvedName,
      note,
    });
  }

  return records;
}

export function normalizeEodRecords(
  table: ParsedDbfTable,
  mapping: EodFieldMapping,
  startRowIndex = 0
): EodRecord[] {
  const cols = table.columns;
  const colTax1 = findColumn(cols, ['TAX', 'TAX1', 'TAX_1']);
  const colTax2 = findColumn(cols, ['TAX2', 'TAX_2']);
  const colTax3 = findColumn(cols, ['TAX3', 'TAX_3']);
  const colTax4 = findColumn(cols, ['TAX4', 'TAX_4']);
  const colReturns = findColumn(cols, ['RETURNS', 'RETURN', 'RET_AMT']);
  const colUnitsRet = findColumn(cols, ['UNITS_R', 'UNITS_RET', 'RET_UNITS', 'QTY_RET']);
  const colCharge = findColumn(cols, ['CHARGE', 'HOUSE_CHG', 'ACCT_CHG']);
  const colCoupon = findColumn(cols, ['COUPON', 'COUPONS', 'COUP']);
  const colEbt = findColumn(cols, ['EBT', 'FOODSTAMP']);
  const colOther = findColumn(cols, ['OTHER', 'OTHE', 'OTHER_PAY', 'MISC_PAY']);
  const colOnAccount = findColumn(cols, ['ON_ACCOUNT', 'ON_ACCOUN', 'ON_ACCT']);
  const colToAccount = findColumn(cols, ['TO_ACCOUNT', 'TO_ACCOUN', 'TO_ACCT']);
  const colDeposit = findColumn(cols, ['DEPOSIT', 'DEP_AMT']);
  const colSite = findColumn(cols, ['SITE', 'STORE', 'STATION', 'REG']);
  const colLastInv = findColumn(cols, ['LASTINV', 'LAST_INV', 'ENDINV', 'END_INV']);
  const colOpenTime = findColumn(cols, ['OPEN_TIME', 'OPENTIME', 'OPEN']);
  const colCloseTime = findColumn(cols, ['CLOSE_TIME', 'CLOSETIME', 'CLOS_TIME', 'CLOSE', 'CLOS']);

  const records: EodRecord[] = [];

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const rowIndex = startRowIndex + i;
    const date = asDate(mapping.date ? row[mapping.date] : '');
    const rawFirstInv = mapping.firstInvoiceNo ? row[mapping.firstInvoiceNo] : '';
    const firstInvNum = asNumber(rawFirstInv);
    const firstInvoiceNo =
      typeof rawFirstInv === 'number'
        ? firstInvNum > 0
          ? String(Math.round(firstInvNum))
          : ''
        : asString(rawFirstInv, 48).replace(/\.0+$/, '');
    const rawLastInv = colLastInv ? row[colLastInv] : '';
    const lastInvNum = asNumber(rawLastInv);
    const lastInvoiceNo =
      typeof rawLastInv === 'number'
        ? lastInvNum > 0
          ? String(Math.round(lastInvNum))
          : ''
        : asString(rawLastInv, 48).replace(/\.0+$/, '');

    const invoiceCount = Math.max(0, Math.round(mapping.invoiceCount ? asNumber(row[mapping.invoiceCount]) : 0));
    const sales = Number((mapping.sales ? asNumber(row[mapping.sales]) : 0).toFixed(2));
    const tax1 = Number((colTax1 ? asNumber(row[colTax1]) : 0).toFixed(2));
    const tax2 = Number((colTax2 ? asNumber(row[colTax2]) : 0).toFixed(2));
    const tax3 = Number((colTax3 ? asNumber(row[colTax3]) : 0).toFixed(2));
    const tax4 = Number((colTax4 ? asNumber(row[colTax4]) : 0).toFixed(2));
    const totalTax = Number((tax1 + tax2 + tax3 + tax4).toFixed(2));
    const rawTotal = Number((mapping.total ? asNumber(row[mapping.total]) : 0).toFixed(2));
    const total = rawTotal !== 0 ? rawTotal : Number((sales + totalTax).toFixed(2));
    const cogs = Number((mapping.cogs ? asNumber(row[mapping.cogs]) : 0).toFixed(2));
    const units = Number((mapping.units ? asNumber(row[mapping.units]) : 0).toFixed(3));
    const unitsReturned = Number((colUnitsRet ? asNumber(row[colUnitsRet]) : 0).toFixed(3));
    const returns = Number((colReturns ? asNumber(row[colReturns]) : 0).toFixed(2));

    const cash = Number((mapping.cash ? asNumber(row[mapping.cash]) : 0).toFixed(2));
    const check = Number((mapping.check ? asNumber(row[mapping.check]) : 0).toFixed(2));
    const mcVisa = Number((mapping.mcVisa ? asNumber(row[mapping.mcVisa]) : 0).toFixed(2));
    const amex = Number((mapping.amex ? asNumber(row[mapping.amex]) : 0).toFixed(2));
    const discover = Number((mapping.discover ? asNumber(row[mapping.discover]) : 0).toFixed(2));
    const debit = Number((mapping.debit ? asNumber(row[mapping.debit]) : 0).toFixed(2));
    const charge = Number((colCharge ? asNumber(row[colCharge]) : 0).toFixed(2));
    const coupon = Number((colCoupon ? asNumber(row[colCoupon]) : 0).toFixed(2));
    const ebt = Number((colEbt ? asNumber(row[colEbt]) : 0).toFixed(2));
    const other = Number((colOther ? asNumber(row[colOther]) : 0).toFixed(2));
    const onAccount = Number((colOnAccount ? asNumber(row[colOnAccount]) : 0).toFixed(2));
    const toAccount = Number((colToAccount ? asNumber(row[colToAccount]) : 0).toFixed(2));
    const deposit = Number((colDeposit ? asNumber(row[colDeposit]) : 0).toFixed(2));

    const workers = asString(mapping.workers ? row[mapping.workers] : '', 120);
    const notes = asString(mapping.notes ? row[mapping.notes] : '', 200);
    const site = asString(colSite ? row[colSite] : '', 24);
    const rawOpen = colOpenTime ? row[colOpenTime] : '';
    const rawClose = colCloseTime ? row[colCloseTime] : '';
    const openTime =
      rawOpen !== null && rawOpen !== undefined ? parseDbfTimeString(String(rawOpen)) : '';
    const closeTime =
      rawClose !== null && rawClose !== undefined ? parseDbfTimeString(String(rawClose)) : '';

    // Skip blank / empty padding rows that MicroBiz occasionally appends to eod.dbf
    if (
      !date &&
      !firstInvoiceNo &&
      invoiceCount === 0 &&
      sales === 0 &&
      total === 0 &&
      units === 0 &&
      cash === 0 &&
      mcVisa === 0
    ) {
      continue;
    }

    records.push({
      id: `eod_${rowIndex}_${date || 'nodate'}_${firstInvoiceNo || '0'}`,
      rowIndex,
      date,
      firstInvoiceNo,
      ...(lastInvoiceNo ? { lastInvoiceNo } : {}),
      invoiceCount,
      sales,
      tax1,
      tax2,
      tax3,
      tax4,
      totalTax,
      total,
      cogs,
      units,
      unitsReturned,
      returns,
      cash,
      check,
      mcVisa,
      amex,
      discover,
      debit,
      charge,
      coupon,
      ebt,
      other,
      onAccount,
      toAccount,
      deposit,
      workers,
      notes,
      site,
      ...(openTime ? { openTime } : {}),
      ...(closeTime ? { closeTime } : {}),
    });
  }

  return records;
}
