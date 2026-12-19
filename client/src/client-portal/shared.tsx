import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Link } from "wouter";
import {
  Files, Bell, Check, ChevronDown, FileCheck2, FilePlus2, Gauge, Home, LogOut, RefreshCw, Truck, UserRound
} from "lucide-react";
import { TpfLogo } from "@/components/brand/tpf-logo";
import { StaffName } from "@/components/staff/AgentPresence";
import { fmtDate, logout, type Session, type Submission } from "./api";

export const cx = (...classes: Array<string | false | undefined>) => classes.filter(Boolean).join(" ");

export function ErrorBox({ error, retry }: { error: unknown; retry: () => void }) {
  const message = error instanceof Error ? error.message : "We couldn't load this information.";
  return <div className="cp-error" role="alert"><div className="cp-inline"><span>{message}</span><button className="cp-btn outline" onClick={retry}>Try again</button></div></div>;
}
export function LoadingRows(_props: { count?: number }) {
  return <p className="cp-help" role="status" data-content-pending>Loading…</p>;
}
export function EmptyState({ icon: Icon = FileCheck2, title, text, action }: { icon?: typeof FileCheck2; title: string; text: string; action?: ReactNode }) {
  return <div className="cp-card cp-empty"><div className="empty-icon"><Icon size={23} /></div><h3>{title}</h3><p>{text}</p>{action}</div>;
}
export function Status({ status }: { status: string }) {
  const s = status === "under_review" ? "review" : status;
  const text = status === "under_review" ? "Under Review" : status === "received" ? "Received" : status === "funded" ? "Funded" : status === "rejected" ? "Rejected" : status.replaceAll("_", " ").replace(/\b\w/g, c => c.toUpperCase());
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
  { href: "/portal/reports", label: "Reports", icon: Files },
  { href: "/portal/notifications", label: "Notifications", icon: Bell },
  { href: "/portal/profile", label: "Profile", icon: UserRound }
];
function isActiveNav(path: string, href: string) {
  if (href === "/portal") return path === "/portal" || path === "/portal/";
  if (href === "/portal/tracker") return path === "/portal/tracker" || path === "/portal/submissions" || path.startsWith("/portal/submissions/");
  return path === href;
}
export function PortalHeader({ session, path, onLogout }: { session: Session; path: string; onLogout: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError("");
    try {
      await logout();
      onLogout();
    } catch (err) {
      setSignOutError(err instanceof Error ? err.message : "Could not safely sign out. Please try again.");
      setSigningOut(false);
    }
  }

  const initial = (session.client.companyName || "C").trim().slice(0, 1).toUpperCase();
  return <>
    <header className="cp-header">
      <Link href="/portal" className="cp-header-brand" aria-label="Trucking Pros Financial Carrier Portal home">
        <TpfLogo showWordmark={false} />
        <div className="cp-header-brand-copy">
          <strong>Trucking Pros Financial</strong>
          <span className="cp-brand-role"><Truck size={11} aria-hidden="true" /> Carrier Workspace</span>
        </div>
      </Link>
      <nav className="cp-top-nav" aria-label="Carrier navigation">
        {nav.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={cx(isActiveNav(path, href) && "active")} aria-current={isActiveNav(path, href) ? "page" : undefined}>
            <Icon size={15} strokeWidth={1.9} />
            <span>{label}</span>
          </Link>
        ))}
      </nav>
      <div className="cp-account-menu" ref={menuRef}>
        <button
          type="button"
          className="cp-account-trigger"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label="Account menu"
          onClick={() => setMenuOpen(open => !open)}
        >
          <span className="cp-account-avatar" aria-hidden="true">{initial}</span>
          <span className="cp-account-label">{session.client.companyName}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        {menuOpen && (
          <div className="cp-account-dropdown" role="menu" aria-label="Account actions">
            <div className="cp-account-dropdown-head">
              <strong>{session.client.companyName}</strong>
              <span className="cp-account-role"><Truck size={12} aria-hidden="true" /> Carrier account</span>
            </div>
            <Link href="/portal/profile" role="menuitem" className="cp-account-item" onClick={() => setMenuOpen(false)}>
              <UserRound size={15} aria-hidden="true" />
              <span>Profile &amp; Settings</span>
            </Link>
            <button type="button" role="menuitem" className="cp-account-item danger" disabled={signingOut} onClick={() => void handleSignOut()}>
              <LogOut size={15} aria-hidden="true" />
              <span>{signingOut ? "Signing out…" : "Sign Out"}</span>
            </button>
          </div>
        )}
      </div>
    </header>
    {signOutError && <div className="cp-signout-banner"><div className="cp-error" role="alert"><div className="cp-inline"><span>{signOutError}</span><button type="button" className="cp-btn outline" onClick={() => void handleSignOut()} disabled={signingOut}>Retry sign out</button></div></div></div>}
  </>;
}
export function BottomNav({ path }: { path: string }) {
  return <nav className="cp-bottom-nav" aria-label="Carrier mobile navigation">{nav.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={cx(isActiveNav(path, href) && "active")} aria-current={isActiveNav(path, href) ? "page" : undefined}><Icon size={20} strokeWidth={1.8} /><span>{label}</span></Link>)}</nav>;
}
export function AppFrame({ session, path, onLogout, children }: { session: Session; path: string; onLogout: () => void; children: ReactNode }) {
  return <div className="cp-shell"><PortalHeader session={session} path={path} onLogout={onLogout} /><main className="cp-main">{children}</main><BottomNav path={path} /></div>;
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
