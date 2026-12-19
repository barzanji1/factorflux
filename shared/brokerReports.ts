import { ageBands } from "./carrierReports";
export const brokerBands = [...ageBands.slice(0, 5), "Missing invoice date", "Future date"];
export const kinds = ["aging", "pending", "disputes", "activity"] as const;
export type Kind = (typeof kinds)[number];
export const labels = {
  invoice: "Invoice / ticket",
  carrier: "Carrier",
  date: "Date",
  band: "Age group",
  age: "Days",
  status: "Response",
  amount: "Invoice value",
  confirmed: "Confirmed",
  history: "History",
  payment: "Applied payments",
  issue: "Issue",
  sent: "Request sent",
};
export type Column = keyof typeof labels;
export const definitions = {
  aging: {
    title: "Invoice Aging",
    date: "Invoice",
    description:
      "Age since invoice date, not accounts payable or debt. Current means today. 90+ starts on day 91.",
    columns: ["band", "invoice", "carrier", "date", "age", "status", "amount"],
  },
  pending: {
    title: "Pending Confirmations",
    date: "Invoice",
    description:
      "Invoices awaiting acknowledgment, verification or documents. Responses open after funding. Document status comes from invoice records only.",
    columns: ["invoice", "carrier", "date", "sent", "status", "amount"],
  },
  disputes: {
    title: "Disputes & Corrections",
    date: "Issue",
    description:
      "Invoice disputes and ticket corrections. History shows recorded changes only. A later review does not imply resolution.",
    columns: ["invoice", "carrier", "date", "issue", "status", "history"],
  },
  activity: {
    title: "Invoice Activity",
    date: "Submission",
    description:
      "Submission dates, confirmation history and payments applied to each invoice. Missing dates or payments are shown as unavailable.",
    columns: ["invoice", "carrier", "date", "status", "confirmed", "history", "payment"],
  },
} as const;
export function heading(kind: Kind, key: Column) {
  return key === "date"
    ? definitions[kind].date + " date"
    : key === "status" && kind !== "aging"
      ? "Status"
      : labels[key];
}
export type Row = Partial<Record<Column, string | null>> & {
  id: number;
  ticket: boolean;
  currency: string | null;
};
export type Result = {
  rows: Row[];
  today: string;
  total: number;
  first: number;
  second: number;
  groups: { band: string; count: number }[];
};
export function display(row: Row, k: Column) {
  const v = row[k];
  if (v == null) return "Unavailable";
  return k === "amount" ? `${row.currency} ${v}` : String(v);
}
