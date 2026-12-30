import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  ChevronRight,
  Download,
  FileText,
  FolderSync,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  buildVendorSummary,
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  normalizeVendorKey,
  resolveVendorName,
  resolveVendorType,
} from '../lib/analytics';
import { exportMovementsCsv, exportMovementsPdf } from '../lib/exporters';
import {
  VENDOR_TYPE_META,
  type MovementRecord,
  type ProductRecord,
  type VendorType,
} from '../types/inventory';

interface TransfersVendorsViewProps {
  products: ProductRecord[];
  movements: MovementRecord[];
  vendorTypes: Record<string, VendorType>;
  vendorNames: Record<string, string>;
  periodLabel: string;
  onChangeVendorType: (vendorIdOrKey: string, nextType: VendorType) => void;
  onChangeVendorName: (vendorIdOrKey: string, nextName: string) => void;
  onAddVendor: (vendorId: string, vendorName: string, vendorType: VendorType) => void;
  onSelectProductSku?: (sku: string) => void;
  onGoToSync: () => void;
  onNotify: (msg: string) => void;
}

const VENDOR_TYPE_COLORS: Record<VendorType, string> = {
  supplier: 'text-emerald-700',
  department: 'text-blue-700',
  breakage: 'text-amber-700',
  theft: 'text-red-700',
};

function InlineVendorNameInput({
  vendorId,
  value,
  onCommit,
}: {
  vendorId: string;
  value: string;
  onCommit: (nextName: string) => void;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed !== value.trim()) {
      onCommit(trimmed);
    }
  };

  return (
    <input
      type="text"
      aria-label={`Vendor name for ${vendorId}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      placeholder="Add vendor name..."
      className="w-full min-w-[180px] max-w-[260px] px-2.5 py-1 text-sm font-medium text-slate-900 bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-slate-200 focus:border-blue-600 rounded-md focus:outline-none transition-colors"
    />
  );
}

export function TransfersVendorsView({
  products,
  movements,
  vendorTypes,
  vendorNames,
  periodLabel,
  onChangeVendorType,
  onChangeVendorName,
  onAddVendor,
  onSelectProductSku,
  onGoToSync,
  onNotify,
}: TransfersVendorsViewProps) {
  const [sectionTab, setSectionTab] = useState<'vendors' | 'ledger'>('vendors');
  const [typeFilter, setTypeFilter] = useState<'all' | VendorType>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [vendorSortField, setVendorSortField] = useState<
    'vendorId' | 'vendorName' | 'skuCount' | 'receivedCost' | 'outgoingCost'
  >('vendorId');
  const [vendorSortAsc, setVendorSortAsc] = useState(true);
  const [ledgerSortField, setLedgerSortField] = useState<'date' | 'vendorId'>('date');
  const [ledgerSortAsc, setLedgerSortAsc] = useState(false);

  // Quick add/register a vendor ID + Name that appears in po_hi.dbf
  const [newVendorId, setNewVendorId] = useState('');
  const [newVendorName, setNewVendorName] = useState('');
  const [newVendorType, setNewVendorType] = useState<VendorType>('supplier');
  const [activeLossReport, setActiveLossReport] = useState<null | 'breakage' | 'theft'>(null);
  const [lossReportTab, setLossReportTab] = useState<'items' | 'ledger'>('items');

  const PAGE_SIZE = 75;

  useEffect(() => {
    if (!activeLossReport) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveLossReport(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLossReport]);

  const vendorSummaries = useMemo(() => {
    const base = buildVendorSummary(products, movements, vendorTypes, vendorNames);
    const seenKeys = new Set(base.map((v) => v.vendorKey));

    // Include manually registered vendor IDs from vendorTypes or vendorNames
    const allRegisteredKeys = new Set([
      ...Object.keys(vendorTypes),
      ...Object.keys(vendorNames),
    ]);

    for (const rawKey of allRegisteredKeys) {
      const normalized = normalizeVendorKey(rawKey);
      if (normalized && !seenKeys.has(normalized)) {
        const displayName = vendorNames[normalized] || normalized;
        base.push({
          vendorKey: normalized,
          vendorId: normalized,
          vendorName: displayName,
          vendorType: resolveVendorType(normalized, displayName, vendorTypes, false),
          skuCount: 0,
          receivedUnits: 0,
          receivedCost: 0,
          outgoingUnits: 0,
          outgoingCost: 0,
          transactionCount: 0,
        });
      }
    }
    return base;
  }, [products, movements, vendorTypes, vendorNames]);

  const vendorNegOnlyMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const v of vendorSummaries) {
      map.set(v.vendorKey, v.outgoingUnits > 0 && v.receivedUnits === 0);
    }
    return map;
  }, [vendorSummaries]);

  const getMovementVendorName = (m: MovementRecord): string =>
    resolveVendorName(m.vendorId ?? '', m.source, vendorNames);

  const getMovementVendorType = (m: MovementRecord): VendorType => {
    const key = normalizeVendorKey(m.vendorId || m.source);
    const negOnly = vendorNegOnlyMap.get(key) ?? m.qty < 0;
    const resolvedName = getMovementVendorName(m);
    return resolveVendorType(m.vendorId ?? '', resolvedName, vendorTypes, negOnly);
  };

  const kpis = useMemo(() => {
    let supplierUnits = 0;
    let supplierCost = 0;
    let deptUnits = 0;
    let deptCost = 0;
    let breakageUnits = 0;
    let breakageCost = 0;
    let theftUnits = 0;
    let theftCost = 0;

    for (const m of movements) {
      const vType = getMovementVendorType(m);
      const absQty = Math.abs(m.qty);
      if (vType === 'supplier') {
        supplierUnits += m.qty;
        supplierCost += m.qty >= 0 ? m.extCost : -m.extCost;
      } else if (vType === 'department') {
        deptUnits += absQty;
        deptCost += m.extCost;
      } else if (vType === 'breakage') {
        breakageUnits += absQty;
        breakageCost += m.extCost;
      } else if (vType === 'theft') {
        theftUnits += absQty;
        theftCost += m.extCost;
      }
    }

    return {
      supplierUnits,
      supplierCost,
      deptUnits,
      deptCost,
      breakageUnits,
      breakageCost,
      theftUnits,
      theftCost,
    };
  }, [movements, vendorTypes, vendorNames, vendorNegOnlyMap]);

  const lossReportData = useMemo(() => {
    if (!activeLossReport) return null;
    const matchedMovements = movements
      .filter((m) => getMovementVendorType(m) === activeLossReport)
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.extCost - a.extCost);

    const bySkuMap = new Map<
      string,
      {
        sku: string;
        name: string;
        units: number;
        cost: number;
        incidents: number;
        lastDate: string;
      }
    >();

    let totalUnits = 0;
    let totalCost = 0;

    for (const m of matchedMovements) {
      const qty = Math.abs(m.qty);
      const cost = Math.abs(m.extCost);
      totalUnits += qty;
      totalCost += cost;
      const key = (m.sku || m.name || 'UNKNOWN').toUpperCase();
      const cur = bySkuMap.get(key);
      if (cur) {
        cur.units += qty;
        cur.cost += cost;
        cur.incidents += 1;
        if (m.date && m.date > cur.lastDate) cur.lastDate = m.date;
      } else {
        bySkuMap.set(key, {
          sku: m.sku,
          name: m.name,
          units: qty,
          cost,
          incidents: 1,
          lastDate: m.date || '',
        });
      }
    }

    const byProduct = Array.from(bySkuMap.values()).sort(
      (a, b) => b.cost - a.cost || b.units - a.units
    );

    return {
      movements: matchedMovements,
      byProduct,
      totalUnits,
      totalCost,
    };
  }, [activeLossReport, movements, vendorTypes, vendorNames, vendorNegOnlyMap]);

  const handleVendorSort = (
    field: 'vendorId' | 'vendorName' | 'skuCount' | 'receivedCost' | 'outgoingCost'
  ) => {
    if (vendorSortField === field) {
      setVendorSortAsc((prev) => !prev);
    } else {
      setVendorSortField(field);
      setVendorSortAsc(field === 'vendorId' || field === 'vendorName');
    }
  };

  const handleLedgerSort = (field: 'date' | 'vendorId') => {
    if (ledgerSortField === field) {
      setLedgerSortAsc((prev) => !prev);
    } else {
      setLedgerSortField(field);
      setLedgerSortAsc(field === 'vendorId');
    }
    setPage(0);
  };

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = vendorSummaries.filter((v) => {
      if (typeFilter !== 'all' && v.vendorType !== typeFilter) return false;
      if (q && !`${v.vendorId} ${v.vendorName}`.toLowerCase().includes(q)) return false;
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (vendorSortField === 'vendorId') {
        cmp = String(a.vendorId ?? '').localeCompare(String(b.vendorId ?? ''), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      } else if (vendorSortField === 'vendorName') {
        cmp = String(a.vendorName ?? '').localeCompare(String(b.vendorName ?? ''), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      } else {
        cmp = a[vendorSortField] - b[vendorSortField];
      }
      if (cmp !== 0) {
        return vendorSortAsc ? cmp : -cmp;
      }
      const tie = String(a.vendorName ?? '').localeCompare(String(b.vendorName ?? ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      return vendorSortAsc ? tie : -tie;
    });

    return list;
  }, [vendorSummaries, typeFilter, search, vendorSortField, vendorSortAsc]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = movements.filter((m) => {
      const vType = getMovementVendorType(m);
      if (typeFilter !== 'all' && vType !== typeFilter) return false;
      if (q) {
        const vName = getMovementVendorName(m);
        const hay = `${m.poNo} ${m.sku} ${m.name} ${m.vendorId} ${vName} ${m.note} ${m.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (ledgerSortField === 'vendorId') {
        const aId = String(a.vendorId || a.source || '').trim();
        const bId = String(b.vendorId || b.source || '').trim();
        cmp = aId.localeCompare(bId, undefined, { numeric: true, sensitivity: 'base' });
      } else {
        cmp = String(a.date ?? '').localeCompare(String(b.date ?? ''));
      }
      if (cmp !== 0) {
        return ledgerSortAsc ? cmp : -cmp;
      }
      const tie =
        String(a.date ?? '').localeCompare(String(b.date ?? '')) ||
        String(a.poNo ?? '').localeCompare(String(b.poNo ?? ''), undefined, { numeric: true }) ||
        String(a.sku ?? '').localeCompare(String(b.sku ?? ''), undefined, { numeric: true });
      return ledgerSortAsc ? tie : -tie;
    });

    return list;
  }, [
    movements,
    typeFilter,
    search,
    vendorTypes,
    vendorNames,
    vendorNegOnlyMap,
    ledgerSortField,
    ledgerSortAsc,
  ]);

  const pageCount = Math.max(1, Math.ceil(filteredMovements.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);

  const handleAddVendorSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = newVendorId.trim();
    if (!cleanId) return;
    const cleanName = newVendorName.trim();
    onAddVendor(cleanId, cleanName, newVendorType);
    setNewVendorId('');
    setNewVendorName('');
  };

  if (movements.length === 0 && vendorSummaries.length === 0) {
    return (
      <div className="space-y-6 max-w-2xl mx-auto mt-8">
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <h2 className="text-xl font-bold text-slate-900 mb-2">
            No receiving or transfer records synced yet
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed mb-6">
            Sync your local Microbiz folder containing{' '}
            <span className="font-mono text-slate-800">po_hi.dbf</span> to match vendor IDs across
            incoming supplier deliveries (+), bar/restaurant department transfers at cost (-),
            breakage losses, and theft losses.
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

        <form
          onSubmit={handleAddVendorSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
        >
          <h3 className="text-sm font-semibold text-slate-900">
            Pre-register a Vendor ID &amp; Name for po_hi.dbf matching
          </h3>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={newVendorId}
              onChange={(e) => setNewVendorId(e.target.value)}
              placeholder="Vendor ID (e.g. BAR01)"
              className="w-40 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
            <input
              type="text"
              value={newVendorName}
              onChange={(e) => setNewVendorName(e.target.value)}
              placeholder="Vendor Name (e.g. Main Bar)"
              className="flex-1 min-w-[180px] px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
            <select
              aria-label="New vendor classification"
              value={newVendorType}
              onChange={(e) => setNewVendorType(e.target.value as VendorType)}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
            >
              <option value="supplier">Supplier</option>
              <option value="department">Department (At Cost)</option>
              <option value="breakage">Breakage (Loss)</option>
              <option value="theft">Theft (Loss)</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Vendor
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 4-column KPI breakdown: Supplier / Department / Breakage / Theft */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Supplier Receipts</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
            {formatCompactCurrency(kpis.supplierCost)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            +{formatNumber(kpis.supplierUnits, 1)} units received
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Department Transfers (At Cost)</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1.5">
            {formatCompactCurrency(kpis.deptCost)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatNumber(kpis.deptUnits, 1)} units to bar / restaurant
          </p>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setLossReportTab('items');
            setActiveLossReport('breakage');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setLossReportTab('items');
              setActiveLossReport('breakage');
            }
          }}
          className="bg-white border border-slate-200 hover:border-amber-300 hover:shadow-sm rounded-lg p-5 transition-all cursor-pointer group focus:outline-none focus:ring-2 focus:ring-amber-500/40"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 group-hover:text-amber-800 transition-colors">
              Breakage (Loss)
            </p>
            <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-amber-600 transition-colors shrink-0" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1.5">
            {formatCompactCurrency(kpis.breakageCost)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatNumber(kpis.breakageUnits, 1)} units recorded as breakage · View report
          </p>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setLossReportTab('items');
            setActiveLossReport('theft');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setLossReportTab('items');
              setActiveLossReport('theft');
            }
          }}
          className="bg-white border border-slate-200 hover:border-red-300 hover:shadow-sm rounded-lg p-5 transition-all cursor-pointer group focus:outline-none focus:ring-2 focus:ring-red-500/40"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 group-hover:text-red-800 transition-colors">
              Theft (Loss)
            </p>
            <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-red-600 transition-colors shrink-0" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1.5">
            {formatCompactCurrency(kpis.theftCost)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {formatNumber(kpis.theftUnits, 1)} units recorded as theft · View report
          </p>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSectionTab('vendors')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                sectionTab === 'vendors'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Vendor Classifications ({vendorSummaries.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setSectionTab('ledger');
                setPage(0);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                sectionTab === 'ledger'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              PO &amp; Outflow Ledger ({movements.length})
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['all', 'All'],
                ['supplier', 'Supplier'],
                ['department', 'Department'],
                ['breakage', 'Breakage'],
                ['theft', 'Theft'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTypeFilter(key);
                  setPage(0);
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  typeFilter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder={
                sectionTab === 'vendors' ? 'Search vendor ID or name...' : 'Search PO #, SKU, vendor...'
              }
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              const enriched = filteredMovements.map((m) => ({
                ...m,
                source: getMovementVendorName(m),
              }));
              exportMovementsCsv(enriched, (m) => VENDOR_TYPE_META[getMovementVendorType(m)].label);
              onNotify('Receiving & transfers CSV downloaded.');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              const enriched = filteredMovements.map((m) => ({
                ...m,
                source: getMovementVendorName(m),
              }));
              exportMovementsPdf(
                enriched,
                periodLabel,
                getMovementVendorType,
                (m) => VENDOR_TYPE_META[getMovementVendorType(m)].label
              );
              onNotify('Receiving & loss PDF report downloaded.');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Main Content Table */}
      {sectionTab === 'vendors' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Vendor Directory &amp; Accounting Classification
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Each vendor is matched by its Vendor ID in{' '}
                <span className="font-mono text-slate-700">po_hi.dbf</span>. Click any vendor name
                to rename it, or choose its classification.
              </p>
            </div>

            <form
              onSubmit={handleAddVendorSubmit}
              className="flex flex-wrap items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={newVendorId}
                onChange={(e) => setNewVendorId(e.target.value)}
                placeholder="Vendor ID..."
                className="w-28 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <input
                type="text"
                value={newVendorName}
                onChange={(e) => setNewVendorName(e.target.value)}
                placeholder="Vendor name..."
                className="w-40 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <select
                aria-label="New vendor classification"
                value={newVendorType}
                onChange={(e) => setNewVendorType(e.target.value as VendorType)}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800"
              >
                <option value="supplier">Supplier</option>
                <option value="department">Department (At Cost)</option>
                <option value="breakage">Breakage (Loss)</option>
                <option value="theft">Theft (Loss)</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Vendor
              </button>
            </form>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-white text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleVendorSort('vendorId')}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 ${
                        vendorSortField === 'vendorId' ? 'text-blue-700' : ''
                      }`}
                    >
                      Vendor ID
                      <ArrowDownUp className="w-3 h-3" />
                      {vendorSortField === 'vendorId' && (
                        <span className="font-mono text-[10px]">
                          {vendorSortAsc ? 'ASC' : 'DESC'}
                        </span>
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleVendorSort('vendorName')}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 ${
                        vendorSortField === 'vendorName' ? 'text-blue-700' : ''
                      }`}
                    >
                      Vendor Name
                      <ArrowDownUp className="w-3 h-3" />
                      {vendorSortField === 'vendorName' && (
                        <span className="font-mono text-[10px]">
                          {vendorSortAsc ? 'ASC' : 'DESC'}
                        </span>
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4">Classification</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleVendorSort('skuCount')}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 ml-auto ${
                        vendorSortField === 'skuCount' ? 'text-blue-700' : ''
                      }`}
                    >
                      SKUs
                      <ArrowDownUp className="w-3 h-3" />
                      {vendorSortField === 'skuCount' && (
                        <span className="font-mono text-[10px]">
                          {vendorSortAsc ? 'ASC' : 'DESC'}
                        </span>
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">Received (+)</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleVendorSort('receivedCost')}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 ml-auto ${
                        vendorSortField === 'receivedCost' ? 'text-blue-700' : ''
                      }`}
                    >
                      Received Cost
                      <ArrowDownUp className="w-3 h-3" />
                      {vendorSortField === 'receivedCost' && (
                        <span className="font-mono text-[10px]">
                          {vendorSortAsc ? 'ASC' : 'DESC'}
                        </span>
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">Outgoing / Loss (-)</th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleVendorSort('outgoingCost')}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 ml-auto ${
                        vendorSortField === 'outgoingCost' ? 'text-blue-700' : ''
                      }`}
                    >
                      Outgoing Cost
                      <ArrowDownUp className="w-3 h-3" />
                      {vendorSortField === 'outgoingCost' && (
                        <span className="font-mono text-[10px]">
                          {vendorSortAsc ? 'ASC' : 'DESC'}
                        </span>
                      )}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredVendors.map((v) => (
                  <tr key={v.vendorKey} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                      {v.vendorId}
                    </td>
                    <td className="py-2 px-4">
                      <InlineVendorNameInput
                        vendorId={v.vendorId}
                        value={v.vendorName}
                        onCommit={(nextName) => onChangeVendorName(v.vendorId, nextName)}
                      />
                      <div className="text-xs text-slate-500 px-2.5">
                        {VENDOR_TYPE_META[v.vendorType].description} · {v.transactionCount} txns
                      </div>
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <select
                        aria-label={`Vendor type for ${v.vendorId}`}
                        value={v.vendorType}
                        onChange={(e) =>
                          onChangeVendorType(v.vendorId, e.target.value as VendorType)
                        }
                        className={`px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md focus:border-blue-600 focus:outline-none ${VENDOR_TYPE_COLORS[v.vendorType]}`}
                      >
                        <option value="supplier" className="text-slate-900">
                          Supplier
                        </option>
                        <option value="department" className="text-slate-900">
                          Department (At Cost)
                        </option>
                        <option value="breakage" className="text-slate-900">
                          Breakage (Loss)
                        </option>
                        <option value="theft" className="text-slate-900">
                          Theft (Loss)
                        </option>
                      </select>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {v.skuCount}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {v.receivedUnits > 0 ? `+${formatNumber(v.receivedUnits, 1)}` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {v.receivedCost > 0 ? formatCurrency(v.receivedCost) : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                        v.vendorType === 'breakage' || v.vendorType === 'theft'
                          ? 'text-red-700 font-medium'
                          : 'text-blue-700'
                      }`}
                    >
                      {v.outgoingUnits > 0 ? `-${formatNumber(v.outgoingUnits, 1)}` : '—'}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums font-medium text-slate-900">
                      {v.outgoingCost > 0 ? formatCurrency(v.outgoingCost) : '—'}
                    </td>
                  </tr>
                ))}
                {filteredVendors.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                      No vendors match the selected filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleLedgerSort('date')}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 ${
                        ledgerSortField === 'date' ? 'text-blue-700' : ''
                      }`}
                    >
                      Date
                      <ArrowDownUp className="w-3 h-3" />
                      {ledgerSortField === 'date' && (
                        <span className="font-mono text-[10px]">
                          {ledgerSortAsc ? 'ASC' : 'DESC'}
                        </span>
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4">PO / Ref #</th>
                  <th className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleLedgerSort('vendorId')}
                      className={`inline-flex items-center gap-1 hover:text-slate-900 ${
                        ledgerSortField === 'vendorId' ? 'text-blue-700' : ''
                      }`}
                    >
                      Vendor (ID)
                      <ArrowDownUp className="w-3 h-3" />
                      {ledgerSortField === 'vendorId' && (
                        <span className="font-mono text-[10px]">
                          {ledgerSortAsc ? 'ASC' : 'DESC'}
                        </span>
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-4">Vendor Type</th>
                  <th className="py-3 px-4">SKU &amp; Item</th>
                  <th className="py-3 px-4 text-right">Qty</th>
                  <th className="py-3 px-4 text-right">Unit Cost</th>
                  <th className="py-3 px-4 text-right">Ext. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredMovements
                  .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
                  .map((m, idx) => {
                    const vType = getMovementVendorType(m);
                    const vName = getMovementVendorName(m);
                    const idKey = m.vendorId || m.source;
                    return (
                      <tr key={`${m.poNo}-${m.sku}-${idx}`} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                          {m.date || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {m.poNo}
                        </td>
                        <td className="py-2.5 px-4 max-w-[180px]">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {vName}
                          </div>
                          {m.vendorId && m.vendorId !== vName && (
                            <div className="font-mono text-[11px] text-slate-500 truncate">
                              ID {m.vendorId}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <select
                            aria-label={`Vendor classification for ${idKey}`}
                            value={vType}
                            onChange={(e) =>
                              onChangeVendorType(idKey, e.target.value as VendorType)
                            }
                            className={`px-2 py-1 text-xs font-medium bg-white border border-slate-200 rounded-md focus:border-blue-600 focus:outline-none ${VENDOR_TYPE_COLORS[vType]}`}
                          >
                            <option value="supplier" className="text-slate-900">
                              Supplier
                            </option>
                            <option value="department" className="text-slate-900">
                              Department (At Cost)
                            </option>
                            <option value="breakage" className="text-slate-900">
                              Breakage (Loss)
                            </option>
                            <option value="theft" className="text-slate-900">
                              Theft (Loss)
                            </option>
                          </select>
                        </td>
                        <td className="py-2.5 px-4 max-w-[240px]">
                          {onSelectProductSku && m.sku ? (
                            <button
                              type="button"
                              onClick={() => onSelectProductSku(m.sku)}
                              className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                            >
                              {m.name}
                            </button>
                          ) : (
                            <div className="font-medium text-slate-900 truncate">{m.name}</div>
                          )}
                          <div className="font-mono text-xs text-slate-500">{m.sku}</div>
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                            m.qty >= 0
                              ? 'text-emerald-700'
                              : vType === 'breakage' || vType === 'theft'
                                ? 'text-red-700'
                                : 'text-blue-700'
                          }`}
                        >
                          {m.qty >= 0 ? `+${formatNumber(m.qty, 2)}` : formatNumber(m.qty, 2)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatCurrency(m.unitCost)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                          {formatCurrency(m.extCost)}
                        </td>
                      </tr>
                    );
                  })}
                {filteredMovements.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                      No PO or transfer lines match your active filters.
                    </td>
                  </tr>
                )}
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
      )}

      {/* Breakage / Theft Loss Report Modal */}
      {activeLossReport && lossReportData && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4"
          onClick={() => setActiveLossReport(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="loss-report-modal-title"
        >
          <div
            className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 ${
                      activeLossReport === 'breakage' ? 'text-amber-600' : 'text-red-600'
                    }`}
                  />
                  <h3 id="loss-report-modal-title" className="text-base font-semibold text-slate-900">
                    {activeLossReport === 'breakage' ? 'Breakage (Loss) Report' : 'Theft (Loss) Report'}
                  </h3>
                  <span
                    className={`font-mono text-xs font-semibold px-2 py-0.5 rounded border ${
                      activeLossReport === 'breakage'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-red-50 text-red-700 border-red-200'
                    }`}
                  >
                    {lossReportData.byProduct.length.toLocaleString()} SKUs
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Inventory recorded under{' '}
                  {activeLossReport === 'breakage' ? 'Breakage' : 'Theft'} accounts · Period:{' '}
                  {periodLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveLossReport(null)}
                aria-label="Close report"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                <button
                  type="button"
                  onClick={() => setLossReportTab('items')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    lossReportTab === 'items'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Product ({lossReportData.byProduct.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLossReportTab('ledger')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    lossReportTab === 'ledger'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Transactions ({lossReportData.movements.length})
                </button>
              </div>
              <div className="text-xs text-slate-600 flex items-center gap-4">
                <span>
                  Units lost:{' '}
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {formatNumber(lossReportData.totalUnits, 1)}
                  </span>
                </span>
                <span>
                  Total cost:{' '}
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      activeLossReport === 'breakage' ? 'text-amber-700' : 'text-red-700'
                    }`}
                  >
                    {formatCurrency(lossReportData.totalCost)}
                  </span>
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-auto">
              {lossReportData.movements.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  No {activeLossReport} movements recorded in this period.
                </div>
              ) : lossReportTab === 'items' ? (
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                    <tr className="text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4">Product</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Incidents</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Units Lost</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Cost</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Last Recorded</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {lossReportData.byProduct.map((row) => (
                      <tr key={`${row.sku}-${row.name}`} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 max-w-[320px]">
                          {onSelectProductSku && row.sku ? (
                            <button
                              type="button"
                              onClick={() => onSelectProductSku(row.sku)}
                              className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                            >
                              {row.name}
                            </button>
                          ) : (
                            <div className="font-medium text-slate-900 truncate">{row.name}</div>
                          )}
                          <div className="font-mono text-xs text-slate-500">{row.sku}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.incidents.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatNumber(row.units, 1)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                            activeLossReport === 'breakage' ? 'text-amber-700' : 'text-red-700'
                          }`}
                        >
                          {formatCurrency(row.cost)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                          {row.lastDate || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                    <tr className="text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-4 whitespace-nowrap">Date</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">PO / Ref</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Account</th>
                      <th className="py-2.5 px-3">Product</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Qty</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {lossReportData.movements.map((m, idx) => (
                      <tr key={`${m.poNo}-${m.sku}-${idx}`} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                          {m.date || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {m.poNo}
                        </td>
                        <td className="py-2.5 px-3 text-xs font-medium text-slate-800 whitespace-nowrap">
                          {getMovementVendorName(m)}
                        </td>
                        <td className="py-2.5 px-3 max-w-[260px]">
                          {onSelectProductSku && m.sku ? (
                            <button
                              type="button"
                              onClick={() => onSelectProductSku(m.sku)}
                              className="font-medium text-slate-900 hover:text-blue-700 hover:underline text-left truncate max-w-full block cursor-pointer"
                            >
                              {m.name}
                            </button>
                          ) : (
                            <div className="font-medium text-slate-900 truncate">{m.name}</div>
                          )}
                          <div className="font-mono text-xs text-slate-500">{m.sku}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatNumber(Math.abs(m.qty), 1)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                            activeLossReport === 'breakage' ? 'text-amber-700' : 'text-red-700'
                          }`}
                        >
                          {formatCurrency(Math.abs(m.extCost))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={lossReportData.movements.length === 0}
                  onClick={() => {
                    const enriched = lossReportData.movements.map((m) => ({
                      ...m,
                      source: getMovementVendorName(m),
                    }));
                    exportMovementsCsv(
                      enriched,
                      (m) => VENDOR_TYPE_META[getMovementVendorType(m)].label
                    );
                    onNotify(
                      `${activeLossReport === 'breakage' ? 'Breakage' : 'Theft'} report CSV downloaded.`
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
                <button
                  type="button"
                  disabled={lossReportData.movements.length === 0}
                  onClick={() => {
                    const enriched = lossReportData.movements.map((m) => ({
                      ...m,
                      source: getMovementVendorName(m),
                    }));
                    exportMovementsPdf(
                      enriched,
                      periodLabel,
                      (m) => getMovementVendorType(m),
                      (m) => VENDOR_TYPE_META[getMovementVendorType(m)].shortLabel,
                      {
                        title:
                          activeLossReport === 'breakage'
                            ? 'Breakage (Loss) Report'
                            : 'Theft (Loss) Report',
                        fileSlug: `${activeLossReport}_loss_report_${new Date().toISOString().slice(0, 10)}`,
                      }
                    );
                    onNotify(
                      `${activeLossReport === 'breakage' ? 'Breakage' : 'Theft'} report PDF downloaded.`
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-40"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Export PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSectionTab('ledger');
                    setTypeFilter(activeLossReport);
                    setSearch('');
                    setPage(0);
                    setActiveLossReport(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg cursor-pointer"
                >
                  View in Main Ledger
                </button>
              </div>
              <button
                type="button"
                onClick={() => setActiveLossReport(null)}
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
