import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import type { Session } from "./api";
import { getSession, registerPortalQueryClear } from "./api";
import { SignInPage, RegisterPage } from "./AuthScreens";
import { NotificationsPage, ProfilePage } from "./AccountScreens";
import { DashboardPage, DetailPage, TrackerPage } from "./OverviewScreens";
import { SubmitPage } from "./SubmitScreen";
import { AppFrame } from "./shared";
import { useNativePush } from "./useNativePush";
import "./portal.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 20_000, refetchOnWindowFocus: false } } });

function PortalRouter() {
  const [path,navigate]=useLocation();
  const [session,setSession]=useState<Session|null>(null);
  const [ready,setReady]=useState(false);
  const qc=useQueryClient();
  const push=useNativePush(!!session,(to)=>navigate(to));

  useEffect(()=>{registerPortalQueryClear(()=>queryClient.clear());},[]);
  useEffect(()=>{let mounted=true;getSession().then(value=>{if(mounted){setSession(value);setReady(true);}});return()=>{mounted=false;};},[]);
  useEffect(()=>{
    const changed=()=>{setSession(null);};
    const notified=()=>{void qc.invalidateQueries({queryKey:["client-portal"]});};
    window.addEventListener("client:session-cleared",changed);
    window.addEventListener("client:notification",notified);
    return()=>{window.removeEventListener("client:session-cleared",changed);window.removeEventListener("client:notification",notified);};
  },[qc]);

  const isLogin=path==="/portal/sign-in"||path==="/portal/login";
  const isRegister=path==="/register"||path==="/portal/register";
  const isPortalPath=path.startsWith("/portal");
  useEffect(()=>{
    if(!ready)return;
    if(session&&(isLogin||isRegister)){navigate("/portal");return;}
    if(!session&&isPortalPath&&!isLogin&&!isRegister){navigate("/portal/sign-in");return;}
    if(!isPortalPath&&!isRegister&&!isLogin)navigate("/portal");
  },[ready,session,path,navigate,isLogin,isRegister,isPortalPath]);

  if(!ready)return <div className="client-portal"><div className="cp-auth-wrap"><div className="cp-card cp-auth-card"><div className="cp-skeleton"/></div></div></div>;
  if(isLogin)return <div className="client-portal"><SignInPage onSignIn={setSession}/></div>;
  if(isRegister)return <div className="client-portal"><RegisterPage/></div>;
  if(!session)return <div className="client-portal"><SignInPage onSignIn={setSession}/></div>;

  let screen:React.ReactNode;
  if(path==="/portal"||path==="/portal/")screen=<DashboardPage companyName={session.client.companyName}/>;
  else if(path==="/portal/submit")screen=<SubmitPage/>;
  else if(path==="/portal/tracker"||path==="/portal/submissions")screen=<TrackerPage/>;
  else if(path==="/portal/notifications")screen=<NotificationsPage push={push}/>;
  else if(path==="/portal/profile")screen=<ProfilePage onLogout={()=>setSession(null)}/>;
  else if(path.startsWith("/portal/submissions/")){const match=path.match(/^\/portal\/submissions\/(\d+)$/);screen=match?<DetailPage id={Number(match[1])}/>:<TrackerPage/>;}
  else screen=<DashboardPage companyName={session.client.companyName}/>;
  return <div className="client-portal"><AppFrame session={session} path={path}>{screen}</AppFrame></div>;
}

function Entry() {
  return <QueryClientProvider client={queryClient}><PortalRouter/></QueryClientProvider>;
}
export default Entry;
