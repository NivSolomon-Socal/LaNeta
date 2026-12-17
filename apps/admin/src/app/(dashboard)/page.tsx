"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import StatsCard from "@/components/dashboard/StatsCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Users, Wifi, Bell, UserPlus, CheckCircle } from "lucide-react";
import { formatRelativeTime } from "@/lib/utils";
import { isFeatureEnabled } from "@/lib/features";
import { FeatureArea } from "@/components/feature";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import type { Stats, SegmentCounts, EmailStats, User, DailyStatsSnapshot } from "@/types";
import {
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip,
  AreaChart, Area, LineChart, Line, XAxis, YAxis, CartesianGrid,
} from "recharts";

const SEGMENT_COLORS = { active: "#22c55e", cooling: "#f59e0b", dead: "#ef4444" };

export default function DashboardPage() {
  const { getToken } = useAuth();
  const [trendDays, setTrendDays] = useState(30);

  const { data: stats, isLoading } = useQuery({
    queryKey: ["stats"],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getStats(token!)).data as Stats;
    },
    refetchInterval: 30000,
  });

  const { data: segments } = useQuery({
    queryKey: ["segments"],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getSegments(token!)).data as SegmentCounts;
    },
    refetchInterval: 30000,
  });

  const { data: emailStats } = useQuery({
    queryKey: ["email-stats"],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getEmailStats(token!)).data as EmailStats;
    },
    refetchInterval: 60000,
  });

  const { data: trendsData } = useQuery({
    queryKey: ["stats-trends", trendDays],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getStatsTrends(token!, trendDays);
      return res.data.snapshots as DailyStatsSnapshot[];
    },
    refetchInterval: 300000,
    enabled: isFeatureEnabled("statsTrends"),
  });

  const trendChartData = (trendsData || []).map((s) => ({
    ...s,
    date: new Date(s.date).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
  }));

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl md:text-3xl font-bold">Dashboard</h1>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-32 rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  const segmentData = segments
    ? [
        { name: "Active", value: segments.active, color: SEGMENT_COLORS.active },
        { name: "Cooling", value: segments.cooling, color: SEGMENT_COLORS.cooling },
        { name: "Dead", value: segments.dead, color: SEGMENT_COLORS.dead },
      ]
    : [];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold">Dashboard</h1>

      {/* Stats row */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatsCard title="Total Users" value={stats?.totalUsers || 0} icon={Users} trend={`+${stats?.newUsersLast30Days || 0} last 30 days`} />
        <StatsCard title="New Users (7d)" value={stats?.newUsersLast7Days || 0} icon={UserPlus} />
        <StatsCard title="Online Now" value={stats?.onlineUsers || 0} icon={Wifi} />
        <StatsCard title="Alerts Enabled" value={stats?.alertsEnabled || 0} icon={Bell} />
      </div>

      {/* Trend charts */}
      {/* While trends are disabled the section stays visible (empty, inert). */}
      {(trendChartData.length > 0 || !isFeatureEnabled("statsTrends")) && (
        <FeatureArea feature="statsTrends">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Trends</h2>
            <Select value={String(trendDays)} onValueChange={(v) => setTrendDays(parseInt(v))}>
              <SelectTrigger className="w-[120px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7">7 days</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
                <SelectItem value="90">90 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card>
              <CardHeader><CardTitle className="text-base">User Growth</CardTitle></CardHeader>
              <CardContent>
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trendChartData}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Area type="monotone" dataKey="totalUsers" stroke="#FF6B35" fill="#FF6B35" fillOpacity={0.1} name="Total" />
                      <Area type="monotone" dataKey="newUsers" stroke="#2DD4A0" fill="#2DD4A0" fillOpacity={0.2} name="New" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Email Volume</CardTitle></CardHeader>
              <CardContent>
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendChartData}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="emailsSent" stroke="#FF6B35" strokeWidth={2} dot={false} name="Sent" />
                      <Line type="monotone" dataKey="emailsDelivered" stroke="#2DD4A0" strokeWidth={2} dot={false} name="Delivered" />
                      <Line type="monotone" dataKey="emailsBounced" stroke="#EF4444" strokeWidth={2} dot={false} name="Bounced" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Engagement Rates</CardTitle></CardHeader>
              <CardContent>
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendChartData}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} unit="%" />
                      <Tooltip />
                      <Line type="monotone" dataKey="openRate" stroke="#FF6B35" strokeWidth={2} dot={false} name="Open %" />
                      <Line type="monotone" dataKey="bounceRate" stroke="#EF4444" strokeWidth={2} dot={false} name="Bounce %" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
        </FeatureArea>
      )}

      {/* Middle row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card>
          <CardHeader><CardTitle className="text-base">Users by Role</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {Object.entries(stats?.usersByRole || {}).map(([role, count]) => (
              <div key={role} className="flex justify-between items-center">
                <span className="capitalize text-sm">{role}</span>
                <Badge variant="secondary">{count as number}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Subscriptions</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {Object.entries(stats?.usersBySubscription || {}).map(([type, count]) => (
              <div key={type} className="flex justify-between items-center">
                <span className="capitalize text-sm">{type}</span>
                <Badge variant="secondary">{count as number}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Quick Stats</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-green-500" />
                <span className="text-sm">Onboarding Done</span>
              </div>
              <span className="font-semibold">{stats?.onboardingCompleted || 0}</span>
            </div>
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-blue-500" />
                <span className="text-sm">New (30d)</span>
              </div>
              <span className="font-semibold">{stats?.newUsersLast30Days || 0}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Segments + Email stats row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {segments && (
          <Card>
            <CardHeader><CardTitle className="text-base">Engagement Segments</CardTitle></CardHeader>
            <CardContent>
              <div className="flex flex-col sm:flex-row items-center gap-4 sm:gap-6">
                <div className="w-32 h-32 sm:w-40 sm:h-40">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={segmentData} cx="50%" cy="50%" innerRadius={40} outerRadius={70} dataKey="value" paddingAngle={2}>
                        {segmentData.map((entry, i) => (
                          <Cell key={i} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-2">
                  {segmentData.map((s) => (
                    <div key={s.name} className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded-full" style={{ backgroundColor: s.color }} />
                      <span className="text-sm">{s.name}</span>
                      <Badge variant="outline" className="ml-auto">{s.value}</Badge>
                    </div>
                  ))}
                  <div className="pt-1 border-t">
                    <span className="text-sm font-medium">Total: {segments.total}</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {emailStats && (
          <Card>
            <CardHeader><CardTitle className="text-base">Email Performance ({emailStats.period})</CardTitle></CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="text-center">
                  <p className="text-2xl font-bold">{emailStats.openRate}%</p>
                  <p className="text-xs text-muted-foreground">Open Rate</p>
                </div>
                <div className="text-center">
                  <p className="text-2xl font-bold">{emailStats.clickRate}%</p>
                  <p className="text-xs text-muted-foreground">Click Rate</p>
                </div>
                <div className="text-center">
                  <p className="text-2xl font-bold">{emailStats.bounceRate}%</p>
                  <p className="text-xs text-muted-foreground">Bounce Rate</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4 pt-4 border-t">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Sent</span>
                  <span className="font-medium">{emailStats.sent}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Delivered</span>
                  <span className="font-medium">{emailStats.delivered}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Opened</span>
                  <span className="font-medium">{emailStats.opened}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Clicked</span>
                  <span className="font-medium">{emailStats.clicked}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Recent users */}
      {stats?.recentUsers && stats.recentUsers.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Recent Users</CardTitle></CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="text-right">Joined</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stats.recentUsers.map((user: User) => (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar className="h-8 w-8">
                          <AvatarImage src={user.imageUrl || undefined} />
                          <AvatarFallback>{user.firstName?.[0] || user.email[0].toUpperCase()}</AvatarFallback>
                        </Avatar>
                        <div>
                          <p className="text-sm font-medium">{user.firstName} {user.lastName}</p>
                          <p className="text-xs text-muted-foreground">{user.email}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell><Badge variant="outline" className="capitalize">{user.role}</Badge></TableCell>
                    <TableCell className="text-right text-sm text-muted-foreground">{formatRelativeTime(user.createdAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
