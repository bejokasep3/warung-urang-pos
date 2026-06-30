"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard, Package, Boxes, Users, ReceiptText, Webhook, LogOut, Store, Building2, Wallet,
} from "lucide-react";
import { APP_NAME } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { Spinner } from "@/components/ui";
import { BranchProvider, useBranch } from "@/lib/branch";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/products", label: "Products", icon: Package },
  { href: "/inventory", label: "Inventory", icon: Boxes },
  { href: "/staff", label: "Staff", icon: Users },
  { href: "/transactions", label: "Transactions", icon: ReceiptText },
  { href: "/webhooks", label: "Webhook", icon: Webhook },
  { href: "/keuangan", label: "Finance", icon: Wallet },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState<string | null>(null);

  useEffect(() => {
    const sb = supabase();
    sb.auth.getUser().then(async ({ data }) => {
      if (!data.user) { router.replace("/login"); return; }
      const { data: profile } = await sb
        .from("profiles").select("display_name, role, is_active").eq("id", data.user.id).single();
      if (!profile || !profile.is_active) {
        await sb.auth.signOut();
        router.replace("/login");
        return;
      }
      if (profile.role === "owner") {
        router.replace("/owner");
        return;
      }
      if (profile.role !== "admin") {
        await sb.auth.signOut();
        router.replace("/login");
        return;
      }
      setDisplayName(profile.display_name);
    });
  }, [router]);

  if (!displayName) {
    return <main className="flex flex-1 items-center justify-center"><Spinner /></main>;
  }

  return (
    <BranchProvider>
      <Shell displayName={displayName}>{children}</Shell>
    </BranchProvider>
  );
}

function BranchSwitcher() {
  const { branches, branchId, setBranchId, isSuper } = useBranch();
  const current = branches.find((b) => b.id === branchId);
  if (!isSuper) {
    return (
      <div className="flex items-center gap-2 px-1 text-xs text-zinc-400">
        <Building2 size={13} className="text-emerald-400" />
        <span className="truncate font-medium">{current?.name ?? "—"}</span>
      </div>
    );
  }
  return (
    <select
      value={branchId ?? ""}
      onChange={(e) => setBranchId(e.target.value)}
      className="w-full border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
    >
      {branches.map((b) => (
        <option key={b.id} value={b.id}>{b.name}</option>
      ))}
    </select>
  );
}

function Shell({ displayName, children }: { displayName: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isSuper } = useBranch();

  async function handleLogout() {
    await supabase().auth.signOut();
    router.replace("/login");
  }

  const nav = isSuper
    ? [...NAV, { href: "/branches", label: "Branches", icon: Building2 }]
    : NAV;

  return (
    <div className="flex min-h-screen w-full flex-col md:flex-row">
      {/* Sidebar desktop */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 md:flex">
        <div className="flex items-center gap-2 border-b border-zinc-800 px-4 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-none bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
            <Store size={16} />
          </div>
          <span className="font-bold tracking-tight text-zinc-100">{APP_NAME}</span>
        </div>
        <div className="border-b border-zinc-800 p-3">
          <BranchSwitcher />
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {nav.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`flex items-center gap-2.5 border-l-2 px-3 py-2 text-sm font-medium transition-colors ${
                pathname.startsWith(href)
                  ? "border-emerald-500 bg-emerald-500/10 text-emerald-400"
                  : "border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <Icon size={16} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-zinc-800 p-3">
          <p className="mb-2 px-3 text-xs text-zinc-500">
            Signed in as <b className="text-zinc-300">{displayName}</b>
          </p>
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-2.5 rounded-none px-3 py-2 text-sm font-medium text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
          >
            <LogOut size={16} />
            Sign out
          </button>
        </div>
      </aside>

      {/* Header mobile */}
      <header className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950 px-4 py-3 md:hidden">
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-none bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
            <Store size={14} />
          </div>
          <span className="font-bold tracking-tight text-zinc-100">{APP_NAME}</span>
        </div>
        <div className="min-w-0 flex-1"><BranchSwitcher /></div>
        <button onClick={handleLogout} className="shrink-0 p-1 text-zinc-500 hover:text-zinc-300">
          <LogOut size={18} />
        </button>
      </header>

      <main className="flex-1 overflow-x-hidden p-4 pb-20 md:p-6 md:pb-6">{children}</main>

      {/* Bottom nav mobile */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-zinc-800 bg-zinc-950/90 backdrop-blur md:hidden">
        {nav.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium ${
              pathname.startsWith(href) ? "text-emerald-400" : "text-zinc-500"
            }`}
          >
            <Icon size={18} />
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
