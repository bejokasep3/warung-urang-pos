"use client";

export const RAPPORT_CHART_COLORS = {
  warung: "#2C5545",
  warungFill: "rgba(44, 85, 69, 0.24)",
  konter: "#C84B28",
  konterFill: "rgba(200, 75, 40, 0.16)",
  target: "#E8BE4A",
  ink: "#141414",
  muted: "#6B6B6B",
  gridLine: "rgba(20, 20, 20, 0.05)",
};

export function formatIDR(num: number): string {
  const sign = num < 0 ? "-" : "";
  return sign + "Rp " + Math.abs(Math.round(num)).toLocaleString("id-ID");
}

export function formatShortIDR(num: number): string {
  if (Math.abs(num) >= 1_000_000_000) {
    return "Rp " + (num / 1_000_000_000).toFixed(2).replace(/\.00$/, "") + "B";
  }
  if (Math.abs(num) >= 1_000_000) {
    return "Rp " + (num / 1_000_000).toFixed(2).replace(/\.00$/, "") + "M";
  }
  if (Math.abs(num) >= 1_000) {
    return "Rp " + (num / 1_000).toFixed(1).replace(/\.0$/, "") + "k";
  }
  return formatIDR(num);
}

export interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    name: string;
    value: number;
    color: string;
    stroke?: string;
  }>;
  label?: string;
  valueFormatter?: (val: number) => string;
}

export function RapportChartTooltip({
  active,
  payload,
  label,
  valueFormatter = formatShortIDR,
}: CustomTooltipProps) {
  if (!active || !payload || !payload.length) return null;

  return (
    <div className="bg-ink text-white rounded-xl px-3.5 py-2.5 shadow-xl text-xs border border-white/10 space-y-1">
      {label && <div className="font-bold text-white/80 border-b border-white/10 pb-1 mb-1">{label}</div>}
      {payload.map((entry, idx) => (
        <div key={idx} className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-1.5 text-white/90">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: entry.color || entry.stroke || "#fff" }}
            />
            <span className="truncate">{entry.name}:</span>
          </div>
          <span className="font-extrabold idr-num text-white">
            {valueFormatter(entry.value)}
          </span>
        </div>
      ))}
    </div>
  );
}
