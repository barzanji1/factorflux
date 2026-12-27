import { PortalExitBoundary } from "../components/PortalExitBoundary";
import { takeEntry } from "../lib/portal-bootstrap";
import { markPortal } from "../lib/portal-performance";
import { isLeavingPortal } from "../lib/customer-sign-out";
import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import type { Session } from "./api";
import { getSession, setSession as saveSession, registerPortalQueryClear } from "./api";
import { NotificationsPage, ProfilePage } from "./AccountScreens";
import { DashboardPage, DetailPage, TrackerPage } from "./OverviewScreens";
import { firstReport, ReportsPage } from "./ReportsPage";
import { SubmitPage } from "./SubmitScreen";
import { keys, dashboardQuery, submissionsQuery, notificationQuery } from "./hooks";
import { AppFrame } from "./shared";
import { useUnifiedPushSession } from "@/hooks/useUnifiedPushSession";
import "./portal.css";
import "./reports.css";
import "../access/portal-controls.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 20_000, refetchOnWindowFocus: false } } });

function PortalRouter() {
  const [path,navigate]=useLocation();
  const [session,setSession]=useState<Session|null>(null);
  const [ready,setReady]=useState(false);
  const [sessionError,setSessionError]=useState("");
  const qc=useQueryClient();
  useUnifiedPushSession(session ? `carrier:${session.client.id}` : null, to=>navigate(to));

  useEffect(()=>{registerPortalQueryClear(()=>queryClient.clear());},[]);
  useEffect(() => {
    let mounted = true;
    const snapshot = takeEntry("carrier");
    if (snapshot) {
      const {profile,dashboard,submissions}=snapshot;
      const value={token:"",client:{id:profile.id,carrierId:profile.carrierId,companyName:profile.companyName}};
      void saveSession(value).then(()=>{
        if(!mounted)return;
        localStorage.removeItem("ff-client-session");
        qc.setQueryData(keys.profile,profile);
        qc.setQueryData(keys.dashboard,dashboard);
        qc.setQueryData(keys.submissions(1),submissions);
        markPortal("cache-ready");setSession(value);setReady(true);
      }).catch(()=>{if(mounted){setSessionError("Session verification failed. Please retry.");setReady(true);}});
      return ()=>{mounted=false;};
    }
    getSession(profile => {
      if (mounted) qc.setQueryData(keys.profile, profile);
    }).then(value => {
      if (mounted) { setSession(value); setReady(true); }
    }).catch(() => {
      if (mounted) { setSessionError("Your session could not be checked. Please retry."); setReady(true); }
    });
    return () => { mounted = false; };
  }, [qc]);
  useEffect(()=>{
    const changed=()=>{setSession(null);};
    const notified=()=>{void qc.invalidateQueries({queryKey:["client-portal"]});};
    window.addEventListener("client:session-cleared",changed);
    window.addEventListener("client:notification",notified);
    return()=>{window.removeEventListener("client:session-cleared",changed);window.removeEventListener("client:notification",notified);};
  },[qc]);

  useEffect(() => {
    if (!session) return;
    const intent = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('a[href="/portal"],a[href="/portal/tracker"]')) {
        void qc.prefetchQuery(submissionsQuery(1));
        if(event.target.closest('a[href="/portal"]'))void qc.prefetchQuery(dashboardQuery());
      }
      if (event.target instanceof Element && event.target.closest('a[href="/portal/reports"]')) {
        void qc.prefetchQuery(firstReport(`${session.client.id}:${session.client.carrierId}`));
      }
      if (event.target instanceof Element && event.target.closest('a[href="/portal/notifications"]')) {
        void qc.prefetchQuery(notificationQuery(1));
      }
    };
    document.addEventListener("pointerover", intent);
    document.addEventListener("focusin", intent);
    return () => {
      document.removeEventListener("pointerover", intent);
      document.removeEventListener("focusin", intent);
    };
  }, [session, qc]);

  const isLogin=path==="/portal/sign-in"||path==="/portal/login";
  const isRegister=path==="/register"||path==="/portal/register";
  const isPortalPath=path.startsWith("/portal");
  useEffect(()=>{
    if(!ready || isLeavingPortal())return;
    if(session&&(isLogin||isRegister)){navigate("/portal");return;}
    if(!session&&!sessionError&&isPortalPath&&!isRegister){window.location.replace("/login?portal=1");return;}
    if(!isPortalPath&&!isRegister&&!isLogin)navigate("/portal");
  },[ready,session,path,navigate,isLogin,isRegister,isPortalPath,sessionError]);

  if(isLeavingPortal()) return null;
  if(!ready)return <div className="client-portal"><div className="cp-auth-wrap"><p role="status" data-boot-pending>Checking your session…</p></div></div>;
  if(sessionError)return <div className="client-portal"><div className="cp-auth-wrap"><section className="cp-card cp-auth-card"><p role="alert">{sessionError}</p><button className="cp-btn" onClick={()=>window.location.reload()}>Retry</button></section></div></div>;
  if(isRegister){window.location.replace("/register");return null;}
  if(isLogin||!session)return null;

  let screen:React.ReactNode;
  if(path==="/portal"||path==="/portal/")screen=<DashboardPage companyName={session.client.companyName}/>;
  else if(path==="/portal/submit")screen=<SubmitPage/>;
  else if(path==="/portal/tracker"||path==="/portal/submissions")screen=<TrackerPage/>;
  else if(path==="/portal/reports")screen=<ReportsPage key={`${session.client.id}:${session.client.carrierId}`} identity={`${session.client.id}:${session.client.carrierId}`}/>;
  else if(path==="/portal/notifications")screen=<NotificationsPage accountKey={`carrier:${session?.client.id}`}/>;
  else if(path==="/portal/profile")screen=<ProfilePage key={`${session.client.id}:${session.client.carrierId}`} identity={`${session.client.id}:${session.client.carrierId}`} onLogout={()=>setSession(null)}/>;
  else if(path.startsWith("/portal/submissions/")){const match=path.match(/^\/portal\/submissions\/(\d+)$/);screen=match?<DetailPage id={Number(match[1])}/>:<TrackerPage/>;}
  else screen=<DashboardPage companyName={session.client.companyName}/>;
  return <div className="client-portal"><AppFrame session={session} path={path} onLogout={()=>setSession(null)}>{screen}</AppFrame></div>;
}

function Entry() {
  useEffect(() => {
    // Optional typography must never reject the lazy entry's critical CSS load.
    if (document.querySelector("link[data-client-portal-fonts]")) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@500;600;700;800&display=swap";
    link.dataset.clientPortalFonts = "true";
    document.head.appendChild(link);
  }, []);
  return <QueryClientProvider client={queryClient}><PortalExitBoundary role="carrier"><PortalRouter/></PortalExitBoundary></QueryClientProvider>;
}
export default Entry;
