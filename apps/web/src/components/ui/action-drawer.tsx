"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

export interface ActionDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
}

export function ActionDrawer({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = "max-w-md",
}: ActionDrawerProps) {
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

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/35 backdrop-blur-[2px] transition-opacity animate-in fade-in duration-200"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Drawer panel */}
      <div
        className={`relative w-full ${maxWidth} bg-canvas h-full shadow-2xl border-l border-border-hairline rounded-l-bento p-6 flex flex-col z-10 animate-in slide-in-from-right duration-200`}
        role="dialog"
        aria-modal="true"
      >
        {/* Drawer Header */}
        <div className="flex items-start justify-between pb-4 border-b border-black/[0.07]">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-ink">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-ink-muted mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white border border-border-hairline flex items-center justify-center text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
            aria-label="Close drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto py-4 space-y-4 no-scrollbar">
          {children}
        </div>

        {/* Drawer Footer */}
        {footer && (
          <div className="pt-4 border-t border-black/[0.07] flex items-center justify-between text-xs text-ink-muted">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
