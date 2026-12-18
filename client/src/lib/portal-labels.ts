const LOAD_TYPE_LABELS: Record<string, string> = {
  otr_load: "OTR Load",
  dump_truck_ticket: "Dump Truck Ticket",
  dump_load: "Dump Load",
  hotshot: "Hotshot",
  fuel_advance: "Fuel Advance",
  local_load: "Local Load",
  flatbed: "Flatbed",
  reefer: "Reefer",
  dry_van: "Dry Van",
  other: "Other",
};

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  rate_confirmation: "Rate Confirmation",
  bol: "Bill of Lading (BOL)",
  bill_of_lading: "Bill of Lading (BOL)",
  pod: "Proof of Delivery (POD)",
  proof_of_delivery: "Proof of Delivery (POD)",
  lumper_receipt: "Lumper Receipt",
  invoice: "Invoice",
  other: "Other Document",
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  ach: "ACH",
  wire: "Wire Transfer",
};

const BILLING_METHOD_LABELS: Record<string, string> = {
  flat_rate: "Flat Rate",
  hourly: "Hourly",
  per_ton: "Per Ton",
  per_load: "Per Load",
  per_mile: "Per Mile",
};

const ROLE_LABELS: Record<string, string> = {
  carrier: "Carrier Representative",
  broker: "Broker Representative",
};

function titleize(raw: string): string {
  return raw
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatLoadType(value?: string | null): string {
  if (!value) return "—";
  const key = value.trim().toLowerCase();
  return LOAD_TYPE_LABELS[key] ?? titleize(value);
}

export function formatDocumentType(value?: string | null): string {
  if (!value) return "Document";
  const key = value.trim().toLowerCase();
  return DOCUMENT_TYPE_LABELS[key] ?? titleize(value);
}

export function formatPaymentMethod(value?: string | null): string {
  if (!value) return "—";
  const key = value.trim().toLowerCase();
  return PAYMENT_METHOD_LABELS[key] ?? titleize(value);
}

export function formatBillingMethod(value?: string | null): string {
  if (!value) return "Flat Rate";
  const key = value.trim().toLowerCase();
  return BILLING_METHOD_LABELS[key] ?? titleize(value);
}

export function formatAccessRole(value?: string | null): string {
  if (!value) return "—";
  const key = value.trim().toLowerCase();
  return ROLE_LABELS[key] ?? titleize(value);
}
