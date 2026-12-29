import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, FileText, HardDriveUpload, MapPin, Paperclip, Search, Truck, Upload, X } from "lucide-react";
import { apiUrl } from "@/lib/native-platform";
import { BILLING_METHODS, BILLING_METHOD_META, calculatePortalBilling, type BillingMethod } from "@shared/portal-billing";
import { CARRIER_LOAD_TYPE_LABELS, SUBMISSION_ACKNOWLEDGMENT, isDumpType } from "@shared/carrier-load";
import { preferredLoadType } from "../lib/carrier-entry";
import type { LoadType } from "@shared/load-types";
import { ApiError, clearSession, fmtMoney, getSession, portalPath, type Alert, type Submission } from "./api";
import { useBrokers, useBranches, useOptions } from "./hooks";
import { ErrorBox, Field, LoadingRows, Topline } from "./shared";

type DocType="rate_confirmation"|"bol"|"lumper_receipt"|"other";
type UploadDoc={file:File;type:DocType;photo?:boolean};
type Choice={id:number;name:string};
const blockingAlert=(a:Alert)=>a.blocking===true||a.severity==="block"||a.severity==="blocking";
const needsAck=(a:Alert)=>a.requiresAcknowledgement===true||a.severity==="ack";
const emptyValues={loadNumber:"",loadDate:"",lumper:"no" as "yes"|"no",driverName:"",bankAccountId:"",amount:"",paymentType:"ACH" as "ACH"|"wire",instructionsSubject:"",instructionsDetails:""};
const emptyBilling={billingMethod:"hourly" as BillingMethod,hoursWorked:"",hourlyRate:"",quantity:"",unitRate:"",fuelSurchargePercent:"",fuelSurchargeFixed:"",brokerFeePercent:"",brokerFeeFixed:""};

/** Only the inputs the chosen method uses are sent; the server recalculates. */
function billingInputs(b:typeof emptyBilling,amount:string):Record<string,string>{
  const fields:Record<string,string>={billingMethod:b.billingMethod,
    ...(b.billingMethod==="hourly"?{hoursWorked:b.hoursWorked,hourlyRate:b.hourlyRate}:b.billingMethod==="flat_rate"?{amount}:{quantity:b.quantity,unitRate:b.unitRate}),
    fuelSurchargePercent:b.fuelSurchargePercent,fuelSurchargeFixed:b.fuelSurchargeFixed,brokerFeePercent:b.brokerFeePercent,brokerFeeFixed:b.brokerFeeFixed};
  return Object.fromEntries(Object.entries(fields).filter(([,value])=>value!==""));
}

export function SubmitPage() {
  const queryClient=useQueryClient();
  const [,navigate]=useLocation();
  const options=useOptions();
  const permitted=(options.data?.loadTypes||[]) as LoadType[];
  const [chosenType,setChosenType]=useState<LoadType|"">("");
  const loadType:LoadType|""=chosenType&&permitted.includes(chosenType)?chosenType:permitted.length===1?permitted[0]:preferredLoadType(permitted);
  const dump=isDumpType(loadType);
  const [values,setValues]=useState(emptyValues);const [billing,setBilling]=useState(emptyBilling);
  const [search,setSearch]=useState("");const [term,setTerm]=useState("");const [brokerPage,setBrokerPage]=useState(1);
  const [brokerItems,setBrokerItems]=useState<Choice[]>([]);const [broker,setBroker]=useState<Choice|null>(null);
  const [branchPage,setBranchPage]=useState(1);const [branchItems,setBranchItems]=useState<Choice[]>([]);const [branch,setBranch]=useState<Choice|null>(null);
  const brokerQuery=useBrokers(loadType,term,brokerPage,!broker);const branchQuery=useBranches(broker?.id||0,branchPage,!!broker);
  useEffect(()=>{const timer=setTimeout(()=>{setTerm(search.trim());setBrokerPage(1);},250);return()=>clearTimeout(timer);},[search]);
  useEffect(()=>{if(brokerQuery.data)setBrokerItems(old=>brokerPage===1?brokerQuery.data!.items:[...old,...brokerQuery.data!.items.filter(x=>!old.some(y=>y.id===x.id))]);},[brokerQuery.data,brokerPage]);
  useEffect(()=>{const data=branchQuery.data;if(!data)return;setBranchItems(old=>branchPage===1?data.items:[...old,...data.items.filter(x=>!old.some(y=>y.id===x.id))]);if(data.total===1&&data.items[0])setBranch(data.items[0]);},[branchQuery.data,branchPage]);
  const [docs,setDocs]=useState<UploadDoc[]>([]);const [alerts,setAlerts]=useState<Alert[]>([]);const [acks,setAcks]=useState<Record<string,boolean>>({});
  const [acknowledged,setAcknowledged]=useState(false);const [error,setError]=useState("");const [progress,setProgress]=useState(0);
  const [submitting,setSubmitting]=useState(false);const [success,setSuccess]=useState<Submission|null>(null);
  const [cameraBusy,setCameraBusy]=useState(false);const [cameraType,setCameraType]=useState<DocType>("other");

  const set=(patch:Partial<typeof emptyValues>)=>setValues(old=>({...old,...patch}));
  const setBill=(patch:Partial<typeof emptyBilling>)=>setBilling(old=>({...old,...patch}));
  function chooseBroker(next:Choice|null){setBroker(next);setBranch(null);setBranchPage(1);setBranchItems([]);setAlerts([]);setAcks({});}
  function chooseType(next:LoadType){if(next===loadType)return;setChosenType(next);chooseBroker(null);setSearch("");setTerm("");setBrokerItems([]);setDocs([]);setError("");}

  let calculation:ReturnType<typeof calculatePortalBilling>|null=null;let calculationError="";
  if(dump){try{const inputs=billingInputs(billing,values.amount);calculation=calculatePortalBilling({...inputs,billingMethod:billing.billingMethod,flatAmount:inputs.amount});}catch(e){calculationError=e instanceof Error?e.message:"Check the billing details.";}}

  const has=(type:DocType)=>docs.some(d=>d.type===type);
  const slots:{type:DocType;label:string;required:boolean}[]=[
    ...(dump?[{type:"other" as DocType,label:"Truck tickets and supporting documents",required:true},{type:"rate_confirmation" as DocType,label:"Rate confirmation",required:false},{type:"bol" as DocType,label:"Bill of lading (BOL)",required:false}]
      :[{type:"rate_confirmation" as DocType,label:"Rate confirmation",required:true},{type:"bol" as DocType,label:"Bill of lading (BOL)",required:true}]),
    ...(values.lumper==="yes"?[{type:"lumper_receipt" as DocType,label:"Lumper receipt",required:true}]:[]),
    ...(dump?[]:[{type:"other" as DocType,label:"Additional documents",required:false}]),
  ];
  const docLabel=(type:DocType)=>slots.find(s=>s.type===type)?.label||"Other document";
  const missingDocs=(dump?!docs.length:!has("rate_confirmation")||!has("bol"))||(values.lumper==="yes"&&!has("lumper_receipt"));
  const fileBad=docs.some(d=>d.file.size>20*1024*1024)||docs.reduce((sum,d)=>sum+d.file.size,0)>40*1024*1024||docs.length>6;
  const blocking=alerts.some(blockingAlert);
  const requiredAlerts=alerts.filter(a=>needsAck(a)&&!blockingAlert(a));
  const canSubmit=!blocking&&!missingDocs&&!fileBad&&acknowledged&&requiredAlerts.every(a=>acks[a.code]);

  // Copy first: the input is cleared straight after, which empties its live FileList.
  function addFiles(files:FileList|null,type:DocType){const added=Array.from(files||[]).map(file=>({file,type}));if(!added.length)return;setDocs(old=>[...old,...added]);setError("");}
  async function camera(){
    setError("");setCameraBusy(true);
    try{const camera=await import("@capacitor/camera");const photo=await camera.Camera.getPhoto({quality:85,allowEditing:false,resultType:camera.CameraResultType.DataUrl,source:camera.CameraSource.Camera});if(photo.dataUrl){const blob=await (await fetch(photo.dataUrl)).blob();const file=new File([blob],`camera-${Date.now()}.${photo.format||"jpg"}`,{type:blob.type||"image/jpeg"});setDocs(old=>[...old,{file,type:slots.some(s=>s.type===cameraType)?cameraType:"other" as DocType,photo:true}].slice(0,6));}}
    catch(e){setError(e instanceof Error?e.message:"Camera was unavailable.");}finally{setCameraBusy(false);}
  }
  function startAnother(){setSuccess(null);setValues(emptyValues);setBilling(emptyBilling);chooseBroker(null);setSearch("");setTerm("");setDocs([]);setAcknowledged(false);setError("");setProgress(0);}

  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(submitting)return;
    setError("");
    if(!loadType){setError("Choose a load type.");return;}
    if(!broker){setError("Choose a broker.");return;}
    if(!branchQuery.data){setError("Wait for the broker branches to load, then try again.");return;}
    if(branchQuery.data.total>0&&!branch){setError("Choose the broker branch.");return;}
    if(dump&&!calculation){setError(calculationError);return;}
    if(missingDocs){setError(dump?"Attach your truck tickets or supporting documents.":"Rate confirmation and BOL are required.");return;}
    if(fileBad){setError("Choose up to six files, 20 MB each and 40 MB combined.");return;}
    const {loadDate,amount,...fields}=values;
    const data=new FormData();
    Object.entries({...fields,invoiceDate:loadDate,loadType,brokerId:String(broker.id),...(branch?{branchId:String(branch.id)}:{}),
      ...(dump?billingInputs(billing,amount):{amount}),acknowledged:String(acknowledged)}).forEach(([key,value])=>data.append(key,String(value)));
    docs.forEach(({file})=>data.append("documents",file,file.name));
    data.append("documentTypes",JSON.stringify(docs.map(doc=>doc.type)));
    data.append("photoDocuments",JSON.stringify(docs.flatMap((doc,index)=>doc.photo?[index]:[])));
    data.append("acknowledgements",JSON.stringify(requiredAlerts.filter(a=>acks[a.code]).map(a=>({code:a.code}))));
    const session=await getSession();if(!session){navigate("/portal/sign-in");return;}
    setProgress(0);setSubmitting(true);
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
      setSuccess(result);window.scrollTo(0,0);void queryClient.invalidateQueries({queryKey:["client-portal"]});
    } catch(e) {
      if(e instanceof ApiError&&e.status===409&&Array.isArray(e.details?.alerts)){setAlerts(e.details.alerts);setAcks(old=>Object.fromEntries(Object.entries(old).filter(([code])=>e.details.alerts.some((a:Alert)=>a.code===code))));setError(e.message);}
      else setError(e instanceof Error?e.message:"Your load could not be sent.");
    } finally { setSubmitting(false); }
  }

  const header=<Topline eyebrow="New load" title="Submit a Load"/>;
  if(success)return <><Topline eyebrow="Load received" title="Load submitted"/><div className="cp-card cp-panel" data-testid="load-submitted"><div className="cp-success"><CheckCircle2 size={17}/> Load {success.loadNumber} was received.</div><p style={{marginTop:14}}>Status: <strong>Pending Review</strong></p><p className="cp-help">TPF reviews every load before funding.</p><div className="cp-inline" style={{marginTop:17}}><Link href="/portal/tracker" className="cp-btn">View load history <ArrowRight size={15}/></Link><button type="button" className="cp-btn outline" onClick={startAnother}>Submit another load</button></div></div></>;
  if(options.isLoading)return <>{header}<LoadingRows count={2}/></>;
  if(options.isError)return <>{header}<ErrorBox error={options.error} retry={()=>void options.refetch()}/></>;
  if(!permitted.length)return <>{header}<div className="cp-card cp-panel"><p>Your company profile doesn’t have a load type yet. Contact TPF to finish setting up your account before submitting loads.</p></div></>;

  const picked=(choice:Choice)=><button type="button" key={choice.id} className="cp-card cp-submission-row" style={{gridTemplateColumns:"1fr auto",textAlign:"left"}} onClick={()=>chooseBroker(choice)}><span className="cp-submission-title">{choice.name}</span><ChevronRight size={16}/></button>;
  const decimal=(label:string,key:Exclude<keyof typeof emptyBilling,"billingMethod">,required=true,step="0.01")=><Field label={label}><input required={required} type="number" inputMode="decimal" min={required?step:"0"} step={step} value={billing[key]} onChange={e=>setBill({[key]:e.target.value})}/></Field>;

  return <>{header}
    {permitted.length>1&&<div className="cp-inline" role="group" aria-label="Load type" style={{marginBottom:12}}>{permitted.map(type=><button type="button" key={type} className={type===loadType?"cp-btn":"cp-btn outline"} aria-pressed={type===loadType} onClick={()=>chooseType(type)}>{CARRIER_LOAD_TYPE_LABELS[type]}</button>)}</div>}
    {!loadType?<p className="cp-help">Choose a load type to continue.</p>:
    <form onSubmit={submit} className="cp-card cp-panel" data-testid={dump?"dump-load-form":"load-form"}>
      <div className="cp-section-title" style={{marginTop:0}}><h2>{CARRIER_LOAD_TYPE_LABELS[loadType]} load</h2></div>
      <div className="cp-form">
        <Field label="Load number"><input required maxLength={100} value={values.loadNumber} onChange={e=>set({loadNumber:e.target.value})}/></Field>
        <Field label="Load date"><input required type="date" value={values.loadDate} onChange={e=>set({loadDate:e.target.value})}/></Field>
        {!dump&&<Field label="Load Amount"><input required type="number" inputMode="decimal" min="0.01" step="0.01" value={values.amount} onChange={e=>set({amount:e.target.value})}/></Field>}
        <Field label="Broker" full>
          {broker?<div className="cp-filebox"><div className="cp-file-icon"><Truck size={17}/></div><div className="cp-file-copy"><strong>{broker.name}</strong><small>Broker selected</small></div><button type="button" className="cp-icon-btn" aria-label="Change broker" onClick={()=>chooseBroker(null)}><X size={15}/></button></div>:
            <><div className="cp-search-row"><Search size={17} style={{alignSelf:"center",color:"var(--cp-muted)"}}/><input className="cp-search" value={search} onChange={e=>{setSearch(e.target.value);setBrokerItems([]);}} placeholder="Search brokers by name…" aria-label="Search brokers"/></div>
              {brokerQuery.isError?<ErrorBox error={brokerQuery.error} retry={()=>void brokerQuery.refetch()}/>:search.trim()?
                search.trim()!==term||brokerQuery.isLoading?<p className="cp-help">Finding brokers…</p>:
                <>{brokerItems.length?<div className="cp-list" style={{marginTop:8}}>{brokerItems.map(picked)}</div>:<p className="cp-help">No brokers found. Check the spelling or try part of the name. If your broker still doesn’t appear, contact TPF for help.</p>}
                  {brokerQuery.data&&brokerItems.length<brokerQuery.data.total&&<button type="button" className="cp-refresh" onClick={()=>setBrokerPage(brokerPage+1)}>Load more brokers <ChevronDown size={14}/></button>}</>
              :!!brokerQuery.data?.frequent.length&&<><p className="cp-help" style={{marginTop:8}}>Your most used brokers</p><div className="cp-list">{brokerQuery.data.frequent.map(picked)}</div></>}</>}
        </Field>
        {broker&&(branchQuery.isError||!!branchQuery.data?.total)&&<Field label="Broker branch" full>
          {branch?<div className="cp-filebox"><div className="cp-file-icon"><MapPin size={17}/></div><div className="cp-file-copy"><strong>{branch.name}</strong><small>Branch selected</small></div>{(branchQuery.data?.total||0)>1&&<button type="button" className="cp-icon-btn" aria-label="Change branch" onClick={()=>setBranch(null)}><X size={15}/></button>}</div>:
            <><select value="" onChange={e=>setBranch(branchItems.find(x=>String(x.id)===e.target.value)||null)}><option value="">Choose branch</option>{branchItems.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>{branchQuery.isError&&<ErrorBox error={branchQuery.error} retry={()=>void branchQuery.refetch()}/>}
              {branchQuery.data&&branchItems.length<branchQuery.data.total&&<button type="button" className="cp-refresh" onClick={()=>setBranchPage(branchPage+1)}>Load more branches <ChevronDown size={14}/></button>}</>}
        </Field>}
      </div>

      {dump&&<><hr className="cp-divider"/><div className="cp-section-title" style={{marginTop:0}}><h2>Ticket billing</h2></div>
        <div className="cp-form">
          <Field label="Billing method" full><select value={billing.billingMethod} onChange={e=>setBill({billingMethod:e.target.value as BillingMethod})}>{BILLING_METHODS.map(m=><option key={m} value={m}>{BILLING_METHOD_META[m].label}</option>)}</select></Field>
          {billing.billingMethod==="hourly"?<>{decimal("Hours worked","hoursWorked",true,"0.25")}{decimal("Hourly rate ($)","hourlyRate")}</>
            :billing.billingMethod==="flat_rate"?<Field label="Flat rate ($)"><input required type="number" inputMode="decimal" min="0.01" step="0.01" value={values.amount} onChange={e=>set({amount:e.target.value})}/></Field>
            :<>{decimal(billing.billingMethod==="per_ton"?"Tons":billing.billingMethod==="per_mile"?"Miles":"Loads","quantity")}{decimal(BILLING_METHOD_META[billing.billingMethod].rateLabel,"unitRate")}</>}
          {decimal("Fuel surcharge % (optional)","fuelSurchargePercent",false)}{decimal("Fuel surcharge $ (optional)","fuelSurchargeFixed",false)}
          {decimal("Broker fee % (optional)","brokerFeePercent",false)}{decimal("Broker fee $ (optional)","brokerFeeFixed",false)}
        </div>
        <div className="cp-success" data-testid="load-amount" style={{marginTop:14}}>{calculation?<>Load Amount: <strong>{fmtMoney(calculation.netAmount)}</strong> (gross {fmtMoney(calculation.grossAmount)}, broker fee {fmtMoney(calculation.brokerFeeAmount)}, fuel surcharge {fmtMoney(calculation.fuelSurchargeAmount)})</>:"Enter the ticket details to see the Load Amount."}</div>
      </>}

      <hr className="cp-divider"/><div className="cp-section-title" style={{marginTop:0}}><h2>Payment</h2></div>
      <div className="cp-form">
        <Field label="Driver name (optional)"><input maxLength={160} value={values.driverName} onChange={e=>set({driverName:e.target.value})}/></Field>
        <Field label="Lumper receipt?"><select value={values.lumper} onChange={e=>set({lumper:e.target.value as "yes"|"no"})}><option value="no">No</option><option value="yes">Yes</option></select></Field>
        <Field label="Payment method"><select value={values.paymentType} onChange={e=>set({paymentType:e.target.value as "ACH"|"wire"})}><option value="ACH">ACH</option><option value="wire">Wire</option></select></Field>
        <Field label="Carrier bank account"><select required aria-label="Carrier bank account" value={values.bankAccountId} onChange={e=>set({bankAccountId:e.target.value})}><option value="">Choose account</option>{options.data?.bankAccounts.map(b=><option key={b.id} value={b.id}>{b.label}</option>)}</select><span className="cp-help">Only account labels are shown. No bank credentials are displayed.</span></Field>
        <Field label="Instructions subject (optional)"><input maxLength={250} value={values.instructionsSubject} onChange={e=>set({instructionsSubject:e.target.value})}/></Field>
        <Field label="Payment instructions (optional)" full><textarea maxLength={4000} value={values.instructionsDetails} onChange={e=>set({instructionsDetails:e.target.value})}/></Field>
      </div>

      <hr className="cp-divider"/><div className="cp-section-title" style={{marginTop:0}}><h2>Supporting documents</h2><span className="cp-help">{docs.length}/6 files</span></div>
      <p className="cp-help">PDF, JPEG, PNG, TIFF or HEIC · up to 20 MB each / 40 MB combined.</p>
      <div className="cp-form" style={{marginTop:15}}>
        {slots.map(slot=><Field key={slot.type} label={`${slot.label}${slot.required?" · required":""}`}>
          <label className="cp-filebox" style={{cursor:"pointer"}}><span className="cp-file-icon"><Paperclip size={17}/></span><span className="cp-file-copy"><strong>{docs.filter(d=>d.type===slot.type).length?`${docs.filter(d=>d.type===slot.type).length} selected`:"Choose file"}</strong><small>{docs.filter(d=>d.type===slot.type).map(d=>d.file.name).join(", ")||"Select a document from this device"}</small></span><input type="file" data-doc={slot.type} accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.heic,.heif,application/pdf,image/jpeg,image/png,image/tiff,image/heic,image/heif" multiple={slot.type==="other"} onChange={e=>{addFiles(e.target.files,slot.type);e.target.value="";}}/></label>
        </Field>)}
        <Field label="Photo document type"><select value={slots.some(s=>s.type===cameraType)?cameraType:"other"} onChange={e=>setCameraType(e.target.value as DocType)}>{slots.map(s=><option key={s.type} value={s.type}>{s.label}</option>)}</select></Field>
        <div className="cp-field"><label>Use camera</label><button type="button" className="cp-btn outline" disabled={cameraBusy||docs.length>=6} onClick={()=>void camera()}><Upload size={16}/>{cameraBusy?"Opening camera…":"Take a Photo"}</button><span className="cp-help">Photos are attached as PDF.</span></div>
      </div>
      {docs.length>0&&<div className="cp-list" style={{marginTop:12}}>{docs.map((d,i)=><div className="cp-filebox" key={`${d.file.name}-${i}`}><div className="cp-file-icon"><FileText size={17}/></div><div className="cp-file-copy"><strong>{docLabel(d.type)}</strong><small>{d.file.name} · {(d.file.size/1024/1024).toFixed(1)} MB{d.photo?" · will attach as PDF":""}</small></div><button type="button" className="cp-icon-btn" aria-label={`Remove ${d.file.name}`} onClick={()=>setDocs(old=>old.filter((_,n)=>n!==i))}><X size={15}/></button></div>)}</div>}
      {fileBad&&<div className="cp-error">Choose up to six documents, no more than 20 MB each or 40 MB total.</div>}

      <hr className="cp-divider"/>
      <label className="cp-check"><input type="checkbox" required checked={acknowledged} onChange={e=>setAcknowledged(e.target.checked)}/><span>{SUBMISSION_ACKNOWLEDGMENT}</span></label>
      {alerts.length>0&&<div className="cp-alert"><strong>Review needed before submission</strong>{alerts.map((a,i)=><div key={`${a.code}-${i}`} style={{marginTop:10}}><div><strong>{a.title||"Review"}</strong><p style={{margin:"4px 0",fontSize:12}}>{a.message||a.description||"Review this information with TPF."}</p></div>{blockingAlert(a)?<span className="cp-error" style={{display:"block",marginTop:8}}>This item blocks submission. Contact TPF.</span>:needsAck(a)&&<label className="cp-check"><input type="checkbox" checked={!!acks[a.code]} onChange={e=>setAcks(old=>({...old,[a.code]:e.target.checked}))}/><span>I reviewed this alert.</span></label>}</div>)}</div>}
      {error&&<div className="cp-error" role="alert">{error}</div>}
      {submitting&&progress>0&&progress<100&&<div style={{margin:"14px 0"}}><div className="cp-inline" style={{justifyContent:"space-between",fontSize:12,marginBottom:7}}><span>Secure upload</span><span>{progress}%</span></div><div className="cp-progress-bar"><span style={{width:`${progress}%`}}/></div></div>}
      <button className="cp-btn full" style={{marginTop:18}} disabled={!canSubmit||submitting}>{submitting?(progress<100?"Uploading…":"Processing paperwork…"):blocking?"Resolve blocking alert to continue":"Submit Load"} <HardDriveUpload size={16}/></button>
    </form>}
  </>;
}
