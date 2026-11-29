"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Store,
  Building2,
  Bell,
  Search,
  Plus,
  Clock,
  Download,
  LogOut,
  ChevronDown,
  User,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Spinner } from "@/components/ui";
import { BranchProvider, useBranch } from "@/lib/branch";
import { CommandSearchDialog } from "@/components/shell/command-search-dialog";

const ADMIN_PRIMARY_TABS = [
  { id: "overview", label: "Overview", href: "/dashboard", matches: ["/dashboard"] },
  { id: "daily-profit", label: "Daily Profit", href: "/daily-profit", matches: ["/daily-profit"] },
  { id: "transactions", label: "Transactions", href: "/transactions", matches: ["/transactions"] },
  { id: "catalog", label: "Catalog", href: "/products", matches: ["/products", "/inventory"] },
  { id: "finance", label: "Finance", href: "/keuangan", matches: ["/keuangan"] },
  { id: "webhooks", label: "Webhooks", href: "/webhooks", matches: ["/webhooks"] },
  { id: "team", label: "Team", href: "/staff", matches: ["/staff", "/branches"] },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState<string | null>(null);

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
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas">
        <Spinner />
      </main>
    );
  }

  return (
    <BranchProvider>
      <AdminShell displayName={displayName}>{children}</AdminShell>
    </BranchProvider>
  );
}

function AdminShell({
  displayName,
  children,
}: {
  displayName: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { branches, branchId, setBranchId, viewAllBranches, setViewAllBranches, isSuper } = useBranch();
  const supportsAllBranches = pathname.startsWith("/dashboard") || pathname.startsWith("/daily-profit");
  const showAllBranches = supportsAllBranches && isSuper && viewAllBranches;

  const [isBranchOpen, setIsBranchOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [pendingWebhookCount, setPendingWebhookCount] = useState<number>(0);

  // Fetch pending review count
  useEffect(() => {
    async function fetchPendingCount() {
      try {
        let q = supabase()
          .from("transactions")
          .select("id", { count: "exact", head: true })
          .eq("status", "pending_review");

        if (branchId && !showAllBranches) {
          q = q.eq("branch_id", branchId);
        }

        const { count, error } = await q;
        if (!error && count !== null) {
          setPendingWebhookCount(count);
        }
      } catch {
        // Fallback gracefully
      }
    }
    fetchPendingCount();
    const interval = setInterval(fetchPendingCount, 15000);
    return () => clearInterval(interval);
  }, [branchId, showAllBranches]);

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

  const currentBranch = branches.find((b) => b.id === branchId);

  return (
    <div className="min-h-screen bg-rapport-canvas text-ink flex flex-col antialiased selection:bg-warung/20 selection:text-ink overflow-x-hidden">
      {/* Top Header */}
      <header className="sticky top-0 z-30 px-3 md:px-6 pt-3 pb-2">
        <div className="max-w-[1440px] mx-auto bg-white/90 backdrop-blur-md border border-border-hairline rounded-2xl md:rounded-full px-3 sm:px-4 py-2 shadow-bento flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-3">
          {/* Row 1 on Mobile: Brand + Branch Switcher + Mobile Quick Actions */}
          <div className="flex items-center justify-between w-full md:w-auto gap-2.5 shrink-0">
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/dashboard"
                className="w-8 h-8 md:w-9 md:h-9 rounded-xl bg-ink text-white flex items-center justify-center font-extrabold text-xs md:text-sm tracking-tight shadow-sm hover:scale-105 transition-transform"
                title="Warung Urang POS Home"
              >
                W
              </Link>
              <div className="hidden sm:block leading-tight">
                <div className="font-extrabold text-sm tracking-tight text-ink">
                  warung urang
                </div>
                <div className="text-[11px] font-medium text-ink-muted">
                  Admin Workspace
                </div>
              </div>

              {/* Branch Switcher Pill */}
              <div className="relative ml-1">
                {isSuper ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setIsBranchOpen(!isBranchOpen)}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-xs font-semibold text-ink transition-colors cursor-pointer"
                    >
                      {showAllBranches ? (
                        <Building2 className="w-3.5 h-3.5 text-konter" />
                      ) : (
                        <Store className="w-3.5 h-3.5 text-warung" />
                      )}
                      <span className="truncate max-w-[100px] sm:max-w-[120px]">
                        {showAllBranches ? "All Branches" : (currentBranch?.name ?? "Select Branch")}
                      </span>
                      <ChevronDown className="w-3 h-3 text-ink-muted" />
                    </button>

                    {isBranchOpen && (
                      <div className="absolute left-0 mt-2 w-56 bg-white rounded-2xl border border-border-hairline shadow-xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                        <div className="px-3 py-1.5 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                          {supportsAllBranches ? "Scope & Branch View" : "Switch Store Branch"}
                        </div>
                        {supportsAllBranches && (
                          <button
                            type="button"
                            onClick={() => {
                              setViewAllBranches(true);
                              setIsBranchOpen(false);
                            }}
                            className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer mb-0.5 ${
                              showAllBranches
                                ? "bg-ink text-white font-bold"
                                : "text-ink hover:bg-black/[0.04]"
                            }`}
                          >
                            <span className="flex items-center gap-1.5">
                              <Building2 className={`w-3.5 h-3.5 ${showAllBranches ? "text-target" : "text-konter"}`} />
                              All Branches
                            </span>
                            {showAllBranches && (
                              <span className="w-2 h-2 rounded-full bg-target" />
                            )}
                          </button>
                        )}
                        {branches.map((b) => {
                          const isSelected = !showAllBranches && b.id === branchId;
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => {
                                setBranchId(b.id);
                                setViewAllBranches(false);
                                setIsBranchOpen(false);
                              }}
                              className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                                isSelected
                                  ? "bg-surface-subtle text-ink font-bold"
                                  : "text-ink-muted hover:bg-black/[0.03] hover:text-ink"
                              }`}
                            >
                              <span>{b.name}</span>
                              {isSelected && (
                                <span className="w-2 h-2 rounded-full bg-warung" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-surface-subtle text-xs font-semibold text-ink">
                    <Store className="w-3.5 h-3.5 text-warung" />
                    <span className="truncate max-w-[100px] sm:max-w-[120px]">
                      {currentBranch?.name ?? "—"}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile-only right controls (Bell + Avatar) */}
            <div className="flex items-center gap-2 shrink-0 md:hidden">
              <Link
                href="/webhooks"
                className="relative w-8 h-8 rounded-full bg-surface-subtle flex items-center justify-center text-ink"
                title="Pending Webhook Reviews"
              >
                <Bell className="w-3.5 h-3.5" />
                {pendingWebhookCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-konter text-white text-[9px] font-bold flex items-center justify-center">
                    {pendingWebhookCount}
                  </span>
                )}
              </Link>

              <button
                type="button"
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="w-8 h-8 rounded-full bg-warung text-white text-xs font-bold flex items-center justify-center select-none shadow-sm cursor-pointer"
                title={`Signed in as ${displayName}`}
              >
                {displayName ? displayName.slice(0, 2).toUpperCase() : "AD"}
              </button>
            </div>
          </div>

          {/* 6 Horizontal Nav Pill Tabs: Full-width scrollable strip on mobile, centered on desktop */}
          <nav
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 px-0.5 w-full md:w-auto border-t md:border-t-0 border-stone-200/50 pt-1.5 md:pt-0"
            aria-label="Primary Navigation"
          >
            {ADMIN_PRIMARY_TABS.map((tab) => {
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
            {/* Pending Webhook Bell Button */}
            <Link
              href="/webhooks"
              className="relative w-9 h-9 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] flex items-center justify-center text-ink transition-colors"
              title="Pending Webhook Reviews"
            >
              <Bell className="w-4 h-4" />
              {pendingWebhookCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-konter text-white text-[10px] font-bold flex items-center justify-center">
                  {pendingWebhookCount}
                </span>
              )}
            </Link>

            {/* User Avatar + Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="w-9 h-9 rounded-full bg-warung text-white text-xs font-bold flex items-center justify-center select-none shadow-sm cursor-pointer hover:opacity-95 transition-opacity"
                title={`Signed in as ${displayName}`}
              >
                {displayName ? displayName.slice(0, 2).toUpperCase() : "AD"}
              </button>

              {isUserMenuOpen && (
                <div className="absolute right-0 mt-2 w-48 bg-white rounded-2xl border border-border-hairline shadow-xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                  <div className="px-3 py-2 border-b border-black/[0.06]">
                    <div className="text-xs font-bold text-ink truncate">
                      {displayName}
                    </div>
                    <div className="text-[10px] text-ink-muted">Admin User</div>
                  </div>
                  <Link
                    href="/dashboard"
                    onClick={() => setIsUserMenuOpen(false)}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-ink hover:bg-surface-subtle flex items-center gap-2"
                  >
                    <User className="w-3.5 h-3.5 text-ink-muted" />
                    <span>Workspace Dashboard</span>
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-konter hover:bg-konter-soft flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Shell: Left Pill Dock + Content Zone */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto px-4 md:px-6 pt-3 pb-24 lg:pb-10 flex gap-5">
        {/* Floating Dark Left Pill Dock (Desktop) */}
        <aside className="hidden lg:flex flex-col items-center justify-between py-4 px-2 w-14 rounded-full bg-ink text-white shadow-dock h-[520px] sticky top-24 shrink-0">
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer"
              title="Command Search (⌘K / Ctrl+K)"
            >
              <Search className="w-4 h-4" />
            </button>

            <Link
              href="/transactions"
              className="w-10 h-10 rounded-full bg-warung hover:bg-[#356653] flex items-center justify-center text-white shadow hover:scale-105 transition-all"
              title="Quick Record Sale"
            >
              <Plus className="w-4 h-4" />
            </Link>

            {isSuper && (
              <button
                type="button"
                onClick={() => {
                  if (branches.length > 0) {
                    if (supportsAllBranches && showAllBranches) {
                      setBranchId(branches[0].id);
                      setViewAllBranches(false);
                    } else {
                      const curIdx = branches.findIndex((b) => b.id === branchId);
                      if (supportsAllBranches && curIdx === branches.length - 1) {
                        setViewAllBranches(true);
                      } else {
                        const nextIdx = (curIdx + 1) % branches.length;
                        setBranchId(branches[nextIdx].id);
                        setViewAllBranches(false);
                      }
                    }
                  }
                }}
                className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer"
                title="Cycle Branch"
              >
                <Building2 className="w-4 h-4" />
              </button>
            )}

            <Link
              href="/webhooks"
              className="relative w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors"
              title="Pending Webhooks Review"
            >
              <Bell className="w-4 h-4" />
              {pendingWebhookCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-konter text-white text-[9px] font-bold flex items-center justify-center">
                  {pendingWebhookCount}
                </span>
              )}
            </Link>

            <Link
              href="/keuangan"
              className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors"
              title="Active Shift & Dual Cash Status"
            >
              <Clock className="w-4 h-4" />
            </Link>

            <Link
              href="/keuangan"
              className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center text-white/80 hover:text-white transition-colors"
              title="Export Excel Reports"
            >
              <Download className="w-4 h-4" />
            </Link>
          </div>
        </aside>

        {/* Dynamic Center Zone */}
        <main className="flex-1 min-w-0 space-y-5">{children}</main>
      </div>

      {/* Mobile Floating Bottom Dock */}
      <div className="lg:hidden fixed bottom-4 left-1/2 -translate-x-1/2 z-30 bg-ink text-white rounded-full px-4 py-2 shadow-dock flex items-center gap-4">
        <button
          type="button"
          onClick={() => setIsSearchOpen(true)}
          className="p-2 text-white/80 hover:text-white cursor-pointer"
          title="Search"
        >
          <Search className="w-4 h-4" />
        </button>
        <Link
          href="/transactions"
          className="w-9 h-9 rounded-full bg-warung flex items-center justify-center text-white shadow"
          title="Quick Sale"
        >
          <Plus className="w-4 h-4" />
        </Link>
        <Link
          href="/webhooks"
          className="relative p-2 text-white/80 hover:text-white"
          title="Webhooks"
        >
          <Bell className="w-4 h-4" />
          {pendingWebhookCount > 0 && (
            <span className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-konter text-white text-[9px] font-bold flex items-center justify-center">
              {pendingWebhookCount}
            </span>
          )}
        </Link>
        <Link
          href="/keuangan"
          className="p-2 text-target"
          title="Finance & Cash Registers"
        >
          <Clock className="w-4 h-4" />
        </Link>
      </div>

      {/* Global Command Search Dialog */}
      <CommandSearchDialog
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
      />
    </div>
  );
}
