"use client";

import { type ReactNode } from "react";

export type StatusType =
  | "completed"
  | "pending_review"
  | "open_amount"
  | "voided"
  | "healthy"
  | "low"
  | "active"
  | "inactive";

export type StatusTone = "warung" | "konter" | "target" | "neutral" | "charcoal";

export interface StatusPillProps {
  status?: StatusType;
  tone?: StatusTone;
  label?: string;
  dot?: boolean;
  icon?: ReactNode;
  className?: string;
}

const statusToneMap: Record<StatusType, StatusTone> = {
  completed: "warung",
  pending_review: "konter",
  open_amount: "target",
  voided: "neutral",
  healthy: "warung",
  low: "konter",
  active: "warung",
  inactive: "neutral",
};

const statusLabelMap: Record<StatusType, string> = {
  completed: "Completed",
  pending_review: "Pending Review",
  open_amount: "Open Amount",
  voided: "Voided",
  healthy: "Healthy",
  low: "Low Stock",
  active: "Active",
  inactive: "Inactive",
};

const toneStyles: Record<StatusTone, { pill: string; dot: string }> = {
  warung: {
    pill: "bg-warung-soft text-warung-ink border border-warung/10",
    dot: "bg-warung",
  },
  konter: {
    pill: "bg-konter-soft text-konter-ink border border-konter/10",
    dot: "bg-konter",
  },
  target: {
    pill: "bg-target-soft text-target-ink border border-target/20",
    dot: "bg-target",
  },
  neutral: {
    pill: "bg-neutral-soft text-ink-muted border border-black/5",
    dot: "bg-ink-muted",
  },
  charcoal: {
    pill: "bg-ink text-white",
    dot: "bg-target",
  },
};

export function StatusPill({
  status,
  tone,
  label,
  dot = true,
  icon,
  className = "",
}: StatusPillProps) {
  const resolvedTone: StatusTone = tone || (status ? statusToneMap[status] : "neutral");
  const resolvedLabel: string = label || (status ? statusLabelMap[status] : "");
  const style = toneStyles[resolvedTone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-tight whitespace-nowrap select-none ${style.pill} ${className}`}
    >
      {icon ? (
        <span className="shrink-0">{icon}</span>
      ) : dot ? (
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
      ) : null}
      <span>{resolvedLabel}</span>
    </span>
  );
}
