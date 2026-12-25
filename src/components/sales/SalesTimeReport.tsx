import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatCompactCurrency,
  formatCurrency,
  formatNumber,
  type DayOfWeekSalesRow,
  type MonthlySalesRow,
} from '../../lib/analytics';

interface SalesTimeReportProps {
  dayRows: DayOfWeekSalesRow[];
  monthRows: MonthlySalesRow[];
  onResetDates?: () => void;
}

export function SalesTimeReport({
  dayRows,
  monthRows,
  onResetDates,
}: SalesTimeReportProps) {
  const [dowMetric, setDowMetric] = useState<'avgDailyRevenue' | 'totalRevenue'>('avgDailyRevenue');

  const kpis = useMemo(() => {
    const activeDays = dayRows.filter((d) => d.activeDaysCount > 0);
    const byAvg = [...activeDays].sort((a, b) => b.avgDailyRevenue - a.avgDailyRevenue);
    const busiest = byAvg[0] ?? null;
    const slowest = byAvg.length > 1 ? byAvg[byAvg.length - 1] : null;
    const bestMonth = [...monthRows].sort((a, b) => b.revenue - a.revenue)[0] ?? null;
    const totalRev = monthRows.reduce((s, m) => s + m.revenue, 0);
    const totalInvoices = monthRows.reduce((s, m) => s + m.invoiceCount, 0);
    const avgBasket = totalInvoices > 0 ? totalRev / totalInvoices : 0;

    return {
      busiest,
      slowest,
      bestMonth,
      totalInvoices,
      avgBasket,
      hasDatedData: activeDays.length > 0,
    };
  }, [dayRows, monthRows]);

  if (!kpis.hasDatedData) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
        <h3 className="text-base font-semibold text-slate-900">
          No dated invoice records in this range
        </h3>
        <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto">
          Day-of-week and monthly comparisons require dated records from invoice.dbf. Try widening the reporting window.
        </p>
        {onResetDates && (
          <button
            type="button"
            onClick={onResetDates}
            className="mt-4 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            Show All Synced Dates
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Busiest Day (Avg)</p>
          <p className="text-xl font-bold text-slate-900 mt-1.5">
            {kpis.busiest?.dayLabel ?? '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.busiest
              ? `${formatCurrency(kpis.busiest.avgDailyRevenue)} / day · ${kpis.busiest.activeDaysCount}d`
              : '—'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Slowest Active Day</p>
          <p className="text-xl font-bold text-slate-900 mt-1.5">
            {kpis.slowest?.dayLabel ?? '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.slowest
              ? `${formatCurrency(kpis.slowest.avgDailyRevenue)} / day · ${kpis.slowest.activeDaysCount}d`
              : 'Need 2+ weekdays'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Peak Month</p>
          <p className="text-xl font-bold text-slate-900 mt-1.5">
            {kpis.bestMonth?.monthLabel ?? '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.bestMonth
              ? `${formatCompactCurrency(kpis.bestMonth.revenue)} · ${kpis.bestMonth.marginPct.toFixed(1)}% margin`
              : '—'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Average Invoice Basket</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatCurrency(kpis.avgBasket)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {kpis.totalInvoices.toLocaleString()} dated invoices
          </p>
        </div>
      </div>

      {/* Day-of-Week Section */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Sales by Day of Week
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Compare average daily volume vs. cumulative totals across Sunday through Saturday
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setDowMetric('avgDailyRevenue')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  dowMetric === 'avgDailyRevenue'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Avg per Day
              </button>
              <button
                type="button"
                onClick={() => setDowMetric('totalRevenue')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  dowMetric === 'totalRevenue'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Total Revenue
              </button>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dayRows} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="shortLabel"
                  tick={{ fontSize: 12, fill: '#334155' }}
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
                  formatter={(value: unknown) => [
                    formatCurrency(Number(value)),
                    dowMetric === 'avgDailyRevenue' ? 'Avg Revenue / Day' : 'Total Revenue',
                  ]}
                  labelFormatter={(_, payload) =>
                    (payload?.[0]?.payload as DayOfWeekSalesRow | undefined)?.dayLabel ?? ''
                  }
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar
                  dataKey={dowMetric}
                  fill="#1d4ed8"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={48}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Day of Week</th>
                <th className="py-3 px-4 text-right">Active Days</th>
                <th className="py-3 px-4 text-right">Invoices</th>
                <th className="py-3 px-4 text-right">Avg Basket</th>
                <th className="py-3 px-4 text-right">Units Sold</th>
                <th className="py-3 px-4 text-right">Avg / Day</th>
                <th className="py-3 px-4 text-right">Total Revenue</th>
                <th className="py-3 px-4 text-right">Gross Profit</th>
                <th className="py-3 px-4 text-right">Margin %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {dayRows.map((d) => (
                <tr key={d.dayIndex} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                    {d.dayLabel}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                    {d.activeDaysCount}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {d.invoiceCount.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                    {formatCurrency(d.avgBasket)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                    {formatNumber(d.unitsSold, 1)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-blue-700">
                    {formatCurrency(d.avgDailyRevenue)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                    {formatCurrency(d.totalRevenue)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                    {formatCurrency(d.grossProfit)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {d.marginPct.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Monthly Comparison Section */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">
              Monthly Sales &amp; Profit Comparison ({monthRows.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Chronological monthly performance with month-over-month (MoM) revenue growth
            </p>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthRows} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="monthLabel"
                  tick={{ fontSize: 11, fill: '#334155' }}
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
                <Bar dataKey="revenue" fill="#1d4ed8" radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="grossProfit" fill="#15803d" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Month</th>
                <th className="py-3 px-4 text-right">Invoices</th>
                <th className="py-3 px-4 text-right">Avg Basket</th>
                <th className="py-3 px-4 text-right">Units Sold</th>
                <th className="py-3 px-4 text-right">Revenue</th>
                <th className="py-3 px-4 text-right">COGS</th>
                <th className="py-3 px-4 text-right">Gross Profit</th>
                <th className="py-3 px-4 text-right">Margin %</th>
                <th className="py-3 px-4 text-right">MoM Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {monthRows.map((m) => (
                <tr key={m.monthKey} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                    {m.monthLabel}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {m.invoiceCount.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                    {formatCurrency(m.avgBasket)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                    {formatNumber(m.unitsSold, 1)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                    {formatCurrency(m.revenue)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                    {formatCurrency(m.cogs)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-emerald-700">
                    {formatCurrency(m.grossProfit)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {m.marginPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {m.momRevenueDeltaPct === null ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <span
                        className={
                          m.momRevenueDeltaPct >= 0
                            ? 'text-emerald-700 font-medium'
                            : 'text-red-700 font-medium'
                        }
                      >
                        {m.momRevenueDeltaPct > 0 ? '+' : ''}
                        {m.momRevenueDeltaPct.toFixed(1)}%
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
