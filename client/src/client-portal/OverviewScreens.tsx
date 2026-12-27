import { portalReady } from "../lib/portal-performance";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, CheckCircle2, CircleDollarSign, ClipboardCheck, Clock3, FileText, Gauge, MessageCircle, Plus, ShieldCheck, ArrowDownToLine, Truck } from "lucide-react";
import { formatBillingMethod, formatDocumentType, formatLoadType, formatPaymentMethod } from "@/lib/portal-labels";
import { fmtDate, fmtMoney, portalPath, request, type DocumentItem } from "./api";
import { useAddNote, useDashboard, useDocuments, useNotes, useSubmission, useSubmissions } from "./hooks";
import { EmptyState, ErrorBox, Field, LoadingRows, NoteBubble, ProfileField, Progress, Status, SubmissionRow, Topline } from "./shared";

export function DashboardPage({ companyName }: { companyName: string }) {
  const dash = useDashboard(); const list = useSubmissions(1);
  useEffect(()=>{if(dash.isSuccess && list.isSuccess) portalReady();},[dash.isSuccess,list.isSuccess]);
  if (dash.isLoading) return <><Topline eyebrow="Carrier workspace" title="Your operations, at a glance" /><LoadingRows count={2} /></>;
  if (dash.isError) return <><Topline eyebrow="Carrier workspace" title="Your operations, at a glance" /><ErrorBox error={dash.error} retry={() => void dash.refetch()} /></>;
  const d = dash.data!;
  return <>
    <Topline eyebrow="Overview" title={`Welcome, ${companyName}`} subtitle="A clear view of paperwork received and funding verified." refresh={()=>{void dash.refetch();void list.refetch();}} />
    <div className="cp-entity-banner"><span className="cp-entity-icon"><Truck size={17}/></span><span className="cp-entity-badge">Carrier</span><strong>Load dashboard</strong><span className="cp-entity-context">Funding &amp; load operations</span></div>
    <section className="cp-hero">
      <div className="cp-hero-panel"><div className="cp-eyebrow">Move your next load forward</div><h2>Paperwork in. Progress in view.</h2><p>Send a complete load packet and track every verified milestone from your phone.</p><Link href="/portal/submit" className="cp-btn"><Plus size={16} /> Submit a Load</Link></div>
      <div className="cp-card cp-mini-panel"><div className="mini-mark"><ShieldCheck size={22} /></div><strong>Funding you can trust</strong><p>Only confirmed funding appears here. This portal never initiates a payment.</p></div>
    </section>
    <div className="cp-stat-grid">
      <div className="cp-card cp-stat"><div className="cp-stat-label"><Clock3 size={16} /> Pending submissions</div><div className="cp-stat-value">{d.activeSubmissionCount}</div><div className="cp-stat-foot">{d.pendingReviewCount} awaiting review</div></div>
      <div className="cp-card cp-stat"><div className="cp-stat-label"><ClipboardCheck size={16} /> Funded submissions</div><div className="cp-stat-value">{d.fundedCount}</div><div className="cp-stat-foot">Verified payouts</div></div>
      <div className="cp-card cp-stat"><div className="cp-stat-label"><CircleDollarSign size={16} /> Total funded</div><div className="cp-stat-value">{fmtMoney(d.totalFundedAmount)}</div><div className="cp-stat-foot">All-time net funding</div></div>
    </div>
    <div className="cp-section-title"><h2>Recent submissions</h2><Link href="/portal/tracker" className="cp-link">View tracker <ArrowRight size={14} /></Link></div>
    {list.isLoading ? <LoadingRows count={2} /> : list.isError ? <ErrorBox error={list.error} retry={() => void list.refetch()} /> : list.data?.items.length ? <div className="cp-list">{list.data.items.slice(0,3).map(x=><SubmissionRow item={x} key={x.id} />)}</div> :
      <EmptyState title="Your first packet starts here" text="Submit a load and its supporting documents. We’ll show each step as it’s received and reviewed." action={<Link href="/portal/submit" className="cp-btn">Start a submission <ArrowRight size={15} /></Link>} />}
    <p className="cp-help" style={{marginTop:20}}>Funding totals reflect verified net payouts. Submission does not guarantee funding.</p>
  </>;
}

export function TrackerPage() {
  const [page,setPage]=useState(1);const [search,setSearch]=useState("");const [term,setTerm]=useState("");const query=useSubmissions(page,term);
  useEffect(()=>{const timer=setTimeout(()=>{setTerm(search.trim());setPage(1);},250);return()=>clearTimeout(timer);},[search]);
  const listRef=useRef<HTMLDivElement>(null);const startY=useRef(0);
  const refresh=()=>void query.refetch();
  const pullStart=(e:React.TouchEvent)=>{startY.current=window.scrollY===0&&listRef.current?.scrollTop===0?e.touches[0].clientY:0;};
  const pullEnd=(e:React.TouchEvent)=>{if(startY.current&&e.changedTouches[0].clientY-startY.current>75)refresh();startY.current=0;};
  return <><Topline eyebrow="Funding tracker" title="Load history" subtitle="Follow the paperwork, then the verified funding milestone." refresh={refresh}/>
    <input className="cp-search" type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by load number…" aria-label="Search by load number" maxLength={100} style={{marginBottom:12,width:"100%"}}/>
    <div ref={listRef} onTouchStart={pullStart} onTouchEnd={pullEnd}>
      {query.isLoading?<LoadingRows/>:query.isError?<ErrorBox error={query.error} retry={refresh}/>:query.data?.items.length?<div className="cp-list">{query.data.items.map(item=><SubmissionRow item={item} key={item.id}/>)}</div>:term?<EmptyState title="No matching loads" text="Check the load number and try again." icon={Gauge}/>:<EmptyState title="Nothing in the tracker yet" text="Once you submit a load, its receipt and review progress will appear here." icon={Gauge} action={<Link href="/portal/submit" className="cp-btn">Submit a Load</Link>}/>}
    </div>
    {query.data&&query.data.total>query.data.pageSize&&<div className="cp-pagination"><span>Page {page} · {query.data.total} submissions</span><div className="cp-inline"><button className="cp-btn outline" disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</button><button className="cp-btn outline" disabled={page*query.data.pageSize>=query.data.total} onClick={()=>setPage(page+1)}>Next</button></div></div>}
    <p className="cp-help" style={{marginTop:18}}>A “Funded” status reflects verified payout records. The tracker does not send or change payments.</p>
  </>;
}

export function DetailPage({ id }: { id:number }) {
  const [docPage,setDocPage]=useState(1);const [notePage,setNotePage]=useState(1);
  const detail=useSubmission(id);const docs=useDocuments(id,docPage);const notes=useNotes(id,notePage);const addNote=useAddNote(id);
  const [message,setMessage]=useState("");const [fileError,setFileError]=useState("");
  async function download(doc:DocumentItem){try{const result=await request<{url:string}>(portalPath(`/submissions/${id}/documents/${doc.id}/download`));window.open(result.url,"_blank","noopener,noreferrer");}catch(e){setFileError(e instanceof Error?e.message:"Download could not be opened.");}}
  async function sendNote(e:React.FormEvent){e.preventDefault();if(!message.trim())return;try{await addNote.mutateAsync(message.trim());setMessage("");}catch{/* mutation is shown below */}}
  const item=detail.data;
  if(detail.isLoading)return <><Topline title="Submission details"/><LoadingRows count={2}/></>;
  if(detail.isError||!item)return <><Topline title="Submission details"/><ErrorBox error={detail.error||"Submission not found"} retry={()=>void detail.refetch()}/><Link className="cp-link" href="/portal/tracker">Back to tracker</Link></>;
  const stage=item.progress?.fundingStatus||item.fundingStatus;
  const steps=[["Received",item.progress?.step1ReceivedAt||item.step1ReceivedAt],["Under review",item.progress?.step2ReviewedAt||item.step2ReviewedAt],["Funded",item.progress?.step3FundedAt||item.step3FundedAt]];
  return <>
    <div className="cp-inline" style={{marginBottom:18}}><Link className="cp-link" href="/portal/tracker">← Tracker</Link><span className="cp-help">/ Load {item.loadNumber}</span></div>
    <Topline eyebrow="Load details" title={`Load ${item.loadNumber || "number not recorded"}`} subtitle={item.brokerName} />
    <div className="cp-detail-grid">
      <section className="cp-card cp-panel">
        <div className="cp-section-title" style={{marginTop:0}}><h2>Funding progress</h2><Status status={item.status==="rejected"?"rejected":stage}/></div>
        <Progress item={item}/>
        {item.status==="rejected"&&<div className="cp-alert">This submission was not accepted. Contact the TPF team if you need help with this packet.</div>}
        <div className="cp-timeline">{steps.map(([title,date],i)=><div className="cp-time-item" key={title}><div className="cp-time-rail"><span className={`cp-time-dot ${(stage==="funded"||i===0||stage==="under_review"&&i===1)?"done":""}`}/>{i<2&&<span className="cp-time-line"/>}</div><div className="cp-time-copy"><strong>{title}</strong><small>{date?fmtDate(date as string):i===2?"Funding will appear after verification.":"In progress"}</small></div></div>)}</div>
        {stage==="funded"&&item.progress?.fundingVerified&&<div className="cp-success"><CheckCircle2 size={15}/> Verified net funding: {fmtMoney(item.progress.fundedAmount)}</div>}
        <hr className="cp-divider"/><h3 style={{fontSize:14}}>Submission details</h3>
        <div className="cp-profile-fields">
          <ProfileField label="Load amount" value={fmtMoney(item.amount)}/><ProfileField label="Load date" value={item.invoiceDate||"—"}/><ProfileField label="Load number" value={item.loadNumber}/><ProfileField label="Load type" value={formatLoadType(item.loadType)}/><ProfileField label="Branch" value={item.branchName||"—"}/><ProfileField label="Driver" value={item.driverName||"—"}/>{item.billingMethod&&item.loadType==="dump_truck_ticket"&&<><ProfileField label="Billing method" value={formatBillingMethod(item.billingMethod)}/>{item.billingMethod==="hourly"?<><ProfileField label="Hours" value={item.hoursWorked||"—"}/><ProfileField label="Hourly rate" value={fmtMoney(item.hourlyRate)}/></>:item.billingMethod!=="flat_rate"&&<><ProfileField label={item.billingMethod==="per_ton"?"Tons":item.billingMethod==="per_mile"?"Miles":"Loads"} value={item.quantity||"—"}/><ProfileField label="Rate" value={fmtMoney(item.unitRate)}/></>}<ProfileField label="Fuel surcharge" value={fmtMoney(item.fuelSurchargeAmount||0)}/></>}<ProfileField label="Payment method" value={formatPaymentMethod(item.paymentType)}/><ProfileField label="Received" value={fmtDate(item.submittedAt)}/><ProfileField label="Lumper" value={item.lumper?"Yes":"No"}/>
        </div>
        {item.instructionsDetails&&<><hr className="cp-divider"/><h3 style={{fontSize:14}}>{item.instructionsSubject||"Payment instructions"}</h3><p className="cp-help">{item.instructionsDetails}</p></>}
      </section>
      <div>
        <section className="cp-card cp-panel"><div className="cp-section-title" style={{marginTop:0}}><h2>Documents</h2><span className="cp-help">{docs.data?.total??"…"}</span></div>
          {docs.isLoading?<LoadingRows/>:docs.isError?<ErrorBox error={docs.error} retry={()=>void docs.refetch()}/>:docs.data?.items.length?<><div className="cp-list">{docs.data.items.map(doc=><div className="cp-filebox" key={doc.id}><div className="cp-file-icon"><FileText size={18}/></div><div className="cp-file-copy"><strong>{formatDocumentType(doc.documentType)}</strong><small>{doc.originalName} · {fmtDate(doc.uploadedAt)}</small></div><button className="cp-icon-btn" aria-label={`Download ${doc.originalName}`} onClick={()=>void download(doc)}><ArrowDownToLine size={16}/></button></div>)}</div>{docs.data.total>docs.data.pageSize&&<div className="cp-pagination"><span>Page {docPage}</span><div className="cp-inline"><button className="cp-btn outline" disabled={docPage===1} onClick={()=>setDocPage(docPage-1)}>Previous</button><button className="cp-btn outline" disabled={docPage*docs.data.pageSize>=docs.data.total} onClick={()=>setDocPage(docPage+1)}>Next</button></div></div>}</>:<p className="cp-help">No documents on file.</p>}
          {fileError&&<div className="cp-error">{fileError}</div>}
        </section>
        <section className="cp-card cp-panel" style={{marginTop:14}}><div className="cp-section-title" style={{marginTop:0}}><h2>Messages</h2><MessageCircle size={17}/></div>
          {notes.isLoading?<LoadingRows/>:notes.isError?<ErrorBox error={notes.error} retry={()=>void notes.refetch()}/>:notes.data?.items.length?<><div>{[...notes.data.items].reverse().map(note=><NoteBubble note={note} key={note.id}/>)}</div>{notes.data.total>notes.data.pageSize&&<div className="cp-pagination"><span>Page {notePage}</span><div className="cp-inline"><button className="cp-btn outline" disabled={notePage===1} onClick={()=>setNotePage(notePage-1)}>Previous</button><button className="cp-btn outline" disabled={notePage*notes.data.pageSize>=notes.data.total} onClick={()=>setNotePage(notePage+1)}>Next</button></div></div>}</>:<p className="cp-help">No messages yet. Contact the TPF team here about this submission.</p>}
          <form onSubmit={sendNote}><Field label="Send a message"><textarea maxLength={2000} value={message} onChange={e=>setMessage(e.target.value)} placeholder="Write a note for the TPF team…" /></Field>{addNote.isError&&<div className="cp-error">{addNote.error.message}</div>}<button className="cp-btn full" style={{marginTop:10}} disabled={addNote.isPending||!message.trim()}>{addNote.isPending?"Sending…":"Send message"} <ArrowRight size={14}/></button></form>
        </section>
      </div>
    </div>
  </>;
}
