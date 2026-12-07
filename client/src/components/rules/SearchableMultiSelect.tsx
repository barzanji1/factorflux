import { useMemo, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface MultiSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  inactive?: boolean;
}

interface SearchableMultiSelectProps {
  label: string;
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  maxHeightClass?: string;
}

export function SearchableMultiSelect({
  label,
  options,
  selected,
  onChange,
  placeholder = "Search...",
  emptyMessage = "No matching items",
  disabled = false,
  maxHeightClass = "max-h-44",
}: SearchableMultiSelectProps) {
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      o =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
        (o.badge && o.badge.toLowerCase().includes(q)),
    );
  }, [options, query]);

  const toggle = (val: string) => {
    if (disabled) return;
    if (selectedSet.has(val)) {
      onChange(selected.filter(v => v !== val));
    } else {
      onChange([...selected, val]);
    }
  };

  const selectedOptions = useMemo(
    () => options.filter(o => selectedSet.has(o.value)),
    [options, selectedSet],
  );

  return (
    <div className={cn("space-y-2", disabled && "opacity-50 pointer-events-none")}>
      <div className="flex items-center justify-between gap-2">
        <span className="ff-rules-label">{label}</span>
        <div className="flex items-center gap-2 text-xs">
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-slate-300 underline hover:text-white"
            >
              Clear ({selected.length})
            </button>
          )}
          {options.length > 0 && selected.length < options.length && (
            <button
              type="button"
              onClick={() => onChange(options.map(o => o.value))}
              className="font-semibold hover:underline"
              style={{ color: "var(--ff-user-accent-text, #54D3D2)" }}
            >
              Select all
            </button>
          )}
        </div>
      </div>

      {selectedOptions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedOptions.map(opt => (
            <span key={opt.value} className="ff-rules-chip">
              <span>{opt.label}</span>
              <button
                type="button"
                aria-label={`Remove ${opt.label}`}
                onClick={() => toggle(opt.value)}
                className="rounded-full p-0.5 hover:bg-white/10"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          className="ff-rules-input pl-8 py-1.5 text-xs"
        />
      </div>

      <div className={cn("overflow-y-auto rounded-lg border border-slate-700/80 bg-[#0a1626] p-1", maxHeightClass)}>
        {filtered.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-slate-400">{emptyMessage}</div>
        ) : (
          filtered.map(opt => {
            const checked = selectedSet.has(opt.value);
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggle(opt.value)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs transition-colors",
                  checked ? "bg-white/10 text-white" : "text-slate-200 hover:bg-white/5",
                )}
              >
                <span
                  className={cn(
                    "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                    checked
                      ? "border-transparent"
                      : "border-slate-500 bg-transparent",
                  )}
                  style={
                    checked
                      ? {
                          backgroundColor: "var(--ff-user-accent, #54D3D2)",
                          color: "var(--ff-user-accent-foreground, #081a2b)",
                        }
                      : undefined
                  }
                >
                  {checked && <Check className="h-3 w-3 stroke-[3]" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold">{opt.label}</span>
                    {opt.inactive && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        Inactive
                      </span>
                    )}
                    {opt.badge && (
                      <span className="rounded bg-slate-700/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-200">
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  {opt.sublabel && <div className="truncate text-[11px] text-slate-400">{opt.sublabel}</div>}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
