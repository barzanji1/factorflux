import type { LoadType } from "./load-types";

/** Shown unchecked to carriers and stored verbatim with each submission. */
export const SUBMISSION_ACKNOWLEDGMENT =
  "I acknowledge that I have reviewed the information and supporting documents submitted for this load and that they are accurate and complete to the best of my knowledge. I understand that Trucking Pros Financial (TPF) will review the submission before funding and reserves the right to reject the load.";
export const SUBMISSION_ACKNOWLEDGMENT_CODE = "SUBMISSION_ACKNOWLEDGMENT";

export const isDumpType = (value: unknown) => value === "dump_truck_ticket";
export const CARRIER_LOAD_TYPE_LABELS: Record<LoadType, string> = {
  otr_load: "OTR", dump_truck_ticket: "Dump Truck", hotshot: "Hotshot", other: "Other",
};
