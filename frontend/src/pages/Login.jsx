import React, { useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/auth/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { formatErr } from "@/lib/api";
import { Loader2, LineChart } from "lucide-react";

export default function Login() {
  const { user, login, loading } = useAuth();
  const [email, setEmail] = useState("admin@example.com");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading) return <div className="min-h-screen grid place-items-center"><Loader2 className="animate-spin" /></div>;
  if (user) return <Navigate to="/" replace />;

  const onSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await login(email, password);
    } catch (e) {
      setError(formatErr(e.response?.data?.detail) || e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen grid md:grid-cols-2" data-testid="login-page">
      {/* Left visual pane */}
      <div className="hidden md:block relative overflow-hidden border-r border-zinc-200">
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{
            backgroundImage:
              "url(https://images.unsplash.com/photo-1482053450283-3e0b78b09a70?crop=entropy&cs=srgb&fm=jpg&q=85)",
          }}
        />
        <div className="absolute inset-0 bg-white/85" />
        <div className="relative h-full p-12 flex flex-col justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-md bg-zinc-900 grid place-items-center">
              <LineChart className="w-4 h-4 text-white" strokeWidth={1.75} />
            </div>
            <span className="font-display text-xl font-bold tracking-tight">Margin OS</span>
          </div>
          <div className="space-y-6">
            <h1 className="font-display text-5xl font-bold leading-[1.05] tracking-tight">
              Know the profit
              <br />
              of every order.
            </h1>
            <p className="text-sm text-zinc-600 max-w-md">
              Sync Magento orders. Enter product costs once. See real margins, shipping spend, and
              top performers — all in euros.
            </p>
            <div className="grid grid-cols-3 gap-4 pt-8 max-w-md">
              {["Orders synced", "Costs tracked", "Profit revealed"].map((t, i) => (
                <div key={i} className="border-t border-zinc-300 pt-3">
                  <div className="label-tiny">0{i + 1}</div>
                  <div className="text-sm font-medium mt-1">{t}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="text-xs text-zinc-500">Magento 2.4.7 · OAuth 1.0a</div>
        </div>
      </div>

      {/* Right form */}
      <div className="flex items-center justify-center p-6">
        <Card className="w-full max-w-md p-10 border-zinc-200 shadow-none">
          <div className="space-y-2 mb-8">
            <div className="label-tiny">Admin access</div>
            <h2 className="font-display text-3xl font-bold tracking-tight">Sign in</h2>
            <p className="text-sm text-zinc-500">Enter your credentials to continue.</p>
          </div>
          <form className="space-y-5" onSubmit={onSubmit}>
            <div className="space-y-2">
              <Label htmlFor="email" className="label-tiny">Email</Label>
              <Input
                id="email"
                data-testid="login-email-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="h-11"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password" className="label-tiny">Password</Label>
              <Input
                id="password"
                data-testid="login-password-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="h-11"
              />
            </div>
            {error && (
              <div data-testid="login-error" className="text-sm text-[var(--cost)] bg-[var(--cost-bg)] px-3 py-2 rounded-md">
                {error}
              </div>
            )}
            <Button
              data-testid="login-form-submit-button"
              type="submit"
              disabled={busy}
              className="w-full h-11 bg-zinc-900 hover:bg-zinc-800 text-white"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Sign in →"}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
