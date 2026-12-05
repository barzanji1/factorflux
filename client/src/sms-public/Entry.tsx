import { ArrowLeft, ArrowUpRight, ShieldCheck } from "lucide-react";
import { SMS_DISCLOSURE, SMS_DISCLOSURE_VERSION } from "../../../shared/sms-consent";
import "./entry.css";

const support = "support@truckingprosfinancial.com";

function LegalHeader() {
  return <header className="sms-public__header">
    <a href="/login" className="sms-public__brand"><span className="sms-public__mark">TPF</span><span><strong>Trucking Pros Financial</strong><small>Customer information</small></span></a>
    <a className="sms-public__login" href="/login">Customer sign in <ArrowUpRight size={15} /></a>
  </header>;
}

function ReviewBanner() {
  return <aside className="sms-public__review" role="note"><ShieldCheck size={17} /><span><strong>Review draft.</strong> This informational template is not legal advice. Please have it reviewed by qualified counsel before publication.</span></aside>;
}

function PublicFooter() {
  return <footer className="sms-public__footer"><a href="/sms-consent">SMS consent</a><a href="/privacy">Privacy</a><a href="/sms-terms">SMS Terms</a><a href="/login">Sign in</a><a href={`mailto:${support}`}>Contact support</a></footer>;
}

function ConsentExamples() {
  const examples = [
    { src: "/sms-consent-examples/carrier-form.jpg", label: "Carrier invitation activation form" },
    { src: "/sms-consent-examples/carrier-confirmation.jpg", label: "Carrier activation confirmation" },
    { src: "/sms-consent-examples/broker-form.jpg", label: "Broker invitation activation form" },
    { src: "/sms-consent-examples/broker-confirmation.jpg", label: "Broker activation confirmation" },
  ];
  return <div className="sms-public__examples">{examples.map(example => <figure key={example.src}>
    <img src={example.src} alt={example.label} />
    <figcaption>{example.label}<span>Fictional data · real invitation activation screen</span></figcaption>
  </figure>)}</div>;
}

function SmsConsentPage() {
  return <main className="sms-public__main">
    <div className="sms-public__kicker">A choice, not a condition</div>
    <h1>Text updates are optional.<br /><em>Your service is not.</em></h1>
    <p className="sms-public__lede">Trucking Pros Financial may offer account-related SMS to invited carrier and broker representatives. You can choose to opt in when activating an invited account, or manage your choice later in your authenticated portal. Declining or withdrawing consent does not affect access to our services.</p>
    <section className="sms-public__disclosure"><div className="sms-public__section-label">Current consent disclosure · {SMS_DISCLOSURE_VERSION}</div><blockquote>{SMS_DISCLOSURE}</blockquote><p>Review the <a href="/privacy">Privacy Policy</a> and <a href="/sms-terms">SMS Terms</a> before choosing.</p></section>
    <section className="sms-public__examples-section"><div className="sms-public__section-label">Where the choice appears</div><h2>Inside invitation activation</h2><p>These examples show the optional checkbox within real invitation activation screens. Names, numbers, and account details are fictional. This page does not register an account, collect consent, or send SMS.</p><ConsentExamples /></section>
    <aside className="sms-public__help"><strong>Need help with your choice?</strong><span>Sign in to manage preferences, or contact <a href={`mailto:${support}`}>{support}</a>.</span><a href="/login">Sign in to your portal <ArrowUpRight size={14} /></a></aside>
  </main>;
}

function PrivacyPage() {
  return <main className="sms-public__main sms-public__prose">
    <div className="sms-public__kicker">Privacy · version {SMS_DISCLOSURE_VERSION}</div><h1>Privacy Policy</h1>
    <ReviewBanner />
    <p className="sms-public__lede">This draft describes information used in Trucking Pros Financial’s customer portals and optional SMS program. It is intended for invited carrier and broker representatives.</p>
    <h2>Who we are</h2><p>Trucking Pros Financial is based in Salt Lake City, Utah. For privacy questions or requests, contact <a href={`mailto:${support}`}>{support}</a>.</p>
    <h2>Information we handle</h2>
    <ul><li><strong>Account details:</strong> names, work email addresses, company and account identifiers, and information used to verify portal access.</li><li><strong>SMS preferences:</strong> mobile phone number, your opt-in choice, the disclosure version shown, consent and withdrawal timestamps, and the source of the preference record.</li><li><strong>Financial and paperwork information:</strong> invoices, funding-related records, business details, documents, and communications provided through the service, used to provide and support the requested services.</li><li><strong>Technical information:</strong> session cookies, device identifiers used by the portal or app, and error logs used to operate, protect, and troubleshoot the service.</li></ul>
    <h2>How information is used</h2><p>Information is used to provide secure account access, handle factoring paperwork and account support, communicate about service activity where permitted, maintain portal operations, and address security or legal obligations. SMS is optional and is not a condition of service. See <a href="/sms-terms">SMS Terms</a> and <a href="/sms-consent">SMS consent information</a>.</p>
    <h2>Service providers</h2><p>Some providers support specific parts of the existing service. Depending on the feature used, relevant information may be handled by:</p>
    <ul><li><strong>Twilio:</strong> SMS message delivery and related delivery information.</li><li><strong>Replit and Railway:</strong> application hosting; Railway also hosts PostgreSQL data storage.</li><li><strong>AWS:</strong> document storage and delivery.</li><li><strong>Resend:</strong> email delivery.</li><li><strong>Google Firebase:</strong> push notification delivery.</li><li><strong>Anthropic:</strong> authorized AI-assisted service features.</li><li><strong>Sentry:</strong> redacted diagnostics for application errors.</li></ul>
    <p>Provider involvement depends on how a feature is used. These providers are engaged to support the service, not to independently market to customers. The SMS opt-in mobile number and consent data are not sold or shared with third-party affiliates for their marketing or promotional purposes; providers may receive information needed to deliver SMS.</p>
    <h2>Cookies, security, and retention</h2><p>Session cookies support authenticated access. Device identifiers and error logs may be used to maintain and troubleshoot portal or app functions. We use safeguards appropriate to the information and service, but no method of transmission or storage can be described as absolutely secure. Information is retained as needed to operate the service and address applicable business, legal, and recordkeeping needs; retention periods depend on the information and applicable requirements.</p>
    <h2>Your choices and requests</h2><p>You may request access, correction, or deletion of personal information by contacting <a href={`mailto:${support}`}>{support}</a>. We may need to retain some information for legal, security, or business recordkeeping purposes. SMS consent can be withdrawn through your authenticated portal or by replying STOP to an SMS.</p>
    <h2>Children and changes</h2><p>The portals and SMS program are intended for business representatives and are not intended for children. We may update this policy when our practices or service change. We will provide notice of material changes through an appropriate service communication.</p>
    <p className="sms-public__effective">Draft version {SMS_DISCLOSURE_VERSION} · Prepared December 5, 2026 · Trucking Pros Financial · Salt Lake City, Utah</p>
  </main>;
}

function SmsTermsPage() {
  return <main className="sms-public__main sms-public__prose">
    <div className="sms-public__kicker">Optional messaging · version {SMS_DISCLOSURE_VERSION}</div><h1>SMS Terms</h1>
    <ReviewBanner />
    <p className="sms-public__lede">These terms describe the optional account-related text messaging program offered by Trucking Pros Financial to invited carrier and broker representatives.</p>
    <h2>Program and consent</h2><p>Messages are for operational account purposes, including funding updates, invoice status notifications, documentation requests, and customer support communications. The current disclosure is:</p><blockquote>{SMS_DISCLOSURE}</blockquote><p>Consent is optional, is not required to receive services, and may be withdrawn at any time. You may opt in through the checkbox presented during invitation-only account activation or manage preferences after signing in. Changing or declining SMS consent does not prevent registration through a valid invitation or access to services.</p>
    <h2>Frequency and charges</h2><p>Message frequency varies. Message and data rates may apply based on your wireless plan and carrier.</p>
    <h2>Stop, help, and preferences</h2><p>Reply <strong>STOP</strong> to any program message to unsubscribe. You may also withdraw consent in your authenticated account preferences. Reply <strong>HELP</strong> for assistance or contact <a href={`mailto:${support}`}>{support}</a>. We do not send a text as a result of saving account preferences.</p>
    <h2>Delivery and service limits</h2><p>Wireless carriers are not liable for delayed or undelivered messages. Message delivery depends on carrier networks and other conditions outside our control. SMS is for account communications only: no funding is guaranteed and no financial authorization, funding approval, or payment instruction is made through SMS. Do not send Social Security numbers, bank account credentials, or other financial secrets by text.</p>
    <h2>Use of mobile information</h2><p>SMS opt-in mobile information and consent data are not sold or shared with third-party affiliates for marketing or promotional purposes. Service providers may receive information only as needed to deliver the messaging service. For additional information, review the <a href="/privacy">Privacy Policy</a>.</p>
    <h2>Contact and updates</h2><p>For help, contact Trucking Pros Financial at <a href={`mailto:${support}`}>{support}</a>. Program terms may be updated when the program changes; material updates will be communicated through an appropriate service notice. Continued use is not required: you may withdraw consent at any time.</p>
    <p className="sms-public__effective">Draft version {SMS_DISCLOSURE_VERSION} · Prepared December 5, 2026 · Trucking Pros Financial · Salt Lake City, Utah</p>
  </main>;
}

export default function Entry() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const page = path === "/privacy" ? <PrivacyPage /> : path === "/sms-terms" ? <SmsTermsPage /> : <SmsConsentPage />;
  return <div className="sms-public"><div className="sms-public__shell"><LegalHeader />{path !== "/sms-consent" && <a href="/sms-consent" className="sms-public__back"><ArrowLeft size={14} /> SMS consent overview</a>}{page}<PublicFooter /></div></div>;
}
