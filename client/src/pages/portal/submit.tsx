import { CARRIER_LOAD_TYPE_LABELS, SUBMISSION_ACKNOWLEDGMENT } from "@shared/carrier-load";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle, CheckCircle2, Loader2, Search, Upload, X } from "lucide-react";
import PortalLayout from "@/components/layout/portal-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { LoadType } from "@shared/load-types";
import { BILLING_METHODS, calculatePortalBilling, type BillingMethod } from "@shared/portal-billing";
const BILLING_METHOD_LABELS: Record<BillingMethod, string> = {
  flat_rate: "Flat Rate",
  hourly: "Hourly (Quarter-Hour)",
  per_load: "Per Load",
  per_ton: "Per Ton",
  per_mile: "Per Mile",
};
import { NeuNotice } from "@/components/shared/NeuNotice";
import { preferredLoadType } from "@/lib/carrier-entry";

interface PortalUser { id: number; status: string; carrierId?: number | null; loadTypes?: LoadType[]; }
interface Broker { id: number; name: string; }
interface Branch { id: number; branchName: string; }
interface BankAccount { id: number; bankName: string; accountType: string; nickname: string; lastFour: string; }
interface PreflightAlert { code: string; severity: "block" | "ack" | "info"; title: string; message: string; link?: string; }

function getPreflightAlerts(body: any): PreflightAlert[] {
  if (!Array.isArray(body?.alerts)) return [];
  return body.alerts.filter((alert: any) =>
    alert && typeof alert.code === "string" &&
    ["block", "ack", "info"].includes(alert.severity) &&
    typeof alert.message === "string"
  );
}

const schema = z.object({
  loadType: z.enum(["otr_load", "dump_truck_ticket", "hotshot", "other"]),
  loadNumber: z.string().trim().min(1, "Load # required"),
  brokerId: z.coerce.number().positive("Broker required"),
  branchId: z.coerce.number(),
  lumper: z.enum(["yes", "no"], { required_error: "Lumper selection required" }),
  driverName: z.string().optional(),
  amount: z.coerce.number().positive("Amount required"),
  paymentType: z.enum(["ACH", "wire"]),
  bankAccountId: z.coerce.number().positive("Bank account required"),
  instructionsSubject: z.string().optional(),
  instructionsDetails: z.string().optional(),
});
type SubmitForm = z.infer<typeof schema>;

type DocType = "rate_confirmation" | "bol" | "lumper_receipt" | "other";
const DOC_TYPES: { key: DocType; label: string; required: boolean }[] = [
  { key: "rate_confirmation", label: "Rate Confirmation", required: true },
  { key: "bol", label: "Bill of Lading", required: true },
  { key: "lumper_receipt", label: "Lumper Receipt", required: false },
  { key: "other", label: "Other", required: false },
];
const MAX_PDF_SIZE = 135 * 1024 * 1024;
interface DocFile { type: DocType; file: File; }

export default function PortalSubmit() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [docs, setDocs] = useState<DocFile[]>([]);
  const [documentError, setDocumentError] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [brokerSearch, setBrokerSearch] = useState("");
  const [brokerQuery, setBrokerQuery] = useState("");
  const [brokerOpen, setBrokerOpen] = useState(false);
  const [selectedBroker, setSelectedBroker] = useState<Broker>();
  const [preflightAlerts, setPreflightAlerts] = useState<PreflightAlert[]>([]);
  const [preflightOpen, setPreflightOpen] = useState(false);
  const [preflightError, setPreflightError] = useState("");
  const [acknowledgements, setAcknowledgements] = useState<Record<string, { acknowledged: boolean; reason: string }>>({});
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [billingMethod, setBillingMethod] = useState<BillingMethod>("flat_rate");
  const [hoursWorked, setHoursWorked] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unitRate, setUnitRate] = useState("");
  const [brokerFeePercent, setBrokerFeePercent] = useState("");
  const [brokerFeeFixed, setBrokerFeeFixed] = useState("");
  const [fuelSurchargePercent, setFuelSurchargePercent] = useState("");
  const [fuelSurchargeFixed, setFuelSurchargeFixed] = useState("");
  const [billingError, setBillingError] = useState<string | null>(null);
  const preflightRequest = useRef(0);
  const fileInputRefs = useRef<Record<DocType, HTMLInputElement | null>>({} as any);

  const { data: me } = useQuery<PortalUser>({ queryKey: ["/api/portal/me"], retry: false });
  const { data: accounts = [] } = useQuery<BankAccount[]>({
    queryKey: ["/api/portal/bank-accounts"],
    enabled: !!me,
  });

  const form = useForm<SubmitForm>({
    resolver: zodResolver(schema),
    defaultValues: {
      loadType: "other", loadNumber: "", brokerId: 0, branchId: 0,
      lumper: undefined, driverName: "", amount: 0, paymentType: "ACH",
      bankAccountId: 0, instructionsSubject: "", instructionsDetails: "",
    },
  });
  const brokerId = form.watch("brokerId");
  const loadType = form.watch("loadType");
  const dump = loadType === "dump_truck_ticket";
  const permitted = me?.loadTypes ?? [];
  const paymentType = form.watch("paymentType");
  const { data: brokers = [] } = useQuery<Broker[]>({
    queryKey: ["/api/portal/brokers", loadType, brokerQuery],
    queryFn: async () => {
      const response = await fetch(`/api/portal/brokers?loadType=${loadType}&q=${encodeURIComponent(brokerQuery)}`, { credentials: "include" });
      if (!response.ok) throw new Error("Failed to load brokers");
      return response.json();
    },
    enabled: !!me && permitted.includes(loadType) && !!brokerQuery,
  });
  const blockingAlerts = preflightAlerts.filter(alert => alert.severity === "block");
  const unacknowledgedAlerts = preflightAlerts.filter(alert => alert.severity === "ack" && !acknowledgements[alert.code]?.acknowledged);
  const { data: branches = [], isLoading: branchesLoading } = useQuery<Branch[]>({
    queryKey: ["/api/portal/brokers", brokerId, "branches"],
    queryFn: async () => {
      const response = await fetch(`/api/portal/brokers/${brokerId}/branches`, { credentials: "include" });
      if (!response.ok) throw new Error("Failed to load branches");
      return response.json();
    },
    enabled: !!brokerId,
  });

  useEffect(() => {
    if (!me) setLocation("/portal/login");
    if (me?.loadTypes?.length && !me.loadTypes.includes(form.getValues("loadType"))) form.setValue("loadType", preferredLoadType(me.loadTypes) || me.loadTypes[0]);
  }, [me, setLocation, form]);
  useEffect(() => {
    const timer = window.setTimeout(() => setBrokerQuery(brokerSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [brokerSearch]);

  useEffect(() => {
    if (billingMethod === "flat_rate") {
      setBillingError(null);
      return;
    }
    try {
      if (billingMethod === "hourly") {
        if (!hoursWorked || !hourlyRate) return;
        const calc = calculatePortalBilling({
          billingMethod: "hourly",
          hoursWorked,
          hourlyRate,
          brokerFeePercent,
          brokerFeeFixed,
          fuelSurchargePercent,
          fuelSurchargeFixed,
        });
        form.setValue("amount", Number(calc.netAmount), { shouldValidate: true });
        setBillingError(null);
      } else {
        if (!quantity || !unitRate) return;
        const calc = calculatePortalBilling({
          billingMethod,
          quantity,
          unitRate,
          brokerFeePercent,
          brokerFeeFixed,
          fuelSurchargePercent,
          fuelSurchargeFixed,
        });
        form.setValue("amount", Number(calc.netAmount), { shouldValidate: true });
        setBillingError(null);
      }
    } catch (err: any) {
      setBillingError(err?.message || "Invalid billing calculation values");
    }
  }, [billingMethod, hoursWorked, hourlyRate, quantity, unitRate, brokerFeePercent, brokerFeeFixed, fuelSurchargePercent, fuelSurchargeFixed, form]);
  useEffect(() => {
    if (branches.length === 1) form.setValue("branchId", branches[0].id, { shouldValidate: true });
  }, [branches, form]);

  async function runPreflight(brokerIdOverride?: number) {
    const data = form.getValues();
    const selectedBrokerId = brokerIdOverride ?? data.brokerId;
    if (!me?.carrierId || !selectedBrokerId) return;
    const requestId = ++preflightRequest.current;
    setPreflightLoading(true);
    setPreflightError("");
    const payload = {
      carrierId: me.carrierId,
      brokerId: selectedBrokerId,
      loadNumber: data.loadNumber?.trim() || undefined,
      amount: Number(data.amount) || undefined,
      serviceDate: new Date().toISOString().slice(0, 10),
    };
    try {
      const response = await fetch("/api/portal/submissions/preflight", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "Unable to check this load.");
      if (requestId !== preflightRequest.current) return;
      const alerts = getPreflightAlerts(body);
      setPreflightAlerts(alerts);
      setAcknowledgements(current => Object.fromEntries(
        Object.entries(current).filter(([code]) => alerts.some(alert => alert.code === code && alert.severity === "ack"))
      ));
      setPreflightOpen(alerts.length > 0);
    } catch (error) {
      if (requestId === preflightRequest.current) {
        setPreflightError((error as Error).message || "Unable to check this load.");
      }
    } finally {
      if (requestId === preflightRequest.current) setPreflightLoading(false);
    }
  }

  const mutation = useMutation({
    mutationFn: async (data: SubmitForm) => {
      const hasRateConfirmation = docs.some(doc => doc.type === "rate_confirmation");
      const hasBol = docs.some(doc => doc.type === "bol");
      if (dump ? !docs.length : !hasRateConfirmation || !hasBol) throw new Error(dump ? "Attach your truck tickets or supporting documents." : "Rate Confirmation and Bill of Lading are required.");
      if (!acknowledged) throw new Error("Accept the submission acknowledgment before submitting.");
      if (branches.length && !data.branchId) throw new Error("Choose the broker branch.");
      const fd = new FormData();
      Object.entries(data).forEach(([key, value]) => fd.append(key, value == null ? "" : String(value)));
      fd.append("acknowledged", "true");
      fd.append("billingMethod", billingMethod);
      if (billingMethod === "hourly") {
        fd.append("hoursWorked", hoursWorked);
        fd.append("hourlyRate", hourlyRate);
      } else if (billingMethod !== "flat_rate") {
        fd.append("quantity", quantity);
        fd.append("unitRate", unitRate);
      }
      if (brokerFeePercent) fd.append("brokerFeePercent", brokerFeePercent);
      if (brokerFeeFixed) fd.append("brokerFeeFixed", brokerFeeFixed);
      if (fuelSurchargePercent) fd.append("fuelSurchargePercent", fuelSurchargePercent);
      if (fuelSurchargeFixed) fd.append("fuelSurchargeFixed", fuelSurchargeFixed);
      fd.append("acknowledgements", JSON.stringify(
        preflightAlerts.filter(alert => alert.severity === "ack" && acknowledgements[alert.code]?.acknowledged)
          .map(alert => ({ code: alert.code, reason: acknowledgements[alert.code]?.reason || "" }))
      ));
      docs.forEach(doc => {
        fd.append("documents", doc.file);
        fd.append("documentTypes", doc.type);
      });
      const response = await fetch("/api/portal/submissions", { method: "POST", credentials: "include", body: fd });
      const body = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          const alerts = getPreflightAlerts(body);
          if (alerts.length) {
            setPreflightAlerts(alerts);
            setPreflightOpen(true);
          }
        }
        throw new Error(body.message || (response.status === 409 ? "Review the alerts for this load." : "Submission failed"));
      }
      return body;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portal/submissions"] });
      setSubmitted(true);
    },
  });

  async function addFile(type: DocType, file: File) {
    setDocumentError("");
    if (file.type !== "application/pdf" || !file.name.toLowerCase().endsWith(".pdf")) {
      setDocumentError(`${DOC_TYPES.find(item => item.key === type)?.label} must be a PDF file.`);
      return;
    }
    if (file.size > MAX_PDF_SIZE) {
      setDocumentError(`${file.name} is larger than 135MB.`);
      return;
    }
    const signature = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (String.fromCharCode(signature[0], signature[1], signature[2], signature[3], signature[4]) !== "%PDF-") {
      setDocumentError(`${file.name} is not a valid PDF.`);
      return;
    }
    setDocs(current => [...current.filter(doc => doc.type !== type), { type, file }]);
  }

  if (submitted) {
    return (
      <PortalLayout>
        <div className="mx-auto max-w-md py-16 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
            <CheckCircle className="h-8 w-8 text-emerald-600" />
          </div>
          <h2 className="mb-2 text-xl font-bold text-slate-900">Load {form.getValues("loadNumber")} submitted</h2>
          <p className="mb-6 text-sm text-slate-500">Status: <strong>Pending Review</strong>. TPF reviews every load before funding.</p>
          <div className="flex justify-center gap-3">
            <Button onClick={() => { setSubmitted(false); form.reset(); setAcknowledged(false); setDocs([]); setSelectedBroker(undefined); }}>Submit Another</Button>
            <Button variant="outline" onClick={() => setLocation("/portal/submissions")}>View load history</Button>
          </div>
        </div>
      </PortalLayout>
    );
  }

  return (
    <PortalLayout>
      <div className="mx-auto max-w-3xl">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-slate-900">Submit a Load</h1>
          <p className="mt-1 text-sm text-slate-500">Fill in the load details and attach your documents.</p>
        </div>

        {(mutation.error || documentError) && (
          <NeuNotice severity="block" className="mb-4">
            {documentError || (mutation.error as Error)?.message}
          </NeuNotice>
        )}
        {preflightError && (
          <NeuNotice severity="block" className="mb-4">
            Preflight check unavailable: {preflightError}
          </NeuNotice>
        )}
        {preflightAlerts.filter(alert => alert.severity === "info").map(alert => (
          <NeuNotice key={alert.code} severity="info" title={alert.title} className="mb-3">
            {alert.message}
          </NeuNotice>
        ))}

        <Form {...form}>
          <form onSubmit={form.handleSubmit(data => mutation.mutate(data))} className="space-y-6">
            <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5">
              <FormField control={form.control} name="loadType" render={({ field }) => (
                <FormItem>
                  <FormLabel>Load Type *</FormLabel>
                  <FormControl><div className="flex flex-wrap gap-2" role="group">{permitted.map(type => <Button key={type} type="button" variant={field.value === type ? "default" : "outline"} aria-pressed={field.value === type} onClick={() => {
                    if (field.value === type) return;
                    field.onChange(type); setSelectedBroker(undefined); form.setValue("brokerId", 0); form.setValue("branchId", 0); setBillingMethod("flat_rate"); setPreflightAlerts([]);
                  }}>{CARRIER_LOAD_TYPE_LABELS[type]}</Button>)}</div></FormControl>
                  <FormMessage />
                </FormItem>
              )} />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField control={form.control} name="loadNumber" render={({ field }) => (
                  <FormItem><FormLabel>Load # *</FormLabel><FormControl><Input {...field} placeholder="LOAD-10042" onBlur={() => { field.onBlur(); void runPreflight(); }} /></FormControl><FormMessage /></FormItem>
                )} />

                <FormField control={form.control} name="brokerId" render={() => (
                  <FormItem className="relative">
                    <FormLabel>Broker *</FormLabel>
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <Input
                        className="pl-9"
                        value={brokerOpen ? brokerSearch : selectedBroker?.name || ""}
                        placeholder="Search active brokers"
                        onFocus={() => setBrokerOpen(true)}
                        onChange={event => { setBrokerSearch(event.target.value); setBrokerOpen(true); }}
                      />
                      {selectedBroker && !brokerOpen && <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => setBrokerOpen(true)}><X className="h-4 w-4 text-slate-400" /></button>}
                    </div>
                    {brokerOpen && (
                      <div className="absolute z-30 mt-16 max-h-56 w-full overflow-auto rounded-xl border bg-white p-1 shadow-xl">
                        {brokers.length ? brokers.map(broker => (
                          <button key={broker.id} type="button" className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100" onClick={() => {
                            setSelectedBroker(broker);
                            setBrokerOpen(false);
                            setBrokerSearch("");
                            form.setValue("brokerId", broker.id, { shouldValidate: true });
                            form.setValue("branchId", 0);
                            void runPreflight(broker.id);
                          }}>{broker.name}</button>
                        )) : <p className="px-3 py-4 text-center text-xs text-slate-500">{brokerSearch.trim() ? "No brokers found. Check the spelling or try part of the name. If your broker still doesn’t appear, contact TPF for help." : "Type a broker name to search"}</p>}
                      </div>
                    )}
                    <FormMessage />
                  </FormItem>
                )} />

                <FormField control={form.control} name="branchId" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Branch{branches.length ? " *" : ""}</FormLabel>
                    <Select value={field.value ? String(field.value) : ""} onValueChange={value => field.onChange(Number(value))} disabled={!brokerId || branchesLoading}>
                      <FormControl><SelectTrigger><SelectValue placeholder={!brokerId ? "Select a broker first" : branchesLoading ? "Loading branches…" : branches.length ? "Select branch" : "No active branches"} /></SelectTrigger></FormControl>
                      <SelectContent>{branches.map(branch => <SelectItem key={branch.id} value={String(branch.id)}>{branch.branchName}</SelectItem>)}</SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )} />

                <FormField control={form.control} name="lumper" render={({ field }) => (
                  <FormItem><FormLabel>Lumper *</FormLabel><Select value={field.value} onValueChange={field.onChange}><FormControl><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger></FormControl><SelectContent><SelectItem value="yes">Yes</SelectItem><SelectItem value="no">No</SelectItem></SelectContent></Select><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="driverName" render={({ field }) => (
                  <FormItem><FormLabel>Driver (optional)</FormLabel><FormControl><Input {...field} placeholder="Driver name" /></FormControl><FormMessage /></FormItem>
                )} />
                {dump && <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Billing Method & Calculation
                    </label>
                    <select
                      value={billingMethod}
                      onChange={e => {
                        const next = e.target.value as BillingMethod;
                        setBillingMethod(next);
                        setBillingError(null);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                    >
                      {BILLING_METHODS.map(m => (
                        <option key={m} value={m}>{BILLING_METHOD_LABELS[m]}</option>
                      ))}
                    </select>
                  </div>

                  {billingMethod === "hourly" && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600">
                          Hours Worked (quarter-hour: .00, .25, .50, .75) *
                        </label>
                        <Input
                          type="number"
                          step="0.25"
                          min="0.25"
                          value={hoursWorked}
                          onChange={e => {
                            const val = e.target.value;
                            setHoursWorked(val);
                            try {
                              if (val && hourlyRate) {
                                const calc = calculatePortalBilling({
                                  billingMethod: "hourly",
                                  hoursWorked: val,
                                  hourlyRate,
                                  brokerFeePercent,
                                  brokerFeeFixed,
                                  fuelSurchargePercent,
                                  fuelSurchargeFixed,
                                });
                                form.setValue("amount", Number(calc.netAmount), { shouldValidate: true });
                                setBillingError(null);
                              }
                            } catch (err: any) {
                              setBillingError(err?.message || "Use quarter-hour increments (.00, .25, .50, .75)");
                            }
                          }}
                          placeholder="e.g. 21.75"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600">Hourly Rate ($) *</label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={hourlyRate}
                          onChange={e => {
                            const val = e.target.value;
                            setHourlyRate(val);
                            try {
                              if (hoursWorked && val) {
                                const calc = calculatePortalBilling({
                                  billingMethod: "hourly",
                                  hoursWorked,
                                  hourlyRate: val,
                                  brokerFeePercent,
                                  brokerFeeFixed,
                                  fuelSurchargePercent,
                                  fuelSurchargeFixed,
                                });
                                form.setValue("amount", Number(calc.netAmount), { shouldValidate: true });
                                setBillingError(null);
                              }
                            } catch (err: any) {
                              setBillingError(err?.message || "Invalid hourly billing values");
                            }
                          }}
                          placeholder="e.g. 200.00"
                        />
                      </div>
                    </div>
                  )}

                  {billingMethod !== "hourly" && billingMethod !== "flat_rate" && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600">
                          {billingMethod === "per_ton" ? "Tons *" : billingMethod === "per_mile" ? "Miles *" : "Loads *"}
                        </label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={quantity}
                          onChange={e => {
                            const val = e.target.value;
                            setQuantity(val);
                            try {
                              if (val && unitRate) {
                                const calc = calculatePortalBilling({
                                  billingMethod,
                                  quantity: val,
                                  unitRate,
                                  brokerFeePercent,
                                  brokerFeeFixed,
                                  fuelSurchargePercent,
                                  fuelSurchargeFixed,
                                });
                                form.setValue("amount", Number(calc.netAmount), { shouldValidate: true });
                                setBillingError(null);
                              }
                            } catch (err: any) {
                              setBillingError(err?.message || "Invalid quantity/rate");
                            }
                          }}
                          placeholder="0.00"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600">Unit Rate ($) *</label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={unitRate}
                          onChange={e => {
                            const val = e.target.value;
                            setUnitRate(val);
                            try {
                              if (quantity && val) {
                                const calc = calculatePortalBilling({
                                  billingMethod,
                                  quantity,
                                  unitRate: val,
                                  brokerFeePercent,
                                  brokerFeeFixed,
                                  fuelSurchargePercent,
                                  fuelSurchargeFixed,
                                });
                                form.setValue("amount", Number(calc.netAmount), { shouldValidate: true });
                                setBillingError(null);
                              }
                            } catch (err: any) {
                              setBillingError(err?.message || "Invalid quantity/rate");
                            }
                          }}
                          placeholder="0.00"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500">Broker Fee (%)</label>
                      <Input type="number" step="0.01" min="0" value={brokerFeePercent} onChange={e => setBrokerFeePercent(e.target.value)} placeholder="0" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500">Broker Fee ($)</label>
                      <Input type="number" step="0.01" min="0" value={brokerFeeFixed} onChange={e => setBrokerFeeFixed(e.target.value)} placeholder="0.00" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500">Fuel Surcharge (%)</label>
                      <Input type="number" step="0.01" min="0" value={fuelSurchargePercent} onChange={e => setFuelSurchargePercent(e.target.value)} placeholder="0" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500">Fuel Surcharge ($)</label>
                      <Input type="number" step="0.01" min="0" value={fuelSurchargeFixed} onChange={e => setFuelSurchargeFixed(e.target.value)} placeholder="0.00" />
                    </div>
                  </div>
                  {billingError && <p className="text-xs font-medium text-red-600">{billingError}</p>}
                </div>}
                <FormField control={form.control} name="amount" render={({ field }) => (
                  <FormItem><FormLabel>{billingMethod === "flat_rate" ? "Load Amount *" : "Calculated Load Amount *"}</FormLabel><FormControl><Input {...field} type="number" step="0.01" placeholder="0.00" readOnly={billingMethod !== "flat_rate"} onBlur={() => { field.onBlur(); void runPreflight(); }} /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="paymentType" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Payment Type *</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}><FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl><SelectContent><SelectItem value="ACH">ACH (Direct Deposit)</SelectItem><SelectItem value="wire">Wire Transfer</SelectItem></SelectContent></Select>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={form.control} name="bankAccountId" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Bank Account *</FormLabel>
                    {accounts.length ? (
                      <Select value={field.value ? String(field.value) : ""} onValueChange={value => field.onChange(Number(value))}>
                        <FormControl><SelectTrigger><SelectValue placeholder="Select bank account" /></SelectTrigger></FormControl>
                        <SelectContent>{accounts.map(account => <SelectItem key={account.id} value={String(account.id)}>{account.nickname} · {account.bankName} ••••{account.lastFour}</SelectItem>)}</SelectContent>
                      </Select>
                    ) : (
                      <NeuNotice severity="ack">
                        Please <Link href="/portal/profile" className="font-semibold underline">add a bank account in your profile</Link>.
                      </NeuNotice>
                    )}
                    <FormMessage />
                  </FormItem>
                )} />
              </div>

              {paymentType === "wire" && <p className="text-sm font-semibold text-red-600">Wire (same day funding) cutoff time is at 13:00:00 MT</p>}

              <div className="grid grid-cols-1 gap-4">
                <FormField control={form.control} name="instructionsSubject" render={({ field }) => (
                  <FormItem><FormLabel>Instructions Subject</FormLabel><FormControl><Input {...field} placeholder="Optional subject" /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="instructionsDetails" render={({ field }) => (
                  <FormItem><FormLabel>Instructions Details</FormLabel><FormControl><Textarea {...field} rows={4} placeholder="Optional payment or processing instructions" /></FormControl><FormMessage /></FormItem>
                )} />
              </div>
            </section>

            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
              <div><h2 className="font-semibold text-slate-800">Documents</h2><p className="text-xs text-slate-500">PDF files only, maximum 135MB each. Large files are compressed automatically.</p></div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {DOC_TYPES.map(item => {
                  const doc = docs.find(current => current.type === item.key);
                  return (
                    <div key={item.key} className={`rounded-xl border border-dashed p-3 ${doc ? "border-emerald-400 bg-emerald-50" : "border-slate-300"}`}>
                      <input ref={element => { fileInputRefs.current[item.key] = element; }} type="file" accept="application/pdf,.pdf" className="hidden" onChange={event => {
                        const file = event.target.files?.[0];
                        if (file) void addFile(item.key, file);
                        event.target.value = "";
                      }} />
                      {doc ? (
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                          <div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{doc.file.name}</p><p className="text-[11px] text-slate-500">{(doc.file.size / 1024 / 1024).toFixed(2)} MB</p></div>
                          <button type="button" onClick={() => setDocs(current => current.filter(file => file.type !== item.key))}><X className="h-4 w-4 text-slate-500" /></button>
                        </div>
                      ) : (
                        <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => fileInputRefs.current[item.key]?.click()}>
                          <Upload className="h-5 w-5 text-slate-500" /><span className="text-xs font-medium">{item.label}{item.required && !dump && <span className="text-red-500"> *</span>}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />
              <span>{SUBMISSION_ACKNOWLEDGMENT}</span>
            </label>

            <Button type="submit" className="h-12 w-full bg-blue-600 text-base font-semibold hover:bg-blue-700" disabled={mutation.isPending || !acknowledged || !permitted.length || !accounts.length || preflightLoading || !!preflightError || blockingAlerts.length > 0 || unacknowledgedAlerts.length > 0}>
              {mutation.isPending ? <><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Submitting…</> : "Submit Load"}
            </Button>
          </form>
        </Form>
      </div>
      {preflightOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" role="presentation">
          <div className="w-full max-w-xl border-2 border-white bg-[#c0c0c0] p-1 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="preflight-title">
            <div className="flex items-center justify-between bg-[#000080] px-3 py-2 text-white">
              <h2 id="preflight-title" className="font-bold">Load review</h2>
              <button type="button" aria-label="Close preflight alerts" className="border-2 border-t-white border-l-white border-b-[#404040] border-r-[#404040] bg-[#c0c0c0] px-2 font-bold text-black" onClick={() => setPreflightOpen(false)}>×</button>
            </div>
            <div className="max-h-[65vh] space-y-3 overflow-y-auto p-4">
              {preflightAlerts.map(alert => (
                <NeuNotice key={alert.code} severity={alert.severity} title={`${alert.severity === "block" ? "BLOCK" : alert.severity === "ack" ? "ACKNOWLEDGMENT REQUIRED" : "INFORMATION"}: ${alert.title}`}>
                  <p className="mt-1 text-sm">{alert.message}</p>
                  {alert.link && <a href={alert.link} target="_blank" rel="noreferrer" className="mt-1 inline-block text-sm underline">View details</a>}
                  {alert.severity === "ack" && (
                    <div className="mt-3 space-y-2">
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={!!acknowledgements[alert.code]?.acknowledged} onChange={event => setAcknowledgements(current => ({
                          ...current,
                          [alert.code]: { acknowledged: event.target.checked, reason: current[alert.code]?.reason || "" },
                        }))} />
                        I acknowledge this alert
                      </label>
                      <Input
                        value={acknowledgements[alert.code]?.reason || ""}
                        onChange={event => setAcknowledgements(current => ({
                          ...current,
                          [alert.code]: { acknowledged: !!current[alert.code]?.acknowledged, reason: event.target.value },
                        }))}
                        placeholder="Optional reason"
                        aria-label={`Reason for acknowledging ${alert.title}`}
                      />
                    </div>
                  )}
                </NeuNotice>
              ))}
              {preflightLoading && <p className="text-sm">Checking load…</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-[#808080] p-3">
              <Button type="button" variant="outline" className="border-2 border-t-white border-l-white border-b-[#404040] border-r-[#404040] bg-[#c0c0c0] text-black shadow-none hover:bg-[#d0d0d0]" onClick={() => setPreflightOpen(false)}>Close</Button>
              <Button type="button" className="border-2 border-t-white border-l-white border-b-[#404040] border-r-[#404040] bg-[#c0c0c0] text-black shadow-none hover:bg-[#d0d0d0]" disabled={blockingAlerts.length > 0 || unacknowledgedAlerts.length > 0} onClick={() => setPreflightOpen(false)}>Continue</Button>
            </div>
          </div>
        </div>
      )}
    </PortalLayout>
  );
}