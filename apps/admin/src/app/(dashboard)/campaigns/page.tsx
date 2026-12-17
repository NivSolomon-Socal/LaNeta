"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@tanstack/react-query";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/lib/utils";
import { Send, Plus, FileText } from "lucide-react";
import type { Campaign, CampaignStatus } from "@/types";

const STATUS_COLOR: Record<string, string> = {
  draft: "bg-gray-100 text-gray-700",
  sending: "bg-blue-100 text-blue-700",
  sent: "bg-green-100 text-green-700",
  failed: "bg-red-100 text-red-700",
  canceled: "bg-orange-100 text-orange-700",
};

export default function CampaignsPage() {
  const { getToken } = useAuth();
  const [status, setStatus] = useState<CampaignStatus | "all">("all");
  const [search, setSearch] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["campaigns", status, search],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { limit: 50 };
      if (status !== "all") params.status = status;
      if (search) params.search = search;
      const res = await adminApi.getCampaigns(token!, params);
      return res.data as { items: Campaign[]; total: number };
    },
    refetchInterval: 15000,
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Send className="h-6 w-6" /> Campaigns</h1>
          <p className="text-sm text-muted-foreground">Create and send email campaigns to segments or custom lists.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/campaigns/templates">
            <Button variant="outline"><FileText className="h-4 w-4 mr-1" /> System templates</Button>
          </Link>
          <Link href="/campaigns/new">
            <Button><Plus className="h-4 w-4 mr-1" /> New campaign</Button>
          </Link>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <Tabs value={status} onValueChange={(v) => setStatus(v as CampaignStatus | "all")}>
              <TabsList>
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="draft">Draft</TabsTrigger>
                <TabsTrigger value="sending">Sending</TabsTrigger>
                <TabsTrigger value="sent">Sent</TabsTrigger>
                <TabsTrigger value="failed">Failed</TabsTrigger>
                <TabsTrigger value="canceled">Canceled</TabsTrigger>
              </TabsList>
            </Tabs>
            <Input
              className="w-64"
              placeholder="Search by name…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : data?.items.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              No campaigns yet. Click <span className="font-medium">New campaign</span> to create one.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Audience</TableHead>
                  <TableHead className="text-right">Recipients</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Open rate</TableHead>
                  <TableHead className="text-right">Click rate</TableHead>
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data?.items.map((c) => {
                  const denom = c.deliveredCount + c.openedCount + c.clickedCount;
                  const openRate = denom > 0 ? (c.openedCount / denom) * 100 : 0;
                  const clickRate = denom > 0 ? (c.clickedCount / denom) * 100 : 0;
                  return (
                    <TableRow
                      key={c.id}
                      className="cursor-pointer hover:bg-muted/40"
                      onClick={() => window.location.assign(`/campaigns/${c.id}`)}
                    >
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell>
                        <Badge className={STATUS_COLOR[c.status]}>{c.status}</Badge>
                      </TableCell>
                      <TableCell className="text-xs">{c.audienceType}</TableCell>
                      <TableCell className="text-right">{c.totalRecipients}</TableCell>
                      <TableCell className="text-right">{c.sentCount}</TableCell>
                      <TableCell className="text-right">{openRate.toFixed(1)}%</TableCell>
                      <TableCell className="text-right">{clickRate.toFixed(1)}%</TableCell>
                      <TableCell className="text-xs">{formatDate(c.createdAt)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
