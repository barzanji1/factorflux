import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { request, portalPath, type Dashboard, type Page, type Submission, type DocumentItem, type ClientNote, type NotificationItem, type Profile } from "./api";

export const keys = {
  dashboard:["client-portal","dashboard"] as const, profile:["client-portal","profile"] as const,
  submissions:(page:number,search="")=>search?["client-portal","submissions",page,search] as const:["client-portal","submissions",page] as const,
  submission:(id:number)=>["client-portal","submission",id] as const,
  documents:(id:number,page:number)=>["client-portal","documents",id,page] as const,
  notes:(id:number,page:number)=>["client-portal","notes",id,page] as const,
  notifications:(page:number)=>["client-portal","notifications",page] as const,
  options:["client-portal","options"] as const,
  brokers:(loadType:string,search:string,page:number)=>["client-portal","brokers",loadType,search,page] as const,
  branches:(id:number,page:number)=>["client-portal","branches",id,page] as const
};
export const dashboardQuery=()=>({queryKey:keys.dashboard,queryFn:({signal}:{signal:AbortSignal})=>request<Dashboard>(portalPath("/dashboard"),{signal}),retry:1});
export function useDashboard(){return useQuery(dashboardQuery());}
export function useProfile(){return useQuery({queryKey:keys.profile,queryFn:()=>request<Profile>("/api/client/profile"),retry:1});}
export const submissionsQuery=(page:number,search="")=>({queryKey:keys.submissions(page,search),queryFn:({signal}:{signal:AbortSignal})=>request<Page<Submission>>(portalPath(`/submissions?page=${page}${search?`&search=${encodeURIComponent(search)}`:""}`),{signal}),retry:1});
export function useSubmissions(page:number,search=""){return useQuery(submissionsQuery(page,search));}
export function useSubmission(id:number){return useQuery({queryKey:keys.submission(id),queryFn:()=>request<Submission>(portalPath(`/submissions/${id}`)),enabled:id>0,retry:1});}
export function useDocuments(id:number,page:number){return useQuery({queryKey:keys.documents(id,page),queryFn:()=>request<Page<DocumentItem>>(portalPath(`/submissions/${id}/documents?page=${page}`)),enabled:id>0,retry:1});}
export function useNotes(id:number,page:number){return useQuery({queryKey:keys.notes(id,page),queryFn:()=>request<Page<ClientNote>>(portalPath(`/submissions/${id}/notes?page=${page}`)),enabled:id>0,retry:1});}
export function notificationQuery(page: number) {
  return {
    queryKey: keys.notifications(page),
    queryFn: ({ signal }: { signal: AbortSignal }) => request<Page<NotificationItem> & { unreadCount: number }>(`/api/client/notifications?page=${page}`, { signal }),
    retry: 1,
  };
}
export function useNotifications(page: number) { return useQuery(notificationQuery(page)); }
export function useOptions(){return useQuery({queryKey:keys.options,queryFn:()=>request<{loadTypes:string[];bankAccounts:{id:number;label:string}[]}>(portalPath("/submission-options")),retry:1});}
export function useBrokers(loadType:string,search:string,page:number,enabled=true){return useQuery({queryKey:keys.brokers(loadType,search,page),queryFn:()=>request<Page<{id:number;name:string}>&{frequent:{id:number;name:string}[]}>(portalPath(`/brokers?loadType=${loadType}&search=${encodeURIComponent(search)}&page=${page}`)),enabled:enabled&&!!loadType,retry:1});}
export function useBranches(id:number,page:number,enabled=true){return useQuery({queryKey:keys.branches(id,page),queryFn:()=>request<Page<{id:number;name:string}>>(portalPath(`/brokers/${id}/branches?page=${page}`)),enabled:enabled&&id>0,retry:1});}
export function useMarkRead(){const qc=useQueryClient();return useMutation({mutationFn:(id:number)=>request(`/api/client/notifications/${id}/read`,{method:"PATCH"}),onSuccess:()=>qc.invalidateQueries({queryKey:["client-portal","notifications"]})});}
export function useAddNote(id:number){const qc=useQueryClient();return useMutation({mutationFn:(message:string)=>request(portalPath(`/submissions/${id}/notes`),{method:"POST",body:JSON.stringify({message})}),onSuccess:()=>qc.invalidateQueries({queryKey:["client-portal","notes",id]})});}
