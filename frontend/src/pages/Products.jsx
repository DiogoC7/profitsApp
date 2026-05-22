import React, { useEffect, useState } from "react";
import api, { eur, fmtDate } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Search, Save, Loader2, Package } from "lucide-react";
import { toast } from "sonner";

export default function Products() {
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [edits, setEdits] = useState({});

  const load = async (q = "") => {
    setLoading(true);
    try {
      const { data } = await api.get("/products", { params: q ? { search: q } : {} });
      setProducts(data);
      const e = {};
      data.forEach((p) => (e[p.sku] = String(p.default_cost ?? 0)));
      setEdits(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const save = async (sku) => {
    try {
      await api.patch(`/products/${encodeURIComponent(sku)}`, { default_cost: parseFloat(edits[sku] || 0) });
      toast.success(`Cost saved for ${sku}`);
      await load(search);
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    }
  };

  return (
    <div className="space-y-6" data-testid="products-page">
      <div>
        <div className="label-tiny">Master catalog</div>
        <h1 className="font-display text-4xl font-bold tracking-tight mt-1">Products</h1>
        <p className="text-sm text-zinc-500 mt-2">
          Set a default cost per SKU. New orders containing this product will pre-fill with this value (still editable).
        </p>
      </div>

      <Card className="p-4 border-zinc-200 shadow-none">
        <form onSubmit={(e) => { e.preventDefault(); load(search); }} className="flex gap-3 items-center">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <Input
              data-testid="products-search-input"
              placeholder="Search by SKU or name…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-10"
            />
          </div>
          <Button variant="outline" type="submit">Search</Button>
          <div className="ml-auto text-xs text-zinc-500 tabular">{products.length} products</div>
        </form>
      </Card>

      <Card className="border-zinc-200 shadow-none overflow-hidden">
        {loading ? (
          <div className="p-12 grid place-items-center text-zinc-400">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : products.length === 0 ? (
          <div className="p-16 text-center text-sm text-zinc-500">
            <Package className="w-8 h-8 mx-auto mb-3 opacity-40" strokeWidth={1.25} />
            No products yet. They will appear here automatically after the first order sync.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-200">
                <TableHead className="label-tiny">SKU</TableHead>
                <TableHead className="label-tiny">Name</TableHead>
                <TableHead className="label-tiny">Last updated</TableHead>
                <TableHead className="label-tiny text-right">Default cost (€)</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((p) => (
                <TableRow key={p.sku} className="border-zinc-200" data-testid={`product-row-${p.sku}`}>
                  <TableCell className="font-mono-data font-medium">{p.sku}</TableCell>
                  <TableCell>{p.name}</TableCell>
                  <TableCell className="text-zinc-500 text-xs">{fmtDate(p.updated_at)}</TableCell>
                  <TableCell className="text-right">
                    <Input
                      data-testid={`product-cost-input-${p.sku}`}
                      type="number" step="0.01" min="0"
                      value={edits[p.sku] ?? ""}
                      onChange={(e) => setEdits({ ...edits, [p.sku]: e.target.value })}
                      className="h-9 w-32 ml-auto text-right tabular bg-amber-50/40 border-amber-200/60 focus:bg-white"
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" onClick={() => save(p.sku)} data-testid={`product-save-${p.sku}`}>
                      <Save className="w-3.5 h-3.5" />
                    </Button>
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
