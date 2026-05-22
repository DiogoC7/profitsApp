import React from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/AuthContext";
import {
  LayoutDashboard, ShoppingBag, Package, BarChart3, Settings, LogOut, LineChart,
} from "lucide-react";

const items = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true, testid: "nav-dashboard" },
  { to: "/orders", label: "Orders", icon: ShoppingBag, testid: "nav-orders" },
  { to: "/products", label: "Products", icon: Package, testid: "nav-products" },
  { to: "/reports", label: "Reports", icon: BarChart3, testid: "nav-reports" },
  { to: "/settings", label: "Settings", icon: Settings, testid: "nav-settings" },
];

export default function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen flex bg-[var(--bg)]" data-testid="app-shell">
      <aside className="w-64 shrink-0 bg-white border-r border-zinc-200 flex flex-col">
        <div className="px-6 py-6 flex items-center gap-2 border-b border-zinc-200">
          <div className="w-8 h-8 rounded-md bg-zinc-900 grid place-items-center">
            <LineChart className="w-4 h-4 text-white" strokeWidth={1.75} />
          </div>
          <div>
            <div className="font-display text-base font-bold tracking-tight">Margin OS</div>
            <div className="text-[10px] text-zinc-500 uppercase tracking-wider">Magento profit</div>
          </div>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-1">
          {items.map(({ to, label, icon: Icon, end, testid }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              data-testid={testid}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors ${
                  isActive
                    ? "bg-zinc-900 text-white"
                    : "text-zinc-700 hover:bg-zinc-100"
                }`
              }
            >
              <Icon className="w-4 h-4" strokeWidth={1.75} />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="p-3 border-t border-zinc-200">
          <div className="px-3 py-2 mb-2">
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Signed in as</div>
            <div className="text-sm font-medium truncate" data-testid="current-user-email">{user?.email}</div>
          </div>
          <button
            onClick={handleLogout}
            data-testid="logout-button"
            className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm text-zinc-700 hover:bg-zinc-100"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.75} />
            Log out
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-x-auto">
        <div className="max-w-[1600px] mx-auto px-8 py-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
