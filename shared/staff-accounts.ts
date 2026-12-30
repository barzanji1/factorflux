/** Account type is independent of the employee/manager/admin permission role. */
export const ACCOUNT_TYPES = ["staff", "demo"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = { staff: "Staff", demo: "Demo / Tester" };

const ZONE = "America/Denver";

/** Access lasts through the chosen day in Denver, the operating time zone. */
export function accessExpiryFromDate(date: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const day = match ? new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])) : null;
  if (!day || day.toISOString().slice(0, 10) !== date) throw new Error("Enter a valid expiration date.");
  // Denver midnight is 06:00 or 07:00 UTC, and never skipped or repeated.
  for (const hour of [6, 7]) {
    const instant = new Date(Date.UTC(+match![1], +match![2] - 1, +match![3] + 1, hour));
    if (new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "2-digit", hourCycle: "h23" }).format(instant) === "00") {
      return new Date(instant.getTime() - 1);
    }
  }
  throw new Error("Enter a valid expiration date.");
}

export const accessExpiryDate = (value: Date | string | null | undefined): string =>
  value ? new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date(value)) : "";

export const isAccessExpired = (value: Date | string | null | undefined, now = Date.now()): boolean =>
  !!value && new Date(value).getTime() <= now;
