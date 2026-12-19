export const reportKinds = ["aging", "outstanding", "funded", "payments"] as const;
export type ReportKind = (typeof reportKinds)[number];
export const ageBands = ["Current", "1–30", "31–60", "61–90", "90+", "Missing due date"] as const;
export const reports = {
  aging: {
    title: "Invoice Aging",
    date: "Invoice",
    description:
      "Open balances by days past due. Current includes invoices due today or later. 90+ starts on day 91.",
    columns: ["band", "invoice", "date", "due", "status", "balance"],
  },
  outstanding: {
    title: "Outstanding Invoices",
    date: "Invoice",
    description:
      "Unpaid invoices after applied payments and recorded write-offs, including invoices still in review.",
    columns: ["invoice", "date", "due", "status", "amount", "balance"],
  },
  funded: {
    title: "Funded History",
    date: "Funding",
    description: "Completed advances only. Net payments come from recorded payouts, not estimates.",
    columns: ["invoice", "date", "status", "amount", "net"],
  },
  payments: {
    title: "Payment Tracking",
    date: "Payment",
    description:
      "Carrier advances are payments to your company. Invoice collections are payments applied to invoices, not additional payouts.",
    columns: ["invoice", "date", "activity", "payment", "status", "value"],
  },
} as const;
export const columnNames = {
  band: "Age group",
  invoice: "Invoice",
  date: "Date",
  due: "Due date",
  status: "Invoice status",
  amount: "Invoice amount",
  balance: "Balance",
  net: "Net payment",
  activity: "Activity",
  payment: "Payment status",
  value: "Amount",
};
export type ReportColumn = keyof typeof columnNames;
export function columnTitle(kind: ReportKind, key: ReportColumn) {
  return key === "date" ? reports[kind].date + " date" : columnNames[key];
}
export const monetary = new Set<ReportColumn>(["balance", "amount", "net", "value"]);
export type ReportRow = Partial<Record<ReportColumn, string | null>> & {
  currency: string;
  reference: string | null;
  load: string | null;
};
export type ReportResult = {
  rows: ReportRow[];
  total: number;
  today: string;
  totals: {
    currency: string;
    amount?: string;
    balance?: string;
    net?: string;
    collected?: string;
    overdue?: string;
  }[];
  groups: { currency: string; band: string; count: number; balance: string }[];
};
