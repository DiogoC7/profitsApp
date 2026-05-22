import React, { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import api, { eur, fmtDate } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ArrowLeft, Loader2, Save, Mail, User, Calendar, Receipt } from "lucide-react";
import { toast } from "sonner";

export default function OrderDetail() {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [shipping, setShipping] = useState("0");
  const [handling, setHandling] = useState("0");
  const [itemCosts, setItemCosts] = useState({}); // item_id -> string
  const [applyToMaster, setApplyToMaster] = useState({}); // item_id -> bool
  const [savingCosts, setSavingCosts] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/orders/${id}`);
      setOrder(data);
      setShipping(String(data.shipping_cost ?? 0));
      setHandling(String(data.handling_cost ?? 0));
      const ic = {};
      data.items.forEach((it) => (ic[it.item_id] = String(it.cost_per_unit ?? 0)));
      setItemCosts(ic);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [id]);

  const saveOrderCosts = async () => {
    setSavingCosts(true);
    try {
      const { data } = await api.patch(`/orders/${id}`, {
        shipping_cost: parseFloat(shipping || 0),
        handling_cost: parseFloat(handling || 0),
      });
      setOrder(data);
      toast.success("Order costs updated");
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    } finally {
      setSavingCosts(false);
    }
  };

  const saveItemCost = async (item_id) => {
    const cost = parseFloat(itemCosts[item_id] || 0);
    const apply = !!applyToMaster[item_id];
    try {
      const { data } = await api.patch(`/orders/${id}/items/${item_id}`,
        { cost_per_unit: cost },
        { params: { apply_to_product: apply } }
      );
      setOrder(data);
      toast.success(apply ? "Cost saved · product master updated" : "Cost saved");
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    }
  };

  if (loading || !order) {
    return <div className="p-12 grid place-items-center"><Loader2 className="animate-spin" /></div>;
  }

  const p = order.profit_data;

  return (
    <div className="space-y-6" data-testid="order-detail-page">
      <Link to="/orders" className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900" data-testid="back-to-orders">
        <ArrowLeft className="w-4 h-4" /> All orders
      </Link>

      <div className="flex items-end justify-between flex-wrap gap-4">
        <div>
          <div className="label-tiny">Order detail</div>
          <h1 className="font-display text-4xl font-bold tracking-tight mt-1">#{order.increment_id}</h1>
          <div className="flex items-center gap-3 mt-3 text-sm text-zinc-600">
            <span className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" />{fmtDate(order.created_at)}</span>
            <Badge variant="outline" className="capitalize">{order.status}</Badge>
            <Badge
              variant="outline"
              data-testid="order-detail-source-badge"
              className={order.source === "mirakl"
                ? "bg-violet-50 text-violet-700 border-violet-200"
                : "bg-zinc-100 text-zinc-700 border-zinc-200"}
            >
              {order.source === "mirakl" ? (order.source_label || "Worten") : "Site"}
            </Badge>
          </div>
        </div>
        <div className="flex items-center gap-6 text-sm">
          <div>
            <div className="label-tiny">Revenue</div>
            <div className="font-display text-2xl font-bold tabular mt-1">{eur(p.revenue)}</div>
          </div>
          <div>
            <div className="label-tiny">Cost</div>
            <div className="font-display text-2xl font-bold tabular mt-1 text-[var(--cost)]">{eur(p.total_cost)}</div>
          </div>
          <div>
            <div className="label-tiny">Profit</div>
            <div className={`font-display text-2xl font-bold tabular mt-1 ${p.profit >= 0 ? "text-[var(--profit)]" : "text-[var(--cost)]"}`}>{eur(p.profit)}</div>
            <div className={`text-xs tabular ${p.profit >= 0 ? "text-[var(--profit)]" : "text-[var(--cost)]"}`}>{p.margin_pct.toFixed(1)}% margin</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: items + customer */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="p-6 border-zinc-200 shadow-none" data-testid="customer-card">
            <div className="label-tiny mb-3">Customer</div>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div className="flex items-center gap-2"><User className="w-4 h-4 text-zinc-400" />{order.customer_name || "Guest"}</div>
              <div className="flex items-center gap-2"><Mail className="w-4 h-4 text-zinc-400" />{order.customer_email || "—"}</div>
            </div>
          </Card>

          <Card className="border-zinc-200 shadow-none overflow-hidden">
            <div className="px-6 py-4 border-b border-zinc-200 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-zinc-500" />
              <div className="font-display text-lg font-semibold">Line items</div>
              <div className="ml-auto text-xs text-zinc-500">Edit cost per unit to compute profit</div>
            </div>
            <Table>
              <TableHeader>
                <TableRow className="border-zinc-200">
                  <TableHead className="label-tiny">Product</TableHead>
                  <TableHead className="label-tiny text-right">Qty</TableHead>
                  <TableHead className="label-tiny text-right">Sale price</TableHead>
                  <TableHead className="label-tiny text-right">Cost / unit (€)</TableHead>
                  <TableHead className="label-tiny text-right">Line profit</TableHead>
                  <TableHead className="text-right"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.items.map((it) => {
                  const lineProfit = (it.price - parseFloat(itemCosts[it.item_id] || 0)) * it.qty;
                  return (
                    <TableRow key={it.item_id} className="border-zinc-200" data-testid={`line-item-${it.item_id}`}>
                      <TableCell>
                        <div className="font-medium">{it.name}</div>
                        <div className="text-xs text-zinc-500 font-mono-data">{it.sku}</div>
                      </TableCell>
                      <TableCell className="text-right tabular">{it.qty}</TableCell>
                      <TableCell className="text-right tabular">{eur(it.price)}</TableCell>
                      <TableCell className="text-right">
                        <Input
                          data-testid={`item-cost-input-${it.item_id}`}
                          type="number"
                          step="0.01"
                          min="0"
                          value={itemCosts[it.item_id] ?? ""}
                          onChange={(e) => setItemCosts({ ...itemCosts, [it.item_id]: e.target.value })}
                          className="h-9 w-28 ml-auto text-right tabular bg-amber-50/40 border-amber-200/60 focus:bg-white"
                        />
                      </TableCell>
                      <TableCell className={`text-right tabular font-semibold ${lineProfit >= 0 ? "text-[var(--profit)]" : "text-[var(--cost)]"}`}>
                        {eur(lineProfit)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <label className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-500 cursor-pointer">
                            <Checkbox
                              data-testid={`apply-master-checkbox-${it.item_id}`}
                              checked={!!applyToMaster[it.item_id]}
                              onCheckedChange={(v) => setApplyToMaster({ ...applyToMaster, [it.item_id]: !!v })}
                            />
                            Save as default
                          </label>
                          <Button
                            data-testid={`item-cost-save-${it.item_id}`}
                            size="sm"
                            variant="outline"
                            onClick={() => saveItemCost(it.item_id)}
                          >
                            <Save className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        </div>

        {/* Right: financial summary */}
        <div className="space-y-6">
          <Card className="p-6 border-zinc-200 shadow-none" data-testid="financial-summary-card">
            <div className="label-tiny mb-4">Financial summary</div>
            <dl className="space-y-3 text-sm">
              <Row label="Subtotal" value={eur(order.subtotal)} />
              <Row label="Shipping charged" value={eur(order.shipping_amount_charged)} />
              <Row label="Discount" value={eur(-Math.abs(order.discount_amount || 0))} />
              <Row label="Tax" value={eur(order.tax_amount)} muted />
              <Row label="Grand total" value={eur(order.grand_total)} bold />
            </dl>
          </Card>

          <Card className="p-6 border-zinc-200 shadow-none" data-testid="costs-card">
            <div className="label-tiny mb-4">Your costs</div>
            <div className="space-y-4">
              <div>
                <Label className="label-tiny">Actual shipping cost (€)</Label>
                <Input
                  data-testid="order-detail-edit-shipping-input"
                  type="number" step="0.01" min="0"
                  value={shipping}
                  onChange={(e) => setShipping(e.target.value)}
                  className="mt-1.5 bg-amber-50/40 border-amber-200/60 focus:bg-white tabular"
                />
              </div>
              <div>
                <Label className="label-tiny">Handling cost (€)</Label>
                <Input
                  data-testid="order-detail-edit-handling-input"
                  type="number" step="0.01" min="0"
                  value={handling}
                  onChange={(e) => setHandling(e.target.value)}
                  className="mt-1.5 bg-amber-50/40 border-amber-200/60 focus:bg-white tabular"
                />
              </div>
              <Button
                onClick={saveOrderCosts}
                disabled={savingCosts}
                data-testid="order-detail-save-costs-button"
                className="w-full bg-zinc-900 hover:bg-zinc-800 text-white"
              >
                {savingCosts ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save costs"}
              </Button>
            </div>
          </Card>

          <Card className="p-6 border-zinc-200 shadow-none" data-testid="profit-breakdown-card">
            <div className="label-tiny mb-4">Profit breakdown</div>
            <dl className="space-y-3 text-sm">
              <Row label="Net revenue" value={eur(p.revenue)} />
              <Row label="Items cost" value={eur(-p.items_cost)} muted />
              <Row label="Shipping cost" value={eur(-(order.shipping_cost || 0))} muted />
              <Row label="Handling cost" value={eur(-(order.handling_cost || 0))} muted />
              {order.source === "mirakl" && (
                <Row label="Marketplace commission" value={eur(-(order.marketplace_commission || 0))} muted />
              )}
              <div className="border-t border-zinc-200 pt-3">
                <Row
                  label="Profit"
                  value={eur(p.profit)}
                  bold
                  accent={p.profit >= 0 ? "profit" : "cost"}
                />
              </div>
            </dl>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, bold, muted, accent }) {
  const colors = { profit: "text-[var(--profit)]", cost: "text-[var(--cost)]", default: "text-zinc-900" };
  return (
    <div className="flex items-center justify-between">
      <dt className={`text-sm ${muted ? "text-zinc-500" : "text-zinc-600"}`}>{label}</dt>
      <dd className={`tabular ${bold ? "font-display font-bold text-base" : "text-sm"} ${colors[accent || "default"]}`}>{value}</dd>
    </div>
  );
}
