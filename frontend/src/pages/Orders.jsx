import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import api, { eur, fmtDate } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  RefreshCw, Search, ArrowUpRight, Loader2, ArrowUp, ArrowDown, ArrowUpDown,
  Globe, ShoppingBag, X, Upload, FileText, Package,
} from "lucide-react";
import { toast } from "sonner";

function statusBadge(status) {
  const s = (status || "").toLowerCase();
  const map = {
    complete: "bg-emerald-50 text-emerald-700 border-emerald-200",
    shipped: "bg-emerald-50 text-emerald-700 border-emerald-200",
    delivered: "bg-emerald-50 text-emerald-700 border-emerald-200",
    processing: "bg-amber-50 text-amber-700 border-amber-200",
    accepted: "bg-amber-50 text-amber-700 border-amber-200",
    pending: "bg-zinc-100 text-zinc-700 border-zinc-200",
    waiting_acceptance: "bg-zinc-100 text-zinc-700 border-zinc-200",
    canceled: "bg-red-50 text-red-700 border-red-200",
    refused: "bg-red-50 text-red-700 border-red-200",
    closed: "bg-zinc-100 text-zinc-600 border-zinc-200",
  };
  const cls = map[s] || "bg-zinc-100 text-zinc-700 border-zinc-200";
  return <Badge variant="outline" className={`${cls} font-medium capitalize`}>{status || "—"}</Badge>;
}

function originBadge(source, label) {
  if (source === "mirakl") {
    return (
      <Badge variant="outline" className="bg-violet-50 text-violet-700 border-violet-200 font-medium gap-1">
        <ShoppingBag className="w-3 h-3" />{label || "Worten"}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="bg-zinc-100 text-zinc-700 border-zinc-200 font-medium gap-1">
      <Globe className="w-3 h-3" />Site
    </Badge>
  );
}

const SORT_OPTIONS = [
  { value: "date", label: "Date" },
  { value: "revenue", label: "Revenue" },
  { value: "profit", label: "Profit" },
  { value: "margin", label: "Margin" },
];

export default function Orders() {
  const [orders, setOrders] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Filters & sort
  const [sourceFilter, setSourceFilter] = useState("all"); // all | magento | mirakl
  const [statusFilter, setStatusFilter] = useState("all"); // all | <status>
  const [negativeOnly, setNegativeOnly] = useState(false);
  const [sortBy, setSortBy] = useState("date");
  const [sortDir, setSortDir] = useState("desc");

  const load = async () => {
    setLoading(true);
    try {
      const params = {
        sort_by: sortBy,
        sort_dir: sortDir,
        negative_margin_only: negativeOnly,
      };
      if (search) params.search = search;
      if (sourceFilter !== "all") params.source = sourceFilter;
      if (statusFilter !== "all") params.status = statusFilter;
      const { data } = await api.get("/orders", { params });
      setOrders(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [sourceFilter, statusFilter, negativeOnly, sortBy, sortDir]);

  const sync = async () => {
    setSyncing(true);
    try {
      const { data } = await api.post("/orders/sync-all");
      const parts = [];
      if (data.magento) parts.push(`Site: ${data.magento.message}`);
      if (data.mirakl) parts.push(`Worten: ${data.mirakl.message}`);
      const allOk = (!data.magento || data.magento.status !== "error") &&
                    (!data.mirakl || data.mirakl.status !== "error");
      const msg = parts.join(" · ") || "Nothing to sync";
      allOk ? toast.success(msg) : toast.error(msg);
      await load();
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    } finally {
      setSyncing(false);
    }
  };

  const onSearch = (e) => {
    e.preventDefault();
    load();
  };

  // Unique statuses for the status filter dropdown
  const statuses = useMemo(() => {
    const s = new Set();
    orders.forEach((o) => o.status && s.add(o.status));
    return Array.from(s).sort();
  }, [orders]);

  const toggleSort = (col) => {
    if (sortBy === col) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortBy(col);
      setSortDir(col === "date" ? "desc" : "desc");
    }
  };

  const SortIcon = ({ col }) => {
    if (sortBy !== col) return <ArrowUpDown className="w-3 h-3 inline ml-1 opacity-40" />;
    return sortDir === "asc"
      ? <ArrowUp className="w-3 h-3 inline ml-1" />
      : <ArrowDown className="w-3 h-3 inline ml-1" />;
  };

  const activeFiltersCount =
    (sourceFilter !== "all" ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (negativeOnly ? 1 : 0);

  const clearFilters = () => {
    setSourceFilter("all");
    setStatusFilter("all");
    setNegativeOnly(false);
  };

  return (
    <div className="space-y-6" data-testid="orders-page">
      <div className="flex items-end justify-between">
        <div>
          <div className="label-tiny">Catalog</div>
          <h1 className="font-display text-4xl font-bold tracking-tight mt-1">Orders</h1>
          <p className="text-sm text-zinc-500 mt-2">All orders from your site and connected marketplaces.</p>
        </div>
        <Button onClick={sync} disabled={syncing} className="bg-zinc-900 hover:bg-zinc-800 text-white h-10"
                data-testid="orders-sync-button">
          <RefreshCw className={`w-4 h-4 mr-2 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing…" : "Sync now"}
        </Button>
      </div>

      {/* Toolbar */}
      <Card className="p-4 border-zinc-200 shadow-none">
        <div className="flex flex-wrap items-center gap-3">
          <form onSubmit={onSearch} className="relative flex-1 min-w-[260px] max-w-md">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <Input
              data-testid="orders-search-input"
              placeholder="Search by # / email / customer…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-10"
            />
          </form>

          {/* Origin filter */}
          <Select value={sourceFilter} onValueChange={setSourceFilter}>
            <SelectTrigger className="w-[150px] h-10" data-testid="orders-filter-origin">
              <SelectValue placeholder="Origin" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All origins</SelectItem>
              <SelectItem value="magento">Site</SelectItem>
              <SelectItem value="mirakl">Worten</SelectItem>
            </SelectContent>
          </Select>

          {/* Status filter */}
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[170px] h-10" data-testid="orders-filter-status">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {statuses.map((s) => (
                <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Negative margin toggle */}
          <div className="flex items-center gap-2 px-3 h-10 rounded-md border border-zinc-200 bg-white">
            <Switch
              data-testid="orders-filter-negative"
              checked={negativeOnly}
              onCheckedChange={setNegativeOnly}
            />
            <span className="text-sm text-zinc-700">Negative profit only</span>
          </div>

          {/* Sort */}
          <div className="flex items-center gap-2 ml-auto">
            <span className="text-xs text-zinc-500">Sort by</span>
            <Select value={sortBy} onValueChange={(v) => setSortBy(v)}>
              <SelectTrigger className="w-[130px] h-10" data-testid="orders-sort-by">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              className="h-10"
              onClick={() => setSortDir(sortDir === "asc" ? "desc" : "asc")}
              data-testid="orders-sort-dir"
              title={sortDir === "asc" ? "Ascending" : "Descending"}
            >
              {sortDir === "asc" ? <ArrowUp className="w-4 h-4" /> : <ArrowDown className="w-4 h-4" />}
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-3 mt-3 text-xs text-zinc-500">
          <span className="tabular">{orders.length} orders shown</span>
          {activeFiltersCount > 0 && (
            <button
              onClick={clearFilters}
              data-testid="orders-clear-filters"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-700"
            >
              <X className="w-3 h-3" /> Clear {activeFiltersCount} filter{activeFiltersCount > 1 ? "s" : ""}
            </button>
          )}
        </div>
      </Card>

      {/* Table */}
      <Card className="border-zinc-200 shadow-none overflow-hidden">
        {loading ? (
          <div className="p-12 grid place-items-center text-zinc-400">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : orders.length === 0 ? (
          <div className="p-16 text-center text-sm text-zinc-500">
            No orders found.{" "}
            <Link to="/settings" className="underline">Configure your integrations</Link>{" "}
            or adjust filters.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-200">
                <TableHead className="label-tiny">Order #</TableHead>
                <TableHead className="label-tiny">Origin</TableHead>
                <TableHead
                  className="label-tiny cursor-pointer select-none"
                  onClick={() => toggleSort("date")}
                  data-testid="th-date"
                >
                  Date<SortIcon col="date" />
                </TableHead>
                <TableHead className="label-tiny">Customer</TableHead>
                <TableHead className="label-tiny">Status</TableHead>
                <TableHead
                  className="label-tiny text-right cursor-pointer select-none"
                  onClick={() => toggleSort("revenue")}
                  data-testid="th-revenue"
                >
                  Revenue<SortIcon col="revenue" />
                </TableHead>
                <TableHead className="label-tiny text-right">Cost</TableHead>
                <TableHead
                  className="label-tiny text-right cursor-pointer select-none"
                  onClick={() => toggleSort("profit")}
                  data-testid="th-profit"
                >
                  Profit<SortIcon col="profit" />
                </TableHead>
                <TableHead
                  className="label-tiny text-right cursor-pointer select-none"
                  onClick={() => toggleSort("margin")}
                  data-testid="th-margin"
                >
                  Margin<SortIcon col="margin" />
                </TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((o) => (
                <TableRow key={o.id} data-testid={`order-row-${o.increment_id}`} className="border-zinc-200 hover:bg-zinc-50">
                  <TableCell className="font-mono-data font-medium">#{o.increment_id}</TableCell>
                  <TableCell>{originBadge(o.source, o.source_label)}</TableCell>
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
