"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import {
  Dialog, DialogContent,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  LayoutDashboard, Users, Mail, PieChart, Flame, Bell, Activity, ScrollText, FileBarChart, Headset, Search, MessageCircle, FileText,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { featureReason, isFeatureEnabled, type FeatureId } from "@/lib/features";

const pages = [
  { name: "Dashboard", href: "/", icon: LayoutDashboard, feature: "dashboardStats" as FeatureId },
  { name: "Users", href: "/users", icon: Users, feature: "users" as FeatureId },
  { name: "Emails", href: "/emails", icon: Mail, feature: "emailLogs" as FeatureId },
  { name: "Email Templates", href: "/campaigns/templates", icon: FileText, feature: "emailTemplates" as FeatureId },
  { name: "Segments", href: "/segments", icon: PieChart, feature: "segments" as FeatureId },
  { name: "Hot Games", href: "/hot-games", icon: Flame, feature: "hotGames" as FeatureId },
  { name: "Notifications", href: "/notifications", icon: Bell, feature: "notifications" as FeatureId },
  { name: "Comments", href: "/comments", icon: MessageCircle, feature: "comments" as FeatureId },
  { name: "Reports", href: "/reports", icon: FileBarChart, feature: "reports" as FeatureId },
  { name: "Support", href: "/support", icon: Headset, feature: "support" as FeatureId },
  { name: "System Health", href: "/system", icon: Activity, feature: "system" as FeatureId },
  { name: "Audit Log", href: "/audit-log", icon: ScrollText, feature: "auditLog" as FeatureId },
];

interface SearchUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  imageUrl: string | null;
  role: string;
}

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<SearchUser[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const router = useRouter();
  const { getToken } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);

  // Cmd+K listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Search users on query change (debounced). The cleanup drops the pending timer
  // and marks an in-flight request stale, so an older query can't overwrite the list.
  useEffect(() => {
    if (query.length < 2) {
      setUsers([]);
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const token = await getToken();
        if (!token || stale) return;
        const res = await adminApi.search(token, query);
        if (!stale) setUsers(res.data.users || []);
      } catch {
        if (!stale) setUsers([]);
      }
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, getToken]);

  // Reset state on open/close
  useEffect(() => {
    if (open) {
      setQuery("");
      setUsers([]);
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  // Build items list
  const filteredPages = query
    ? pages.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
    : pages;

  const allItems: { type: "page" | "user"; data: (typeof pages)[0] | SearchUser }[] = [
    ...filteredPages.map((p) => ({ type: "page" as const, data: p })),
    ...users.map((u) => ({ type: "user" as const, data: u })),
  ];

  // Reset selected index when items change
  useEffect(() => {
    setSelectedIndex(0);
  }, [filteredPages.length, users.length]);

  const navigate = useCallback((item: (typeof allItems)[0]) => {
    if (item.type === "page") {
      const page = item.data as (typeof pages)[0];
      // A disabled feature's page stays listed but can't be opened (Enter does nothing).
      if (!isFeatureEnabled(page.feature)) return;
      setOpen(false);
      router.push(page.href);
    } else {
      setOpen(false);
      router.push(`/users/${(item.data as SearchUser).id}`);
    }
  }, [router]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => Math.min(prev + 1, allItems.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === "Enter" && allItems[selectedIndex]) {
      e.preventDefault();
      navigate(allItems[selectedIndex]);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="p-0 max-w-lg gap-0 [&>button]:hidden">
        <div className="border-b px-3 flex items-center gap-2">
          <Search className="h-4 w-4 text-muted-foreground shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search pages and users..."
            className="flex-1 h-12 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>

        <div className="max-h-72 overflow-y-auto py-2">
          {filteredPages.length > 0 && (
            <div>
              <p className="px-3 py-1.5 text-xs font-medium text-muted-foreground">Pages</p>
              {filteredPages.map((page, i) => {
                const idx = i;
                const Icon = page.icon;
                return (
                  <button
                    key={page.href}
                    onClick={() => navigate({ type: "page", data: page })}
                    disabled={!isFeatureEnabled(page.feature)}
                    title={isFeatureEnabled(page.feature) ? undefined : featureReason(page.feature)}
                    className={cn(
                      "w-full flex items-center gap-3 px-3 py-2 text-sm hover:bg-muted transition-colors",
                      selectedIndex === idx && "bg-muted",
                      !isFeatureEnabled(page.feature) && "cursor-not-allowed opacity-50 hover:bg-transparent"
                    )}
                  >
                    <Icon className="h-4 w-4 text-muted-foreground" />
                    {page.name}
                  </button>
                );
              })}
            </div>
          )}

          {users.length > 0 && (
            <div>
              <p className="px-3 py-1.5 text-xs font-medium text-muted-foreground mt-1">Users</p>
              {users.map((user, i) => {
                const idx = filteredPages.length + i;
                return (
                  <button
                    key={user.id}
                    onClick={() => navigate({ type: "user", data: user })}
                    className={cn(
                      "w-full flex items-center gap-3 px-3 py-2 text-sm hover:bg-muted transition-colors",
                      selectedIndex === idx && "bg-muted"
                    )}
                  >
                    <Avatar className="h-6 w-6">
                      <AvatarImage src={user.imageUrl || undefined} />
                      <AvatarFallback className="text-xs">{user.firstName?.[0] || user.email[0].toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <div className="text-left flex-1 min-w-0">
                      <p className="truncate">{user.firstName} {user.lastName}</p>
                      <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                    </div>
                    <span className="text-xs text-muted-foreground capitalize">{user.role}</span>
                  </button>
                );
              })}
            </div>
          )}

          {query.length >= 2 && filteredPages.length === 0 && users.length === 0 && (
            <p className="px-3 py-6 text-sm text-muted-foreground text-center">No results found</p>
          )}
        </div>

        <div className="border-t px-3 py-2 flex items-center gap-4 text-xs text-muted-foreground">
          <span><kbd className="px-1.5 py-0.5 rounded bg-muted font-mono text-[10px]">↑↓</kbd> navigate</span>
          <span><kbd className="px-1.5 py-0.5 rounded bg-muted font-mono text-[10px]">↵</kbd> select</span>
          <span><kbd className="px-1.5 py-0.5 rounded bg-muted font-mono text-[10px]">esc</kbd> close</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
