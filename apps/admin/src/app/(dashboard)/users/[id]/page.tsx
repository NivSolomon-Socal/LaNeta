"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { useParams, useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { ArrowLeft, Shield, Ban, Copy, Check, Eye, Users } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import type { User, EmailLog, WatchlistItem, ReferredUser } from "@/types";

const SEGMENT_STYLE: Record<string, string> = {
  active: "bg-green-100 text-green-700",
  cooling: "bg-yellow-100 text-yellow-700",
  dead: "bg-red-100 text-red-700",
};

const STATUS_STYLE: Record<string, string> = {
  queued: "bg-gray-100 text-gray-700",
  sent: "bg-blue-100 text-blue-700",
  delivered: "bg-green-100 text-green-700",
  bounced: "bg-red-100 text-red-700",
  complained: "bg-orange-100 text-orange-700",
  failed: "bg-red-100 text-red-700",
};

export default function UserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { getToken } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [newRole, setNewRole] = useState("");
  const [selectedLog, setSelectedLog] = useState<EmailLog | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  };

  const { data: user, isLoading } = useQuery({
    queryKey: ["user", id],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getUser(token!, id);
      return res.data as User & { segment: string | null; emailLogs: EmailLog[] };
    },
  });

  const roleMutation = useMutation({
    mutationFn: async (role: string) => {
      const token = await getToken();
      return adminApi.updateRole(token!, id, role);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user", id] });
      setRoleDialogOpen(false);
      toast.success("Role updated");
    },
    onError: (err: Error & { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || "Failed to update role");
    },
  });

  const prefsMutation = useMutation({
    mutationFn: async (data: Record<string, boolean>) => {
      const token = await getToken();
      return adminApi.updatePreferences(token!, id, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user", id] });
      toast.success("Preferences updated");
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to update preferences")),
  });

  const banMutation = useMutation({
    mutationFn: async (isBanned: boolean) => {
      const token = await getToken();
      return adminApi.toggleBan(token!, id, isBanned);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user", id] });
      queryClient.invalidateQueries({ queryKey: ["users"] });
      toast.success(user?.isBanned ? "User unbanned" : "User banned");
    },
    onError: (err: Error & { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || "Failed to update ban status");
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (!user) {
    return <div className="text-muted-foreground">User not found</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 md:gap-4">
        <Button variant="ghost" size="sm" onClick={() => router.push("/users")}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        <h1 className="text-xl md:text-3xl font-bold">{user.firstName} {user.lastName}</h1>
        {user.isBanned && (
          <Badge variant="destructive">Banned</Badge>
        )}
        {user.segment && (
          <Badge className={SEGMENT_STYLE[user.segment] || ""}>{user.segment}</Badge>
        )}
      </div>

      <Tabs defaultValue="info">
        <div className="overflow-x-auto">
        <TabsList>
          <TabsTrigger value="info">Info</TabsTrigger>
          <TabsTrigger value="preferences">Preferences</TabsTrigger>
          <TabsTrigger value="emails">Emails</TabsTrigger>
          <TabsTrigger value="watchlist" className="gap-1.5">
            <Eye className="h-3.5 w-3.5" />
            Watchlist
            {(user.watchlistItems?.length ?? 0) > 0 && (
              <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-[10px]">{user.watchlistItems!.length}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="referrals" className="gap-1.5">
            <Users className="h-3.5 w-3.5" />
            Referrals
            {(user.referredUsers?.length ?? 0) > 0 && (
              <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-[10px]">{user.referredUsers!.length}</Badge>
            )}
          </TabsTrigger>
        </TabsList>
        </div>

        <TabsContent value="info" className="space-y-6 mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader><CardTitle className="text-base">Account</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-4">
                  <Avatar className="h-16 w-16">
                    <AvatarImage src={user.imageUrl || undefined} />
                    <AvatarFallback className="text-lg">{user.firstName?.[0] || user.email[0].toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div>
                    <p className="font-medium">{user.firstName} {user.lastName}</p>
                    <p className="text-sm text-muted-foreground">{user.email}</p>
                  </div>
                </div>
                <Separator />
                <div className="space-y-3 text-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Clerk ID</span>
                    <span className="font-mono text-xs break-all">{user.clerkId}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Role</span>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="capitalize">{user.role}</Badge>
                      <Dialog open={roleDialogOpen} onOpenChange={setRoleDialogOpen}>
                        <DialogTrigger asChild>
                          <Button variant="ghost" size="sm" className="h-6 px-2">
                            <Shield className="h-3 w-3" />
                          </Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Change Role</DialogTitle>
                            <DialogDescription>Change role for {user.email}. Only superadmins can do this.</DialogDescription>
                          </DialogHeader>
                          <Select value={newRole || user.role} onValueChange={setNewRole}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="user">User</SelectItem>
                              <SelectItem value="admin">Admin</SelectItem>
                              <SelectItem value="superadmin">Superadmin</SelectItem>
                            </SelectContent>
                          </Select>
                          <DialogFooter>
                            <Button variant="outline" onClick={() => setRoleDialogOpen(false)}>Cancel</Button>
                            <Button onClick={() => roleMutation.mutate(newRole)} disabled={roleMutation.isPending || !newRole || newRole === user.role}>
                              {roleMutation.isPending ? "Saving..." : "Save"}
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Status</span>
                    <div className="flex items-center gap-2">
                      <Badge variant={user.isBanned ? "destructive" : "outline"}>
                        {user.isBanned ? "Banned" : "Active"}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        className={`h-6 px-2 ${user.isBanned ? "text-green-600" : "text-red-600"}`}
                        onClick={() => banMutation.mutate(!user.isBanned)}
                        disabled={banMutation.isPending}
                      >
                        <Ban className="h-3 w-3 mr-1" />
                        {banMutation.isPending ? "..." : user.isBanned ? "Unban" : "Ban"}
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Subscription</span>
                    <span className="capitalize">{user.subscription?.type || "free"}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Signup Method</span>
                    <span className="capitalize">{user.signupMethod}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Timezone</span>
                    <span>{user.timeZone}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Onboarding</span>
                    <span>{user.onboardingCompleted ? "Completed" : "Pending"}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Last Active</span>
                    <span>{formatDate(user.lastSignedInAt)}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Joined</span>
                    <span>{formatDate(user.createdAt)}</span>
                  </div>
                  {(user.clickId || user.network) && (
                    <>
                      <Separator />
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Acquisition</p>
                      {user.network && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                          <span className="text-muted-foreground shrink-0 sm:w-32">Network</span>
                          <span>{user.network}</span>
                        </div>
                      )}
                      {user.clickId && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                          <span className="text-muted-foreground shrink-0 sm:w-32">Click ID</span>
                          <span className="font-mono text-xs break-all">{user.clickId}</span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Betting Preferences</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3 text-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Language</span>
                    <span className="capitalize">{user.preferences?.language || "spanish"}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Amount to Bet</span>
                    <span>{user.preferences?.amountToBet ?? "Not set"}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32">Time to Spend</span>
                    <span>{user.preferences?.timeToSpendMinutes ? `${user.preferences.timeToSpendMinutes} min` : "Not set"}</span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-4">
                    <span className="text-muted-foreground shrink-0 sm:w-32 sm:pt-0.5">Existing Accounts</span>
                    {user.preferences?.existingAccounts?.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {user.preferences.existingAccounts.map((account) => (
                          <Badge key={account} variant="secondary" className="capitalize text-xs">
                            {account === "1xbet" ? "1xBet" : account}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">None</span>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="preferences" className="mt-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Email Preferences</CardTitle></CardHeader>
            <CardContent>
              <div className="space-y-4">
                {[
                  { key: "alerts", label: "Alerts", desc: "Receive alert notifications" },
                  { key: "sportsAlerts", label: "Sports Alerts", desc: "Sports event notifications" },
                  { key: "weeklyDigest", label: "Weekly Digest", desc: "Weekly summary email" },
                  { key: "promotions", label: "Promotions", desc: "Promotional emails" },
                ].map(({ key, label, desc }) => (
                  <div key={key} className="flex items-center justify-between py-2">
                    <div>
                      <p className="text-sm font-medium">{label}</p>
                      <p className="text-xs text-muted-foreground">{desc}</p>
                    </div>
                    <Switch
                      checked={user.preferences?.[key as keyof typeof user.preferences] as boolean || false}
                      onCheckedChange={(checked) => prefsMutation.mutate({ [key]: checked })}
                    />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="watchlist" className="mt-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Watched Selections ({user.watchlistItems?.length || 0})</CardTitle></CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Event</TableHead>
                    <TableHead>Selection</TableHead>
                    <TableHead>Sport</TableHead>
                    <TableHead className="text-right">Initial Odds</TableHead>
                    <TableHead className="text-right">Target</TableHead>
                    <TableHead>Start Time</TableHead>
                    <TableHead>Added</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {user.watchlistItems?.map((item: WatchlistItem) => (
                    <TableRow key={item.id}>
                      <TableCell className="text-sm max-w-[200px] truncate">{item.eventName}</TableCell>
                      <TableCell className="text-sm font-medium">{item.selectionName}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{item.sportCode}</TableCell>
                      <TableCell className="text-sm text-right font-mono">{item.initialOdds.toFixed(2)}</TableCell>
                      <TableCell className="text-sm text-right font-mono">{item.targetOdds ? item.targetOdds.toFixed(2) : "-"}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatDate(item.startTime)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatDate(item.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                  {(!user.watchlistItems || user.watchlistItems.length === 0) && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-muted-foreground py-8">No watched selections</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="referrals" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              {/* Referral code info */}
              {user.referralCode ? (
                <div className="mb-6 p-4 rounded-lg bg-muted/50 border">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-sm font-semibold">Referral Code</h4>
                    <Badge variant="outline" className="font-mono text-xs">{user.referralCode.code}</Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-muted-foreground text-xs">Signups</p>
                      <p className="font-bold text-lg">{user.referralCode.signupCount}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Total Points</p>
                      <p className="font-bold text-lg">{user.userPoints?.totalPoints ?? 0}</p>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground mb-4">No referral code generated yet.</p>
              )}

              {/* Referred users table */}
              <h4 className="text-sm font-semibold mb-3">Referred Users ({user.referredUsers?.length ?? 0})</h4>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>User</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead className="text-right">Points Earned</TableHead>
                      <TableHead>Referred At</TableHead>
                      <TableHead>User Since</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {user.referredUsers?.map((ref: ReferredUser) => (
                      <TableRow
                        key={ref.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => router.push(`/users/${ref.id}`)}
                      >
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Avatar className="h-7 w-7">
                              <AvatarImage src={ref.imageUrl ?? undefined} />
                              <AvatarFallback className="text-[10px]">{ref.firstName?.[0]}{ref.lastName?.[0]}</AvatarFallback>
                            </Avatar>
                            <span className="text-sm font-medium">{ref.firstName} {ref.lastName}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{ref.email}</TableCell>
                        <TableCell className="text-sm text-right font-mono text-green-600">{ref.points != null ? `+${ref.points}` : <span className="text-muted-foreground">—</span>}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{formatDate(ref.referredAt)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{formatDate(ref.createdAt)}</TableCell>
                      </TableRow>
                    ))}
                    {(!user.referredUsers || user.referredUsers.length === 0) && (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-muted-foreground py-8">No referred users yet</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="emails" className="mt-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Recent Emails (Last 20)</CardTitle></CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Subject</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Sent</TableHead>
                    <TableHead>Opened</TableHead>
                    <TableHead>Clicked</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {user.emailLogs?.map((log: EmailLog) => (
                    <TableRow key={log.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setSelectedLog(log)}>
                      <TableCell className="text-sm max-w-[300px] truncate">{log.subject}</TableCell>
                      <TableCell>
                        <Badge className={STATUS_STYLE[log.status] || ""} variant="secondary">{log.status}</Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatDate(log.sentAt)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatDate(log.openedAt)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatDate(log.clickedAt)}</TableCell>
                    </TableRow>
                  ))}
                  {(!user.emailLogs || user.emailLogs.length === 0) && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground py-8">No emails sent yet</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              </div>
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
