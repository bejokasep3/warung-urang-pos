"use client";

import { type ReactNode, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes } from "react";
import { X } from "lucide-react";

export function Card({ title, action, children, className = "" }: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-none border border-zinc-800 bg-zinc-900 ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
          {title && (
            typeof title === "string"
              ? <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">{title}</h2>
              : <div className="min-w-0 flex-1">{title}</div>
          )}
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </div>
  );
}

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

const buttonStyles: Record<ButtonVariant, string> = {
  primary: "bg-emerald-600 text-white hover:bg-emerald-500",
  secondary: "border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800",
  danger: "bg-red-600 text-white hover:bg-red-500",
  ghost: "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200",
};

export function Button({ variant = "primary", className = "", ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-none px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${buttonStyles[variant]} ${className}`}
      {...props}
    />
  );
}

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded-none border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 ${className}`}
      {...props}
    />
  );
}

export function Select({ className = "", children, ...props }:
  SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select
      className={`w-full rounded-none border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
        {label}
      </span>
      {children}
    </label>
  );
}

export function Modal({ open, title, onClose, children }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-none border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/50"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <h2 className="text-sm font-semibold text-zinc-200">{title}</h2>
          <button onClick={onClose} className="rounded-none p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300">
            <X size={16} />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

const badgeStyles: Record<string, string> = {
  green: "bg-emerald-500/10 text-emerald-400 ring-emerald-500/30",
  yellow: "bg-amber-500/10 text-amber-400 ring-amber-500/30",
  red: "bg-red-500/10 text-red-400 ring-red-500/30",
  gray: "bg-zinc-500/10 text-zinc-400 ring-zinc-500/30",
  blue: "bg-sky-500/10 text-sky-400 ring-sky-500/30",
};

export function Badge({ color = "gray", children }: { color?: keyof typeof badgeStyles; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-none px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${badgeStyles[color]}`}>
      {children}
    </span>
  );
}

export function Lightbox({ url, onClose }: { url: string | null; onClose: () => void }) {
  if (!url) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4"
      onClick={onClose}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt="Photo preview"
        className="max-h-[90vh] max-w-full border border-zinc-700 object-contain"
      />
      <button
        onClick={onClose}
        className="absolute right-4 top-4 border border-zinc-700 bg-zinc-900 p-2 text-zinc-300 hover:bg-zinc-800"
        aria-label="Close"
      >
        <X size={18} />
      </button>
    </div>
  );
}

export function StatCard({ label, value, sub, highlight, accent }: {
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
  accent?: "amber" | "emerald";
}) {
  const containerClass = highlight
    ? "border-amber-500/40 bg-amber-500/10"
    : accent === "amber"
    ? "border-amber-900/40 bg-amber-950/10"
    : accent === "emerald"
    ? "border-emerald-900/40 bg-emerald-950/10"
    : "border-zinc-800 bg-zinc-900";
  const valueClass =
    accent === "amber" ? "text-amber-100" : accent === "emerald" ? "text-emerald-100" : "text-zinc-100";
  return (
    <div className={`border p-4 ${containerClass}`}>
      <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">{label}</p>
      <p className={`mt-1 font-mono text-xl font-bold tabular-nums ${valueClass}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex justify-center py-10">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-700 border-t-emerald-500" />
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return <p className="py-8 text-center text-sm text-zinc-500">{message}</p>;
}

export const tableClass = "w-full text-left text-sm";
export const thClass = "border-b border-zinc-800 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-zinc-500";
export const tdClass = "border-b border-zinc-800/60 px-3 py-2 text-zinc-300";
