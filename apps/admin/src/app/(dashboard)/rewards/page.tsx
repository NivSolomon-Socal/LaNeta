"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  Gift,
  Star,
  Users,
  TrendingUp,
  CheckCircle,
  Clock,
  Plus,
  Pencil,
  Trash2,
  Award,
  Wallet,
  AlertTriangle,
  Send,
  XCircle,
  RotateCw,
  Copy,
} from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import { formatRelativeTime } from "@/lib/utils";
import type {
  RewardTask,
  RewardStation,
  RewardClaim,
  SocialClaim,
  RewardStats,
  TopEarner,
  TremendousBalance,
  TremendousOrder,
  TremendousOrderStatus,
} from "@/types";
import { AxiosError } from "axios";

// ── Stats Overview ──

function StatsCards({ stats }: { stats: RewardStats | undefined }) {
  const items = [
    { label: "Points Distributed", value: stats?.totalPointsDistributed?.toLocaleString() ?? "-", icon: TrendingUp, color: "text-blue-500" },
    { label: "Users with Points", value: stats?.usersWithPoints ?? "-", icon: Users, color: "text-green-500" },
    { label: "Pending Claims", value: stats?.pendingStationClaims ?? "-", icon: Clock, color: "text-yellow-500" },
    { label: "Social Pending", value: stats?.pendingSocialClaims ?? "-", icon: Star, color: "text-purple-500" },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {items.map((item) => (
        <Card key={item.label} className="p-4">
          <div className="flex items-center gap-3">
            <item.icon className={`h-5 w-5 ${item.color}`} />
            <div>
              <p className="text-2xl font-bold">{item.value}</p>
              <p className="text-xs text-muted-foreground">{item.label}</p>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

// ── Tasks Tab ──

function TasksTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [editingTask, setEditingTask] = useState<RewardTask | null>(null);
  const [editPoints, setEditPoints] = useState("");
  const [editMaxPerUser, setEditMaxPerUser] = useState("");
  const [editCooldown, setEditCooldown] = useState("");

  const { data: tasks, isLoading } = useQuery({
    queryKey: ["reward-tasks"],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getRewardTasks(token!);
      return res.data.data;
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => {
      const token = await getToken();
      return adminApi.updateRewardTask(token!, id, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reward-tasks"] });
      toast.success("Task updated");
      setEditingTask(null);
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to update task")),
  });

  const toggleActive = (task: RewardTask) => {
    updateMutation.mutate({ id: task.id, data: { isActive: !task.isActive } });
  };

  const openEdit = (task: RewardTask) => {
    setEditingTask(task);
    setEditPoints(String(task.points));
    setEditMaxPerUser(task.maxPerUser != null ? String(task.maxPerUser) : "");
    setEditCooldown(task.cooldownHours != null ? String(task.cooldownHours) : "");
  };

  const saveEdit = () => {
    if (!editingTask) return;
    updateMutation.mutate({
      id: editingTask.id,
      data: {
        points: parseInt(editPoints) || editingTask.points,
        maxPerUser: editMaxPerUser ? parseInt(editMaxPerUser) : null,
        cooldownHours: editCooldown ? parseInt(editCooldown) : null,
      },
    });
  };

  if (isLoading) return <Skeleton className="h-64 w-full" />;

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Task</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Points</TableHead>
            <TableHead>Max/User</TableHead>
            <TableHead>Cooldown</TableHead>
            <TableHead>Completions</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasks?.map((task: RewardTask) => (
            <TableRow key={task.id}>
              <TableCell className="font-medium">{task.name}</TableCell>
              <TableCell>
                <Badge variant="outline">{task.type}</Badge>
              </TableCell>
              <TableCell>{task.points}</TableCell>
              <TableCell>{task.maxPerUser ?? "∞"}</TableCell>
              <TableCell>{task.cooldownHours ? `${task.cooldownHours}h` : "—"}</TableCell>
              <TableCell>{task._count?.transactions ?? 0}</TableCell>
              <TableCell>
                <Badge variant={task.isActive ? "default" : "secondary"}>
                  {task.isActive ? "Active" : "Inactive"}
                </Badge>
              </TableCell>
              <TableCell>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEdit(task)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => toggleActive(task)}>
                    {task.isActive ? "Disable" : "Enable"}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Dialog open={!!editingTask} onOpenChange={(o) => !o && setEditingTask(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Task: {editingTask?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium">Points per completion</label>
              <Input type="number" value={editPoints} onChange={(e) => setEditPoints(e.target.value)} />
            </div>
            <div>
              <label className="text-sm font-medium">Max per user (empty = unlimited)</label>
              <Input type="number" value={editMaxPerUser} onChange={(e) => setEditMaxPerUser(e.target.value)} placeholder="Unlimited" />
            </div>
            <div>
              <label className="text-sm font-medium">Cooldown hours (empty = none)</label>
              <Input type="number" value={editCooldown} onChange={(e) => setEditCooldown(e.target.value)} placeholder="None" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingTask(null)}>Cancel</Button>
            <Button onClick={saveEdit} disabled={updateMutation.isPending}>
              {updateMutation.isPending ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ── Stations Tab ──

function StationsTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editStation, setEditStation] = useState<RewardStation | null>(null);
  const [form, setForm] = useState({ name: "", pointsRequired: "", prizeName: "", description: "" });

  const { data: stations, isLoading } = useQuery({
    queryKey: ["reward-stations"],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getRewardStations(token!);
      return res.data.data;
    },
  });

  const createMutation = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const token = await getToken();
      return adminApi.createRewardStation(token!, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reward-stations"] });
      toast.success("Station created");
      setShowCreate(false);
      setForm({ name: "", pointsRequired: "", prizeName: "", description: "" });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to create station")),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Record<string, unknown> }) => {
      const token = await getToken();
      return adminApi.updateRewardStation(token!, id, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reward-stations"] });
      toast.success("Station updated");
      setEditStation(null);
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to update station")),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const token = await getToken();
      return adminApi.deleteRewardStation(token!, id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reward-stations"] });
      toast.success("Station deleted");
    },
    onError: (err: AxiosError<{ error: string }>) => toast.error(err.response?.data?.error || "Failed to delete"),
  });

  const openEdit = (station: RewardStation) => {
    setEditStation(station);
    setForm({
      name: station.name,
      pointsRequired: String(station.pointsRequired),
      prizeName: station.prizeName || "",
      description: station.description || "",
    });
  };

  if (isLoading) return <Skeleton className="h-64 w-full" />;

  return (
    <>
      <div className="flex justify-end mb-4">
        <Button onClick={() => { setShowCreate(true); setForm({ name: "", pointsRequired: "", prizeName: "", description: "" }); }}>
          <Plus className="h-4 w-4 mr-2" /> New Station
        </Button>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Points Required</TableHead>
            <TableHead>Prize</TableHead>
            <TableHead>Unlocked</TableHead>
            <TableHead>Claimed</TableHead>
            <TableHead>Fulfilled</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {stations?.map((station: RewardStation) => (
            <TableRow key={station.id}>
              <TableCell className="font-medium">{station.name}</TableCell>
              <TableCell>{station.pointsRequired.toLocaleString()}</TableCell>
              <TableCell>{station.prizeName || "—"}</TableCell>
              <TableCell>{station.stats?.totalUnlocked ?? 0}</TableCell>
              <TableCell>{station.stats?.claimed ?? 0}</TableCell>
              <TableCell>{station.stats?.fulfilled ?? 0}</TableCell>
              <TableCell>
                <Badge variant={station.isActive ? "default" : "secondary"}>
                  {station.isActive ? "Active" : "Inactive"}
                </Badge>
              </TableCell>
              <TableCell>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEdit(station)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button size="sm" variant="ghost" className="text-red-500" onClick={() => deleteMutation.mutate(station.id)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {/* Create / Edit Dialog */}
      <Dialog open={showCreate || !!editStation} onOpenChange={(o) => { if (!o) { setShowCreate(false); setEditStation(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editStation ? "Edit Station" : "New Station"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium">Name</label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Estacion Bronce" />
            </div>
            <div>
              <label className="text-sm font-medium">Points Required</label>
              <Input type="number" value={form.pointsRequired} onChange={(e) => setForm({ ...form, pointsRequired: e.target.value })} />
            </div>
            <div>
              <label className="text-sm font-medium">Prize Name</label>
              <Input value={form.prizeName} onChange={(e) => setForm({ ...form, prizeName: e.target.value })} placeholder="Free Premium Month" />
            </div>
            <div>
              <label className="text-sm font-medium">Description</label>
              <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowCreate(false); setEditStation(null); }}>Cancel</Button>
            <Button
              onClick={() => {
                const data = { name: form.name, pointsRequired: parseInt(form.pointsRequired), prizeName: form.prizeName, description: form.description };
                if (editStation) {
                  updateMutation.mutate({ id: editStation.id, data });
                } else {
                  createMutation.mutate(data);
                }
              }}
              disabled={createMutation.isPending || updateMutation.isPending || !form.name || !form.pointsRequired}
            >
              {(createMutation.isPending || updateMutation.isPending) ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ── Tremendous Balance Widget ──

function BalanceWidget() {
  const { getToken } = useAuth();
  const { data, isError, error } = useQuery({
    queryKey: ["tremendous-balance"],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getTremendousBalance(token!);
      return res.data.data as TremendousBalance;
    },
    refetchInterval: 60_000,
    retry: false,
  });

  if (isError) {
    const msg = (error as AxiosError<{ error: string }>)?.response?.data?.error || "Tremendous not configured";
    return (
      <Card className="p-4 border-red-500/50">
        <div className="flex items-center gap-3">
          <AlertTriangle className="h-5 w-5 text-red-500" />
          <div>
            <p className="text-xs text-muted-foreground">Tremendous balance</p>
            <p className="text-sm font-medium">{msg}</p>
          </div>
        </div>
      </Card>
    );
  }

  if (!data) {
    return <Skeleton className="h-20" />;
  }

  const amount = data.availableCents / 100;
  return (
    <Card className={`p-4 ${data.lowBalance ? "border-yellow-500" : ""}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Wallet className={`h-5 w-5 ${data.lowBalance ? "text-yellow-500" : "text-green-500"}`} />
          <div>
            <p className="text-xs text-muted-foreground">Tremendous balance</p>
            <p className="text-2xl font-bold">
              {amount.toLocaleString("en-US", { style: "currency", currency: data.currency })}
            </p>
          </div>
        </div>
        {data.lowBalance && (
          <Badge variant="outline" className="text-yellow-600 border-yellow-600">
            Low balance
          </Badge>
        )}
      </div>
    </Card>
  );
}

// ── Order status badge ──

const ORDER_STATUS_CFG: Record<TremendousOrderStatus, { label: string; cls: string }> = {
  pending_approval: { label: "Pending approval", cls: "bg-yellow-100 text-yellow-800 hover:bg-yellow-100" },
  approved:         { label: "Approved — sending", cls: "bg-blue-100 text-blue-800 hover:bg-blue-100" },
  delivered:        { label: "Delivered", cls: "bg-green-100 text-green-800 hover:bg-green-100" },
  delivery_failed:  { label: "Delivery failed", cls: "bg-red-100 text-red-800 hover:bg-red-100" },
  canceled:         { label: "Canceled", cls: "bg-gray-100 text-gray-800 hover:bg-gray-100" },
  order_failed:     { label: "Order failed", cls: "bg-red-100 text-red-800 hover:bg-red-100" },
  flagged:          { label: "Flagged for review", cls: "bg-orange-100 text-orange-800 hover:bg-orange-100" },
};

function OrderStatusBadge({ status }: { status: TremendousOrderStatus }) {
  const c = ORDER_STATUS_CFG[status] || ORDER_STATUS_CFG.pending_approval;
  return <Badge className={c.cls}>{c.label}</Badge>;
}

// ── Order card (shown under a claim row after step 1) ──

function OrderCard({
  claim,
  order,
  onApproveSend,
  onReject,
  onRecreate,
  pending,
}: {
  claim: RewardClaim;
  order: TremendousOrder;
  onApproveSend: () => void;
  onReject: () => void;
  onRecreate: () => void;
  pending: boolean;
}) {
  const copyOrderId = () => {
    navigator.clipboard.writeText(order.tremendousOrderId);
    toast.success("Order ID copied");
  };

  const amountStr = (order.amount).toLocaleString("en-US", {
    style: "currency",
    currency: order.currency,
    maximumFractionDigits: 0,
  });
  const eta = order.estimatedDeliveryAt ? new Date(order.estimatedDeliveryAt).toLocaleDateString() : "—";
  const isTerminalFailure = order.status === "delivery_failed" || order.status === "order_failed";
  const isPendingApproval = order.status === "pending_approval";

  return (
    <div className="border rounded-lg p-4 bg-muted/30 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Gift className="h-4 w-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Tremendous order</p>
          <OrderStatusBadge status={order.status} />
        </div>
        <div className="flex items-center gap-1">
          <code className="text-xs text-muted-foreground">{order.tremendousOrderId}</code>
          <Button size="sm" variant="ghost" className="h-6 w-6 p-0" onClick={copyOrderId}>
            <Copy className="h-3 w-3" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div>
          <p className="text-muted-foreground">Amount</p>
          <p className="font-medium">{amountStr}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Recipient</p>
          <p className="font-medium truncate" title={order.recipientEmail}>{order.recipientEmail}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Delivery method</p>
          <p className="font-medium">{order.deliveryMethod}</p>
        </div>
        <div>
          <p className="text-muted-foreground">{order.deliveredAt ? "Delivered" : "ETA"}</p>
          <p className="font-medium">
            {order.deliveredAt ? new Date(order.deliveredAt).toLocaleDateString() : eta}
          </p>
        </div>
      </div>

      {order.failedReason && (
        <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded p-2">
          <strong>Failure:</strong> {order.failedReason}
        </div>
      )}

      <div className="flex gap-2">
        {isPendingApproval && (
          <>
            <Button size="sm" onClick={onApproveSend} disabled={pending}>
              <Send className="h-4 w-4 mr-1" /> Approve send
            </Button>
            <Button size="sm" variant="outline" className="text-red-500" onClick={onReject} disabled={pending}>
              <XCircle className="h-4 w-4 mr-1" /> Reject
            </Button>
          </>
        )}
        {order.status === "approved" && (
          <p className="text-xs text-muted-foreground italic">Waiting for Tremendous to deliver…</p>
        )}
        {isTerminalFailure && (
          <Button size="sm" variant="outline" onClick={onRecreate} disabled={pending}>
            <RotateCw className="h-4 w-4 mr-1" /> Re-create order
          </Button>
        )}
      </div>

      {claim.station.prizeName && (
        <p className="text-xs text-muted-foreground">
          Station prize: {claim.station.prizeName} ({claim.station.pointsRequired.toLocaleString()} pts)
        </p>
      )}
    </div>
  );
}

// ── Claims Tab ──

function ClaimsTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [rejectTarget, setRejectTarget] = useState<RewardClaim | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["reward-claims", page],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getRewardClaims(token!, { page, limit: 20 });
      return res.data.data;
    },
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["reward-claims"] });
    queryClient.invalidateQueries({ queryKey: ["reward-stats"] });
    queryClient.invalidateQueries({ queryKey: ["tremendous-balance"] });
  };

  const mutationOpts = {
    onSuccess: invalidate,
    onError: (err: AxiosError<{ error: string }>) =>
      toast.error(err.response?.data?.error || "Request failed"),
  };

  const approveClaimMutation = useMutation({
    mutationFn: async (id: string) => {
      const token = await getToken();
      return adminApi.approveClaim(token!, id);
    },
    ...mutationOpts,
    onSuccess: () => {
      invalidate();
      toast.success("Tremendous order created — review and approve send");
    },
  });

  const approveSendMutation = useMutation({
    mutationFn: async (id: string) => {
      const token = await getToken();
      return adminApi.approveSend(token!, id);
    },
    ...mutationOpts,
    onSuccess: () => {
      invalidate();
      toast.success("Order approved — Tremendous is sending the card");
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const token = await getToken();
      return adminApi.rejectClaim(token!, id, reason);
    },
    ...mutationOpts,
    onSuccess: () => {
      invalidate();
      setRejectTarget(null);
      setRejectReason("");
      toast.success("Claim rejected — user can re-claim");
    },
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;

  const claims: RewardClaim[] = data?.claims || [];

  if (claims.length === 0) {
    return <p className="text-center text-muted-foreground py-12">No pending claims</p>;
  }

  const pendingAny =
    approveClaimMutation.isPending || approveSendMutation.isPending || rejectMutation.isPending;

  return (
    <>
      <div className="space-y-3">
        {claims.map((claim) => {
          const order = claim.tremendousOrder;
          return (
            <Card key={claim.id} className="overflow-hidden">
              <CardContent className="pt-4 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-medium">
                      {claim.user.firstName} {claim.user.lastName}
                    </p>
                    <p className="text-xs text-muted-foreground">{claim.user.email}</p>
                    <p className="text-sm mt-1">
                      <span className="font-medium">{claim.station.name}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {claim.station.pointsRequired.toLocaleString()} pts
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Claimed {claim.claimedAt ? formatRelativeTime(new Date(claim.claimedAt)) : "—"}
                    </p>
                  </div>

                  {!order && (
                    <div className="flex gap-2 shrink-0">
                      <Button
                        size="sm"
                        onClick={() => approveClaimMutation.mutate(claim.id)}
                        disabled={pendingAny}
                      >
                        <CheckCircle className="h-4 w-4 mr-1" /> Approve claim
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-red-500"
                        onClick={() => {
                          setRejectTarget(claim);
                          setRejectReason("");
                        }}
                        disabled={pendingAny}
                      >
                        <XCircle className="h-4 w-4 mr-1" /> Reject
                      </Button>
                    </div>
                  )}
                </div>

                {order && (
                  <OrderCard
                    claim={claim}
                    order={order}
                    pending={pendingAny}
                    onApproveSend={() => approveSendMutation.mutate(claim.id)}
                    onReject={() => {
                      setRejectTarget(claim);
                      setRejectReason("");
                    }}
                    onRecreate={() => approveClaimMutation.mutate(claim.id)}
                  />
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {data?.totalPages > 1 && (
        <div className="flex justify-center gap-2 mt-4">
          <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
            Prev
          </Button>
          <span className="text-sm text-muted-foreground py-2">
            {page} / {data.totalPages}
          </span>
          <Button size="sm" variant="outline" onClick={() => setPage((p) => p + 1)} disabled={page >= data.totalPages}>
            Next
          </Button>
        </div>
      )}

      <Dialog open={!!rejectTarget} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject claim</DialogTitle>
            <DialogDescription>
              {rejectTarget
                ? `Reject ${rejectTarget.user.email}'s claim for ${rejectTarget.station.name}. The user will be able to re-claim.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Reason (visible in audit log; optional)"
            rows={3}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="default"
              className="bg-red-500 hover:bg-red-600"
              onClick={() =>
                rejectTarget &&
                rejectMutation.mutate({ id: rejectTarget.id, reason: rejectReason.trim() })
              }
              disabled={rejectMutation.isPending}
            >
              {rejectMutation.isPending ? "Rejecting..." : "Reject claim"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ── Social Claims Tab ──

function SocialClaimsTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["social-claims"],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getSocialClaims(token!, { page: 1, limit: 20, status: "pending" });
      return res.data.data;
    },
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const token = await getToken();
      return adminApi.reviewSocialClaim(token!, id, status);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["social-claims"] });
      queryClient.invalidateQueries({ queryKey: ["reward-stats"] });
      toast.success(variables.status === "verified" ? "Approved & points awarded" : "Rejected");
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to review")),
  });

  if (isLoading) return <Skeleton className="h-64 w-full" />;

  const claims = data?.claims || [];

  if (claims.length === 0) {
    return <p className="text-center text-muted-foreground py-12">No pending social claims</p>;
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>User</TableHead>
          <TableHead>Platform</TableHead>
          <TableHead>Username</TableHead>
          <TableHead>Submitted</TableHead>
          <TableHead>Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {claims.map((claim: SocialClaim) => (
          <TableRow key={claim.id}>
            <TableCell>
              <div>
                <p className="font-medium">{claim.user.firstName} {claim.user.lastName}</p>
                <p className="text-xs text-muted-foreground">{claim.user.email}</p>
              </div>
            </TableCell>
            <TableCell>
              <Badge variant="outline" className="capitalize">{claim.platform}</Badge>
            </TableCell>
            <TableCell className="font-mono text-sm">{claim.username}</TableCell>
            <TableCell className="text-sm text-muted-foreground">
              {formatRelativeTime(new Date(claim.createdAt))}
            </TableCell>
            <TableCell>
              <div className="flex gap-1">
                <Button
                  size="sm"
                  variant="default"
                  onClick={() => reviewMutation.mutate({ id: claim.id, status: "verified" })}
                  disabled={reviewMutation.isPending}
                >
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-red-500"
                  onClick={() => reviewMutation.mutate({ id: claim.id, status: "rejected" })}
                  disabled={reviewMutation.isPending}
                >
                  Reject
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ── Bonus Points Dialog ──

function BonusDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [userId, setUserId] = useState("");
  const [points, setPoints] = useState("");
  const [description, setDescription] = useState("");

  const mutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.awardBonusPoints(token!, { userId, points: parseInt(points), description });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reward-stats"] });
      toast.success(`Awarded ${points} bonus points`);
      onClose();
      setUserId("");
      setPoints("");
      setDescription("");
    },
    onError: (err: AxiosError<{ error: string }>) => toast.error(err.response?.data?.error || "Failed to award"),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Award Bonus Points</DialogTitle>
          <DialogDescription>Manually award bonus points to a user.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <label className="text-sm font-medium">User ID</label>
            <Input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="Paste user UUID" />
          </div>
          <div>
            <label className="text-sm font-medium">Points</label>
            <Input type="number" value={points} onChange={(e) => setPoints(e.target.value)} placeholder="100" />
          </div>
          <div>
            <label className="text-sm font-medium">Reason</label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Contest winner" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || !userId || !points}
          >
            {mutation.isPending ? "Awarding..." : "Award Points"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Main Page ──

export default function RewardsPage() {
  const { getToken } = useAuth();
  const [showBonus, setShowBonus] = useState(false);

  const { data: stats } = useQuery({
    queryKey: ["reward-stats"],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getRewardStats(token!);
      return res.data.data;
    },
    refetchInterval: 30000,
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Gift className="h-6 w-6" /> Rewards
          </h1>
          <p className="text-sm text-muted-foreground">Manage reward tasks, stations, and claims</p>
        </div>
        <Button onClick={() => setShowBonus(true)}>
          <Award className="h-4 w-4 mr-2" /> Bonus Points
        </Button>
      </div>

      {/* Tremendous balance */}
      <BalanceWidget />

      {/* Stats */}
      <StatsCards stats={stats} />

      {/* Top Earners */}
      {stats?.topEarners?.length > 0 && (
        <Card>
          <CardHeader>
            <h3 className="text-sm font-semibold">Top Earners</h3>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {stats.topEarners.slice(0, 5).map((entry: TopEarner, i: number) => (
                <div key={entry.userId} className="flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2">
                    <span className="w-5 text-muted-foreground font-mono">#{i + 1}</span>
                    <span className="font-medium">{entry.user.firstName} {entry.user.lastName}</span>
                    <span className="text-muted-foreground">{entry.user.email}</span>
                  </div>
                  <Badge variant="outline">{entry.totalPoints.toLocaleString()} pts</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tabs */}
      <Tabs defaultValue="tasks">
        <TabsList>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
          <TabsTrigger value="stations">Stations</TabsTrigger>
          <TabsTrigger value="claims">Claims</TabsTrigger>
          <TabsTrigger value="social">Social Verification</TabsTrigger>
        </TabsList>
        <TabsContent value="tasks" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <TasksTab />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="stations" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <StationsTab />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="claims" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <ClaimsTab />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="social" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <SocialClaimsTab />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Bonus Dialog */}
      <BonusDialog open={showBonus} onClose={() => setShowBonus(false)} />
    </div>
  );
}
