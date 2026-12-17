"use client";

import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { isFeatureEnabled, type FeatureId } from "@/lib/features";
import { FeatureLink } from "@/components/feature";
import {
  LayoutDashboard,
  Users,
  Bell,
  Flame,
  Mail,
  Send,
  Activity,
  PieChart,
  ScrollText,
  FileBarChart,
  Headset,
  MessageCircle,
  Gift,
  FileText,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";

const navigation: { name: string; href: string; icon: typeof LayoutDashboard; feature: FeatureId }[] = [
  { name: "Dashboard", href: "/", icon: LayoutDashboard, feature: "dashboardStats" },
  { name: "Users", href: "/users", icon: Users, feature: "users" },
  { name: "Emails", href: "/emails", icon: Mail, feature: "emailLogs" },
  { name: "Campaigns", href: "/campaigns", icon: Send, feature: "campaigns" },
  { name: "Email Templates", href: "/campaigns/templates", icon: FileText, feature: "emailTemplates" },
  { name: "Segments", href: "/segments", icon: PieChart, feature: "segments" },
  { name: "Hot Games", href: "/hot-games", icon: Flame, feature: "hotGames" },
  { name: "Notifications", href: "/notifications", icon: Bell, feature: "notifications" },
  { name: "Reports", href: "/reports", icon: FileBarChart, feature: "reports" },
  { name: "Comments", href: "/comments", icon: MessageCircle, feature: "comments" },
  { name: "Rewards", href: "/rewards", icon: Gift, feature: "rewards" },
  { name: "Support", href: "/support", icon: Headset, feature: "support" },
  { name: "System", href: "/system", icon: Activity, feature: "system" },
  { name: "Audit Log", href: "/audit-log", icon: ScrollText, feature: "auditLog" },
];

function SidebarContent({
  isConnected,
  onNavigate,
}: {
  isConnected: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  // The longest matching link is the active one (/campaigns/templates is Email Templates, not Campaigns).
  const activeHref = navigation
    .map((item) => item.href)
    .filter((href) => pathname === href || (href !== "/" && pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];
  const { getToken } = useAuth();

  const { data: supportCount } = useQuery({
    queryKey: ["support-count"],
    queryFn: async () => {
      const token = await getToken();
      if (!token) return 0;
      const res = await adminApi.getSupportCount(token);
      return res.data.open as number;
    },
    refetchInterval: 30000,
    enabled: isFeatureEnabled("support"),
  });

  return (
    <>
      <div className="p-6 border-b border-border">
        <h1 className="text-xl font-bold gradient-text">LA NETA</h1>
        <p className="text-xs text-muted-foreground mt-0.5">Admin Panel</p>
        <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
          {isConnected ? (
            <>
              <Wifi className="h-3 w-3 text-[#2DD4A0]" />
              <span>Live</span>
            </>
          ) : (
            <>
              <WifiOff className="h-3 w-3 text-red-400" />
              <span>Offline</span>
            </>
          )}
        </div>
      </div>
      <nav className="flex-1 space-y-1 px-3 py-4">
        {navigation.map((item) => {
          const Icon = item.icon;
          const isActive = item.href === activeHref;

          return (
            <FeatureLink
              key={item.name}
              feature={item.feature}
              href={item.href}
              navigable
              onClick={onNavigate}
              className={cn(
                "flex items-center px-3 py-2.5 text-sm font-medium rounded-lg transition-colors",
                isActive
                  ? "bg-primary/15 text-primary border border-primary/20"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <Icon className="mr-3 h-5 w-5" />
              <span className="flex-1">{item.name}</span>
              {item.name === "Support" && supportCount ? (
                <span className="ml-auto bg-yellow-500 text-gray-900 text-xs font-bold px-1.5 py-0.5 rounded-full min-w-[20px] text-center">
                  {supportCount}
                </span>
              ) : null}
            </FeatureLink>
          );
        })}
      </nav>
    </>
  );
}

export default function Sidebar({
  isConnected,
  mobileOpen,
  onClose,
}: {
  isConnected: boolean;
  mobileOpen: boolean;
  onClose: () => void;
}) {
  return (
    <>
      {/* Desktop sidebar */}
      <div className="hidden md:flex w-64 bg-card text-card-foreground flex-col min-h-screen shrink-0 border-r border-border">
        <SidebarContent isConnected={isConnected} />
      </div>

      {/* Mobile overlay + drawer */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/50 md:hidden transition-opacity duration-300",
          mobileOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={onClose}
      />
      <div
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 bg-card text-card-foreground flex flex-col md:hidden transition-transform duration-300 ease-in-out",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-muted-foreground hover:text-foreground"
        >
          <X className="h-5 w-5" />
        </button>
        <SidebarContent isConnected={isConnected} onNavigate={onClose} />
      </div>
    </>
  );
}
