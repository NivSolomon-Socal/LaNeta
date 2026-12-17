"use client";

import { useState, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FeatureArea, FeatureLink } from "@/components/feature";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import { Mail, Send, RefreshCw, ChevronLeft, ChevronRight, UserX, Copy, Check, Info } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import type { EmailStats, EmailLog } from "@/types";

const STATUS_STYLE: Record<string, string> = {
  queued: "bg-gray-100 text-gray-700",
  sent: "bg-blue-100 text-blue-700",
  delivered: "bg-green-100 text-green-700",
  bounced: "bg-red-100 text-red-700",
  complained: "bg-orange-100 text-orange-700",
  failed: "bg-red-100 text-red-700",
};

export default function EmailsPage() {
  const { getToken } = useAuth();

  // Stats
  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ["email-stats"],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getEmailStats(token!)).data as EmailStats;
    },
    refetchInterval: 60000,
  });

  // Logs
  const [logPage, setLogPage] = useState(1);
  const [logStatus, setLogStatus] = useState("all");
  const [logSearch, setLogSearch] = useState("");
  const [debouncedLogSearch, setDebouncedLogSearch] = useState("");
  const [logDays, setLogDays] = useState("30");
  const logTimerRef = useRef<NodeJS.Timeout | null>(null);

  const handleLogSearch = (value: string) => {
    setLogSearch(value);
    if (logTimerRef.current) clearTimeout(logTimerRef.current);
    logTimerRef.current = setTimeout(() => {
      setDebouncedLogSearch(value);
      setLogPage(1);
    }, 300);
  };

  const { data: logsData, isLoading: logsLoading } = useQuery({
    queryKey: ["email-logs", logPage, logStatus, debouncedLogSearch, logDays],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { page: logPage, limit: 20 };
      if (logStatus !== "all") params.status = logStatus;
      if (debouncedLogSearch) params.search = debouncedLogSearch;
      if (logDays !== "all") params.days = parseInt(logDays);
      return (await adminApi.getEmailLogs(token!, params)).data as {
        logs: EmailLog[]; total: number; page: number; totalPages: number;
      };
    },
  });

  // Detail panel
  const [selectedLog, setSelectedLog] = useState<EmailLog | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  };

  // Campaign forms
  const [promoForm, setPromoForm] = useState({ title: "", description: "", ctaText: "", ctaUrl: "", imageUrl: "" });
  const [broadcastForm, setBroadcastForm] = useState({ title: "", message: "", ctaText: "", ctaUrl: "" });
  const [confirmAction, setConfirmAction] = useState<string | null>(null);

  const promoMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.sendPromotion(token!, promoForm);
    },
    onSuccess: (res) => {
      toast.success(`Promotion sent! ${res.data.emailsQueued} emails queued`);
      setPromoForm({ title: "", description: "", ctaText: "", ctaUrl: "", imageUrl: "" });
      setConfirmAction(null);
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to send promotion")),
  });

  const broadcastMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.sendBroadcast(token!, broadcastForm);
    },
    onSuccess: (res) => {
      toast.success(`Broadcast sent! ${res.data.emailsQueued} emails queued`);
      setBroadcastForm({ title: "", message: "", ctaText: "", ctaUrl: "" });
      setConfirmAction(null);
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to send broadcast")),
  });

  const reEngagementMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.triggerReEngagement(token!);
    },
    onSuccess: () => { toast.success("Re-engagement triggered"); setConfirmAction(null); },
    onError: (err) => toast.error(errorMessage(err, "Failed to trigger re-engagement")),
  });

  const suppressionMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.triggerSuppression(token!);
    },
    onSuccess: (res) => {
      toast.success(`Suppression complete. ${res.data.suppressed || 0} users suppressed`);
      setConfirmAction(null);
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to trigger suppression")),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold">Emails</h1>

      <Tabs defaultValue="stats">
        <TabsList>
          <TabsTrigger value="stats">Stats</TabsTrigger>
          <TabsTrigger value="campaigns">Quick actions</TabsTrigger>
          <TabsTrigger value="logs">Logs</TabsTrigger>
        </TabsList>

        {/* STATS TAB */}
        <TabsContent value="stats" className="mt-4">
          {statsLoading ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24" />)}
            </div>
          ) : stats ? (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: "Total Sent", value: stats.sent, color: "text-[#FF6B35]" },
                  { label: "Delivered", value: stats.delivered, color: "text-green-600" },
                  { label: "Bounced", value: stats.bounced, color: "text-red-600" },
                  { label: "Failed", value: stats.failed, color: "text-orange-600" },
                ].map((m) => (
                  <Card key={m.label}>
                    <CardContent className="pt-6 text-center">
                      <p className={`text-3xl font-bold ${m.color}`}>{m.value}</p>
                      <p className="text-sm text-muted-foreground mt-1">{m.label}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[
                  { label: "Open Rate", value: `${stats.openRate}%`, sub: `${stats.opened} opened` },
                  { label: "Click Rate", value: `${stats.clickRate}%`, sub: `${stats.clicked} clicked` },
                  { label: "Bounce Rate", value: `${stats.bounceRate}%`, sub: `${stats.bounced} bounced` },
                ].map((m) => (
                  <Card key={m.label}>
                    <CardContent className="pt-6 text-center">
                      <p className="text-3xl font-bold">{m.value}</p>
                      <p className="text-sm text-muted-foreground">{m.label}</p>
                      <p className="text-xs text-muted-foreground mt-1">{m.sub}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Period: {stats.period} | Queued: {stats.queued}</p>
            </div>
          ) : null}
        </TabsContent>

        {/* CAMPAIGNS TAB */}
        <TabsContent value="campaigns" className="mt-4">
          <div className="rounded-md border bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-900 p-3 mb-4 text-sm text-blue-900 dark:text-blue-100">
            Looking to create a custom campaign with HTML and per-recipient variables?{" "}
            <FeatureLink feature="campaigns" href="/campaigns" tooltipSide="top" className="font-medium underline">Open the Campaigns section →</FeatureLink>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Promotion */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2"><Mail className="h-4 w-4" /> Promotion Burst</CardTitle>
                <CardDescription>Send promotion to all active users with promotions enabled</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <FeatureArea feature="emailSends" className="space-y-3">
                <div><Label>Title</Label><Input value={promoForm.title} onChange={(e) => setPromoForm({ ...promoForm, title: e.target.value })} /></div>
                <div><Label>Description</Label><Textarea value={promoForm.description} onChange={(e) => setPromoForm({ ...promoForm, description: e.target.value })} /></div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><Label>CTA Text</Label><Input value={promoForm.ctaText} onChange={(e) => setPromoForm({ ...promoForm, ctaText: e.target.value })} /></div>
                  <div><Label>CTA URL</Label><Input value={promoForm.ctaUrl} onChange={(e) => setPromoForm({ ...promoForm, ctaUrl: e.target.value })} /></div>
                </div>
                <div><Label>Image URL (optional)</Label><Input value={promoForm.imageUrl} onChange={(e) => setPromoForm({ ...promoForm, imageUrl: e.target.value })} /></div>
                <Dialog open={confirmAction === "promo"} onOpenChange={(o) => !o && setConfirmAction(null)}>
                  <DialogTrigger asChild>
                    <Button onClick={() => setConfirmAction("promo")} disabled={!promoForm.title || !promoForm.description || !promoForm.ctaText || !promoForm.ctaUrl}>
                      <Send className="h-4 w-4 mr-2" /> Send Promotion
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader><DialogTitle>Confirm Promotion</DialogTitle><DialogDescription>This will send a promotion email to all eligible users.</DialogDescription></DialogHeader>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setConfirmAction(null)}>Cancel</Button>
                      <Button onClick={() => promoMutation.mutate()} disabled={promoMutation.isPending}>{promoMutation.isPending ? "Sending..." : "Confirm Send"}</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                </FeatureArea>
              </CardContent>
            </Card>

            {/* Broadcast */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2"><Send className="h-4 w-4" /> System Broadcast</CardTitle>
                <CardDescription>Send a system message to ALL users</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <FeatureArea feature="emailSends" className="space-y-3">
                <div><Label>Title</Label><Input value={broadcastForm.title} onChange={(e) => setBroadcastForm({ ...broadcastForm, title: e.target.value })} /></div>
                <div><Label>Message</Label><Textarea value={broadcastForm.message} onChange={(e) => setBroadcastForm({ ...broadcastForm, message: e.target.value })} /></div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><Label>CTA Text (optional)</Label><Input value={broadcastForm.ctaText} onChange={(e) => setBroadcastForm({ ...broadcastForm, ctaText: e.target.value })} /></div>
                  <div><Label>CTA URL (optional)</Label><Input value={broadcastForm.ctaUrl} onChange={(e) => setBroadcastForm({ ...broadcastForm, ctaUrl: e.target.value })} /></div>
                </div>
                <Dialog open={confirmAction === "broadcast"} onOpenChange={(o) => !o && setConfirmAction(null)}>
                  <DialogTrigger asChild>
                    <Button onClick={() => setConfirmAction("broadcast")} disabled={!broadcastForm.title || !broadcastForm.message}>
                      <Send className="h-4 w-4 mr-2" /> Send Broadcast
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader><DialogTitle>Confirm Broadcast</DialogTitle><DialogDescription>This will send an email to ALL users.</DialogDescription></DialogHeader>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setConfirmAction(null)}>Cancel</Button>
                      <Button onClick={() => broadcastMutation.mutate()} disabled={broadcastMutation.isPending}>{broadcastMutation.isPending ? "Sending..." : "Confirm Send"}</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                </FeatureArea>
              </CardContent>
            </Card>

            {/* Re-engagement */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2"><RefreshCw className="h-4 w-4" /> Re-engagement</CardTitle>
                <CardDescription>Send re-engagement emails to cooling users</CardDescription>
              </CardHeader>
              <CardContent>
                <FeatureArea feature="emailSends" className="space-y-3">
                <Dialog open={confirmAction === "reengage"} onOpenChange={(o) => !o && setConfirmAction(null)}>
                  <DialogTrigger asChild>
                    <Button variant="outline" onClick={() => setConfirmAction("reengage")}>
                      <RefreshCw className="h-4 w-4 mr-2" /> Trigger Re-engagement
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader><DialogTitle>Confirm Re-engagement</DialogTitle><DialogDescription>This will send re-engagement emails to cooling users.</DialogDescription></DialogHeader>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setConfirmAction(null)}>Cancel</Button>
                      <Button onClick={() => reEngagementMutation.mutate()} disabled={reEngagementMutation.isPending}>{reEngagementMutation.isPending ? "Running..." : "Confirm"}</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                </FeatureArea>
              </CardContent>
            </Card>

            {/* Suppression */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2"><UserX className="h-4 w-4" /> Dead User Suppression</CardTitle>
                <CardDescription>Disable alerts for dead/unresponsive users</CardDescription>
              </CardHeader>
              <CardContent>
                <Dialog open={confirmAction === "suppress"} onOpenChange={(o) => !o && setConfirmAction(null)}>
                  <DialogTrigger asChild>
                    <Button variant="outline" className="text-destructive" onClick={() => setConfirmAction("suppress")}>
                      <UserX className="h-4 w-4 mr-2" /> Trigger Suppression
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader><DialogTitle>Confirm Suppression</DialogTitle><DialogDescription>This will disable alerts for dead users and those with 5+ consecutive unopened emails.</DialogDescription></DialogHeader>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setConfirmAction(null)}>Cancel</Button>
                      <Button variant="destructive" onClick={() => suppressionMutation.mutate()} disabled={suppressionMutation.isPending}>{suppressionMutation.isPending ? "Running..." : "Confirm"}</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* LOGS TAB */}
        <TabsContent value="logs" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-4">
                <Input placeholder="Search by recipient or subject..." value={logSearch} onChange={(e) => handleLogSearch(e.target.value)} className="flex-1 min-w-[200px]" />
                <Select value={logStatus} onValueChange={(v) => { setLogStatus(v); setLogPage(1); }}>
                  <SelectTrigger className="w-[150px]"><SelectValue placeholder="Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="queued">Queued</SelectItem>
                    <SelectItem value="sent">Sent</SelectItem>
                    <SelectItem value="delivered">Delivered</SelectItem>
                    <SelectItem value="bounced">Bounced</SelectItem>
                    <SelectItem value="complained">Complained</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={logDays} onValueChange={(v) => { setLogDays(v); setLogPage(1); }}>
                  <SelectTrigger className="w-[140px]"><SelectValue placeholder="Period" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="7">Last 7 days</SelectItem>
                    <SelectItem value="14">Last 14 days</SelectItem>
                    <SelectItem value="30">Last 30 days</SelectItem>
                    <SelectItem value="90">Last 90 days</SelectItem>
                    <SelectItem value="all">All time</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {logsLoading ? (
                <div className="space-y-3">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Recipient</TableHead>
                        <TableHead>Subject</TableHead>
                        <TableHead>
                          <div className="flex items-center gap-1">
                            Status
                            <Popover>
                              <PopoverTrigger asChild>
                                <button className="text-muted-foreground hover:text-foreground">
                                  <Info className="h-3.5 w-3.5" />
                                </button>
                              </PopoverTrigger>
                              <PopoverContent className="w-72 text-sm" align="start">
                                <p className="font-semibold mb-2">Email Statuses</p>
                                <div className="space-y-2">
                                  <div><Badge className={STATUS_STYLE.queued} variant="secondary">queued</Badge> <span className="text-muted-foreground">— Waiting to be sent</span></div>
                                  <div><Badge className={STATUS_STYLE.sent} variant="secondary">sent</Badge> <span className="text-muted-foreground">— Sent, pending delivery confirmation</span></div>
                                  <div><Badge className={STATUS_STYLE.delivered} variant="secondary">delivered</Badge> <span className="text-muted-foreground">— Accepted by recipient&apos;s mail server</span></div>
                                  <div><Badge className={STATUS_STYLE.bounced} variant="secondary">bounced</Badge> <span className="text-muted-foreground">— Permanently rejected by mail server</span></div>
                                  <div><Badge className={STATUS_STYLE.complained} variant="secondary">complained</Badge> <span className="text-muted-foreground">— Marked as spam by recipient</span></div>
                                  <div><Badge className={STATUS_STYLE.failed} variant="secondary">failed</Badge> <span className="text-muted-foreground">— Failed to send</span></div>
                                </div>
                              </PopoverContent>
                            </Popover>
                          </div>
                        </TableHead>
                        <TableHead>Sent</TableHead>
                        <TableHead>Opened</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {logsData?.logs.map((log) => (
                        <TableRow key={log.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setSelectedLog(log)}>
                          <TableCell className="text-sm">{log.user?.email || log.recipient}</TableCell>
                          <TableCell className="text-sm max-w-[250px] truncate">{log.subject}</TableCell>
                          <TableCell><Badge className={STATUS_STYLE[log.status] || ""} variant="secondary">{log.status}</Badge></TableCell>
                          <TableCell className="text-sm text-muted-foreground">{formatDate(log.sentAt)}</TableCell>
                          <TableCell className="text-sm text-muted-foreground">{formatDate(log.openedAt)}</TableCell>
                        </TableRow>
                      ))}
                      {logsData?.logs.length === 0 && (
                        <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-8">No logs found</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                  </div>
                  {logsData && logsData.totalPages > 1 && (
                    <div className="flex items-center justify-between mt-4 pt-4 border-t">
                      <p className="text-sm text-muted-foreground">Page {logsData.page} of {logsData.totalPages} ({logsData.total} logs)</p>
                      <div className="flex gap-2">
                        <Button variant="outline" size="sm" disabled={logPage <= 1} onClick={() => setLogPage(logPage - 1)}><ChevronLeft className="h-4 w-4" /> Prev</Button>
                        <Button variant="outline" size="sm" disabled={logPage >= logsData.totalPages} onClick={() => setLogPage(logPage + 1)}>Next <ChevronRight className="h-4 w-4" /></Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Email detail side panel */}
      <Sheet open={!!selectedLog} onOpenChange={(open) => !open && setSelectedLog(null)}>
        <SheetContent className="overflow-y-auto sm:max-w-md">
          {selectedLog && (
            <>
              <SheetHeader>
                <SheetTitle className="text-base">Email Details</SheetTitle>
              </SheetHeader>
              <div className="mt-6 space-y-4">
                <div>
                  <p className="text-xs text-muted-foreground">Email ID</p>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-mono">{selectedLog.id}</p>
                    <button onClick={() => copyToClipboard(selectedLog.id, "id")} className="text-muted-foreground hover:text-foreground">
                      {copied === "id" ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Recipient</p>
                  <p className="text-sm font-medium">{selectedLog.user?.email || selectedLog.recipient}</p>
                  {selectedLog.user && <p className="text-xs text-muted-foreground">{selectedLog.user.firstName} {selectedLog.user.lastName}</p>}
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Subject</p>
                  <p className="text-sm font-medium">{selectedLog.subject}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Status</p>
                  <Badge className={STATUS_STYLE[selectedLog.status] || ""} variant="secondary">{selectedLog.status}</Badge>
                </div>
                {selectedLog.errorMessage && (
                  <div>
                    <p className="text-xs text-muted-foreground">Error</p>
                    <p className="text-sm text-red-600">{selectedLog.errorMessage}</p>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-muted-foreground">Created</p>
                    <p className="text-sm">{formatDate(selectedLog.createdAt)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Sent</p>
                    <p className="text-sm">{formatDate(selectedLog.sentAt)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Delivered</p>
                    <p className="text-sm">{formatDate(selectedLog.deliveredAt)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Opened</p>
                    <p className="text-sm">{formatDate(selectedLog.openedAt)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Clicked</p>
                    <p className="text-sm">{formatDate(selectedLog.clickedAt)}</p>
                  </div>
                </div>

                {selectedLog.contentJson && (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs text-muted-foreground">Content</p>
                      <button onClick={() => copyToClipboard(JSON.stringify(selectedLog.contentJson, null, 2), "json")} className="text-muted-foreground hover:text-foreground">
                        {copied === "json" ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <pre className="text-xs bg-muted rounded-md p-3 overflow-x-auto whitespace-pre-wrap break-words">
                      {JSON.stringify(selectedLog.contentJson, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
