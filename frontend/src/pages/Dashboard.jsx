import React, { useEffect, useState } from "react";
import api, { eur, fmtDate } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip, CartesianGrid,
} from "recharts";
import { RefreshCw, TrendingUp, TrendingDown, Euro, ShoppingBag, Percent } from "lucide-react";
import { toast } from "sonner";

function Kpi({ label, value, hint, icon: Icon, accent = "default", testid }) {
  const accents = {
    default: "text-zinc-900",
    profit: "text-[var(--profit)]",
    cost: "text-[var(--cost)]",
  };
  return (
    <Card className="p-6 border-zinc-200 shadow-none" data-testid={testid}>
      <div className="flex items-center justify-between mb-4">
        <div className="label-tiny">{label}</div>
        {Icon && <Icon className="w-4 h-4 text-zinc-400" strokeWidth={1.75} />}
      </div>
      <div className={`font-display text-3xl font-bold tracking-tight tabular ${accents[accent]}`}>{value}</div>
      {hint && <div className="text-xs text-zinc-500 mt-2">{hint}</div>}
    </Card>
  );
}

export default function Dashboard() {
  const [summary, setSummary] = useState(null);
  const [series, setSeries] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [settings, setSettings] = useState(null);

  const load = async () => {
    const [s, p, st] = await Promise.all([
      api.get("/reports/summary"),
      api.get("/reports/profit-by-date"),
      api.get("/settings"),
    ]);
    setSummary(s.data);
    setSeries(p.data);
    setSettings(st.data);
  };

  useEffect(() => { load(); }, []);

  const sync = async () => {
    setSyncing(true);
    try {
      const { data } = await api.post("/orders/sync");
      if (data.status === "success") toast.success(data.message);
      else if (data.status === "skipped") toast.info(data.message);
      else toast.error(data.message);
      await load();
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-8" data-testid="dashboard-page">
      <div className="flex items-end justify-between">
        <div>
          <div className="label-tiny">Overview</div>
          <h1 className="font-display text-4xl font-bold tracking-tight mt-1">Dashboard</h1>
        </div>
        <Button
          onClick={sync}
          disabled={syncing}
          data-testid="dashboard-sync-orders-button"
          className="bg-zinc-900 hover:bg-zinc-800 text-white h-10"
        >
          <RefreshCw className={`w-4 h-4 mr-2 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing…" : "Sync now"}
        </Button>
      </div>

      {settings && (
        <div className="text-xs text-zinc-500 flex flex-wrap gap-4">
          <span>Last sync: <span className="text-zinc-700">{fmtDate(settings.last_sync_at)}</span></span>
          {settings.last_sync_status && (
            <span>
              Status: <span className={settings.last_sync_status === "success" ? "text-[var(--profit)]" : "text-[var(--cost)]"}>
                {settings.last_sync_status}
              </span>
              {settings.last_sync_message && <span className="text-zinc-500"> — {settings.last_sync_message}</span>}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Kpi testid="kpi-revenue" label="Net revenue" icon={Euro}
             value={eur(summary?.total_revenue)} hint="Excludes tax" />
        <Kpi testid="kpi-cost" label="Total cost" icon={TrendingDown} accent="cost"
             value={eur(summary?.total_cost)} hint="Items + shipping + handling" />
        <Kpi testid="kpi-profit" label="Total profit" icon={TrendingUp} accent="profit"
             value={eur(summary?.total_profit)} hint={`${summary?.orders_count || 0} orders`} />
        <Kpi testid="kpi-margin" label="Avg margin" icon={Percent}
             value={`${(summary?.avg_margin_pct ?? 0).toFixed(1)}%`} hint="Profit / revenue" />
      </div>

      <Card className="p-6 border-zinc-200 shadow-none" data-testid="profit-chart-card">
        <div className="flex items-center justify-between mb-6">
          <div>
            <div className="label-tiny">Profit over time</div>
            <div className="font-display text-xl font-semibold mt-1">Daily breakdown</div>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-[var(--profit)]" /> Profit</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-zinc-900" /> Revenue</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-[var(--cost)]" /> Cost</span>
          </div>
        </div>
        <div className="h-72">
          {series.length === 0 ? (
            <div className="h-full grid place-items-center text-sm text-zinc-400">
              <div className="text-center space-y-2">
                <ShoppingBag className="w-8 h-8 mx-auto opacity-50" strokeWidth={1.25} />
                <div>No orders synced yet. Configure Magento in Settings and click Sync.</div>
              </div>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
                <CartesianGrid stroke="#f4f4f5" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={{ stroke: "#e4e4e7" }} />
                <YAxis tick={{ fontSize: 11, fill: "#71717a" }} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{ background: "white", border: "1px solid #e4e4e7", borderRadius: 8, fontSize: 12 }}
                  formatter={(v) => eur(v)}
                />
                <Line type="monotone" dataKey="profit" stroke="#059669" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="revenue" stroke="#09090b" strokeWidth={1.5} dot={false} />
                <Line type="monotone" dataKey="cost" stroke="#dc2626" strokeWidth={1.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>
    </div>
  );
}
