"use client";

export interface TabItem {
  id: string;
  label: string;
  count?: number;
  tone?: "default" | "konter" | "warung";
}

export interface PillTabsProps {
  tabs: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  size?: "sm" | "md";
  className?: string;
  "aria-label"?: string;
}

export function PillTabs({
  tabs,
  activeId,
  onChange,
  size = "md",
  className = "",
  "aria-label": ariaLabel = "Tabs",
}: PillTabsProps) {
  const sizeStyles = {
    sm: "px-2.5 py-1 text-xs",
    md: "px-3.5 py-1.5 text-xs sm:text-sm",
  };

  return (
    <nav
      className={`inline-flex items-center gap-1 bg-surface-subtle p-1 rounded-pill overflow-x-auto no-scrollbar ${className}`}
      aria-label={ariaLabel}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`${sizeStyles[size]} rounded-pill font-semibold whitespace-nowrap transition-all duration-150 flex items-center gap-1.5 cursor-pointer ${
              isActive
                ? "bg-ink text-white shadow-sm font-bold"
                : "text-ink-muted hover:text-ink hover:bg-black/[0.04]"
            }`}
          >
            <span>{tab.label}</span>
            {typeof tab.count === "number" && (
              <span
                className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center ${
                  isActive
                    ? "bg-white/20 text-white"
                    : tab.tone === "konter"
                    ? "bg-konter text-white"
                    : "bg-black/10 text-ink"
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
