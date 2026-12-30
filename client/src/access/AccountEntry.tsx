import { activationPause } from "../../../shared/invitation-maintenance";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Building2, Check, KeyRound, Mail, ShieldCheck, Truck } from "lucide-react";
import "./AccountEntry.css";
import { prepareNativeSwitch, resetBrowserIdentity } from "../lib/identity-boundary";
import { consumeAccessToken } from "./access-link";
import { SMS_DISCLOSURE_VERSION } from "../../../shared/sms-consent";
import { normalizeSmsPhone, SmsConsentControls } from "../sms-public/SmsConsentControls";
import { formatAccessRole } from "@/lib/portal-labels";

type EntryMode = "activate" | "forgot-password" | "reset-password" | "register" | "staff-invite";
type InviteDetails = { email: string; role: string; companyName: string; expiresAt: string };
type ApiError = { message?: string; code?: string };
class ActivationPaused extends Error {}

const modeFromPath = (): EntryMode => {
  const path = window.location.pathname.replace(/\/+$/, "");
  if (path === "/forgot-password") return "forgot-password";
  if (path === "/reset-password") return "reset-password";
  if (path === "/register") return "register";
  if (path === "/staff-invite") return "staff-invite";
  return "activate";
};

function consumeTokenFromUrl() {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
  const token = fragment.get("token") || url.searchParams.get("token") || "";
  if (fragment.has("token") || url.searchParams.has("token")) {
    fragment.delete("token");
    url.searchParams.delete("token");
    const hash = fragment.toString();
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${hash ? `#${hash}` : ""}`);
  }
  return token;
}

async function sendJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({} as ApiError));
  if (response.status === 503 && result.code === activationPause.code) throw new ActivationPaused();
  if (!response.ok) throw new Error("We couldn't complete that request. Check your details and try again.");
  return result as T;
}

const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;

export default function AccountEntry() {
  const requestedRole = useMemo(() => {
    const role = new URLSearchParams(window.location.search).get("role");
    return role === "carrier" || role === "broker" ? role : null;
  }, []);
  const mode = useMemo(modeFromPath, []);
  const [token, setToken] = useState("");
  const [invite, setInvite] = useState<InviteDetails | null>(null);
  const [lookupState, setLookupState] = useState<"loading" | "ready" | "error" | "missing" | "paused">(mode === "activate" || mode === "reset-password" || mode === "staff-invite" ? "loading" : "ready");
  const [staffEmail, setStaffEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [mobilePhone, setMobilePhone] = useState("");
  const [smsConsent, setSmsConsent] = useState(false);
  const [activationSms, setActivationSms] = useState<{ consent: boolean; phone: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (mode !== "activate" && mode !== "reset-password" && mode !== "staff-invite") return;
    const secret = consumeAccessToken() || consumeTokenFromUrl();
    setToken(secret);
    if (!secret) {
      setLookupState("missing");
      return;
    }
    if (mode === "staff-invite") {
      let active = true;
      sendJson<{ email: string }>("/api/auth/staff-invitation", { token: secret })
        .then(details => { if (active) { setStaffEmail(details.email); setLookupState("ready"); } })
        .catch(() => { if (active) setLookupState("error"); });
      return () => { active = false; };
    }
    if (mode === "activate") {
      let active = true;
      sendJson<InviteDetails>("/api/auth/invitation", { token: secret })
        .then((details) => {
          if (!active) return;
          setInvite(details);
          setLookupState("ready");
        })
        .catch(error => { if (active) setLookupState(error instanceof ActivationPaused ? "paused" : "error"); });
      return () => { active = false; };
    }
    setLookupState("ready");
  }, [mode]);

  const title = mode === "forgot-password" ? "Recover your access"
    : mode === "reset-password" ? "Choose a new password"
      : mode === "register" ? "Company access"
        : mode === "staff-invite" ? "Set your password"
          : "Activate your account";
  const subtitle = mode === "forgot-password" ? "We'll send a secure reset link if an account matches."
    : mode === "reset-password" ? "Set a new password for your Trucking Pros Financial account."
      : mode === "staff-invite" ? "Finish setting up your FactorFlux staff account."
      : mode === "register" ? "Trucking Pros Financial accounts are created through company invitations."
        : "A secure, company-bound invitation is required to continue.";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setSuccess("");
    setActivationSms(null);
    if (mode === "activate" || mode === "reset-password" || mode === "staff-invite") {
      if (password.length < 12 || utf8Bytes(password) > 72) {
        setError("Use a password of at least 12 characters and no more than 72 bytes.");
        return;
      }
      if (password !== confirmPassword) {
        setError("The passwords do not match.");
        return;
      }
    }
    setBusy(true);
    try {
      if (mode === "forgot-password") {
        const result = await sendJson<{ message: string }>("/api/auth/recovery", { email: email.trim() });
        setSuccess(result.message || "If an account matches that email, recovery instructions are on their way.");
      } else if (mode === "activate") {
        const normalizedPhone = mobilePhone.trim() ? normalizeSmsPhone(mobilePhone) : "";
        if (mobilePhone.trim() && !normalizedPhone) {
          setError("Enter a valid mobile number, including a country code if outside the U.S.");
          return;
        }
        if (smsConsent && !normalizedPhone) {
          setError("Enter a valid mobile number to opt in to text messages.");
          return;
        }
        // Remove obsolete native bearer credentials before the server retires
        // the previous browser session. A failed cleanup must remain retryable.
        // A form opened before the pause must not clear the current device first.
        await sendJson<InviteDetails>("/api/auth/invitation", { token });
        await prepareNativeSwitch();
        await resetBrowserIdentity();
        const result = await sendJson<{ success: true; message: string; sms: { consent: boolean; phone: string | null; message: string } }>("/api/auth/activate", {
          token, displayName: displayName.trim(), password,
          sms: { phone: normalizedPhone, consent: smsConsent, disclosureVersion: SMS_DISCLOSURE_VERSION },
        });
        setToken("");
        await resetBrowserIdentity();
        setSuccess(result.message || "Your account is ready. Sign in to continue.");
        setActivationSms(result.sms);
        setPassword("");
        setConfirmPassword("");
      } else if (mode === "staff-invite") {
        await prepareNativeSwitch();
        await resetBrowserIdentity();
        const result = await sendJson<{ message: string }>("/api/auth/staff-invitation/accept", { token, password });
        setToken("");
        setSuccess(result.message);
        setPassword("");
        setConfirmPassword("");
      } else if (mode === "reset-password") {
        const result = await sendJson<{ success: true; message: string }>("/api/auth/reset", { token, password });
        setSuccess(result.message || "Your password has been updated. Sign in to continue.");
        setPassword("");
        setConfirmPassword("");
      }
    } catch (error) {
      if (error instanceof ActivationPaused) {
        setLookupState("paused");
        setInvite(null);
        setPassword("");
        setConfirmPassword("");
        return;
      }
      setError(mode === "forgot-password" ? "We couldn't send recovery instructions right now. Please try again."
        : "This secure link may have expired, or the request could not be completed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const needsPassword = mode === "activate" || mode === "reset-password" || mode === "staff-invite";
  const canSubmit = !busy && lookupState === "ready" && (mode === "forgot-password"
    ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    : mode === "activate" ? !!invite && displayName.trim().length > 0
      : needsPassword);

  return <main className="ff-entry">
    <div className="ff-entry__frame">
      <header className="ff-entry__brand">
        <div className="ff-entry__mark" aria-hidden="true"><span>TPF</span></div>
        <div><p className="ff-entry__wordmark">Trucking Pros Financial</p><p className="ff-entry__descriptor">{mode === "staff-invite" ? "Secure staff access" : "Secure customer access"}</p></div>
        <span className="ff-entry__secure"><ShieldCheck size={15} /> Secure access</span>
      </header>
      <section className="ff-entry__panel" aria-labelledby="entry-title">
        <div className="ff-entry__eyebrow"><span className="ff-entry__eyebrow-line" /> ACCOUNT ACCESS</div>
        <div className="ff-entry__intro">
          <div className="ff-entry__icon">{mode === "forgot-password" ? <Mail /> : <KeyRound />}</div>
          <div><h1 id="entry-title">{title}</h1><p>{subtitle}</p></div>
        </div>

        {mode === "activate" && lookupState === "paused" && <div className="ff-entry__notice" role="status">
          <div className="ff-entry__notice-icon"><ShieldCheck size={18} /></div>
          <div><strong>Account activation paused</strong><p>{activationPause.message}</p></div>
        </div>}
        {mode === "register" ? <div className="ff-entry__notice">
          <div className="ff-entry__notice-icon"><ShieldCheck size={18} /></div>
          <div>{requestedRole && <span className={`ff-entry__role ff-entry__role--${requestedRole}`}>{requestedRole === "carrier" ? <Truck size={13}/> : <Building2 size={13}/>} {requestedRole === "carrier" ? "Carrier" : "Broker"} information</span>}<strong>Registration is invitation-only</strong><p>{requestedRole === "carrier" ? "Ask your carrier administrator to send an invitation to your work email." : requestedRole === "broker" ? "Ask your broker administrator to send an invitation to your work email." : "Ask your company administrator to send an invitation to your work email."} The role and company on the secure invitation—not this page or URL—determine your account access.</p></div>
        </div> : null}

        {needsPassword && lookupState === "loading" && <div className="ff-entry__skeleton" aria-label="Checking secure link"><i /><i /><i /></div>}
        {needsPassword && (lookupState === "missing" || lookupState === "error") && <div className="ff-entry__notice ff-entry__notice--error" role="status">
          <div className="ff-entry__notice-icon"><KeyRound size={18} /></div>
          <div><strong>{lookupState === "missing" ? "A secure link is required" : "This link is unavailable"}</strong><p>{lookupState === "missing" ? "Open the full invitation or reset link from your email. For a new invitation, contact your company administrator." : "The invitation may have expired or already been used. Contact your company administrator for help."}</p></div>
        </div>}

        {mode === "staff-invite" && lookupState === "ready" && <dl className="ff-entry__identity"><div><dt>Work email</dt><dd>{staffEmail}</dd></div></dl>}
        {mode === "activate" && lookupState === "ready" && invite && <dl className="ff-entry__identity">
          <div><dt>Company</dt><dd>{invite.companyName}</dd></div>
          <div><dt>Work email</dt><dd>{invite.email}</dd></div>
          <div><dt>Entity type</dt><dd className={`ff-entry__invite-role${invite.role === "broker" ? " ff-entry__invite-role--broker" : ""}`}>{invite.role === "carrier" ? <Truck size={14}/> : invite.role === "broker" ? <Building2 size={14}/> : null}{formatAccessRole(invite.role)} workspace</dd></div>
          {invite.expiresAt && <div><dt>Invitation expires</dt><dd>{new Date(invite.expiresAt).toLocaleDateString()}</dd></div>}
        </dl>}

        {(mode === "forgot-password" || (mode === "activate" && lookupState === "ready" && invite) || ((mode === "reset-password" || mode === "staff-invite") && lookupState === "ready")) && !success && <form className="ff-entry__form" onSubmit={submit}>
          {mode === "forgot-password" && <label className="ff-entry__field"><span>Work email</span><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required placeholder="name@company.com" /></label>}
          {mode === "activate" && <label className="ff-entry__field"><span>Your name</span><input autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required maxLength={120} placeholder="Full name" /></label>}
          {mode === "activate" && <SmsConsentControls phone={mobilePhone} consent={smsConsent} onPhoneChange={value => { setMobilePhone(value); setSmsConsent(false); }} onConsentChange={setSmsConsent} idPrefix="activation-sms" />}
          {needsPassword && <>
            <label className="ff-entry__field"><span>New password</span><input type="password" autoComplete={mode === "activate" ? "new-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={12} maxLength={72} placeholder="At least 12 characters" /><small>12 or more characters · maximum 72 bytes</small></label>
            <label className="ff-entry__field"><span>Confirm password</span><input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={12} maxLength={72} placeholder="Enter it again" /></label>
          </>}
          {error && <p className="ff-entry__message ff-entry__message--error" role="alert">{error}</p>}
          <button className="ff-entry__submit" type="submit" disabled={!canSubmit}>{busy ? "Working…" : mode === "activate" ? "Activate account" : mode === "forgot-password" ? "Send recovery link" : mode === "staff-invite" ? "Set password" : "Update password"}<ArrowRight size={16} /></button>
        </form>}
        {success && <div className="ff-entry__success" role="status"><Check size={17} /><div><strong>{mode === "activate" ? "Account activated" : mode === "staff-invite" ? "Password set" : "Request complete"}</strong><p>{success}</p>{mode === "activate" && activationSms && <p className="ff-entry__sms-confirmation">{activationSms.consent ? `Text-message opt-in: on${activationSms.phone ? ` for ${activationSms.phone}` : ""}.` : "Text-message opt-in: off."} {activationSms.message} No text message was sent as part of account activation.</p>}</div></div>}
        {mode === "forgot-password" && error && !success && <p className="ff-entry__message ff-entry__message--error" role="alert">{error}</p>}
        {mode === "activate" && error && !success && lookupState === "ready" && !invite && <p className="ff-entry__message ff-entry__message--error" role="alert">{error}</p>}
        <footer className="ff-entry__footer">
          <a href={mode === "staff-invite" ? "/login" : "/login?portal=1"} className="ff-entry__back"><ArrowLeft size={15} /> Back to sign in</a>
          {mode !== "staff-invite" && <a href="/forgot-password" className="ff-entry__back">Password recovery</a>}
          {token && mode !== "staff-invite" && <a href={`factorflux://access/${mode === "reset-password" ? "reset-password" : "activate"}#${new URLSearchParams({ token })}`} className="ff-entry__back">Open in mobile app</a>}
          {mode === "activate" && invite && <span>Invitation access is company-specific.</span>}
          {mode === "forgot-password" && <span>Never share a password or recovery link.</span>}
        </footer>
      </section>
      <p className="ff-entry__legal">Protected account access for freight operations.</p>
    </div>
  </main>;
}
