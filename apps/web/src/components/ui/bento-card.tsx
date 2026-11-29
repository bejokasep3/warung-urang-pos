"use client";

import { type ReactNode } from "react";

export type BentoCardVariant = "frosted" | "charcoal" | "warung" | "konter" | "mustard" | "subtle";
export type BentoCardPadding = "none" | "sm" | "md";

export interface BentoCardProps {
  children: ReactNode;
  variant?: BentoCardVariant;
  padding?: BentoCardPadding;
  className?: string;
  id?: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  headerAction?: ReactNode;
}

const variantStyles: Record<BentoCardVariant, string> = {
  frosted: "bento-frosted text-ink",
  charcoal: "bg-ink text-white rounded-bento shadow-dock border border-white/10",
  warung: "bg-warung text-white rounded-bento shadow-bento",
  konter: "bg-konter text-white rounded-bento shadow-bento",
  mustard: "bg-target text-ink rounded-bento shadow-bento",
  subtle: "bg-surface-subtle border border-border-hairline rounded-bento text-ink shadow-bento",
};

const paddingStyles: Record<BentoCardPadding, string> = {
  none: "p-0",
  sm: "p-4 sm:p-5",
  md: "p-5 sm:p-6",
};

export function BentoCard({
  children,
  variant = "frosted",
  padding = "md",
  className = "",
  id,
  title,
  subtitle,
  headerAction,
}: BentoCardProps) {
  const hasHeader = Boolean(title || subtitle || headerAction);
  return (
    <div
      id={id}
      className={`transition-all duration-200 ${variantStyles[variant]} ${paddingStyles[padding]} ${className}`}
    >
      {hasHeader && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 mb-4 border-b border-black/[0.06]">
          <div>
            {title && (
              <h3 className="text-sm sm:text-base font-bold tracking-tight">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-xs opacity-70 mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          {headerAction && (
            <div className="flex items-center gap-2 shrink-0">
              {headerAction}
            </div>
          )}
        </div>
      )}
      {children}
    </div>
  );
}
