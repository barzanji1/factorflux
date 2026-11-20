import { useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowRight } from "lucide-react";
import { login, request, type Session } from "./api";
import { Field } from "./shared";

function AuthLayout({ children }: { children: React.ReactNode }) {
  return <div className="cp-auth-wrap"><section className="cp-card cp-auth-card"><Link className="cp-auth-logo" href="/portal"><img src="/images/tpf-logo.png" alt="Trucking Pros Financial"/><span>Trucking Pros Financial</span></Link>{children}</section></div>;
}
export function SignInPage({ onSignIn }: { onSignIn: (session: Session) => void }) {
  const [, navigate] = useLocation();
  const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [error,setError]=useState(""); const [busy,setBusy]=useState(false);
  async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");try{const result=await login(email,password);onSignIn({token:result.token,client:result.client});navigate("/portal");}catch(err){setError(err instanceof Error?err.message:"Unable to sign in.");}finally{setBusy(false);}}
  return <AuthLayout><div className="cp-eyebrow">Carrier access</div><h1>Welcome back</h1><p className="cp-subtitle">Sign in to view your paperwork and funding progress.</p>
    <form className="cp-form" onSubmit={submit}><Field label="Email address"><input autoComplete="email" type="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@carrier.com" /></Field><Field label="Password"><input autoComplete="current-password" type="password" required value={password} onChange={e=>setPassword(e.target.value)} /></Field>
      {error&&<div className="cp-error" role="alert">{error}</div>}<button className="cp-btn full" disabled={busy}>{busy?"Signing in…":"Sign in securely"} <ArrowRight size={15}/></button>
    </form><div className="cp-auth-links"><Link href="/register">Create carrier account</Link><Link href="/register?resend=1">Resend verification</Link></div><hr className="cp-divider"/><div className="cp-auth-links"><a className="cp-link" href="/login">Staff sign in <ArrowRight size={14}/></a><a className="cp-link" href="/portal/login?legacy=1">Use existing carrier portal</a></div>
  </AuthLayout>;
}
export function RegisterPage() {
  const query = typeof window!=="undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const token=query.get("token"); const resendOnly=query.get("resend")==="1";
  const [form,setForm]=useState({companyName:"",contactName:"",email:"",phone:"",mcNumber:"",password:""});
  const [error,setError]=useState("");const [message,setMessage]=useState("");const [busy,setBusy]=useState(false);const [verified,setVerified]=useState(false);
  async function verify(){setBusy(true);setError("");try{const result=await request<{message?:string}>("/api/client/verify-email",{method:"POST",body:JSON.stringify({token})});setMessage(result.message||"Your email is verified. If approval is still pending, we’ll email you when your carrier access is ready.");setVerified(true);}catch(e){setError(e instanceof Error?e.message:"Verification could not be completed.");}finally{setBusy(false);}}
  async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");setMessage("");try{const result=await request<{status:string;message:string;verificationEmailSent:boolean;deliveryNotice?:string}>("/api/client/register",{method:"POST",body:JSON.stringify(form)});setMessage(`${result.message}${result.deliveryNotice?` ${result.deliveryNotice}`:""}${result.verificationEmailSent?" Check your inbox for a verification link.":""}`);}catch(e){setError(e instanceof Error?e.message:"Registration could not be completed.");}finally{setBusy(false);}}
  async function resend(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");setMessage("");try{const result=await request<{message?:string}>("/api/client/request-verification",{method:"POST",body:JSON.stringify({email:form.email,password:form.password})});setMessage(result.message||"If those details match a carrier account, a fresh verification email has been sent.");}catch(e){setError(e instanceof Error?e.message:"The verification request could not be completed.");}finally{setBusy(false);}}
  return <AuthLayout><div className="cp-eyebrow">Carrier onboarding</div><h1>{token?"Verify your email":resendOnly?"Resend verification":"Create a carrier account"}</h1>
    {token ? <><p className="cp-subtitle">Confirm your email address to continue. Account access may still require carrier approval.</p>{error&&<div className="cp-error">{error}</div>}{message&&<div className="cp-success">{message}</div>}{!verified&&<button className="cp-btn full" onClick={()=>void verify()} disabled={busy}>{busy?"Confirming…":"Confirm email address"}</button>}<div className="cp-auth-links"><Link href="/portal/sign-in">Back to sign in</Link></div></> :
      <><p className="cp-subtitle">{resendOnly?"Enter the account email and password to request a fresh verification message.":"Registration is reviewed against existing carrier records. Email verification does not bypass approval."}</p>
      <form className="cp-form" onSubmit={resendOnly?resend:submit}>
        {!resendOnly&&<><Field label="Carrier company"><input required value={form.companyName} onChange={e=>setForm({...form,companyName:e.target.value})}/></Field><Field label="Contact name"><input required value={form.contactName} onChange={e=>setForm({...form,contactName:e.target.value})}/></Field></>}
        <Field label="Email address"><input required type="email" autoComplete="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></Field>
        {!resendOnly&&<><Field label="Phone"><input required type="tel" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/></Field><Field label="MC number"><input required value={form.mcNumber} onChange={e=>setForm({...form,mcNumber:e.target.value})}/></Field></>}
        <Field label="Password"><input required type="password" minLength={12} autoComplete="new-password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/><span className="cp-help">Use at least 12 characters. Keep it private.</span></Field>
        {error&&<div className="cp-error" role="alert">{error}</div>}{message&&<div className="cp-success">{message}</div>}
        <button className="cp-btn full" disabled={busy}>{busy?"Please wait…":resendOnly?"Request verification email":"Request carrier access"} <ArrowRight size={15}/></button>
      </form><div className="cp-auth-links"><Link href="/portal/sign-in">Already registered? Sign in</Link><a href="/login">Staff sign in</a></div></>}
  </AuthLayout>;
}
