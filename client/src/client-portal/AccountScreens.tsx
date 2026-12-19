import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Bell, LogOut, Truck } from "lucide-react";
import { fmtDate, logout, request, type NotificationItem } from "./api";
import { useMarkRead, useNotifications, useProfile } from "./hooks";
import { useNativePush } from "./useNativePush";
import { NotificationCenter } from "@/components/notifications/notification-center";
import { EmptyState, ErrorBox, LoadingRows, ProfileField, Topline, cx } from "./shared";
import { CustomerSmsPreferences, type PreferencesResponse } from "../sms-public/CustomerSmsPreferences";
import { apiUrl } from "@/lib/native-platform";

export function NotificationsPage({push,accountKey}:{push:ReturnType<typeof useNativePush>;accountKey:string}) {
  const [page,setPage]=useState(1);const query=useNotifications(page);const mark=useMarkRead();
  const [,navigate]=useLocation();
  const [readError,setReadError]=useState("");
  const listRef=useRef<HTMLDivElement>(null);const startY=useRef(0);
  const pullStart=(e:React.TouchEvent)=>{startY.current=window.scrollY===0&&listRef.current?.scrollTop===0?e.touches[0].clientY:0;};
  const pullEnd=(e:React.TouchEvent)=>{if(startY.current&&e.changedTouches[0].clientY-startY.current>75)void query.refetch();startY.current=0;};
  async function open(item:NotificationItem){
    setReadError("");
    if(!item.readAt){try{await mark.mutateAsync(item.id);}catch(e){setReadError(e instanceof Error?e.message:"Could not mark this update as read. Please try again.");return;}}
    if(item.submissionId)navigate(`/portal/submissions/${item.submissionId}`);
  }
  return <><Topline eyebrow="Inbox" title="Notifications" subtitle={query.data?`${query.data.unreadCount} unread updates`:"Updates about your submissions."} refresh={()=>void query.refetch()}/>
    <div className="cp-card cp-panel" style={{marginBottom:14}}><NotificationCenter key={accountKey} accountKey={accountKey} /></div>
    {readError&&<div className="cp-error" role="alert">{readError}</div>}
    {push.native&&<div className="cp-card cp-panel" style={{marginBottom:14}}><div className="cp-inline" style={{justifyContent:"space-between"}}><div><strong style={{color:"var(--cp-navy)"}}>Stay in the loop</strong><div className="cp-help" style={{marginTop:4}}>Enable device notifications for review and funding updates.</div></div><button className="cp-btn gold" onClick={()=>void push.enable()}>Enable notifications</button></div>{push.message&&<div className="cp-success">{push.message}</div>}{push.error&&<div className="cp-error">{push.error}</div>}</div>}
    <div ref={listRef} onTouchStart={pullStart} onTouchEnd={pullEnd}>{query.isLoading?<LoadingRows/>:query.isError?<ErrorBox error={query.error} retry={()=>void query.refetch()}/>:query.data?.items.length?<div className="cp-list">{query.data.items.map(item=><button className={cx("cp-card cp-notice-row",!item.readAt&&"unread")} style={{textAlign:"left",width:"100%"}} key={item.id} onClick={()=>void open(item)}><div className="cp-notice-mark"><Bell size={17}/></div><div style={{minWidth:0,flex:1}}><h3>{item.title}</h3><p>{item.body}</p><span className="cp-note-date">{fmtDate(item.createdAt)}</span></div>{!item.readAt&&<span aria-label="Unread" style={{width:8,height:8,borderRadius:"50%",background:"var(--cp-amber)",marginTop:5}}/>}</button>)}</div>:<EmptyState icon={Bell} title="All caught up" text="Important updates about review, funding and team replies will appear here."/>}</div>
    {query.data&&query.data.total>query.data.pageSize&&<div className="cp-pagination"><span>Page {page} · {query.data.total} updates</span><div className="cp-inline"><button className="cp-btn outline" disabled={page===1} onClick={()=>setPage(page-1)}>Previous</button><button className="cp-btn outline" disabled={page*query.data.pageSize>=query.data.total} onClick={()=>setPage(page+1)}>Next</button></div></div>}
  </>;
}
export function ProfilePage({onLogout,identity}:{onLogout:()=>void;identity:string}) {
  const cache = useQueryClient();
  const preferences = useMemo(() => {
    const queryKey = ["client-portal", "sms-preferences", identity];
    return {
      current: () => cache.getQueryData<PreferencesResponse>(queryKey),
      load: () => cache.fetchQuery({ queryKey, staleTime: 0, retry: false,
        queryFn: ({signal}) => request<PreferencesResponse>("/api/client/sms-preferences", {signal, cache:"no-store"}) }),
      saved: (value: PreferencesResponse) => {
        // Never recreate a cleared account entry from a late save.
        if (cache.getQueryState(queryKey)) cache.setQueryData(queryKey, value);
      },
    };
  }, [cache, identity]);
  const profile=useProfile();const [busy,setBusy]=useState(false);const [error,setError]=useState("");
  async function exit(){setBusy(true);setError("");try{await logout();onLogout();}catch(e){setError(e instanceof Error?e.message:"Could not safely sign out from push notifications. Try again.");}finally{setBusy(false);}}
  return <><Topline eyebrow="Carrier Workspace" title="Carrier profile" subtitle="Your client account details and secure access."/>
    {profile.isLoading?<LoadingRows count={2}/>:profile.isError?<ErrorBox error={profile.error} retry={()=>void profile.refetch()}/>:profile.data?<><div className="cp-profile-head"><div className="cp-company-initial">{profile.data.companyName.slice(0,1).toUpperCase()}</div><div className="cp-profile-identity"><span className="cp-entity-badge"><Truck size={13}/> Carrier</span><h2>{profile.data.companyName}</h2><p>Carrier Workspace · MC {profile.data.mcNumber||"—"}</p></div></div><section className="cp-card cp-profile-fields"><ProfileField label="Company" value={profile.data.companyName}/><ProfileField label="Contact" value={profile.data.contactName}/><ProfileField label="Email" value={profile.data.email}/><ProfileField label="Phone" value={profile.data.phone}/><ProfileField label="MC number" value={profile.data.mcNumber}/><ProfileField label="Carrier account" value={`TPF-${profile.data.carrierId}`}/></section></>:null}
    <div style={{marginTop:14}}><CustomerSmsPreferences carrierPreferences={preferences} endpoint="/api/client/sms-preferences" resolveUrl={apiUrl}/></div>
    <section className="cp-card cp-panel" style={{marginTop:14}}><div className="cp-inline" style={{justifyContent:"space-between"}}><div><strong style={{color:"var(--cp-ink)"}}>Trucking Pros Financial · Carrier Portal</strong><p className="cp-help" style={{margin:"5px 0 0"}}>Version 1.0.0 · Secure customer access</p></div><button className="cp-btn outline" disabled={busy} onClick={()=>void exit()}><LogOut size={15}/>{busy?"Signing out…":"Sign Out"}</button></div>{error&&<div className="cp-error" role="alert">{error}</div>}</section>
    <p className="cp-help" style={{marginTop:18}}>Signing out removes this carrier session from the device. For help, contact Trucking Pros Financial.</p>
  </>;
}
