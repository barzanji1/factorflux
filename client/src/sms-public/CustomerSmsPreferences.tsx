import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, MessageSquareText } from "lucide-react";
import { SMS_DISCLOSURE, SMS_DISCLOSURE_VERSION } from "../../../shared/sms-consent";
import { normalizeSmsPhone, SmsConsentControls } from "./SmsConsentControls";
import "./sms-consent.css";

export type PreferencesResponse = {
  phone: string;
  consent: boolean;
  status: string;
  consentedAt: string | null;
  withdrawnAt: string | null;
  source: string | null;
  disclosureVersion: string | null;
  disclosure: string | null;
};

type CustomerSmsPreferencesProps = {
  endpoint: string;
  csrfToken?: string;
  carrierPreferences?: {
    current: () => PreferencesResponse | undefined;
    load: () => Promise<PreferencesResponse>;
    saved: (value: PreferencesResponse) => void;
  };
  resolveUrl?: (endpoint: string) => string;
};

const identityUrl = (value: string) => value;

async function readResponse(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.message || body?.error || `Couldn't save text preferences (${response.status}).`);
  return body;
}

export function CustomerSmsPreferences({ endpoint, csrfToken, resolveUrl = identityUrl, carrierPreferences }: CustomerSmsPreferencesProps) {
  const [verified, setVerified] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [initial] = useState(() => carrierPreferences?.current());
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [consent, setConsent] = useState(initial?.consent ?? false);
  const [saved, setSaved] = useState<PreferencesResponse | null>(initial ?? null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    setLoaded(false);
    setVerified(false);
    try {
      const data: PreferencesResponse = carrierPreferences
        ? await carrierPreferences.load()
        : await readResponse(await fetch(resolveUrl(endpoint), { method: "GET", credentials: "include", cache: "no-store" }));
      if (typeof data.phone !== "string" || typeof data.consent !== "boolean") throw new Error("SMS preferences could not be verified. Please retry.");
      setVerified(true);
      setSaved(data);
      setPhone(data.phone || "");
      setConsent(!!data.consent);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Text preferences could not be loaded.");
    } finally {
      setLoaded(true);
    }
  }, [endpoint, resolveUrl, carrierPreferences]);

  useEffect(() => { void load(); }, [load]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!verified || !saved || busy) return;
    setError("");
    setNotice("");
    const normalized = phone.trim() ? normalizeSmsPhone(phone) : "";
    if (normalized === null) {
      setError("Enter a valid mobile number, including a country code if outside the U.S.");
      return;
    }
    if (consent && !normalized) {
      setError("A valid mobile number is required to opt in.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(resolveUrl(endpoint), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(csrfToken ? { "X-Broker-CSRF": csrfToken } : {}) },
        body: JSON.stringify({ phone: normalized, consent, disclosureVersion: SMS_DISCLOSURE_VERSION }),
      });
      const data = await readResponse(response) as Partial<PreferencesResponse> & { message?: string };
      if (typeof data.consent !== "boolean" || typeof data.phone !== "string") throw new Error("This update could not be confirmed. Reload preferences to check the saved state.");
      const persisted: PreferencesResponse = { phone: data.phone, consent: data.consent, status: data.status || "", consentedAt: data.consentedAt || null, withdrawnAt: data.withdrawnAt || null, source: data.source || null, disclosureVersion: data.disclosureVersion || null, disclosure: data.disclosure || null };
      carrierPreferences?.saved(persisted);
      setSaved(persisted);
      setPhone(persisted.phone || "");
      setConsent(persisted.consent);
      setNotice(data.message || (persisted.consent ? "Your text-message opt-in is saved. No text message was sent." : "Your text-message preference is saved. No text message was sent."));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Text preferences could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const phoneChanged = (value: string) => {
    setPhone(value);
    setConsent(false);
    setNotice("");
  };

  return <section className="sms-preferences">
    <div className="sms-preferences__heading"><span className="sms-preferences__icon"><MessageSquareText size={19} /></span><div><h2>Text message preferences</h2><p>Optional account updates by SMS. Your service is not affected by this choice.</p></div></div>
    {!loaded && !carrierPreferences ? <div className="sms-preferences__skeleton" aria-label="Loading text preferences"><i /><i /><i /></div> : <>
      {error && <div className="sms-preferences__error" role="alert">{error}<button type="button" onClick={() => void load()}>Try again</button></div>}
      {notice && <div className="sms-preferences__success" role="status"><CheckCircle2 size={17} />{notice}</div>}
      {carrierPreferences && !saved && !loaded && <div className="sms-preferences__status" role="status">
        <strong>Checking preferences…</strong><span>Confirming your current SMS settings.</span>
      </div>}
      {saved && <div className="sms-preferences__status">
        <strong>{saved.consent ? "Opted in" : "Not opted in"}</strong>
        <span>{saved.consent ? "You can withdraw consent at any time below." : "Text messages are off unless you choose to opt in."}</span>
        {saved.consentedAt && <span>Consent recorded {new Date(saved.consentedAt).toLocaleString()}.</span>}
        {saved.withdrawnAt && !saved.consent && <span>Opt-out recorded {new Date(saved.withdrawnAt).toLocaleString()}.</span>}
      </div>}
      <form onSubmit={save} aria-busy={!loaded || busy}>
        <SmsConsentControls disabled={!!carrierPreferences && !verified} phone={phone} consent={consent} onPhoneChange={phoneChanged} onConsentChange={value => { setConsent(value); setNotice(""); }} idPrefix="sms-preferences" compact />
        <div className="sms-preferences__actions">
          {consent && <button type="button" className="sms-preferences__optout" disabled={busy || !verified} onClick={() => { setConsent(false); setNotice("SMS consent is unchecked. Select Save preferences to turn text messages off."); }}>Uncheck SMS consent</button>}
          <button type="submit" className="sms-preferences__save" disabled={busy || !verified || !saved}>{busy ? "Saving…" : "Save preferences"}</button>
        </div>
      </form>
      <p className="sms-preferences__disclosure">Current disclosure: {saved?.disclosure || SMS_DISCLOSURE}</p>
    </>}
  </section>;
}
