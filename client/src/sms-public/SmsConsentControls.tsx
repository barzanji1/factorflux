import { SMS_DISCLOSURE } from "../../../shared/sms-consent";
import "./sms-consent.css";

export function normalizeSmsPhone(input: string): string | null {
  const value = input.trim();
  if (/[a-z#;,]/i.test(value)) return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (value.startsWith("+") && /^[1-9]\d{7,14}$/.test(digits)) return `+${digits}`;
  return null;
}

type SmsConsentControlsProps = {
  phone: string;
  consent: boolean;
  onPhoneChange: (phone: string) => void;
  onConsentChange: (consent: boolean) => void;
  idPrefix: string;
  compact?: boolean;
  disabled?: boolean;
};

export function SmsConsentControls({ phone, consent, onPhoneChange, onConsentChange, idPrefix, disabled, compact = false }: SmsConsentControlsProps) {
  const phoneId = `${idPrefix}-mobile`;
  const consentId = `${idPrefix}-sms-consent`;
  return <fieldset disabled={disabled} className={`sms-controls${compact ? " sms-controls--compact" : ""}`}>
    <legend>Optional account text messages</legend>
    <label className="sms-controls__phone" htmlFor={phoneId}>
      <span className="sms-controls__label">Mobile phone <span>Optional</span></span>
      <input id={phoneId} type="tel" autoComplete="tel" inputMode="tel" maxLength={40} value={phone} onChange={event => onPhoneChange(event.currentTarget.value)} placeholder="Mobile number" />
    </label>
    <label className="sms-controls__consent" htmlFor={consentId}>
      <input id={consentId} type="checkbox" checked={consent} onChange={event => onConsentChange(event.currentTarget.checked)} />
      <span>{SMS_DISCLOSURE}</span>
    </label>
    <p className="sms-controls__links">Review our <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a> and <a href="/sms-terms" target="_blank" rel="noopener">SMS Terms</a>.</p>
  </fieldset>;
}
