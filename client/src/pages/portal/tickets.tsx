import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import PortalLayout from "@/components/layout/portal-layout";
import { ServiceTicketsWorkspace } from "@/components/service-tickets/service-tickets-workspace";
import { Button } from "@/components/ui/button";

type PortalAccount = { id: number; status: string };

export default function PortalTicketsPage() {
  const account = useQuery<PortalAccount>({
    queryKey: ["/api/portal/me"],
    retry: false,
  });
  if (account.isLoading) return <PortalLayout><div className="rounded-lg border border-slate-200 bg-white p-6" aria-label="Loading account"><div className="h-5 w-48 animate-pulse rounded bg-slate-100" /><div className="mt-4 h-20 animate-pulse rounded bg-slate-100" /></div></PortalLayout>;
  if (account.isError || !account.data) return <PortalLayout><div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"><AlertTriangle className="mr-2 inline h-4 w-4" />Your carrier account could not be checked. Sign in again to view service tickets.<div className="mt-3"><Button variant="outline" onClick={() => window.location.assign("/portal/login")}>Sign in</Button></div></div></PortalLayout>;
  return <PortalLayout><ServiceTicketsWorkspace role="carrier" /></PortalLayout>;
}
