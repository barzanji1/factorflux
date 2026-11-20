import { useCallback, useEffect, useRef, useState } from "react";
import { enableClientPush, nativeMessaging } from "@/lib/client-native";
import { request } from "./api";

export function useNativePush(enabled:boolean,onNavigate:(path:string)=>void) {
  const [native,setNative]=useState(false);const [message,setMessage]=useState("");const [error,setError]=useState("");
  const cleanup=useRef<(() => void)|null>(null);const starting=useRef(false);
  const generation=useRef(0);
  const navigateRef=useRef(onNavigate);navigateRef.current=onNavigate;
  const noticeRef=useRef(setMessage);noticeRef.current=setMessage;
  const install=useCallback(async()=>{
    if(cleanup.current||starting.current)return;
    starting.current=true;
    const expected=generation.current;
    try {
      const stop=await enableClientPush(request,path=>navigateRef.current(path),notice=>noticeRef.current(notice));
      if (generation.current !== expected) stop(); else cleanup.current=stop;
    }
    finally { starting.current=false; }
  },[]);
  useEffect(()=>{
    const isNative=!!(window as any).Capacitor?.isNativePlatform?.();setNative(isNative);
    if(!enabled||!isNative)return;
    let alive=true;
    void (async()=>{
      const permission=await nativeMessaging.checkPermissions();
      if(alive&&permission.receive==="granted")await install();
    })().catch(()=>{});
    return()=>{alive=false;generation.current++;cleanup.current?.();cleanup.current=null;};
  },[enabled,install]);
  const enable=useCallback(async()=>{
    setError("");setMessage("");
    try { await install();if(cleanup.current)setMessage("Notifications are enabled on this device."); }
    catch(e){setError(e instanceof Error?e.message:"Push notifications could not be enabled.");}
  },[install]);
  return {native,message,error,enable};
}
