"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Search, ArrowRight, LayoutDashboard, TrendingUp, ReceiptText, Package, Boxes, Wallet, Webhook, Users, Building2, type LucideIcon } from "lucide-react";

interface CommandItem {
  id: string;
  label: string;
  sub: string;
  href: string;
  icon: LucideIcon;
}

const COMMANDS: CommandItem[] = [
  { id: "dashboard", label: "Overview Dashboard", sub: "KPIs, revenue performance, digital wallets", href: "/dashboard", icon: LayoutDashboard },
  { id: "daily-profit", label: "Daily Profit Detail", sub: "Warung & Konter profit breakdown by date", href: "/daily-profit", icon: TrendingUp },
  { id: "transactions", label: "Transactions Ledger", sub: "Warung retail & Konter digital sales", href: "/transactions", icon: ReceiptText },
  { id: "products", label: "Catalog & Products", sub: "SKUs, fixed pricing & fee tiers", href: "/products", icon: Package },
  { id: "inventory", label: "FIFO Inventory", sub: "Stock batches, unit costs & restock", href: "/inventory", icon: Boxes },
  { id: "keuangan", label: "Finance & Reconciliation", sub: "Dual registers, cashflow & DANA PDF", href: "/keuangan", icon: Wallet },
  { id: "webhooks", label: "Webhooks Ingestion", sub: "Notification health & mutation logs", href: "/webhooks", icon: Webhook },
  { id: "staff", label: "Staff & Attendance", sub: "Shift verification, roles & PIN reset", href: "/staff", icon: Users },
  { id: "branches", label: "Store Branches", sub: "Branch overview & management", href: "/branches", icon: Building2 },
];

export function CommandSearchDialog({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const filtered = COMMANDS.filter(
    (c) =>
      c.label.toLowerCase().includes(query.toLowerCase()) ||
      c.sub.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-start justify-center pt-20 p-4">
      <div className="w-full max-w-lg bg-white rounded-bento border border-border-hairline shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center gap-3 px-5 py-3.5 border-b border-black/[0.06]">
          <Search className="w-4 h-4 text-ink-muted" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to page or module..."
            className="flex-1 text-sm bg-transparent focus:outline-none text-ink placeholder:text-ink-muted"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-semibold text-ink-muted hover:text-ink cursor-pointer"
          >
            ESC
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-3 space-y-1 text-xs">
          <div className="px-3 py-1.5 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
            Navigation Destinations
          </div>
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-ink-muted">
              No matching pages found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    router.push(item.href);
                    onClose();
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-2xl hover:bg-surface-subtle flex items-center justify-between text-ink transition-colors cursor-pointer group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-surface-subtle group-hover:bg-ink group-hover:text-white flex items-center justify-center text-ink transition-colors shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-xs truncate">{item.label}</div>
                      <div className="text-[11px] text-ink-muted truncate">{item.sub}</div>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-ink-muted opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
