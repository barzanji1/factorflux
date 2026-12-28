import { useEffect, type ReactNode } from "react";
import { Building2, FileUp, KeyRound, Mail, Truck, Wrench } from "lucide-react";
import { FactorFluxLogo } from "@/components/brand/factorflux-logo";
import { SUPPORT_DESCRIPTION, SUPPORT_EMAIL, SUPPORT_TITLE, SUPPORT_URL } from "../../../shared/support-page";
import "../access/AccountEntry.css";
import "./Support.css";

const mailto = (subject: string) => `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;

type Topic = { id: string; title: string; Icon: typeof Truck; summary: string; questions: [string, ReactNode][] };

// Answers describe current portal behavior; update them when that behavior changes.
export const TOPICS: Topic[] = [
  {
    id: "account-access", title: "Account access", Icon: KeyRound,
    summary: "Invitations, sign-in and password recovery.",
    questions: [
      ["How do I get an account?", <>Accounts are by invitation only. If you do not have one, apply as a <a href="/apply/carrier">carrier</a> or a <a href="/apply/broker">broker</a>. Every application is reviewed, and applying does not create an account. You can <a href="/apply/status">check your application status</a> with the reference you receive.</>],
      ["I forgot my password. What do I do?", <>Use <a href="/forgot-password">password recovery</a> with your work email. Reset links work once and expire after 30 minutes.</>],
      ["My invitation link does not work.", <>Invitation links work once and expire after 48 hours. Account activation can also be paused for maintenance, and the activation page says so when it is. Contact support if you need help.</>],
      ["What are the password rules?", <>A new password needs at least 12 characters and can be at most 72 bytes. Support will never ask you for your password or a recovery link.</>],
    ],
  },
  {
    id: "load-submissions", title: "Carrier load submissions", Icon: Truck,
    summary: "Submitting loads and following their progress.",
    questions: [
      ["What do I need to submit a load?", <>For over-the-road loads, attach the rate confirmation and the bill of lading. For dump loads, attach your truck tickets or supporting documents. If there is a lumper charge, attach the lumper receipt too.</>],
      ["Why can't I submit a load?", <>Your company needs a load type on its profile before you can submit. An alert on the form can also block a submission. Contact support in either case.</>],
      ["I can't find my broker.", <>Check the spelling or search for part of the name. Only brokers available for your load type are listed. If yours is still missing, contact support.</>],
      ["How do I know what happened to my load?", <>A submitted load starts as pending review. Follow it in your load history after you <a href="/login?portal=1">sign in</a>.</>],
    ],
  },
  {
    id: "broker-accounts", title: "Broker accounts", Icon: Building2,
    summary: "Broker sign-in, invoices and messages.",
    questions: [
      ["Where do brokers sign in?", <>Use the <a href="/login?portal=1">carrier and broker sign-in</a> with your work email.</>],
      ["What can I do with an invoice?", <>Open it to review the shipment and invoice information, view its shared documents, upload paperwork and send messages about that invoice.</>],
      ["A colleague needs access.", <>Each person needs their own invitation. Ask your company administrator, or contact support. Do not share a sign-in.</>],
    ],
  },
  {
    id: "document-uploads", title: "Document uploads", Icon: FileUp,
    summary: "File types, size limits and photos.",
    questions: [
      ["Which files can carriers upload with a load?", <>PDF, JPEG, PNG, TIFF or HEIC. Up to six files, 20 MB each and 40 MB combined.</>],
      ["Which files can brokers upload to an invoice?", <>PDF, JPEG or PNG, up to 15 MB per file.</>],
      ["Can I use my phone camera?", <>In the carrier load form, use Take a Photo. Photos are attached as PDF. Check that all four corners and the text are readable.</>],
      ["My upload failed.", <>Check the file type and size, then your connection, and try again. Before resubmitting a load, check your load history so you do not send it twice.</>],
    ],
  },
  {
    id: "technical-issues", title: "Technical issues", Icon: Wrench,
    summary: "Pages that will not load and other problems.",
    questions: [
      ["A page will not load or looks wrong.", <>Refresh the page. If that does not help, sign out, close the browser or app, open it again and check that it is up to date.</>],
      ["I was signed out.", <>Sign in again. If it keeps happening, check that your browser allows cookies for this site.</>],
      ["What should I include when I report a problem?", <>Your company name, what you were doing, the time it happened, your device and browser, and the exact error message. A screenshot helps, but cover any bank or tax details first.</>],
    ],
  },
];

function useSupportHead() {
  useEffect(() => {
    document.title = SUPPORT_TITLE;
    const ensure = (selector: string, create: () => HTMLElement) =>
      document.head.querySelector(selector) ?? document.head.appendChild(create());
    ensure('meta[name="description"]', () => Object.assign(document.createElement("meta"), { name: "description" }))
      .setAttribute("content", SUPPORT_DESCRIPTION);
    ensure('link[rel="canonical"]', () => Object.assign(document.createElement("link"), { rel: "canonical" }))
      .setAttribute("href", SUPPORT_URL);
    // The page is rendered after load, so the browser cannot jump to #topic itself.
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
}

export default function SupportEntry() {
  useSupportHead();
  return <div className="ff-entry ff-support">
    <a className="ff-support__skip" href="#support-main">Skip to content</a>
    <header className="ff-support__header">
      <div className="ff-support__brand">
        <FactorFluxLogo showWordmark={false} linkToDashboard={false} />
        <div><p className="ff-entry__wordmark">FactorFlux</p><p className="ff-entry__descriptor">by Trucking Pros Financial</p></div>
      </div>
      <nav className="ff-support__nav" aria-label="Support">
        <a href="#topics">Topics</a><a href="#faq">FAQs</a><a href="#contact">Contact</a>
        <a className="ff-support__signin" href="/login?portal=1">Sign in</a>
      </nav>
    </header>
    <main id="support-main" className="ff-support__main" tabIndex={-1}>
      <section className="ff-entry__panel ff-support__hero">
        <h1>Support Center</h1>
        <p>Help for carriers and brokers using FactorFlux by Trucking Pros Financial.</p>
        <a className="ff-support__button" href="#contact"><Mail size={16} aria-hidden="true" /> Contact support</a>
      </section>
      <section id="topics" aria-labelledby="topics-heading">
        <h2 id="topics-heading">How can we help?</h2>
        <ul className="ff-support__topics">
          {TOPICS.map(({ id, title, Icon, summary }) => <li key={id}>
            <a className="ff-support__card" href={`#${id}`}>
              <Icon size={20} aria-hidden="true" /><strong>{title}</strong><span>{summary}</span>
            </a>
          </li>)}
        </ul>
      </section>
      <section id="faq" aria-labelledby="faq-heading">
        <h2 id="faq-heading">Frequently asked questions</h2>
        {TOPICS.map(({ id, title, questions }) => <section key={id} id={id} className="ff-entry__panel ff-support__group" aria-labelledby={`${id}-heading`}>
          <h3 id={`${id}-heading`}>{title}</h3>
          {questions.map(([question, answer]) => <details key={question}>
            <summary>{question}</summary><p>{answer}</p>
          </details>)}
          <a className="ff-support__topic-mail" href={mailto(`Support: ${title}`)}>Email support about {title.toLowerCase()}</a>
        </section>)}
      </section>
      <section id="contact" className="ff-entry__panel ff-support__contact" aria-labelledby="contact-heading">
        <h2 id="contact-heading">Contact support</h2>
        <p>Email us with your company name and a short description of the problem.</p>
        <a className="ff-support__button" href={mailto("FactorFlux support request")}><Mail size={16} aria-hidden="true" /> <span>{SUPPORT_EMAIL.split("@")[0]}@<wbr />{SUPPORT_EMAIL.split("@")[1]}</span></a>
        <p className="ff-support__warning">Do not email passwords, sign-in links, Social Security numbers, tax IDs or bank account details.</p>
      </section>
    </main>
    <footer className="ff-support__footer">
      <nav aria-label="Legal and account">
        <a href="/privacy">Privacy Policy</a><a href="/sms-terms">SMS Terms</a><a href="/sms-consent">SMS consent</a><a href="/welcome">Carrier and broker welcome</a>
      </nav>
      <p>Trucking Pros Financial · Salt Lake City, Utah</p>
    </footer>
  </div>;
}
