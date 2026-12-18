import { Link, useLocation } from "wouter";
import { LogOut, FileText, LayoutDashboard, PlusCircle, UserRound, MessageCircle, ClipboardList } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { TpfLogo } from "@/components/brand/tpf-logo";
import { cn } from "@/lib/utils";

interface PortalUser {
  id: number;
  email: string;
  companyName: string;
  mcNumber?: string;
  dotNumber?: string;
  status: string;
}

interface PortalLayoutProps {
  children: React.ReactNode;
}

interface PortalChatSummary {
  unreadCount?: number;
  unread?: number;
  unreadMessages?: number;
  agent?: { name?: string; avatar?: string; avatarUrl?: string };
}

export default function PortalLayout({ children }: PortalLayoutProps) {
  const [location] = useLocation();
  const queryClient = useQueryClient();

  const { data: me } = useQuery<PortalUser>({
    queryKey: ["/api/portal/me"],
    retry: false,
  });

  const { data: chatSummary } = useQuery<PortalChatSummary>({
    queryKey: ["/api/portal/chat"],
    enabled: !!me,
    refetchInterval: 5000,
    retry: false,
  });

  const unreadMessages = Math.max(
    0,
    Number(chatSummary?.unreadCount ?? chatSummary?.unreadMessages ?? chatSummary?.unread ?? 0),
  );

  const logoutMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/portal/logout", { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error("Sign out failed. Try again.");
      const { resetBrowserIdentity } = await import("@/lib/identity-boundary");
      await resetBrowserIdentity();
    },
    onSuccess: () => {
      queryClient.clear();
      window.location.href = "/portal/login";
    },
  });

  const navLinks = [
    { href: "/portal/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/portal/submit",    label: "Submit Invoice", icon: PlusCircle },
    { href: "/portal/submissions", label: "My Submissions", icon: FileText },
    { href: "/portal/tickets", label: "Service Tickets", icon: ClipboardList },
    { href: "/portal/chat", label: "Messages", icon: MessageCircle },
    { href: "/portal/profile", label: "Profile", icon: UserRound },
  ];

  return (
    <div className="ff-portal-shell min-h-[100dvh] bg-[#d4d0c8] text-[#1a1a1a]">
      <header className="sticky top-0 z-40 border-b-2 border-[#808080] bg-[#c0c0c0]">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/portal/dashboard" className="flex items-center gap-2">
            <TpfLogo
              showWordmark={false}
              markSrc="/images/tpf-logo.png"
              markClassName="h-9 w-9"
            />
            <span className="text-sm font-bold text-[#1a1a1a]">Trucking Pros Financial</span>
            <span className="hidden text-xs text-[#444] sm:inline">— TPF</span>
          </Link>

          <nav className="hidden sm:flex items-center gap-1">
            {navLinks.map((link) => (
              <Link key={link.href} href={link.href}
                  className={cn(
                    "bevel-button flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-sm font-medium transition-colors",
                    location === link.href || location.startsWith(link.href)
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  )}
                >
                  <link.icon className="h-4 w-4" />
                  <span>{link.label}</span>
                  {link.href === "/portal/chat" && unreadMessages > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] leading-none text-white">
                      {unreadMessages > 99 ? "99+" : unreadMessages}
                    </span>
                  )}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            {me && (
              <span className="hidden sm:block text-xs text-slate-500 truncate max-w-[140px]">
                {me.companyName}
              </span>
            )}
              <Button
              variant="ghost"
              size="sm"
               className="gap-1.5"
              onClick={() => logoutMutation.mutate()}
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>

        {/* Mobile nav */}
        <div className="sm:hidden border-t border-slate-100 flex">
          {navLinks.map((link) => (
            <Link key={link.href} href={link.href} className={cn(
                "flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition-colors",
                location === link.href ? "bg-[#dff5f6] text-[#098b9f]" : "text-[#444]"
              )}>
                <link.icon className="h-4 w-4" />
                <span className="relative">
                  {link.label.split(" ")[0]}
                  {link.href === "/portal/chat" && unreadMessages > 0 && (
                    <span className="absolute -right-3 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-0.5 text-[8px] leading-none text-white">
                      {unreadMessages > 9 ? "9+" : unreadMessages}
                    </span>
                  )}
                </span>
            </Link>
          ))}
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6">
        {children}
      </main>
    </div>
  );
}
