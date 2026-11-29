"use client";

import { type ReactNode } from "react";
import { Search } from "lucide-react";
import { PillTabs, type TabItem } from "./pill-tabs";

export interface Column<T> {
  key: string;
  header: string;
  align?: "left" | "center" | "right";
  className?: string;
  render: (row: T, index: number) => ReactNode;
}

export interface FilterDataTableProps<T> {
  data: T[];
  columns: Column<T>[];
  filterTabs?: TabItem[];
  activeFilter?: string;
  onFilterChange?: (filterId: string) => void;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  keyExtractor: (row: T) => string;
  emptyMessage?: string;
  isLoading?: boolean;
  onRowClick?: (row: T) => void;
  actionSlot?: ReactNode;
}

export function FilterDataTable<T>({
  data,
  columns,
  filterTabs,
  activeFilter,
  onFilterChange,
  searchValue,
  onSearchChange,
  searchPlaceholder = "Search records...",
  keyExtractor,
  emptyMessage = "No matching records found.",
  isLoading = false,
  onRowClick,
  actionSlot,
}: FilterDataTableProps<T>) {
  return (
    <div className="flex flex-col w-full">
      {/* Top Filter & Search Bar */}
      {(filterTabs || onSearchChange || actionSlot) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-2 border-b border-black/[0.06]">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            {filterTabs && activeFilter && onFilterChange && (
              <PillTabs
                tabs={filterTabs}
                activeId={activeFilter}
                onChange={onFilterChange}
                size="sm"
              />
            )}
          </div>

          <div className="flex items-center gap-2">
            {onSearchChange && (
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
                <input
                  type="text"
                  value={searchValue || ""}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="w-full pl-9 pr-3.5 py-1.5 rounded-full bg-surface-subtle border border-border-hairline text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink transition-colors"
                />
              </div>
            )}
            {actionSlot}
          </div>
        </div>
      )}

      {/* Table Content */}
      <div className="overflow-x-auto -mx-5 sm:-mx-6 px-5 sm:px-6">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-black/[0.06] text-[11px] font-bold text-ink-muted uppercase tracking-wider">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`py-2.5 px-3 first:pl-0 last:pr-0 ${
                    col.align === "right"
                      ? "text-right"
                      : col.align === "center"
                      ? "text-center"
                      : "text-left"
                  } ${col.className || ""}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.05]">
            {isLoading ? (
              <tr>
                <td colSpan={columns.length} className="py-10 text-center text-xs text-ink-muted">
                  <div className="inline-flex items-center gap-2">
                    <span className="w-4 h-4 rounded-full border-2 border-warung border-t-transparent animate-spin" />
                    <span>Loading data...</span>
                  </div>
                </td>
              </tr>
            ) : data.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="py-12 text-center text-xs text-ink-muted font-medium"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              data.map((row, index) => {
                const key = keyExtractor(row);
                return (
                  <tr
                    key={key}
                    onClick={() => onRowClick && onRowClick(row)}
                    className={`group transition-colors ${
                      onRowClick ? "cursor-pointer hover:bg-black/[0.02]" : ""
                    }`}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`py-3 px-3 first:pl-0 last:pr-0 align-middle ${
                          col.align === "right"
                            ? "text-right"
                            : col.align === "center"
                            ? "text-center"
                            : "text-left"
                        } ${col.className || ""}`}
                      >
                        {col.render(row, index)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
