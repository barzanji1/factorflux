export const BILLING_METHODS = [
  "hourly",
  "flat_rate",
  "per_load",
  "per_ton",
  "per_mile",
] as const;

export type BillingMethod = (typeof BILLING_METHODS)[number];

export const BILLING_METHOD_META: Record<
  BillingMethod,
  { label: string; quantityLabel: string; rateLabel: string; usesQuantity: boolean; quarterHourOnly: boolean }
> = {
  hourly: {
    label: "Hourly (Quarter-Hour)",
    quantityLabel: "Hours Worked",
    rateLabel: "Hourly Rate ($)",
    usesQuantity: true,
    quarterHourOnly: true,
  },
  flat_rate: {
    label: "Flat Rate",
    quantityLabel: "Quantity",
    rateLabel: "Flat Rate ($)",
    usesQuantity: false,
    quarterHourOnly: false,
  },
  per_load: {
    label: "Per Load",
    quantityLabel: "Loads",
    rateLabel: "Rate per Load ($)",
    usesQuantity: true,
    quarterHourOnly: false,
  },
  per_ton: {
    label: "Per Ton",
    quantityLabel: "Tons",
    rateLabel: "Rate per Ton ($)",
    usesQuantity: true,
    quarterHourOnly: false,
  },
  per_mile: {
    label: "Per Mile",
    quantityLabel: "Miles",
    rateLabel: "Rate per Mile ($)",
    usesQuantity: true,
    quarterHourOnly: false,
  },
};

export const BROKER_APPROVAL_STATUSES = [
  "not_required",
  "pending",
  "approved",
  "rejected",
  "correction_requested",
] as const;

export type BrokerApprovalStatus = (typeof BROKER_APPROVAL_STATUSES)[number];

export interface BillingCalculationInput {
  billingMethod: BillingMethod;
  hoursWorked?: number | string | null;
  hourlyRate?: number | string | null;
  quantity?: number | string | null;
  unitRate?: number | string | null;
  flatAmount?: number | string | null;
  brokerFeePercent?: number | string | null;
  brokerFeeFixed?: number | string | null;
  fuelSurchargePercent?: number | string | null;
  fuelSurchargeFixed?: number | string | null;
}

export interface BillingCalculationResult {
  billingMethod: BillingMethod;
  hoursWorked: string | null;
  hourlyRate: string | null;
  quantity: string | null;
  unitRate: string | null;
  grossCents: number;
  grossAmount: string;
  brokerFeePercent: string;
  brokerFeeFixed: string;
  brokerFeeCents: number;
  brokerFeeAmount: string;
  fuelSurchargePercent: string;
  fuelSurchargeFixed: string;
  fuelSurchargeCents: number;
  fuelSurchargeAmount: string;
  netCents: number;
  netAmount: string;
}

export class BillingValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "BillingValidationError";
  }
}

export function centsToDecimalString(cents: number): string {
  const safe = Math.round(cents);
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${whole}.${frac}`;
}

export function decimalToCents(raw: number | string | null | undefined, label: string, allowZero = true): number {
  if (raw === null || raw === undefined || raw === "") {
    if (allowZero) return 0;
    throw new BillingValidationError(`${label} is required.`);
  }
  const str = String(raw).trim();
  if (!/^-?\d+(\.\d{1,4})?$/.test(str)) {
    throw new BillingValidationError(`${label} must be a valid decimal number.`);
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) {
    throw new BillingValidationError(`${label} cannot be negative.`);
  }
  if (!allowZero && num <= 0) {
    throw new BillingValidationError(`${label} must be greater than zero.`);
  }
  return Math.round(num * 100);
}

/**
 * Validates quarter-hour increments (.00, .25, .50, .75) and returns exact integer quarter-hours.
 * Example: 21.75 -> 87 quarter-hours.
 */
export function parseQuarterHours(raw: number | string | null | undefined): {
  quarterHours: number;
  hoursString: string;
} {
  if (raw === null || raw === undefined || raw === "") {
    throw new BillingValidationError("Hours worked is required for hourly billing.");
  }
  const str = String(raw).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    throw new BillingValidationError("Hours must be entered in quarter-hour format (.00, .25, .50, or .75).");
  }
  const [wholePart, fracPart = "00"] = str.split(".");
  const normalizedFrac = fracPart.length === 1 ? `${fracPart}0` : fracPart;
  const quarterMap: Record<string, number> = { "00": 0, "25": 1, "50": 2, "75": 3 };
  if (!(normalizedFrac in quarterMap)) {
    throw new BillingValidationError(
      "Only quarter-hour increments are allowed: .00 (0 min), .25 (15 min), .50 (30 min), or .75 (45 min).",
    );
  }
  const whole = parseInt(wholePart, 10);
  const quarterHours = whole * 4 + quarterMap[normalizedFrac];
  if (quarterHours <= 0) {
    throw new BillingValidationError("Hours worked must be greater than zero.");
  }
  if (quarterHours > 24 * 31 * 4) {
    throw new BillingValidationError("Hours worked exceeds the maximum allowed per ticket.");
  }
  return {
    quarterHours,
    hoursString: `${whole}.${normalizedFrac}`,
  };
}

function parsePercentBasisPoints(raw: number | string | null | undefined, label: string): { bps: number; percentString: string } {
  if (raw === null || raw === undefined || raw === "") {
    return { bps: 0, percentString: "0.00" };
  }
  const str = String(raw).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(str)) {
    throw new BillingValidationError(`${label} must be a valid percentage.`);
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new BillingValidationError(`${label} must be between 0 and 100.`);
  }
  // 1% = 1000 milli-percent (0.001% precision -> 100.000% = 100000)
  const milliPercent = Math.round(num * 1000);
  return { bps: milliPercent, percentString: num.toFixed(2) };
}

function parsePositiveQuantityScaled(raw: number | string | null | undefined, label: string): {
  scaled100: number;
  quantityString: string;
} {
  if (raw === null || raw === undefined || raw === "") {
    throw new BillingValidationError(`${label} is required.`);
  }
  const str = String(raw).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    throw new BillingValidationError(`${label} must be a positive number with up to 2 decimal places.`);
  }
  const scaled100 = Math.round(Number(str) * 100);
  if (scaled100 <= 0) {
    throw new BillingValidationError(`${label} must be greater than zero.`);
  }
  return {
    scaled100,
    quantityString: centsToDecimalString(scaled100),
  };
}

/**
 * Server-authoritative integer-cent calculation for all billing methods.
 * Never trusts client-submitted totals.
 *
 * Formula (matching existing TPF contractual convention):
 * - Gross = (Hours * Hourly Rate) or (Quantity * Unit Rate) or Flat Rate
 * - Broker Fee = round(Gross * BrokerFeePercent / 100) + BrokerFeeFixed
 * - Fuel Surcharge = round(Gross * FuelSurchargePercent / 100) + FuelSurchargeFixed
 * - Net Invoice Amount = Gross - Broker Fee + Fuel Surcharge
 */
export function calculatePortalBilling(input: BillingCalculationInput): BillingCalculationResult {
  const method = input.billingMethod;
  if (!BILLING_METHODS.includes(method)) {
    throw new BillingValidationError(`Unsupported billing method: ${String(method)}`);
  }

  let hoursWorked: string | null = null;
  let hourlyRate: string | null = null;
  let quantity: string | null = null;
  let unitRate: string | null = null;
  let grossCents = 0;

  if (method === "hourly") {
    const parsedHours = parseQuarterHours(input.hoursWorked);
    const rateCents = decimalToCents(input.hourlyRate, "Hourly rate", false);
    hoursWorked = parsedHours.hoursString;
    hourlyRate = centsToDecimalString(rateCents);
    // Exact quarter-hour math: (quarterHours * rateCents) / 4 rounded half-up to nearest cent
    grossCents = Math.round((parsedHours.quarterHours * rateCents) / 4);
  } else if (method === "flat_rate") {
    const amountSource = input.flatAmount ?? input.unitRate;
    const rateCents = decimalToCents(amountSource, "Invoice amount", false);
    unitRate = centsToDecimalString(rateCents);
    quantity = "1.00";
    grossCents = rateCents;
  } else {
    const meta = BILLING_METHOD_META[method];
    const parsedQty = parsePositiveQuantityScaled(input.quantity, meta.quantityLabel);
    const rateCents = decimalToCents(input.unitRate, meta.rateLabel, false);
    quantity = parsedQty.quantityString;
    unitRate = centsToDecimalString(rateCents);
    grossCents = Math.round((parsedQty.scaled100 * rateCents) / 100);
  }

  if (grossCents <= 0) {
    throw new BillingValidationError("Calculated gross ticket amount must be greater than zero.");
  }

  const brokerFeePct = parsePercentBasisPoints(input.brokerFeePercent, "Broker fee percentage");
  const brokerFeeFixedCents = decimalToCents(input.brokerFeeFixed, "Fixed broker fee", true);
  const brokerFeePctCents = Math.round((grossCents * brokerFeePct.bps) / 100_000);
  const brokerFeeCents = brokerFeePctCents + brokerFeeFixedCents;

  const fuelPct = parsePercentBasisPoints(input.fuelSurchargePercent, "Fuel surcharge percentage");
  const fuelFixedCents = decimalToCents(input.fuelSurchargeFixed, "Fixed fuel surcharge", true);
  const fuelPctCents = Math.round((grossCents * fuelPct.bps) / 100_000);
  const fuelSurchargeCents = fuelPctCents + fuelFixedCents;

  const netCents = grossCents - brokerFeeCents + fuelSurchargeCents;
  if (netCents <= 0) {
    throw new BillingValidationError("Net invoice amount must remain greater than zero after broker fees.");
  }

  return {
    billingMethod: method,
    hoursWorked,
    hourlyRate,
    quantity,
    unitRate,
    grossCents,
    grossAmount: centsToDecimalString(grossCents),
    brokerFeePercent: brokerFeePct.percentString,
    brokerFeeFixed: centsToDecimalString(brokerFeeFixedCents),
    brokerFeeCents,
    brokerFeeAmount: centsToDecimalString(brokerFeeCents),
    fuelSurchargePercent: fuelPct.percentString,
    fuelSurchargeFixed: centsToDecimalString(fuelFixedCents),
    fuelSurchargeCents,
    fuelSurchargeAmount: centsToDecimalString(fuelSurchargeCents),
    netCents,
    netAmount: centsToDecimalString(netCents),
  };
}

export interface SubmissionFinancialSnapshot {
  invoiceNumber?: string | null;
  loadNumber?: string | null;
  invoiceDate?: string | null;
  billingMethod?: string | null;
  hoursWorked?: string | null;
  hourlyRate?: string | null;
  quantity?: string | null;
  unitRate?: string | null;
  grossAmount?: string | null;
  brokerFeePercent?: string | null;
  brokerFeeFixed?: string | null;
  brokerFeeAmount?: string | null;
  fuelSurchargePercent?: string | null;
  fuelSurchargeFixed?: string | null;
  fuelSurchargeAmount?: string | null;
  netAmount?: string | null;
  amount?: string | null;
  driverName?: string | null;
  paymentType?: string | null;
}

export interface SubmissionFieldDiff {
  field: string;
  label: string;
  originalValue: string | null;
  revisedValue: string | null;
  material: boolean;
}

const COMPARED_FIELDS: Array<{ key: keyof SubmissionFinancialSnapshot; label: string; material: boolean }> = [
  { key: "billingMethod", label: "Billing Method", material: true },
  { key: "invoiceDate", label: "Ticket Date", material: false },
  { key: "invoiceNumber", label: "Invoice #", material: false },
  { key: "loadNumber", label: "Load / Ticket #", material: false },
  { key: "hoursWorked", label: "Hours Worked", material: true },
  { key: "hourlyRate", label: "Hourly Rate", material: true },
  { key: "quantity", label: "Quantity", material: true },
  { key: "unitRate", label: "Unit Rate", material: true },
  { key: "grossAmount", label: "Gross Ticket Amount", material: true },
  { key: "brokerFeePercent", label: "Broker Fee (%)", material: true },
  { key: "brokerFeeFixed", label: "Broker Fee ($)", material: true },
  { key: "brokerFeeAmount", label: "Total Broker Fees", material: true },
  { key: "fuelSurchargePercent", label: "Fuel Surcharge (%)", material: true },
  { key: "fuelSurchargeFixed", label: "Fuel Surcharge ($)", material: true },
  { key: "fuelSurchargeAmount", label: "Total Fuel Surcharge", material: true },
  { key: "netAmount", label: "Net Invoice Amount", material: true },
  { key: "driverName", label: "Driver Name", material: false },
  { key: "paymentType", label: "Payment Type", material: false },
];

function normVal(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  return String(v).trim();
}

export function diffSubmissionSnapshots(
  before: SubmissionFinancialSnapshot | null | undefined,
  after: SubmissionFinancialSnapshot | null | undefined,
): SubmissionFieldDiff[] {
  if (!before || !after) return [];
  const diffs: SubmissionFieldDiff[] = [];
  for (const spec of COMPARED_FIELDS) {
    const a = normVal(before[spec.key]);
    const b = normVal(after[spec.key]);
    if (a !== b) {
      diffs.push({
        field: spec.key,
        label: spec.label,
        originalValue: a,
        revisedValue: b,
        material: spec.material,
      });
    }
  }
  return diffs;
}

export function hasMaterialFinancialChange(diffs: SubmissionFieldDiff[]): boolean {
  return diffs.some(d => d.material);
}
