"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard, Package, Boxes, Users, ReceiptText, Webhook, LogOut, Store, Building2, Wallet, Zap, MoreHorizontal,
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
  { href: "/digiflazz", label: "Digiflazz", icon: Zap },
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
      <div className="flex items-center gap-2 px-1 text-xs text-gray-600">
        <Building2 size={13} className="text-blue-600" />
        <span className="truncate font-medium">{current?.name ?? "—"}</span>
      </div>
    );
  }
  return (
    <select
      value={branchId ?? ""}
      onChange={(e) => setBranchId(e.target.value)}
      className="w-full border border-gray-300 bg-gray-50 px-2 py-1.5 text-xs text-gray-900 focus:border-blue-500 focus:outline-none"
    >
      {branches.map((b) => (
        <option key={b.id} value={b.id}>{b.name}</option>
      ))}
    </select>
  );
}

// Bottom-nav mobile hanya memuat 4 menu utama; sisanya lewat panel "More".
const MOBILE_MAIN_HREFS = ["/dashboard", "/transactions", "/keuangan", "/products"];

function Shell({ displayName, children }: { displayName: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isSuper } = useBranch();
  const [moreOpen, setMoreOpen] = useState(false);

  async function handleLogout() {
    await supabase().auth.signOut();
    router.replace("/login");
  }

  const nav = isSuper
    ? [...NAV, { href: "/branches", label: "Branches", icon: Building2 }]
    : NAV;
  const mobileMain = nav.filter((n) => MOBILE_MAIN_HREFS.includes(n.href));
  const mobileMore = nav.filter((n) => !MOBILE_MAIN_HREFS.includes(n.href));
  const moreActive = mobileMore.some((n) => pathname.startsWith(n.href));

  return (
    <div className="flex min-h-screen w-full flex-col md:flex-row">
      {/* Sidebar desktop */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-gray-200 bg-gray-50 md:flex">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white shadow-lg shadow-blue-600/20">
            <Store size={16} />
          </div>
          <span className="font-bold tracking-tight text-gray-900">{APP_NAME}</span>
        </div>
        <div className="border-b border-gray-200 p-3">
          <BranchSwitcher />
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {nav.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`flex items-center gap-2.5 border-l-2 px-3 py-2 text-sm font-medium transition-colors ${
                pathname.startsWith(href)
                  ? "border-blue-500 bg-blue-500/10 text-blue-600"
                  : "border-transparent text-gray-600 hover:bg-gray-100 hover:text-gray-800"
              }`}
            >
              <Icon size={16} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-gray-200 p-3">
          <p className="mb-2 px-3 text-xs text-gray-500">
            Signed in as <b className="text-gray-700">{displayName}</b>
          </p>
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-800"
          >
            <LogOut size={16} />
            Sign out
          </button>
        </div>
      </aside>

      {/* Header mobile */}
      <header className="flex items-center justify-between gap-2 border-b border-gray-200 bg-gray-50 px-4 py-3 md:hidden">
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white shadow-lg shadow-blue-600/20">
            <Store size={14} />
          </div>
          <span className="font-bold tracking-tight text-gray-900">{APP_NAME}</span>
        </div>
        <div className="min-w-0 flex-1"><BranchSwitcher /></div>
        <button onClick={handleLogout} className="shrink-0 p-1 text-gray-500 hover:text-gray-700">
          <LogOut size={18} />
        </button>
      </header>

      <main className="flex-1 overflow-x-hidden p-4 pb-20 md:p-6 md:pb-6">{children}</main>

      {/* Panel "More" mobile */}
      {moreOpen && (
        <div className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={() => setMoreOpen(false)}>
          <div
            className="absolute inset-x-0 bottom-14 grid grid-cols-3 gap-1 rounded-t-lg border-t border-gray-200 bg-white p-3 pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            {mobileMore.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={() => setMoreOpen(false)}
                className={`flex flex-col items-center gap-1 rounded-lg py-3 text-[11px] font-medium ${
                  pathname.startsWith(href) ? "bg-blue-500/10 text-blue-600" : "text-gray-600 hover:bg-gray-100"
                }`}
              >
                <Icon size={18} />
                {label}
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Bottom nav mobile */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-gray-200 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {mobileMain.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            onClick={() => setMoreOpen(false)}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium ${
              pathname.startsWith(href) && !moreOpen ? "text-blue-600" : "text-gray-500"
            }`}
          >
            <Icon size={18} />
            {label}
          </Link>
        ))}
        <button
          onClick={() => setMoreOpen((v) => !v)}
          className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium ${
            moreOpen || moreActive ? "text-blue-600" : "text-gray-500"
          }`}
        >
          <MoreHorizontal size={18} />
          More
        </button>
      </nav>
    </div>
  );
}
