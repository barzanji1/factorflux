import { useCallback, useEffect, useRef, useState } from "react";
import { enableUnifiedPush, stopUnifiedPushListeners } from "@/lib/unified-push";

export function useNativePush(enabled:boolean,onNavigate:(path:string)=>void) {
  const [native,setNative]=useState(false);const [message,setMessage]=useState("");const [error,setError]=useState("");
  const starting=useRef(false);
  const navigateRef=useRef(onNavigate);navigateRef.current=onNavigate;
  const install=useCallback(async()=>{
    if(starting.current)return;
    starting.current=true;
    try {
      setMessage(await enableUnifiedPush(path=>navigateRef.current(path)));
    }
    finally { starting.current=false; }
  },[]);
  useEffect(()=>{
    const isNative=!!(window as any).Capacitor?.isNativePlatform?.();setNative(isNative);
    if(!enabled)return;
    return()=>{stopUnifiedPushListeners();};
  },[enabled,install]);
  const enable=useCallback(async()=>{
    setError("");setMessage("");
    try { await install(); }
    catch(e){setError(e instanceof Error?e.message:"Push notifications could not be enabled.");}
  },[install]);
  return {native,message,error,enable};
}
