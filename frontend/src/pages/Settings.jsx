import React, { useEffect, useState } from "react";
import api, { fmtDate } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Loader2, ShieldCheck, AlertCircle, ExternalLink } from "lucide-react";
import { toast } from "sonner";

export default function Settings() {
  const [form, setForm] = useState({
    store_url: "",
    consumer_key: "",
    consumer_secret: "",
    access_token: "",
    access_token_secret: "",
    auto_sync_enabled: true,
    signature_method: "HMAC-SHA1",
    mirakl_enabled: false,
    mirakl_base_url: "",
    mirakl_api_key: "",
    mirakl_label: "Worten",
  });
  const [meta, setMeta] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/settings");
      setForm((f) => ({
        ...f,
        store_url: data.store_url || "",
        consumer_key: data.consumer_key || "",
        access_token: data.access_token || "",
        auto_sync_enabled: data.auto_sync_enabled ?? true,
        signature_method: data.signature_method || "HMAC-SHA1",
        mirakl_enabled: data.mirakl_enabled ?? false,
        mirakl_base_url: data.mirakl_base_url || "",
        mirakl_label: data.mirakl_label || "Worten",
        consumer_secret: "",
        access_token_secret: "",
        mirakl_api_key: "",
      }));
      setMeta({
        consumer_secret_set: data.consumer_secret_set,
        access_token_secret_set: data.access_token_secret_set,
        mirakl_api_key_set: data.mirakl_api_key_set,
        last_sync_at: data.last_sync_at,
        last_sync_status: data.last_sync_status,
        last_sync_message: data.last_sync_message,
        last_mirakl_sync_at: data.last_mirakl_sync_at,
        last_mirakl_sync_status: data.last_mirakl_sync_status,
        last_mirakl_sync_message: data.last_mirakl_sync_message,
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const save = async (e) => {
    e?.preventDefault();
    setSaving(true);
    try {
      const payload = { ...form };
      // Keep existing secrets if user left blank
      if (!payload.consumer_secret) delete payload.consumer_secret;
      if (!payload.access_token_secret) delete payload.access_token_secret;
      // Backend requires those though; if missing and not previously set -> error
      if (!meta.consumer_secret_set && !payload.consumer_secret) {
        toast.error("Consumer Secret is required");
        return;
      }
      if (!meta.access_token_secret_set && !payload.access_token_secret) {
        toast.error("Access Token Secret is required");
        return;
      }
      // Fill blanks with placeholder (backend Model needs them). We'll re-fetch existing.
      if (!payload.consumer_secret) payload.consumer_secret = "__KEEP__";
      if (!payload.access_token_secret) payload.access_token_secret = "__KEEP__";
      if (!payload.mirakl_api_key) payload.mirakl_api_key = "__KEEP__";
      await api.put("/settings", payload);
      toast.success("Settings saved");
      await load();
    } catch (e) {
      toast.error(e.response?.data?.detail || e.message);
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      // Build payload from current form values so the user doesn't have to save first.
      const payload = { ...form };
      if (!payload.consumer_secret) payload.consumer_secret = "__KEEP__";
      if (!payload.access_token_secret) payload.access_token_secret = "__KEEP__";
      const { data } = await api.post("/settings/test-connection", payload);
      setTestResult(data);
      if (data.ok) toast.success("Connection successful");
      else toast.error(data.error || "Connection failed");
    } catch (e) {
      const err = e.response?.data?.detail || e.message;
      setTestResult({ ok: false, error: err });
      toast.error(err);
    } finally {
      setTesting(false);
    }
  };

  if (loading) return <div className="p-12 grid place-items-center"><Loader2 className="animate-spin" /></div>;

  return (
    <div className="space-y-6 max-w-3xl" data-testid="settings-page">
      <div>
        <div className="label-tiny">Configuration</div>
        <h1 className="font-display text-4xl font-bold tracking-tight mt-1">Settings</h1>
        <p className="text-sm text-zinc-500 mt-2">
          Magento 2 REST API credentials. Use an Integration in Magento Admin →
          {" "}System → Extensions → Integrations to obtain OAuth 1.0a keys.
        </p>
      </div>

      <form onSubmit={save}>
        <Card className="p-6 border-zinc-200 shadow-none space-y-5">
          <div>
            <Label className="label-tiny">Store base URL</Label>
            <Input
              data-testid="settings-store-url-input"
              value={form.store_url}
              onChange={(e) => setForm({ ...form, store_url: e.target.value })}
              placeholder="https://your-store.com"
              className="mt-1.5"
              required
            />
            <div className="text-xs text-zinc-500 mt-1">Without trailing path. We will call /rest/V1 endpoints.</div>
          </div>

          <div className="grid md:grid-cols-2 gap-5">
            <div>
              <Label className="label-tiny">Consumer Key</Label>
              <Input
                data-testid="settings-consumer-key-input"
                value={form.consumer_key}
                onChange={(e) => setForm({ ...form, consumer_key: e.target.value })}
                className="mt-1.5 font-mono-data"
                required
              />
            </div>
            <div>
              <Label className="label-tiny">Consumer Secret {meta.consumer_secret_set && <span className="text-zinc-400 normal-case font-normal">(saved — leave blank to keep)</span>}</Label>
              <Input
                data-testid="settings-consumer-secret-input"
                type="password"
                value={form.consumer_secret}
                onChange={(e) => setForm({ ...form, consumer_secret: e.target.value })}
                className="mt-1.5 font-mono-data"
                placeholder={meta.consumer_secret_set ? "••••••••" : ""}
              />
            </div>
            <div>
              <Label className="label-tiny">Access Token</Label>
              <Input
                data-testid="settings-access-token-input"
                value={form.access_token}
                onChange={(e) => setForm({ ...form, access_token: e.target.value })}
                className="mt-1.5 font-mono-data"
                required
              />
            </div>
            <div>
              <Label className="label-tiny">Access Token Secret {meta.access_token_secret_set && <span className="text-zinc-400 normal-case font-normal">(saved — leave blank to keep)</span>}</Label>
              <Input
                data-testid="settings-access-token-secret-input"
                type="password"
                value={form.access_token_secret}
                onChange={(e) => setForm({ ...form, access_token_secret: e.target.value })}
                className="mt-1.5 font-mono-data"
                placeholder={meta.access_token_secret_set ? "••••••••" : ""}
              />
            </div>
          </div>

          <div className="pt-4 border-t border-zinc-200">
            <Label className="label-tiny">OAuth signature method</Label>
            <div className="text-xs text-zinc-500 mt-1 mb-3">
              Magento 2 default is <span className="font-mono-data">HMAC-SHA1</span>. Switch to SHA256 only if your Integration was explicitly configured that way.
            </div>
            <div className="flex gap-2" data-testid="settings-signature-method">
              {["HMAC-SHA1", "HMAC-SHA256"].map((m) => (
                <button
                  key={m}
                  type="button"
                  data-testid={`signature-method-${m}`}
                  onClick={() => setForm({ ...form, signature_method: m })}
                  className={`px-3 py-2 rounded-md text-sm font-mono-data border transition-colors ${
                    form.signature_method === m
                      ? "bg-zinc-900 text-white border-zinc-900"
                      : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-zinc-200">
            <div>
              <Label className="label-tiny">Automatic sync</Label>
              <div className="text-sm text-zinc-600 mt-1">Pull new orders every 15 minutes.</div>
            </div>
            <Switch
              data-testid="settings-auto-sync-switch"
              checked={form.auto_sync_enabled}
              onCheckedChange={(v) => setForm({ ...form, auto_sync_enabled: v })}
            />
          </div>

          <div className="flex items-center gap-3 pt-2">
            <Button type="submit" disabled={saving} className="bg-zinc-900 hover:bg-zinc-800 text-white" data-testid="settings-api-save-button">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save settings"}
            </Button>
            <Button type="button" variant="outline" onClick={test} disabled={testing} data-testid="settings-test-connection-button">
              {testing ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <ExternalLink className="w-4 h-4 mr-2" />}
              Test connection
            </Button>
          </div>

          {testResult && (
            <div
              data-testid="settings-test-result"
              className={`text-sm px-3 py-2 rounded-md border ${testResult.ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-800"}`}
            >
              {testResult.ok ? (
                <div className="flex items-center gap-2"><ShieldCheck className="w-4 h-4" /> Connection successful.</div>
              ) : (
                <div className="flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {testResult.error || "Connection failed"}</div>
              )}
            </div>
          )}
        </Card>

        {/* Mirakl marketplace */}
        <Card className="p-6 border-zinc-200 shadow-none mt-6 space-y-5" data-testid="mirakl-settings-card">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="label-tiny">Marketplace (Mirakl)</div>
              <h2 className="font-display text-xl font-semibold mt-1">Worten / Mirakl integration</h2>
              <p className="text-sm text-zinc-500 mt-1 max-w-xl">
                Import your marketplace orders via the Mirakl Seller API. Get your API key from the
                Worten Seller Center → Settings → API. Marketplace commission (when returned by the
                API) is automatically deducted from order profit.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-zinc-500">Enabled</span>
              <Switch
                data-testid="settings-mirakl-enabled-switch"
                checked={form.mirakl_enabled}
                onCheckedChange={(v) => setForm({ ...form, mirakl_enabled: v })}
              />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-5">
            <div>
              <Label className="label-tiny">Mirakl API base URL</Label>
              <Input
                data-testid="settings-mirakl-base-url-input"
                value={form.mirakl_base_url}
                onChange={(e) => setForm({ ...form, mirakl_base_url: e.target.value })}
                placeholder="https://marketplace.worten.com"
                className="mt-1.5"
                disabled={!form.mirakl_enabled}
              />
              <div className="text-xs text-zinc-500 mt-1">Without trailing path. We call /api/orders.</div>
            </div>
            <div>
              <Label className="label-tiny">Marketplace label</Label>
              <Input
                data-testid="settings-mirakl-label-input"
                value={form.mirakl_label}
                onChange={(e) => setForm({ ...form, mirakl_label: e.target.value })}
                placeholder="Worten"
                className="mt-1.5"
                disabled={!form.mirakl_enabled}
              />
              <div className="text-xs text-zinc-500 mt-1">Shown as the order origin badge.</div>
            </div>
            <div className="md:col-span-2">
              <Label className="label-tiny">
                API key{" "}
                {meta.mirakl_api_key_set && (
                  <span className="text-zinc-400 normal-case font-normal">(saved — leave blank to keep)</span>
                )}
              </Label>
              <Input
                data-testid="settings-mirakl-api-key-input"
                type="password"
                value={form.mirakl_api_key}
                onChange={(e) => setForm({ ...form, mirakl_api_key: e.target.value })}
                placeholder={meta.mirakl_api_key_set ? "••••••••••••••••" : "Paste your Mirakl API key"}
                className="mt-1.5 font-mono-data"
                disabled={!form.mirakl_enabled}
              />
            </div>
          </div>

          {meta.last_mirakl_sync_at && (
            <div className="text-xs text-zinc-500 pt-2 border-t border-zinc-200">
              Last Mirakl sync: {fmtDate(meta.last_mirakl_sync_at)} —{" "}
              <span className={meta.last_mirakl_sync_status === "success" ? "text-[var(--profit)]" : "text-[var(--cost)]"}>
                {meta.last_mirakl_sync_status}
              </span>
              {meta.last_mirakl_sync_message && <span> · {meta.last_mirakl_sync_message}</span>}
            </div>
          )}
        </Card>
      </form>

      {meta.last_sync_at && (
        <Card className="p-6 border-zinc-200 shadow-none" data-testid="last-sync-card">
          <div className="label-tiny mb-2">Last sync</div>
          <div className="text-sm">{fmtDate(meta.last_sync_at)} —
            <span className={`ml-1 ${meta.last_sync_status === "success" ? "text-[var(--profit)]" : "text-[var(--cost)]"}`}>
              {meta.last_sync_status}
            </span>
          </div>
          {meta.last_sync_message && <div className="text-xs text-zinc-500 mt-1">{meta.last_sync_message}</div>}
        </Card>
      )}
    </div>
  );
}
