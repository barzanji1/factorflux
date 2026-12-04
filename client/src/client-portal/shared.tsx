import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";
import { Link } from "wouter";
import {
  Bell, Check, FileCheck2, FilePlus2, Gauge, Home, RefreshCw, UserRound
} from "lucide-react";
import { TpfLogo } from "@/components/brand/tpf-logo";
import { StaffName } from "@/components/staff/AgentPresence";
import { fmtDate, type Session, type Submission } from "./api";

export const cx = (...classes: Array<string | false | undefined>) => classes.filter(Boolean).join(" ");

export function ErrorBox({ error, retry }: { error: unknown; retry: () => void }) {
  const message = error instanceof Error ? error.message : "We couldn't load this information.";
  return <div className="cp-error" role="alert"><div className="cp-inline"><span>{message}</span><button className="cp-btn outline" onClick={retry}>Try again</button></div></div>;
}
export function LoadingRows({ count = 3 }: { count?: number }) { return <div className="cp-list" aria-label="Loading">{Array.from({ length: count }, (_, i) => <div className="cp-skeleton" key={i} />)}</div>; }
export function EmptyState({ icon: Icon = FileCheck2, title, text, action }: { icon?: typeof FileCheck2; title: string; text: string; action?: ReactNode }) {
  return <div className="cp-card cp-empty"><div className="empty-icon"><Icon size={23} /></div><h3>{title}</h3><p>{text}</p>{action}</div>;
}
export function Status({ status }: { status: string }) {
  const s = status === "under_review" ? "review" : status;
  const text = status === "under_review" ? "Under review" : status === "received" ? "Received" : status === "funded" ? "Funded" : status.replaceAll("_", " ");
  return <span className={cx("cp-status", s)}><i aria-hidden="true">●</i>{text}</span>;
}
export function Progress({ item }: { item: Submission }) {
  const stage = item.progress?.fundingStatus || item.fundingStatus;
  const step = stage === "funded" ? 3 : stage === "under_review" ? 2 : 1;
  return <ol className="cp-stepper" aria-label="Funding progress">
    {["Received", "Under review", "Funded"].map((label, index) => {
      const n = index + 1;
      return <li key={label} className={`cp-step stage-${n} ${n < step ? "complete" : n === step ? "current" : "future"}`} aria-current={n === step ? "step" : undefined}>
        <span className="cp-step-circle">{n < step ? <Check size={12} aria-label="Completed" /> : n}</span>
        <span>{label}</span>
      </li>;
    })}
  </ol>;
}
export function SubmissionRow({ item }: { item: Submission }) {
  return <Link href={`/portal/submissions/${item.id}`} className="cp-card cp-submission-row">
    <div><div className="cp-submission-title">Invoice {item.invoiceNumber}</div><div className="cp-submission-meta">{item.brokerName} · Load {item.loadNumber}</div></div>
    <div className="cp-row-progress"><Progress item={item} /></div>
    <Status status={item.status==="rejected"?"rejected":item.fundingStatus} />
  </Link>;
}
const nav = [
  { href: "/portal", label: "Home", icon: Home },
  { href: "/portal/submit", label: "Submit", icon: FilePlus2 },
  { href: "/portal/tracker", label: "Tracker", icon: Gauge },
  { href: "/portal/notifications", label: "Notifications", icon: Bell },
  { href: "/portal/profile", label: "Profile", icon: UserRound }
];
export function PortalHeader({ session }: { session: Session }) {
  return <header className="cp-header"><Link href="/portal" aria-label="FactorFlux home"><TpfLogo /></Link><div className="cp-header-note"><i /> Carrier account · {session.client.companyName}</div></header>;
}
export function BottomNav({ path }: { path: string }) {
  return <nav className="cp-bottom-nav" aria-label="Carrier navigation">{nav.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={cx(path === href || (href === "/portal/tracker" && path.startsWith("/portal/submissions")) ? "active" : "")}><Icon size={20} strokeWidth={1.8} /><span>{label}</span></Link>)}</nav>;
}
export function AppFrame({ session, path, children }: { session: Session; path: string; children: ReactNode }) {
  return <div className="cp-shell"><PortalHeader session={session} /><main className="cp-main">{children}</main><BottomNav path={path} /></div>;
}
export function Topline({ eyebrow, title, subtitle, refresh }: { eyebrow?: string; title: string; subtitle?: string; refresh?: () => void }) {
  return <div className="cp-topline"><div>{eyebrow && <div className="cp-eyebrow">{eyebrow}</div>}<h1>{title}</h1>{subtitle && <p className="cp-subtitle">{subtitle}</p>}</div>{refresh && <button className="cp-icon-btn" aria-label="Refresh" onClick={refresh}><RefreshCw size={16}/></button>}</div>;
}
export function Field({ label, children, full=false }: { label:string; children:ReactNode; full?:boolean }) {
  const generatedId = useId();
  const nativeField = isValidElement(children) && typeof children.type === "string" && ["input", "select", "textarea"].includes(children.type);
  const child = children as ReactElement<{ id?: string }>;
  const id = nativeField ? child.props.id || generatedId : undefined;
  return <div className={cx("cp-field",full&&"full-row")}><label htmlFor={id}>{label}</label>{nativeField ? cloneElement(child, { id }) : children}</div>;
}
export function ProfileField({label,value}:{label:string;value:string}){return <div className="cp-profile-field"><label>{label}</label><strong>{value||"—"}</strong></div>}
export function NoteBubble({note}:{note:{id:number;authorName:string;createdAt:string;message:string;senderType:string;staffUserId?:string|null}}){return <div className={cx("cp-note",note.senderType==="client"&&"client")}><small>{note.senderType==="staff"?<StaffName userId={note.staffUserId}>{note.authorName}</StaffName>:note.authorName} · {fmtDate(note.createdAt)}</small><p>{note.message}</p></div>}
