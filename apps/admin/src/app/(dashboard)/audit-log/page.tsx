"use client";

import { useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Search, ChevronLeft, ChevronRight } from "lucide-react";
import { formatDate } from "@/lib/utils";
import type { AuditLogEntry } from "@/types";

const ACTION_LABELS: Record<string, { label: string; color: string }> = {
  "email.promotion": { label: "Promotion", color: "bg-purple-100 text-purple-700" },
  "email.broadcast": { label: "Broadcast", color: "bg-blue-100 text-blue-700" },
  "email.re_engagement": { label: "Re-engagement", color: "bg-yellow-100 text-yellow-700" },
  "email.suppress": { label: "Suppression", color: "bg-red-100 text-red-700" },
  "user.role_change": { label: "Role Change", color: "bg-orange-100 text-orange-700" },
  "user.preferences_override": { label: "Prefs Override", color: "bg-teal-100 text-teal-700" },
  "hot_games.trigger": { label: "Hot Games", color: "bg-amber-100 text-amber-700" },
  "notification.broadcast": { label: "Notification", color: "bg-indigo-100 text-indigo-700" },
};

export default function AuditLogPage() {
  const { getToken } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("all");
  const [daysFilter, setDaysFilter] = useState("30");
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const handleSearch = (value: string) => {
    setSearch(value);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setDebouncedSearch(value);
      setPage(1);
    }, 300);
  };

  const { data, isLoading } = useQuery({
    queryKey: ["audit-log", page, debouncedSearch, actionFilter, daysFilter],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { page, limit: 20 };
      if (debouncedSearch) params.search = debouncedSearch;
      if (actionFilter !== "all") params.action = actionFilter;
      if (daysFilter !== "all") params.days = parseInt(daysFilter);
      return (await adminApi.getAuditLog(token!, params)).data as {
        logs: AuditLogEntry[]; total: number; page: number; totalPages: number;
      };
    },
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold">Audit Log</h1>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Search by admin or action..." value={search} onChange={(e) => handleSearch(e.target.value)} className="pl-9" />
            </div>
            <Select value={actionFilter} onValueChange={(v) => { setActionFilter(v); setPage(1); }}>
              <SelectTrigger className="w-[160px]"><SelectValue placeholder="Action" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Actions</SelectItem>
                {Object.entries(ACTION_LABELS).map(([key, { label }]) => (
                  <SelectItem key={key} value={key}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={daysFilter} onValueChange={(v) => { setDaysFilter(v); setPage(1); }}>
              <SelectTrigger className="w-[140px]"><SelectValue placeholder="Period" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7">Last 7 days</SelectItem>
                <SelectItem value="30">Last 30 days</SelectItem>
                <SelectItem value="90">Last 90 days</SelectItem>
                <SelectItem value="all">All time</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : (
            <>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Admin</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data?.logs.map((log) => {
                    const actionInfo = ACTION_LABELS[log.action];
                    return (
                      <TableRow key={log.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setSelected(log)}>
                        <TableCell className="text-sm text-muted-foreground whitespace-nowrap">{formatDate(log.createdAt)}</TableCell>
                        <TableCell className="text-sm">
                          <span className="font-medium">{log.admin ? `${log.admin.firstName} ${log.admin.lastName}` : "API key or deleted admin"}</span>
                        </TableCell>
                        <TableCell>
                          <Badge className={actionInfo?.color || "bg-gray-100 text-gray-700"} variant="secondary">
                            {actionInfo?.label || log.action}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {log.targetType ? `${log.targetType}` : "—"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[200px] truncate">
                          {log.details ? JSON.stringify(log.details) : "—"}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {data?.logs.length === 0 && (
                    <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-8">No audit logs found</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
              </div>

              {data && data.totalPages > 1 && (
                <div className="flex items-center justify-between mt-4 pt-4 border-t">
                  <p className="text-sm text-muted-foreground">Page {data.page} of {data.totalPages} ({data.total} entries)</p>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                      <ChevronLeft className="h-4 w-4" /> Prev
                    </Button>
                    <Button variant="outline" size="sm" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>
                      Next <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Detail panel */}
      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent className="sm:max-w-md overflow-y-auto">
          {selected && (() => {
            const actionInfo = ACTION_LABELS[selected.action];
            return (
              <>
                <SheetHeader>
                  <SheetTitle className="flex items-center gap-2">
                    <Badge className={actionInfo?.color || "bg-gray-100 text-gray-700"} variant="secondary">
                      {actionInfo?.label || selected.action}
                    </Badge>
                  </SheetTitle>
                </SheetHeader>
                <div className="mt-6 space-y-5">
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Date</p>
                    <p className="text-sm">{formatDate(selected.createdAt)}</p>
                  </div>
                  <Separator />
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Admin</p>
                    <p className="text-sm font-medium">{selected.admin ? `${selected.admin.firstName} ${selected.admin.lastName}` : "API key or deleted admin"}</p>
                    {selected.admin && <p className="text-xs text-muted-foreground">{selected.admin.email}</p>}
                  </div>
                  <Separator />
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Action</p>
                    <p className="text-sm font-mono">{selected.action}</p>
                  </div>
                  {selected.targetType && (
                    <>
                      <Separator />
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">Target</p>
                        <p className="text-sm">Type: <span className="font-medium">{selected.targetType}</span></p>
                        {selected.targetId && <p className="text-sm font-mono text-xs mt-1">{selected.targetId}</p>}
                      </div>
                    </>
                  )}
                  {selected.details && (
                    <>
                      <Separator />
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">Details</p>
                        <pre className="text-xs bg-muted p-3 rounded-md overflow-x-auto whitespace-pre-wrap break-all">
                          {JSON.stringify(selected.details, null, 2)}
                        </pre>
                      </div>
                    </>
                  )}
                  {selected.ipAddress && (
                    <>
                      <Separator />
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">IP Address</p>
                        <p className="text-sm font-mono">{selected.ipAddress}</p>
                      </div>
                    </>
                  )}
                  <Separator />
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Entry ID</p>
                    <p className="text-xs font-mono text-muted-foreground">{selected.id}</p>
                  </div>
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>
    </div>
  );
}
