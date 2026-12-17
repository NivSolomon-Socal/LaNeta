"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Server, Database, HardDrive, Clock, Mail, Wifi } from "lucide-react";
import type { SystemHealth } from "@/types";
import { isForbidden } from "@/lib/http-errors";

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function SystemPage() {
  const { getToken } = useAuth();

  const { data: health, isLoading, error } = useQuery({
    queryKey: ["system-health"],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getSystemHealth(token!)).data as SystemHealth;
    },
    refetchInterval: 15000,
    // A 403 (System Health is superadmin only) won't change by retrying.
    retry: (count, err) => !isForbidden(err) && count < 3,
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl md:text-3xl font-bold">System Health</h1>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-48" />)}
        </div>
      </div>
    );
  }

  if (!health) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl md:text-3xl font-bold">System Health</h1>
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {isForbidden(error)
              ? "System Health is available to superadmins only."
              : "Couldn't load system health. It will retry automatically."}
          </CardContent>
        </Card>
      </div>
    );
  }

  const heapPercent = health.server.memory.heapTotal > 0
    ? (health.server.memory.heapUsed / health.server.memory.heapTotal) * 100
    : 0;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold">System Health</h1>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Server */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Server className="h-4 w-4" /> Server</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-y-2 text-sm">
              <span className="text-muted-foreground">Uptime</span>
              <span className="font-medium">{formatUptime(health.server.uptime)}</span>
              <span className="text-muted-foreground">Node.js</span>
              <span>{health.server.nodeVersion}</span>
              <span className="text-muted-foreground">Environment</span>
              <Badge variant="outline" className="w-fit">{health.server.env}</Badge>
            </div>
          </CardContent>
        </Card>

        {/* Memory */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><HardDrive className="h-4 w-4" /> Memory</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="flex justify-between text-sm mb-1">
                <span className="text-muted-foreground">Heap Used</span>
                <span>{formatBytes(health.server.memory.heapUsed)} / {formatBytes(health.server.memory.heapTotal)}</span>
              </div>
              <Progress value={heapPercent} className="h-2" />
            </div>
            <div className="text-sm">
              <span className="text-muted-foreground">RSS: </span>
              <span>{formatBytes(health.server.memory.rss)}</span>
            </div>
          </CardContent>
        </Card>

        {/* Redis */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Database className="h-4 w-4" /> Redis</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Badge variant={health.redis.connected ? "default" : "destructive"}>
              {health.redis.connected ? "Connected" : "Disconnected"}
            </Badge>
            {health.redis.connected && !health.redis.error && (
              <div className="grid grid-cols-2 gap-y-2 text-sm">
                <span className="text-muted-foreground">Version</span>
                <span>{health.redis.version}</span>
                <span className="text-muted-foreground">Clients</span>
                <span>{health.redis.connectedClients}</span>
                <span className="text-muted-foreground">Memory</span>
                <span>{health.redis.usedMemory}</span>
              </div>
            )}
          </CardContent>
        </Card>

        {/* PostgreSQL */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Database className="h-4 w-4" /> PostgreSQL</CardTitle>
          </CardHeader>
          <CardContent>
            <Badge variant={health.postgres.connected ? "default" : "destructive"}>
              {health.postgres.connected ? "Connected" : "Disconnected"}
            </Badge>
            {health.postgres.error && (
              <p className="text-xs text-red-500 mt-2">{health.postgres.error}</p>
            )}
          </CardContent>
        </Card>

        {/* Schedulers */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Clock className="h-4 w-4" /> Schedulers</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-sm font-medium">Top Events Scheduler</p>
              <div className="flex items-center gap-2 mt-1">
                <Badge variant={health.scheduler.topEvents.isActive ? "default" : "secondary"}>
                  {health.scheduler.topEvents.isActive ? "Active" : "Inactive"}
                </Badge>
                {health.scheduler.topEvents.isRunning && (
                  <Badge className="bg-yellow-100 text-yellow-700">Running</Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1">{health.scheduler.topEvents.schedule}</p>
            </div>
            <Separator />
            <div>
              <p className="text-sm font-medium">Digest & Email Schedulers</p>
              <Badge variant={health.scheduler.digest.isActive ? "default" : "secondary"} className="mt-1">
                {health.scheduler.digest.isActive ? "Active" : "Inactive"}
              </Badge>
              <p className="text-xs text-muted-foreground mt-1">{health.scheduler.digest.schedule}</p>
              <p className="text-xs text-muted-foreground">TZ: {health.scheduler.digest.timezone}</p>
            </div>
          </CardContent>
        </Card>

        {/* Email Queue */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Mail className="h-4 w-4" /> Email Queue (BullMQ)</CardTitle>
          </CardHeader>
          <CardContent>
            {health.emailQueue.available ? (
              <div className="grid grid-cols-2 gap-y-2 text-sm">
                <span className="text-muted-foreground">Waiting</span>
                <span className="font-medium">{health.emailQueue.waiting}</span>
                <span className="text-muted-foreground">Active</span>
                <span className="font-medium">{health.emailQueue.active}</span>
                <span className="text-muted-foreground">Completed</span>
                <span className="font-medium">{health.emailQueue.completed}</span>
                <span className="text-muted-foreground">Failed</span>
                <span className="font-medium text-red-600">{health.emailQueue.failed}</span>
              </div>
            ) : (
              <Badge variant="destructive">Unavailable</Badge>
            )}
          </CardContent>
        </Card>

        {/* Sockets */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Wifi className="h-4 w-4" /> WebSocket Connections</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-y-2 text-sm">
              <span className="text-muted-foreground">Online Users</span>
              <span className="font-medium">{health.sockets.onlineUsers}</span>
              <span className="text-muted-foreground">Total Connections</span>
              <span className="font-medium">{health.sockets.totalConnections}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
