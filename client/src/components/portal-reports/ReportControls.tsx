import { Search, FileText, FileSpreadsheet, Download } from "lucide-react";
type Props = {
  title: string;
  description: string;
  date: string;
  search: string;
  setSearch: (s: string) => void;
  from: string;
  to: string;
  busy: string;
  disabled: boolean;
  reset: () => void;
  change: (patch: { from?: string; to?: string }) => void;
  download: (type: "csv" | "pdf") => void;
  buttonClass?: string;
  placeholder?: string;
};
export function ReportControls({
  title,
  description,
  date,
  search,
  setSearch,
  from,
  to,
  busy,
  disabled,
  reset,
  change,
  download,
  buttonClass = "cp-btn outline",
  placeholder = "Invoice, reference or load",
}: Props) {
  return (
    <>
      <div className="cr-heading">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <div className="cr-actions">
          {(["csv", "pdf"] as const).map((format) => (
            <button
              key={format}
              className={buttonClass}
              disabled={disabled || !!busy}
              onClick={() => void download(format)}
              aria-label={`Export ${format.toUpperCase()}`}
            >
              {format === "csv" ? <FileSpreadsheet size={16} /> : <FileText size={16} />}
              {busy === format ? "Saving…" : format.toUpperCase()}
              <Download size={13} />
            </button>
          ))}
        </div>
      </div>
      <div className="cr-filters">
        <label>
          Search
          <div>
            <Search size={15} />
            <input
              type="search"
              maxLength={100}
              value={search}
              placeholder={placeholder}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </label>
        <label>
          {date} date from
          <input
            type="date"
            value={from}
            max={to || "9999-12-31"}
            onChange={(e) => change({ from: e.target.value })}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            min={from}
            max="9999-12-31"
            onChange={(e) => change({ to: e.target.value })}
          />
        </label>
        <button className={buttonClass} onClick={reset}>
          Reset
        </button>
      </div>
    </>
  );
}
