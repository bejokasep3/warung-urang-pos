"use client";

import { useEffect, type ReactNode, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes } from "react";
import { X } from "lucide-react";

export function Card({ title, action, children, className = "" }: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-lg border border-gray-200 bg-white ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-2 border-b border-gray-200 px-4 py-3">
          {title && (
            typeof title === "string"
              ? <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-700">{title}</h2>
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
  primary: "bg-blue-600 text-white hover:bg-blue-500",
  secondary: "border border-gray-300 bg-white text-gray-800 hover:bg-gray-100",
  danger: "bg-red-600 text-white hover:bg-red-500",
  ghost: "text-gray-600 hover:bg-gray-100 hover:text-gray-800",
};

export function Button({ variant = "primary", className = "", ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 ${buttonStyles[variant]} ${className}`}
      {...props}
    />
  );
}

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${className}`}
      {...props}
    />
  );
}

export function Select({ className = "", children, ...props }:
  SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select
      className={`w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-gray-500">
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
  // Escape untuk menutup + kunci scroll body selama modal terbuka
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-2xl shadow-black/50"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-gray-800">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-700">
            <X size={16} />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

const badgeStyles: Record<string, string> = {
  green: "bg-green-600/10 text-green-700 ring-green-600/30",
  yellow: "bg-amber-500/10 text-amber-600 ring-amber-500/30",
  red: "bg-red-500/10 text-red-600 ring-red-500/30",
  gray: "bg-gray-500/10 text-gray-600 ring-gray-400/30",
  blue: "bg-sky-500/10 text-sky-600 ring-sky-500/30",
};

export function Badge({ color = "gray", children }: { color?: keyof typeof badgeStyles; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-lg px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${badgeStyles[color]}`}>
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
        className="max-h-[90vh] max-w-full border border-gray-300 object-contain"
      />
      <button
        onClick={onClose}
        className="absolute right-4 top-4 border border-gray-300 bg-white p-2 text-gray-700 hover:bg-gray-100"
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
  accent?: "amber" | "blue";
}) {
  const containerClass = highlight
    ? "border-amber-500/40 bg-amber-500/10"
    : accent === "amber"
    ? "border-amber-200/60 bg-amber-50"
    : accent === "blue"
    ? "border-blue-200/60 bg-blue-50"
    : "border-gray-200 bg-white";
  const valueClass =
    accent === "amber" ? "text-amber-900" : accent === "blue" ? "text-blue-900" : "text-gray-900";
  return (
    <div className={`rounded-lg border p-4 ${containerClass}`}>
      <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">{label}</p>
      <p className={`mt-1 font-mono text-xl font-bold tabular-nums ${valueClass}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex justify-center py-10">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-gray-300 border-t-blue-600" />
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return <p className="py-8 text-center text-sm text-gray-500">{message}</p>;
}

export const tableClass = "w-full text-left text-sm";
export const thClass = "border-b border-gray-200 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500";
export const tdClass = "border-b border-gray-200/70 px-3 py-2 text-gray-700";

// Export modern Rapport design system primitives
export * from "./ui/index";
