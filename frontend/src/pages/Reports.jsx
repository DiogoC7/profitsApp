import React, { useEffect, useState } from "react";
import api, { eur } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar, Cell,
} from "recharts";

export default function Reports() {
  const [summary, setSummary] = useState(null);
  const [series, setSeries] = useState([]);
  const [top, setTop] = useState([]);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const load = async () => {
    const params = {};
    if (dateFrom) params.date_from = dateFrom;
    if (dateTo) params.date_to = dateTo;
    const [s, p, t] = await Promise.all([
      api.get("/reports/summary", { params }),
      api.get("/reports/profit-by-date", { params }),
      api.get("/reports/top-products"),
    ]);
    setSummary(s.data);
    setSeries(p.data);
    setTop(t.data);
  };

  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-8" data-testid="reports-page">
      <div>
        <div className="label-tiny">Analytics</div>
        <h1 className="font-display text-4xl font-bold tracking-tight mt-1">Reports</h1>
      </div>

      <Card className="p-4 border-zinc-200 shadow-none">
        <form className="flex flex-wrap items-end gap-4" onSubmit={(e) => { e.preventDefault(); load(); }}>
          <div>
            <Label className="label-tiny">From</Label>
            <Input data-testid="reports-date-from" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="mt-1" />
          </div>
          <div>
            <Label className="label-tiny">To</Label>
            <Input data-testid="reports-date-to" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="mt-1" />
          </div>
          <Button type="submit" className="bg-zinc-900 hover:bg-zinc-800 text-white" data-testid="reports-apply-button">Apply</Button>
          <Button type="button" variant="outline" onClick={() => { setDateFrom(""); setDateTo(""); setTimeout(load, 0); }}>Reset</Button>
        </form>
      </Card>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Orders" value={summary?.orders_count ?? 0} testid="report-stat-orders" />
        <Stat label="Revenue" value={eur(summary?.total_revenue)} testid="report-stat-revenue" />
        <Stat label="Profit" value={eur(summary?.total_profit)} accent="profit" testid="report-stat-profit" />
        <Stat label="Shipping spend" value={eur(summary?.total_shipping_cost)} accent="cost" testid="report-stat-shipping" />
      </div>

      <Card className="p-6 border-zinc-200 shadow-none">
        <div className="label-tiny mb-1">Profit by date</div>
        <div className="font-display text-xl font-semibold mb-4">Trend</div>
        <div className="h-72">
          {series.length === 0 ? (
            <Empty />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid stroke="#f4f4f5" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={{ stroke: "#e4e4e7" }} />
                <YAxis tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={false} />
                <Tooltip formatter={(v) => eur(v)} contentStyle={{ background: "white", border: "1px solid #e4e4e7", borderRadius: 8, fontSize: 12 }} />
                <Line type="monotone" dataKey="profit" stroke="#059669" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="revenue" stroke="#09090b" strokeWidth={1.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="p-6 border-zinc-200 shadow-none">
          <div className="label-tiny mb-1">Shipping costs over time</div>
          <div className="font-display text-xl font-semibold mb-4">Logistics spend</div>
          <div className="h-64">
            {series.length === 0 ? (
              <Empty />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series}>
                  <CartesianGrid stroke="#f4f4f5" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={{ stroke: "#e4e4e7" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={false} />
                  <Tooltip formatter={(v) => eur(v)} contentStyle={{ background: "white", border: "1px solid #e4e4e7", borderRadius: 8, fontSize: 12 }} />
                  <Bar dataKey="shipping" fill="#dc2626" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card className="p-6 border-zinc-200 shadow-none">
          <div className="label-tiny mb-1">Top products</div>
          <div className="font-display text-xl font-semibold mb-4">By profit</div>
          <div className="h-64">
            {top.length === 0 ? (
              <Empty />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={top} layout="vertical" margin={{ left: 80 }}>
                  <CartesianGrid stroke="#f4f4f5" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="sku" width={80} tick={{ fontSize: 10, fill: "#52525b" }} tickLine={false} axisLine={false} />
                  <Tooltip formatter={(v) => eur(v)} contentStyle={{ background: "white", border: "1px solid #e4e4e7", borderRadius: 8, fontSize: 12 }} />
                  <Bar dataKey="profit" radius={[0, 4, 4, 0]}>
                    {top.map((row, i) => (
                      <Cell key={i} fill={row.profit >= 0 ? "#059669" : "#dc2626"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      <Card className="p-6 border-zinc-200 shadow-none">
        <div className="label-tiny mb-4">Cost breakdown</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-sm">
          <Detail label="Items cost" value={eur((summary?.total_cost || 0) - (summary?.total_shipping_cost || 0) - (summary?.total_handling_cost || 0))} />
          <Detail label="Shipping" value={eur(summary?.total_shipping_cost)} />
          <Detail label="Handling" value={eur(summary?.total_handling_cost)} />
          <Detail label="Avg margin" value={`${(summary?.avg_margin_pct ?? 0).toFixed(2)}%`} />
        </div>
      </Card>
    </div>
  );
}

function Stat({ label, value, accent, testid }) {
  const c = accent === "profit" ? "text-[var(--profit)]" : accent === "cost" ? "text-[var(--cost)]" : "text-zinc-900";
  return (
    <Card className="p-6 border-zinc-200 shadow-none" data-testid={testid}>
      <div className="label-tiny">{label}</div>
      <div className={`font-display text-3xl font-bold tabular mt-2 ${c}`}>{value}</div>
    </Card>
  );
}

function Detail({ label, value }) {
  return (
    <div>
      <div className="label-tiny">{label}</div>
      <div className="font-display text-xl font-semibold tabular mt-1">{value}</div>
    </div>
  );
}

function Empty() {
  return <div className="h-full grid place-items-center text-sm text-zinc-400">No data yet.</div>;
}
