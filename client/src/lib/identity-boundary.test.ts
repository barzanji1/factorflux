import test from 'node:test';
import assert from 'node:assert/strict';
import { installIdentityBoundary, resetBrowserIdentity } from './identity-boundary';

for (const platform of ['desktop','mobile','native']) {
  test(`${platform}: account changes remove hints, stop other tabs and discard restored pages`,async t=>{
    const values=new Map([['user','old'],['ff-client-portal','1'],['ff-access-role','carrier'],['ff-client-session','old'],['isAuthenticated','true'],['theme','dark']]);
    const events=new EventTarget();
    const style={visibility:'visible'};
    let destination='',reloads=0;
    const storage={getItem:(key:string)=>values.get(key)??null,removeItem:(key:string)=>values.delete(key),setItem:(k:string,v:string)=>values.set(k,v)};
    const globals={window:Object.assign(events,{Capacitor:{isNativePlatform:()=>platform==='native'},localStorage:storage}),localStorage:storage,
      document:{documentElement:{style}},location:{pathname:'/portal/profile',replace:(url:string)=>destination=url,reload:()=>reloads++}};
    for(const [k,value] of Object.entries(globals)){
      const saved=Object.getOwnPropertyDescriptor(globalThis,k);
      Object.defineProperty(globalThis,k,{configurable:true,value});
      t.after(()=>{if(saved)Object.defineProperty(globalThis,k,saved);else Reflect.deleteProperty(globalThis,k)});
    }
    if(platform==='native')values.set('CapacitorStorage.ff-client-session','legacy');
    installIdentityBoundary();await resetBrowserIdentity();
    assert.deepEqual([...values.keys()].sort(),['ff-identity-epoch','theme']);
    events.dispatchEvent(Object.assign(new Event('storage'),{key:'ff-identity-epoch'}));
    assert.equal(destination,'/login');assert.equal(style.visibility,'hidden');
    style.visibility='visible';events.dispatchEvent(Object.assign(new Event('pagehide'),{persisted:true}));
    assert.equal(style.visibility,'hidden');events.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
    assert.equal(reloads,1);
  });
}
