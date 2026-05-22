import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { eur, fmtDate } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RefreshCw, Search, ArrowUpRight, Loader2 } from "lucide-react";
import { toast } from "sonner";

function statusBadge(status) {
  const s = (status || "").toLowerCase();
  const map = {
    complete: "bg-emerald-50 text-emerald-700 border-emerald-200",
    processing: "bg-amber-50 text-amber-700 border-amber-200",
    pending: "bg-zinc-100 text-zinc-700 border-zinc-200",
    canceled: "bg-red-50 text-red-700 border-red-200",
    closed: "bg-zinc-100 text-zinc-600 border-zinc-200",
  };
  const cls = map[s] || "bg-zinc-100 text-zinc-700 border-zinc-200";
  return <Badge variant="outline" className={`${cls} font-medium capitalize`}>{status || "—"}</Badge>;
}

export default function Orders() {
  const [orders, setOrders] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const load = async (q = "") => {
    setLoading(true);
    try {
      const { data } = await api.get("/orders", { params: q ? { search: q } : {} });
      setOrders(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const sync = async () => {
    setSyncing(true);
    try {
      const { data } = await api.post("/orders/sync");
      if (data.status === "success") toast.success(data.message);
      else if (data.status === "skipped") toast.info(data.message);
      else toast.error(data.message);
      await load(search);
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    } finally {
      setSyncing(false);
    }
  };

  const onSearch = (e) => {
    e.preventDefault();
    load(search);
  };

  return (
    <div className="space-y-6" data-testid="orders-page">
      <div className="flex items-end justify-between">
        <div>
          <div className="label-tiny">Catalog</div>
          <h1 className="font-display text-4xl font-bold tracking-tight mt-1">Orders</h1>
          <p className="text-sm text-zinc-500 mt-2">All Magento orders synced from your store.</p>
        </div>
        <Button onClick={sync} disabled={syncing} className="bg-zinc-900 hover:bg-zinc-800 text-white h-10"
                data-testid="orders-sync-button">
          <RefreshCw className={`w-4 h-4 mr-2 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing…" : "Sync now"}
        </Button>
      </div>

      <Card className="p-4 border-zinc-200 shadow-none">
        <form onSubmit={onSearch} className="flex gap-3 items-center">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <Input
              data-testid="orders-search-input"
              placeholder="Search by # / email / customer…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-10"
            />
          </div>
          <Button type="submit" variant="outline" data-testid="orders-search-submit">Search</Button>
          <div className="text-xs text-zinc-500 ml-auto tabular">{orders.length} orders</div>
        </form>
      </Card>

      <Card className="border-zinc-200 shadow-none overflow-hidden">
        {loading ? (
          <div className="p-12 grid place-items-center text-zinc-400">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : orders.length === 0 ? (
          <div className="p-16 text-center text-sm text-zinc-500">
            No orders yet. Go to <Link to="/settings" className="underline">Settings</Link> to configure Magento, then sync.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-200">
                <TableHead className="label-tiny">Order #</TableHead>
                <TableHead className="label-tiny">Date</TableHead>
                <TableHead className="label-tiny">Customer</TableHead>
                <TableHead className="label-tiny">Status</TableHead>
                <TableHead className="label-tiny text-right">Revenue</TableHead>
                <TableHead className="label-tiny text-right">Cost</TableHead>
                <TableHead className="label-tiny text-right">Profit</TableHead>
                <TableHead className="label-tiny text-right">Margin</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((o) => (
                <TableRow key={o.id} data-testid={`order-row-${o.increment_id}`} className="border-zinc-200 hover:bg-zinc-50">
                  <TableCell className="font-mono-data font-medium">#{o.increment_id}</TableCell>
                  <TableCell className="text-zinc-600">{fmtDate(o.created_at)}</TableCell>
                  <TableCell>
                    <div className="font-medium">{o.customer_name || "—"}</div>
                    <div className="text-xs text-zinc-500">{o.customer_email}</div>
                  </TableCell>
                  <TableCell>{statusBadge(o.status)}</TableCell>
                  <TableCell className="text-right tabular">{eur(o.profit_data.revenue)}</TableCell>
                  <TableCell className="text-right tabular text-zinc-600">{eur(o.profit_data.total_cost)}</TableCell>
                  <TableCell className={`text-right tabular font-semibold ${o.profit_data.profit >= 0 ? "text-[var(--profit)]" : "text-[var(--cost)]"}`}>
                    {eur(o.profit_data.profit)}
                  </TableCell>
                  <TableCell className={`text-right tabular ${o.profit_data.profit >= 0 ? "text-[var(--profit)]" : "text-[var(--cost)]"}`}>
                    {o.profit_data.margin_pct.toFixed(1)}%
                  </TableCell>
                  <TableCell className="text-right">
                    <Link to={`/orders/${o.id}`} data-testid={`order-detail-link-${o.increment_id}`}>
                      <Button variant="ghost" size="sm" className="h-8">
                        <ArrowUpRight className="w-4 h-4" />
                      </Button>
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
