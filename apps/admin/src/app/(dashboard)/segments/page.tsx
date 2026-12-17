"use client";

import { useState, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FeatureButton } from "@/components/feature";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ChevronLeft, ChevronRight, RefreshCw, UserX, Search } from "lucide-react";
import { formatRelativeTime } from "@/lib/utils";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import type { SegmentCounts, User, Segment } from "@/types";

const SEGMENT_CONFIG: Record<Segment, { label: string; color: string; badgeClass: string }> = {
  active: { label: "Active", color: "#22c55e", badgeClass: "bg-green-100 text-green-700" },
  cooling: { label: "Cooling", color: "#f59e0b", badgeClass: "bg-yellow-100 text-yellow-700" },
  dead: { label: "Dead", color: "#ef4444", badgeClass: "bg-red-100 text-red-700" },
};

function SegmentUserList({ segment }: { segment: Segment }) {
  const { getToken } = useAuth();
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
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
    queryKey: ["segment-users", segment, page, debouncedSearch],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { page, limit: 20 };
      if (debouncedSearch) params.search = debouncedSearch;
      const res = await adminApi.getSegmentUsers(token!, segment, params);
      return res.data as { users: User[]; total: number; page: number; totalPages: number };
    },
  });

  if (isLoading) return <div className="space-y-3">{[...Array(3)].map((_, i) => <Skeleton key={i} className="h-12" />)}</div>;

  return (
    <>
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input placeholder="Search by name or email..." value={search} onChange={(e) => handleSearch(e.target.value)} className="pl-9 max-w-sm" />
      </div>
      <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Email</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Last Active</TableHead>
            <TableHead>Joined</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data?.users.map((user) => (
            <TableRow key={user.id} className="cursor-pointer hover:bg-muted/50" onClick={() => router.push(`/users/${user.id}`)}>
              <TableCell className="text-sm">{user.email}</TableCell>
              <TableCell className="text-sm">{user.firstName} {user.lastName}</TableCell>
              <TableCell><Badge variant="outline" className="capitalize">{user.role}</Badge></TableCell>
              <TableCell className="text-sm text-muted-foreground">{formatRelativeTime(user.lastSignedInAt)}</TableCell>
              <TableCell className="text-sm text-muted-foreground">{formatRelativeTime(user.createdAt)}</TableCell>
            </TableRow>
          ))}
          {data?.users.length === 0 && (
            <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-8">No users in this segment</TableCell></TableRow>
          )}
        </TableBody>
      </Table>
      </div>
      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-between mt-4 pt-4 border-t">
          <p className="text-sm text-muted-foreground">Page {data.page} of {data.totalPages} ({data.total} users)</p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
            <Button variant="outline" size="sm" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </div>
      )}
    </>
  );
}

export default function SegmentsPage() {
  const { getToken } = useAuth();

  const { data: segments, isLoading } = useQuery({
    queryKey: ["segments"],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getSegments(token!)).data as SegmentCounts;
    },
    refetchInterval: 30000,
  });

  const reEngageMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.triggerReEngagement(token!);
    },
    onSuccess: () => toast.success("Re-engagement triggered for cooling users"),
    onError: (err) => toast.error(errorMessage(err, "Failed to trigger re-engagement")),
  });

  const suppressMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.triggerSuppression(token!);
    },
    onSuccess: (res) => toast.success(`${res.data.suppressed || 0} dead users suppressed`),
    onError: (err) => toast.error(errorMessage(err, "Failed to trigger suppression")),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h1 className="text-3xl font-bold">Segments</h1>
        <Skeleton className="h-64" />
      </div>
    );
  }

  const chartData = segments
    ? (["active", "cooling", "dead"] as Segment[]).map((s) => ({
        name: SEGMENT_CONFIG[s].label,
        value: segments[s],
        color: SEGMENT_CONFIG[s].color,
      }))
    : [];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold">Engagement Segments</h1>

      {/* Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader><CardTitle className="text-base">Distribution</CardTitle></CardHeader>
          <CardContent>
            <div className="flex flex-col sm:flex-row items-center gap-4 sm:gap-8">
              <div className="w-36 h-36 sm:w-48 sm:h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={chartData} cx="50%" cy="50%" innerRadius={50} outerRadius={80} dataKey="value" paddingAngle={2}>
                      {chartData.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-3">
                {(["active", "cooling", "dead"] as Segment[]).map((s) => (
                  <div key={s} className="flex items-center gap-3">
                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: SEGMENT_CONFIG[s].color }} />
                    <span className="text-sm font-medium w-16">{SEGMENT_CONFIG[s].label}</span>
                    <Badge className={SEGMENT_CONFIG[s].badgeClass}>{segments?.[s] || 0}</Badge>
                  </div>
                ))}
                <div className="pt-2 border-t">
                  <span className="text-sm font-medium">Total: {segments?.total || 0}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Quick Actions</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-sm font-medium mb-1">Re-engage Cooling Users</p>
              <p className="text-xs text-muted-foreground mb-2">Send re-engagement emails to users who received but did not open recent emails</p>
              <FeatureButton feature="emailSends" variant="outline" size="sm" onClick={() => reEngageMutation.mutate()} disabled={reEngageMutation.isPending}>
                <RefreshCw className="h-4 w-4 mr-2" /> {reEngageMutation.isPending ? "Running..." : "Trigger Re-engagement"}
              </FeatureButton>
            </div>
            <div>
              <p className="text-sm font-medium mb-1">Suppress Dead Users</p>
              <p className="text-xs text-muted-foreground mb-2">Disable alerts for dead users (users with 5+ consecutive unopened emails are suppressed by the weekly job)</p>
              <Button variant="outline" size="sm" className="text-destructive" onClick={() => suppressMutation.mutate()} disabled={suppressMutation.isPending}>
                <UserX className="h-4 w-4 mr-2" /> {suppressMutation.isPending ? "Running..." : "Trigger Suppression"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Segment tabs with user lists */}
      <Card>
        <CardContent className="pt-6">
          <Tabs defaultValue="active">
            <TabsList>
              {(["active", "cooling", "dead"] as Segment[]).map((s) => (
                <TabsTrigger key={s} value={s} className="capitalize">
                  {SEGMENT_CONFIG[s].label} ({segments?.[s] || 0})
                </TabsTrigger>
              ))}
            </TabsList>
            {(["active", "cooling", "dead"] as Segment[]).map((s) => (
              <TabsContent key={s} value={s} className="mt-4">
                <SegmentUserList segment={s} />
              </TabsContent>
            ))}
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
