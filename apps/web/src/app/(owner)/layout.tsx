"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Store,
  Building2,
  Search,
  LogOut,
  Shield,
  Wallet,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Spinner } from "@/components/ui";
import { CommandSearchDialog } from "@/components/shell/command-search-dialog";

const OWNER_PRIMARY_TABS = [
  { id: "overview", label: "Overview", href: "/owner", matches: ["/owner"] },
  { id: "branches", label: "Branches", href: "/branches", matches: ["/branches"] },
  { id: "finance", label: "Finance", href: "/keuangan", matches: ["/keuangan"] },
];

export default function OwnerLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  useEffect(() => {
    const sb = supabase();
    sb.auth.getUser().then(async ({ data }) => {
      if (!data.user) {
        router.replace("/login");
        return;
      }
      const { data: profile } = await sb
        .from("profiles")
        .select("display_name, role, is_active")
        .eq("id", data.user.id)
        .single();

      if (!profile || !profile.is_active) {
        await sb.auth.signOut();
        router.replace("/login");
        return;
      }
      if (profile.role === "admin") {
        router.replace("/dashboard");
        return;
      }
      if (profile.role !== "owner") {
        await sb.auth.signOut();
        router.replace("/login");
        return;
      }
      setDisplayName(profile.display_name);
    });
  }, [router]);

  // Global Ctrl+K / Cmd+K listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  async function handleLogout() {
    await supabase().auth.signOut();
    router.replace("/login");
  }

  if (!displayName) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas">
        <Spinner />
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-rapport-canvas text-ink flex flex-col antialiased selection:bg-warung/20 selection:text-ink">
      {/* Top Header */}
      <header className="sticky top-0 z-30 px-3 md:px-6 pt-3 pb-2">
        <div className="max-w-[1440px] mx-auto bg-white/90 backdrop-blur-md border border-border-hairline rounded-2xl md:rounded-full px-3 sm:px-4 py-2 shadow-bento flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-3">
          {/* Row 1 on Mobile: Brand + Owner Label + Mobile Right Controls */}
          <div className="flex items-center justify-between w-full md:w-auto gap-2.5 shrink-0">
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/owner"
                className="w-8 h-8 md:w-9 md:h-9 rounded-xl bg-ink text-target flex items-center justify-center font-extrabold text-xs md:text-sm tracking-tight shadow-sm hover:scale-105 transition-transform"
                title="Warung Urang Owner Portal"
              >
                W
              </Link>
              <div className="hidden sm:block leading-tight">
                <div className="font-extrabold text-sm tracking-tight text-ink">
                  warung urang
                </div>
                <div className="text-[11px] font-medium text-ink-muted">
                  Owner Workspace
                </div>
              </div>

              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-ink text-target text-[10px] md:text-[11px] font-bold border border-target/30">
                <Shield className="w-3 h-3 text-target" />
                <span>Read-Only</span>
              </span>
            </div>

            {/* Mobile-only logout button */}
            <div className="flex items-center gap-2 shrink-0 md:hidden">
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-surface-subtle text-ink"
                title="Sign Out"
              >
                <LogOut className="w-3.5 h-3.5 text-konter" />
                <span className="text-[11px]">Keluar</span>
              </button>
            </div>
          </div>

          {/* 4 Nav Pill Tabs: Full width horizontal scroll strip on mobile, centered on desktop */}
          <nav
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 px-0.5 w-full md:w-auto border-t md:border-t-0 border-stone-200/50 pt-1.5 md:pt-0"
            aria-label="Owner Navigation"
          >
            {OWNER_PRIMARY_TABS.map((tab) => {
              const isActive = tab.matches.some((m) => pathname.startsWith(m));
              return (
                <Link
                  key={tab.id}
                  href={tab.href}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all duration-150 shrink-0 ${
                    isActive
                      ? "bg-ink text-white shadow-sm font-bold"
                      : "text-ink-muted hover:text-ink hover:bg-black/[0.04] bg-stone-100/70 md:bg-transparent"
                  }`}
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>

          {/* Right Controls (Desktop only) */}
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <span className="text-xs font-semibold text-ink-muted hidden md:inline">
              {displayName}
            </span>

            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-surface-subtle hover:bg-konter-soft hover:text-konter transition-colors cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Shell */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto px-4 md:px-6 pt-3 pb-24 lg:pb-10 flex gap-5">
        {/* Floating Dark Left Dock (Desktop) */}
        <aside className="hidden lg:flex flex-col items-center justify-between py-4 px-2 w-14 rounded-full bg-ink text-white shadow-dock h-[440px] sticky top-24 shrink-0">
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer"
              title="Command Search (⌘K)"
            >
              <Search className="w-4 h-4" />
            </button>

            <Link
              href="/owner"
              className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors"
              title="Network Overview"
            >
              <Store className="w-4 h-4" />
            </Link>

            <Link
              href="/branches"
              className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors"
              title="Branches Comparison"
            >
              <Building2 className="w-4 h-4" />
            </Link>

            <Link
              href="/keuangan"
              className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors"
              title="Network Finance"
            >
              <Wallet className="w-4 h-4" />
            </Link>
          </div>
        </aside>

        {/* Dynamic Center Zone */}
        <main className="flex-1 min-w-0 space-y-5">{children}</main>
      </div>

      {/* Global Command Search Dialog */}
      <CommandSearchDialog
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
      />
    </div>
  );
}
