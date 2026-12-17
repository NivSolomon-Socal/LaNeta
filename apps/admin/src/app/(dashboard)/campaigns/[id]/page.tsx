"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { ChevronLeft, Pencil, X, Trash2 } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { toast } from "sonner";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import type {
  CampaignRecipient, CampaignStatsResponse, CampaignRecipientStatus,
} from "@/types";

const STATUS_COLOR: Record<string, string> = {
  draft: "bg-gray-100 text-gray-700",
  sending: "bg-blue-100 text-blue-700",
  sent: "bg-green-100 text-green-700",
  failed: "bg-red-100 text-red-700",
  canceled: "bg-orange-100 text-orange-700",
};

const RECIPIENT_STATUS_COLOR: Record<string, string> = {
  pending: "bg-gray-100 text-gray-700",
  queued: "bg-gray-100 text-gray-700",
  sent: "bg-blue-100 text-blue-700",
  delivered: "bg-green-100 text-green-700",
  opened: "bg-emerald-100 text-emerald-700",
  clicked: "bg-emerald-200 text-emerald-800",
  bounced: "bg-red-100 text-red-700",
  failed: "bg-red-100 text-red-700",
};

export default function CampaignDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { getToken } = useAuth();
  const queryClient = useQueryClient();

  const [recipientStatus, setRecipientStatus] = useState<CampaignRecipientStatus | "all">("all");
  const [recipientSearch, setRecipientSearch] = useState("");
  const [recipientPage, setRecipientPage] = useState(1);

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ["campaign-stats", id],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getCampaignStats(token!, id);
      return res.data as CampaignStatsResponse;
    },
    refetchInterval: 5000,
  });

  const campaign = stats?.campaign;

  const { data: recipientsData, isLoading: recipientsLoading } = useQuery({
    queryKey: ["campaign-recipients", id, recipientStatus, recipientSearch, recipientPage],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { limit: 50, page: recipientPage };
      if (recipientStatus !== "all") params.status = recipientStatus;
      if (recipientSearch) params.search = recipientSearch;
      const res = await adminApi.getCampaignRecipients(token!, id, params);
      return res.data as { items: CampaignRecipient[]; total: number; totalPages: number };
    },
    refetchInterval: 8000,
    enabled: !!campaign,
  });

  const cancel = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.cancelCampaign(token!, id);
    },
    onSuccess: () => {
      toast.success("Campaign canceled");
      queryClient.invalidateQueries({ queryKey: ["campaign-stats", id] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const del = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.deleteCampaign(token!, id);
    },
    onSuccess: () => {
      toast.success("Campaign deleted");
      window.location.assign("/campaigns");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (statsLoading || !campaign) {
    return <Skeleton className="h-[400px] w-full" />;
  }

  const total = campaign.totalRecipients || 1;
  const progressPct = ((campaign.sentCount + campaign.failedCount) / total) * 100;
  const denom = stats!.stats.delivered + stats!.stats.opened + stats!.stats.clicked;
  const openRate = denom > 0 ? (stats!.stats.opened / denom) * 100 : 0;
  const clickRate = denom > 0 ? (stats!.stats.clicked / denom) * 100 : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Link href="/campaigns">
            <Button variant="ghost" size="sm"><ChevronLeft className="h-4 w-4" /> Back</Button>
          </Link>
          <h1 className="text-2xl font-bold">{campaign.name}</h1>
          <Badge className={STATUS_COLOR[campaign.status]}>{campaign.status}</Badge>
        </div>
        <div className="flex items-center gap-2">
          {campaign.status === "draft" && (
            <Link href={`/campaigns/${id}/edit`}>
              <Button variant="outline"><Pencil className="h-4 w-4 mr-1" /> Edit</Button>
            </Link>
          )}
          {campaign.status === "sending" && (
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="outline"><X className="h-4 w-4 mr-1" /> Cancel</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Cancel campaign?</DialogTitle>
                  <DialogDescription>
                    Pending and queued recipients will be marked failed. Emails already in flight cannot be stopped.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="destructive" onClick={() => cancel.mutate()} disabled={cancel.isPending}>Confirm cancel</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
          {(campaign.status === "draft" || campaign.status === "canceled" || campaign.status === "failed") && (
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="ghost"><Trash2 className="h-4 w-4 mr-1" /> Delete</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Delete campaign?</DialogTitle>
                  <DialogDescription>This cannot be undone.</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="destructive" onClick={() => del.mutate()} disabled={del.isPending}>Confirm delete</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </div>

      {/* Funnel cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <FunnelCard label="Sent" value={stats!.stats.sent + stats!.stats.delivered + stats!.stats.opened + stats!.stats.clicked + stats!.stats.bounced} total={stats!.stats.total} />
        <FunnelCard label="Delivered" value={stats!.stats.delivered + stats!.stats.opened + stats!.stats.clicked} total={stats!.stats.total} />
        <FunnelCard label="Opened" value={stats!.stats.opened + stats!.stats.clicked} total={stats!.stats.total} sub={`${openRate.toFixed(1)}% open rate`} />
        <FunnelCard label="Clicked" value={stats!.stats.clicked} total={stats!.stats.total} sub={`${clickRate.toFixed(1)}% click rate`} />
      </div>

      {(campaign.status === "sending" || campaign.status === "sent") && (
        <Card>
          <CardHeader><CardTitle className="text-base">Send progress</CardTitle></CardHeader>
          <CardContent>
            <Progress value={progressPct} />
            <p className="mt-2 text-xs text-muted-foreground">
              {campaign.sentCount + campaign.failedCount} / {campaign.totalRecipients} processed
              ({campaign.failedCount} failed){" "}
              {campaign.startedAt ? `· started ${formatDate(campaign.startedAt)}` : ""}
              {campaign.completedAt ? ` · finished ${formatDate(campaign.completedAt)}` : ""}
            </p>
          </CardContent>
        </Card>
      )}

      {/* Time series */}
      {stats!.timeseries.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Engagement (24h after send)</CardTitle></CardHeader>
          <CardContent style={{ height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={stats!.timeseries}>
                <defs>
                  <linearGradient id="opened" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#10b981" stopOpacity={0.05} />
                  </linearGradient>
                  <linearGradient id="clicked" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#3b82f6" stopOpacity={0.05} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="bucket" tickFormatter={(v) => new Date(v).getHours() + "h"} />
                <YAxis />
                <Tooltip />
                <Area dataKey="opened" stroke="#10b981" fill="url(#opened)" />
                <Area dataKey="clicked" stroke="#3b82f6" fill="url(#clicked)" />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* Recipients */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Recipients</CardTitle>
            <div className="flex items-center gap-2">
              <Input
                className="w-56"
                placeholder="Search email…"
                value={recipientSearch}
                onChange={(e) => { setRecipientSearch(e.target.value); setRecipientPage(1); }}
              />
              <Select value={recipientStatus} onValueChange={(v) => { setRecipientStatus(v as CampaignRecipientStatus | "all"); setRecipientPage(1); }}>
                <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="queued">Queued</SelectItem>
                  <SelectItem value="sent">Sent</SelectItem>
                  <SelectItem value="delivered">Delivered</SelectItem>
                  <SelectItem value="opened">Opened</SelectItem>
                  <SelectItem value="clicked">Clicked</SelectItem>
                  <SelectItem value="bounced">Bounced</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {recipientsLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Email</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Sent at</TableHead>
                    <TableHead>Opened at</TableHead>
                    <TableHead>Clicked at</TableHead>
                    <TableHead>Error</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recipientsData?.items.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-xs">{r.email}</TableCell>
                      <TableCell><Badge className={RECIPIENT_STATUS_COLOR[r.status]}>{r.status}</Badge></TableCell>
                      <TableCell className="text-xs">{r.emailLog?.sentAt ? formatDate(r.emailLog.sentAt) : "—"}</TableCell>
                      <TableCell className="text-xs">{r.emailLog?.openedAt ? formatDate(r.emailLog.openedAt) : "—"}</TableCell>
                      <TableCell className="text-xs">{r.emailLog?.clickedAt ? formatDate(r.emailLog.clickedAt) : "—"}</TableCell>
                      <TableCell className="text-xs text-red-600 truncate max-w-[200px]">{r.errorMessage || ""}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {recipientsData && recipientsData.totalPages > 1 && (
                <div className="flex items-center justify-end gap-2 mt-2">
                  <Button size="sm" variant="outline" disabled={recipientPage <= 1} onClick={() => setRecipientPage((p) => p - 1)}>Prev</Button>
                  <span className="text-xs text-muted-foreground">Page {recipientPage} / {recipientsData.totalPages}</span>
                  <Button size="sm" variant="outline" disabled={recipientPage >= recipientsData.totalPages} onClick={() => setRecipientPage((p) => p + 1)}>Next</Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function FunnelCard({ label, value, total, sub }: { label: string; value: number; total: number; sub?: string }) {
  const pct = total > 0 ? (value / total) * 100 : 0;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-xs uppercase text-muted-foreground">{label}</CardTitle></CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        <div className="text-xs text-muted-foreground">{pct.toFixed(1)}% of total{sub ? ` · ${sub}` : ""}</div>
      </CardContent>
    </Card>
  );
}
