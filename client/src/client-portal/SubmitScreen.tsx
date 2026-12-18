import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, FileText, HardDriveUpload, MapPin, Paperclip, Search, Truck, Upload, X } from "lucide-react";
import { apiUrl } from "@/lib/native-platform";
import { formatLoadType } from "@/lib/portal-labels";
import { ApiError, clearSession, fmtDate, getSession, portalPath, type Alert, type Submission } from "./api";
import { useBrokers, useBranches, useOptions } from "./hooks";
import { ErrorBox, Field, LoadingRows, Topline } from "./shared";

type DocType="rate_confirmation"|"bol"|"lumper_receipt"|"other";
type UploadDoc={file:File;type:DocType};
const inferDocType=(name:string):DocType=>{const s=name.toLowerCase();return s.includes("rate")||s.includes("confirmation")?"rate_confirmation":s.includes("bol")||s.includes("lading")?"bol":s.includes("lumper")?"lumper_receipt":"other";};
const docLabel=(type:DocType)=>type==="rate_confirmation"?"Rate confirmation":type==="bol"?"Bill of lading (BOL)":type==="lumper_receipt"?"Lumper receipt":"Other document";
const blockingAlert=(a:Alert)=>a.blocking===true||a.severity==="block"||a.severity==="blocking";
const needsAck=(a:Alert)=>a.requiresAcknowledgement===true||a.severity==="ack";

export function SubmitPage() {
  const queryClient=useQueryClient();
  const [submitting, setSubmitting] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState("");
  const options=useOptions();const [search,setSearch]=useState("");const [brokerPage,setBrokerPage]=useState(1);const [selectedBroker,setSelectedBroker]=useState<{id:number;name:string}|null>(null);const [branchPage,setBranchPage]=useState(1);const [selectedBranch,setSelectedBranch]=useState<{id:number;name:string}|null>(null);
  const brokerQuery=useBrokers(search,brokerPage,!selectedBroker);const branchQuery=useBranches(selectedBroker?.id||0,branchPage,!!selectedBroker);
  const [brokerItems,setBrokerItems]=useState<{id:number;name:string}[]>([]);const [branchItems,setBranchItems]=useState<{id:number;name:string}[]>([]);
  useEffect(()=>{if(brokerQuery.data)setBrokerItems(old=>brokerPage===1?brokerQuery.data!.items:[...old,...brokerQuery.data!.items.filter(x=>!old.some(y=>y.id===x.id))]);},[brokerQuery.data,brokerPage]);
  useEffect(()=>{if(branchQuery.data)setBranchItems(old=>branchPage===1?branchQuery.data!.items:[...old,...branchQuery.data!.items.filter(x=>!old.some(y=>y.id===x.id))]);},[branchQuery.data,branchPage,selectedBroker?.id]);
  const [values,setValues]=useState({invoiceNumber:"",loadNumber:"",loadType:"",code:"",lumper:"no" as "yes"|"no",driverName:"",bankAccountId:"",amount:"",paymentType:"ACH" as "ACH"|"wire",instructionsSubject:"",instructionsDetails:""});
  const [docs,setDocs]=useState<UploadDoc[]>([]);const [alerts,setAlerts]=useState<Alert[]>([]);const [acks,setAcks]=useState<Record<string,boolean>>({});const [error,setError]=useState("");const [progress,setProgress]=useState(0);const [success,setSuccess]=useState<Submission|null>(null);const [cameraBusy,setCameraBusy]=useState(false);const [cameraType,setCameraType]=useState<DocType>("other");
  const [,navigate]=useLocation();const selectedTotal=docs.reduce((sum,d)=>sum+d.file.size,0);
  const fileBad=docs.some(d=>d.file.size>20*1024*1024)||selectedTotal>40*1024*1024||docs.length>6;
  const blocking=alerts.some(blockingAlert);
  const missingRequired=!docs.some(d=>d.type==="rate_confirmation")||!docs.some(d=>d.type==="bol")||(values.lumper==="yes"&&!docs.some(d=>d.type==="lumper_receipt"));
  function addFiles(files:FileList|null,type?:DocType){if(!files)return;const accepted=Array.from(files).map(file=>({file,type:type||inferDocType(file.name)}));setDocs(old=>[...old,...accepted]);setError("");}
  function removeDoc(index:number){setDocs(old=>old.filter((_,i)=>i!==index));}
  async function camera(){
    setError("");setCameraBusy(true);
    try{const camera=await import("@capacitor/camera");const photo=await camera.Camera.getPhoto({quality:85,allowEditing:false,resultType:camera.CameraResultType.DataUrl,source:camera.CameraSource.Camera});if(photo.dataUrl){const blob=await (await fetch(photo.dataUrl)).blob();const file=new File([blob],`camera-${Date.now()}.${photo.format||"jpg"}`,{type:blob.type||"image/jpeg"});setDocs(old=>[...old,{file,type:cameraType}].slice(0,6));}}
    catch(e){setError(e instanceof Error?e.message:"Camera capture was unavailable.");}finally{setCameraBusy(false);}
  }
  const requiredAlerts=alerts.filter(a=>needsAck(a)&&!blockingAlert(a));
  const canSubmit=!blocking&&!missingRequired&&!fileBad&&requiredAlerts.every(a=>acks[a.code]);
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if (submitting) return;
    setError("");
    if(!selectedBroker||!selectedBranch){setError("Choose a broker and branch to continue.");return;}
    if(missingRequired){setError(values.lumper==="yes"?"Rate confirmation, BOL and lumper receipt are required.":"Rate confirmation and BOL are required.");return;}
    if(fileBad){setError("Choose up to six files, 20 MB each and 40 MB combined.");return;}
    const data=new FormData();
    data.append("invoiceDate",invoiceDate);
    Object.entries({...values,brokerId:String(selectedBroker.id),branchId:String(selectedBranch.id)}).forEach(([key,value])=>data.append(key,String(value)));
    docs.forEach(({file})=>data.append("documents",file,file.name));
    data.append("documentTypes",JSON.stringify(docs.map(doc=>doc.type)));
    data.append("acknowledgements",JSON.stringify(requiredAlerts.filter(a=>acks[a.code]).map(a=>({code:a.code}))));
    const session=await getSession();if(!session){navigate("/portal/sign-in");return;}
    setProgress(0);
    setSubmitting(true);
    try {
      const result=await new Promise<Submission>((resolve,reject)=>{
        const xhr=new XMLHttpRequest();xhr.open("POST",apiUrl(portalPath("/submissions")));xhr.withCredentials=true;if(session.token)xhr.setRequestHeader("Authorization",`Bearer ${session.token}`);
        xhr.upload.onprogress=e=>{if(e.lengthComputable)setProgress(Math.round(e.loaded/e.total*100));};
        xhr.onload=async()=>{let body:any;try{body=JSON.parse(xhr.responseText);}catch{body={};}
          if(xhr.status>=200&&xhr.status<300)resolve(body);
          else {if(xhr.status===401)await clearSession();reject(new ApiError(body.message||`Upload failed (${xhr.status}).`,xhr.status,body.details));}
        };
        xhr.onerror=()=>reject(new ApiError("Upload interrupted. Check your connection and retry."));xhr.onabort=()=>reject(new ApiError("Upload was cancelled."));xhr.send(data);
      });
      setSuccess(result);void queryClient.invalidateQueries({queryKey:["client-portal"]});
    } catch(e) {
      if(e instanceof ApiError&&e.status===409&&Array.isArray(e.details?.alerts)){setAlerts(e.details.alerts);setAcks(old=>Object.fromEntries(Object.entries(old).filter(([code])=>e.details.alerts.some((a:Alert)=>a.code===code))));setError(e.message);}
      else setError(e instanceof Error?e.message:"Submission could not be sent.");
    } finally { setSubmitting(false); }
  }
  if(success)return <><Topline eyebrow="Packet received" title="Submission received" subtitle="Your paperwork is with the TPF team. We’ll show the review milestone here when it is recorded."/><div className="cp-card cp-panel"><div className="cp-success"><CheckCircle2 size={17}/> Invoice {success.invoiceNumber} was received at {fmtDate(success.submittedAt)}.</div><div className="cp-inline" style={{marginTop:17}}><Link href={`/portal/submissions/${success.id}`} className="cp-btn">View tracker <ArrowRight size={15}/></Link><button className="cp-btn outline" onClick={()=>{setSuccess(null);setDocs([]);setAlerts([]);setAcks({});setValues({...values,invoiceNumber:"",loadNumber:"",amount:""});}}>Submit another</button></div><p className="cp-help" style={{marginTop:18}}>This confirms receipt only; it is not a funding or payment confirmation.</p></div></>;
  if(options.isLoading)return <><Topline eyebrow="New intake" title="Submit an invoice" subtitle="Preparing secure carrier options…"/><LoadingRows count={2}/></>;
  if(options.isError)return <><Topline eyebrow="New intake" title="Submit an invoice"/><ErrorBox error={options.error} retry={()=>void options.refetch()}/></>;
  return <><Topline eyebrow="New intake" title="Submit an invoice" subtitle="Complete load details and add the paperwork needed for review."/>
    <form onSubmit={submit} className="cp-card cp-panel">
      <div className="cp-section-title" style={{marginTop:0}}><h2>Load information</h2><span className="cp-help">Fields marked required</span></div>
      <div className="cp-form">
        <Field label="Invoice number"><input required maxLength={100} value={values.invoiceNumber} onChange={e=>setValues({...values,invoiceNumber:e.target.value})}/></Field>
        <Field label="Invoice date"><input required type="date" value={invoiceDate} onChange={e=>setInvoiceDate(e.target.value)}/></Field>
        <Field label="Load / reference number"><input required maxLength={100} value={values.loadNumber} onChange={e=>setValues({...values,loadNumber:e.target.value})}/></Field>
        <Field label="Load type"><select required value={values.loadType} onChange={e=>setValues({...values,loadType:e.target.value})}><option value="">Choose load type</option>{options.data?.loadTypes.map(t=><option key={t} value={t}>{formatLoadType(t)}</option>)}</select></Field>
        <Field label="Invoice amount"><input required type="number" min="0.01" step="0.01" value={values.amount} onChange={e=>setValues({...values,amount:e.target.value})}/></Field>
        <Field label="Broker" full>
          {selectedBroker?<div className="cp-filebox"><div className="cp-file-icon"><Truck size={17}/></div><div className="cp-file-copy"><strong>{selectedBroker.name}</strong><small>Broker selected</small></div><button type="button" className="cp-icon-btn" aria-label="Change broker" onClick={()=>{setSelectedBroker(null);setSelectedBranch(null);setBrokerPage(1);setBranchItems([]);}}><X size={15}/></button></div>:
            <><div className="cp-search-row"><Search size={17} style={{alignSelf:"center",color:"var(--cp-muted)"}}/><input className="cp-search" value={search} onChange={e=>{setSearch(e.target.value);setBrokerPage(1);setBrokerItems([]);}} placeholder="Search active brokers…" aria-label="Search brokers"/></div>
              {brokerQuery.isLoading?<p className="cp-help">Finding brokers…</p>:brokerQuery.isError?<ErrorBox error={brokerQuery.error} retry={()=>void brokerQuery.refetch()}/>:<div className="cp-list" style={{marginTop:8}}>{brokerItems.map(b=><button type="button" key={b.id} className="cp-card cp-submission-row" style={{gridTemplateColumns:"1fr auto",textAlign:"left"}} onClick={()=>{setSelectedBroker(b);setSelectedBranch(null);setBranchPage(1);setBranchItems([]);}}><span className="cp-submission-title">{b.name}</span><ChevronRight size={16}/></button>)}</div>}
              {brokerQuery.data&&brokerItems.length<brokerQuery.data.total&&<button type="button" className="cp-refresh" onClick={()=>setBrokerPage(brokerPage+1)}>Load more brokers <ChevronDown size={14}/></button>}</>}
        </Field>
        {selectedBroker&&<Field label="Broker branch" full>
          {selectedBranch?<div className="cp-filebox"><div className="cp-file-icon"><MapPin size={17}/></div><div className="cp-file-copy"><strong>{selectedBranch.name}</strong><small>Branch selected</small></div><button type="button" className="cp-icon-btn" aria-label="Change branch" onClick={()=>setSelectedBranch(null)}><X size={15}/></button></div>:
            <><select value="" onChange={e=>{const b=branchItems.find(x=>String(x.id)===e.target.value);if(b)setSelectedBranch(b);}}><option value="">Choose active branch</option>{branchItems.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>{branchQuery.isLoading&&<span className="cp-help">Loading branches…</span>}{branchQuery.isError&&<ErrorBox error={branchQuery.error} retry={()=>void branchQuery.refetch()}/>}
              {branchQuery.data&&branchItems.length<branchQuery.data.total&&<button type="button" className="cp-refresh" onClick={()=>setBranchPage(branchPage+1)}>Load more branches <ChevronDown size={14}/></button>}</>}
        </Field>}
        <Field label="Broker code"><input required maxLength={100} value={values.code} onChange={e=>setValues({...values,code:e.target.value})}/></Field>
        <Field label="Driver name"><input required maxLength={160} value={values.driverName} onChange={e=>setValues({...values,driverName:e.target.value})}/></Field>
        <Field label="Lumper receipt?"><select value={values.lumper} onChange={e=>setValues({...values,lumper:e.target.value as "yes"|"no"})}><option value="no">No</option><option value="yes">Yes</option></select></Field>
        <Field label="Payment method"><select value={values.paymentType} onChange={e=>setValues({...values,paymentType:e.target.value as "ACH"|"wire"})}><option value="ACH">ACH</option><option value="wire">Wire</option></select></Field>
        <Field label="Carrier bank account"><select required value={values.bankAccountId} onChange={e=>setValues({...values,bankAccountId:e.target.value})}><option value="">Choose account</option>{options.data?.bankAccounts.map(b=><option key={b.id} value={b.id}>{b.label}</option>)}</select><span className="cp-help">Only account labels are shown. No bank credentials are displayed.</span></Field>
        <Field label="Instructions subject (optional)"><input maxLength={250} value={values.instructionsSubject} onChange={e=>setValues({...values,instructionsSubject:e.target.value})}/></Field>
        <Field label="Payment instructions (optional)" full><textarea maxLength={4000} value={values.instructionsDetails} onChange={e=>setValues({...values,instructionsDetails:e.target.value})}/></Field>
      </div>
      <hr className="cp-divider"/><div className="cp-section-title" style={{marginTop:0}}><h2>Supporting documents</h2><span className="cp-help">{docs.length}/6 files</span></div>
      <p className="cp-help">Rate confirmation and BOL are required. PDF, JPEG, PNG, TIFF or HEIC · up to 20 MB each / 40 MB combined.</p>
      <div className="cp-form" style={{marginTop:15}}>
        {(["rate_confirmation","bol",...(values.lumper==="yes"?["lumper_receipt"]:[]),"other"] as DocType[]).map(type=><Field key={type} label={`${docLabel(type)}${type==="rate_confirmation"||type==="bol"||type==="lumper_receipt"?" · required":""}`}>
          <label className="cp-filebox" style={{cursor:"pointer"}}><span className="cp-file-icon"><Paperclip size={17}/></span><span className="cp-file-copy"><strong>{docs.filter(d=>d.type===type).length?`${docs.filter(d=>d.type===type).length} selected`:"Choose file"}</strong><small>{docs.filter(d=>d.type===type).map(d=>d.file.name).join(", ")||"Select a document from this device"}</small></span><input type="file" accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.heic,.heif,application/pdf,image/jpeg,image/png,image/tiff,image/heic,image/heif" multiple={type==="other"} onChange={e=>addFiles(e.target.files,type)}/></label>
        </Field>)}
        <Field label="Camera document type"><select value={cameraType} onChange={e=>setCameraType(e.target.value as DocType)}><option value="other">Other document</option><option value="rate_confirmation">Rate confirmation</option><option value="bol">BOL</option><option value="lumper_receipt">Lumper receipt</option></select></Field>
        <div className="cp-field"><label>Use camera</label><button type="button" className="cp-btn outline" disabled={cameraBusy||docs.length>=6} onClick={()=>void camera()}><Upload size={16}/>{cameraBusy?"Opening camera…":"Capture document"}</button><span className="cp-help">Available on supported mobile devices.</span></div>
      </div>
      {docs.length>0&&<div className="cp-list" style={{marginTop:12}}>{docs.map((d,i)=><div className="cp-filebox" key={`${d.file.name}-${i}`}><div className="cp-file-icon"><FileText size={17}/></div><div className="cp-file-copy"><strong>{docLabel(d.type)}</strong><small>{d.file.name} · {(d.file.size/1024/1024).toFixed(1)} MB</small></div><button type="button" className="cp-icon-btn" aria-label={`Remove ${d.file.name}`} onClick={()=>removeDoc(i)}><X size={15}/></button></div>)}</div>}
      {fileBad&&<div className="cp-error">Choose up to six documents, no more than 20 MB each or 40 MB total.</div>}
      <hr className="cp-divider"/><div className="cp-eyebrow">Before you send</div><p className="cp-help">Submitting confirms these are your carrier documents and the load and invoice details are accurate. TPF will review the packet; receipt is not a funding promise.</p>
      <label className="cp-check"><input type="checkbox" required/><span>I confirm I am authorized to submit this paperwork for my carrier and the information is accurate.</span></label>
      {alerts.length>0&&<div className="cp-alert"><strong>Review needed before submission</strong>{alerts.map((a,i)=><div key={`${a.code}-${i}`} style={{marginTop:10}}><div><strong>{a.title||a.code}</strong><p style={{margin:"4px 0",fontSize:12}}>{a.message||a.description||"Review this information with your team."}</p></div>{blockingAlert(a)?<span className="cp-error" style={{display:"block",marginTop:8}}>This item blocks submission. It cannot be acknowledged to continue.</span>:needsAck(a)&&<label className="cp-check"><input type="checkbox" checked={!!acks[a.code]} onChange={e=>setAcks(old=>({...old,[a.code]:e.target.checked}))}/><span>I reviewed this alert and confirm it is accurate.</span></label>}</div>)}</div>}
      {error&&<div className="cp-error" role="alert">{error}</div>}
      {progress>0&&progress<100&&<div style={{margin:"14px 0"}}><div className="cp-inline" style={{justifyContent:"space-between",fontSize:12,marginBottom:7}}><span>Secure upload</span><span>{progress}%</span></div><div className="cp-progress-bar"><span style={{width:`${progress}%`}}/></div></div>}
      <button className="cp-btn full" style={{marginTop:18}} disabled={!canSubmit||submitting}>{submitting?(progress<100?"Uploading packet…":"Processing paperwork…"):blocking?"Resolve blocking alert to continue":"Submit for review"} <HardDriveUpload size={16}/></button>
    </form>
  </>;
}
