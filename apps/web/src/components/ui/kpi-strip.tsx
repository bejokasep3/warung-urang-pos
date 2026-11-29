"use client";

import { type ReactNode } from "react";

export interface KpiItem {
  id: string;
  label: string;
  value: string;
  icon: ReactNode;
  iconBg?: "canvas" | "warung-soft" | "konter-soft" | "target-soft" | "neutral-soft";
  iconColor?: "ink" | "warung" | "konter" | "target-ink";
  delta?: {
    text: string;
    tone?: "positive" | "negative" | "neutral";
  };
}

export interface KpiStripProps {
  items: KpiItem[];
  className?: string;
}

const iconBgStyles = {
  canvas: "bg-surface-subtle border border-border-hairline",
  "warung-soft": "bg-warung-soft",
  "konter-soft": "bg-konter-soft",
  "target-soft": "bg-target-soft",
  "neutral-soft": "bg-neutral-soft",
};

const iconColorStyles = {
  ink: "text-ink",
  warung: "text-warung",
  konter: "text-konter",
  "target-ink": "text-target-ink",
};

export function KpiStrip({ items, className = "" }: KpiStripProps) {
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-3 gap-3 ${className}`}>
      {items.map((item) => {
        const bg = iconBgStyles[item.iconBg || "canvas"];
        const col = iconColorStyles[item.iconColor || "ink"];
        return (
          <div
            key={item.id}
            className="bento-frosted px-4 py-3 flex items-center gap-3 transition-transform hover:-translate-y-0.5"
          >
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${bg} ${col}`}
            >
              {item.icon}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-ink-muted truncate flex items-center justify-between">
                <span>{item.label}</span>
                {item.delta && (
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full ${
                      item.delta.tone === "positive"
                        ? "bg-warung-soft text-warung-ink"
                        : item.delta.tone === "negative"
                        ? "bg-konter-soft text-konter-ink"
                        : "bg-neutral-soft text-ink-muted"
                    }`}
                  >
                    {item.delta.text}
                  </span>
                )}
              </div>
              <div className="text-base sm:text-lg font-extrabold idr-num text-ink truncate mt-0.5">
                {item.value}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
