import { FormEvent, useState } from "react";
import { ArrowLeft, Building2, Check, Shovel, Truck } from "lucide-react";
import { FactorFluxLogo } from "@/components/brand/factorflux-logo";
import "../access/AccountEntry.css";
import { isDumpApplication, WELCOME_ENTRIES } from "@/lib/carrier-entry";
import "./Apply.css";

type Role = "carrier" | "broker";

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.message || "We couldn't reach Trucking Pros Financial. Please try again.");
  return result as T;
}

function Frame({ children }: { children: React.ReactNode }) {
  return <main className="ff-entry"><div className="ff-entry__frame"><section className="ff-entry__panel">{children}</section></div></main>;
}
const Back = () => <footer className="ff-entry__footer">
  <a href="/welcome" className="ff-entry__back"><ArrowLeft size={15} /> Back</a>
  <a href="/apply/status" className="ff-entry__back">Check application status</a>
</footer>;

const ENTRY_ICONS = { carrier: Truck, dump: Shovel, broker: Building2 };

function Welcome() {
  return <Frame>
    <div className="ff-apply__hero">
      <FactorFluxLogo showWordmark={false} linkToDashboard={false} />
      <h1>Welcome to FactorFlux</h1><p>Your freight financing workspace.</p>
    </div>
    {WELCOME_ENTRIES.map(({ id, title, detail, signIn, signInPath, applyPath }) => {
      const Icon = ENTRY_ICONS[id];
      return <section key={id} className={`ff-apply__card ff-apply__card--${id}`} aria-label={title}>
        <h2><Icon size={20} aria-hidden="true" /> {title}</h2><p>{detail}</p>
        <a className="ff-apply__button ff-apply__button--primary" href={signInPath}>{signIn}</a>
        <a className="ff-apply__button" href={applyPath}>Apply for Access</a>
      </section>;
    })}
    <footer className="ff-entry__footer">
      <a href="/apply/status" className="ff-entry__back">Check application status</a>
      <a href="/login" className="ff-entry__back">TPF staff sign in</a>
    </footer>
  </Frame>;
}

type FieldProps = React.InputHTMLAttributes<HTMLInputElement> & { label: string; name: string };
const Field = ({ label, ...props }: FieldProps) => <label className="ff-entry__field"><span>{label}</span><input required {...props} /></label>;

function ApplicationForm({ role, dump = false }: { role: Role; dump?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ reference: string; message: string } | null>(null);
  const name = dump ? "Dump carrier" : role === "carrier" ? "Carrier" : "Broker";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      const requested = role === "carrier" ? { requestedLoadType: dump ? "dump_truck_ticket" : "otr_load" } : {};
      setReceipt(await post("/api/auth/apply", { role, ...requested, ...Object.fromEntries(new FormData(event.currentTarget)) }));
      window.scrollTo(0, 0);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  if (receipt) return <Frame>
    <div className="ff-entry__success" role="status"><Check size={17} /><div><strong>Application received</strong><p>{receipt.message}</p></div></div>
    <p className="ff-entry__intro">Save this reference to check your status:</p>
    <p className="ff-apply__reference">{receipt.reference}</p>
    <Back />
  </Frame>;
  return <Frame>
    <div className="ff-entry__intro">
      <div className="ff-entry__icon">{role === "carrier" ? <Truck /> : <Building2 />}</div>
      <div><h1>{name} access application</h1><p>Trucking Pros Financial reviews every application. Applying does not create an account.</p></div>
    </div>
    <form className="ff-entry__form" onSubmit={submit}>
      <Field label={role === "carrier" ? "Carrier company name" : "Brokerage company name"} name="companyName" autoComplete="organization" maxLength={200} />
      <div className="ff-apply__row">
        <Field label={role === "carrier" ? "MC number" : "Broker MC number"} name="mcNumber" inputMode="numeric" maxLength={20} required={role === "broker"} />
        <Field label="DOT number" name="dotNumber" inputMode="numeric" maxLength={20} required={false} />
      </div>
      {role === "carrier"
        ? <Field label="Number of trucks" name="fleetSize" type="number" min={1} max={100000} />
        : <Field label="Company website (optional)" name="website" maxLength={200} required={false} autoComplete="url" />}
      <Field label="Street address" name="address" autoComplete="street-address" maxLength={200} />
      <Field label="City" name="city" autoComplete="address-level2" maxLength={100} />
      <div className="ff-apply__row">
        <Field label="State" name="state" autoComplete="address-level1" maxLength={2} placeholder="CO" />
        <Field label="ZIP code" name="zipCode" autoComplete="postal-code" maxLength={10} />
      </div>
      <Field label="Your name and last name" name="contactName" autoComplete="name" maxLength={150} />
      <Field label="Work email" name="email" type="email" autoComplete="email" maxLength={254} />
      <Field label="Phone" name="phone" type="tel" autoComplete="tel" maxLength={40} />
      <label className="ff-entry__field"><span>Anything we should know? (optional)</span><textarea name="comments" rows={3} maxLength={1000} /><small>Do not include tax IDs, bank details or passwords.</small></label>
      <input className="ff-apply__trap" name="faxExtension" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      {error && <p className="ff-entry__message ff-entry__message--error" role="alert">{error}</p>}
      <button className="ff-entry__submit" type="submit" disabled={busy}>{busy ? "Sending…" : "Submit application"}</button>
    </form>
    <Back />
  </Frame>;
}

function Status() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setResult("");
    try { setResult((await post<{ message: string }>("/api/auth/apply/status", Object.fromEntries(new FormData(event.currentTarget)))).message); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <Frame>
    <div className="ff-entry__intro"><div><h1>Application status</h1><p>Enter the reference you received and the email you applied with.</p></div></div>
    <form className="ff-entry__form" onSubmit={submit}>
      <Field label="Reference" name="reference" autoCapitalize="none" autoCorrect="off" maxLength={24} />
      <Field label="Work email" name="email" type="email" autoComplete="email" maxLength={254} />
      {error && <p className="ff-entry__message ff-entry__message--error" role="alert">{error}</p>}
      {result && <div className="ff-entry__success" role="status"><Check size={17} /><div><p>{result}</p></div></div>}
      <button className="ff-entry__submit" type="submit" disabled={busy}>{busy ? "Checking…" : "Check status"}</button>
    </form>
    <footer className="ff-entry__footer"><a href="/welcome" className="ff-entry__back"><ArrowLeft size={15} /> Back</a></footer>
  </Frame>;
}

export default function ApplyEntry() {
  const path = window.location.pathname.replace(/\/+$/, "");
  if (path === "/apply/broker") return <ApplicationForm role="broker" />;
  if (path === "/apply/carrier") return <ApplicationForm role="carrier" dump={isDumpApplication(window.location.search)} />;
  if (path === "/apply/status") return <Status />;
  return <Welcome />;
}
