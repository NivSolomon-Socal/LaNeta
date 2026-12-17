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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  MessageCircle,
  Shield,
  ShieldAlert,
  ShieldX,
  AlertTriangle,
  Trash2,
  CheckCircle,
  Ban,
  Plus,
  X,
  Search,
  Flag,
  MessageSquare,
  CornerDownRight,
} from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import { formatRelativeTime } from "@/lib/utils";
import type {
  FlaggedComment,
  CommentStats,
  BannedWord,
  AdminComment,
  CommentReport,
} from "@/types";

// ────────────────────────────────────────────────────────────
// Stats cards
// ────────────────────────────────────────────────────────────

function StatsCards({ stats }: { stats: CommentStats | undefined }) {
  const items = [
    { label: "Active", value: stats?.total ?? "-", icon: MessageCircle, color: "text-green-500" },
    { label: "Flagged", value: stats?.flagged ?? "-", icon: ShieldAlert, color: "text-yellow-500" },
    { label: "Removed", value: stats?.removed ?? "-", icon: ShieldX, color: "text-red-500" },
    { label: "Bans", value: stats?.bans ?? "-", icon: Ban, color: "text-orange-500" },
    { label: "Reports today", value: stats?.reportsToday ?? "-", icon: AlertTriangle, color: "text-purple-500" },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {items.map((item) => (
        <Card key={item.label} className="p-4">
          <div className="flex items-center gap-3">
            <item.icon className={`h-5 w-5 ${item.color}`} />
            <div>
              <div className="text-2xl font-bold">{item.value}</div>
              <div className="text-xs text-muted-foreground">{item.label}</div>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Flagged comments tab
// ────────────────────────────────────────────────────────────

function FlaggedTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("flagged");
  const [banTarget, setBanTarget] = useState<FlaggedComment | null>(null);
  const [banReason, setBanReason] = useState("");
  const [banDuration, setBanDuration] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["flagged-comments", statusFilter],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getFlaggedComments(token!, { status: statusFilter, limit: 50 });
      return res.data as { data: { comments: FlaggedComment[]; hasMore: boolean } };
    },
  });

  const comments = data?.data?.comments ?? [];

  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const token = await getToken();
      return adminApi.updateCommentStatus(token!, id, status);
    },
    onSuccess: () => {
      toast.success("Comment updated");
      queryClient.invalidateQueries({ queryKey: ["flagged-comments"] });
      queryClient.invalidateQueries({ queryKey: ["comment-stats"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to update comment")),
  });

  const banMutation = useMutation({
    mutationFn: async () => {
      if (!banTarget) return;
      const token = await getToken();
      return adminApi.banUser(token!, {
        userId: banTarget.user.id,
        reason: banReason || undefined,
        durationDays: banDuration ? parseInt(banDuration) : undefined,
      });
    },
    onSuccess: () => {
      toast.success("User banned from commenting");
      setBanTarget(null);
      setBanReason("");
      setBanDuration("");
      queryClient.invalidateQueries({ queryKey: ["comment-stats"] });
      queryClient.invalidateQueries({ queryKey: ["comment-bans"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to ban user")),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="flagged">Flagged</SelectItem>
            <SelectItem value="removed">Removed</SelectItem>
            <SelectItem value="active">Active</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      ) : comments.length === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">
          <Shield className="h-8 w-8 mx-auto mb-2 opacity-40" />
          <p>No {statusFilter} comments</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {comments.map((comment) => (
            <Card key={comment.id} className="overflow-hidden">
              <div className="p-4 space-y-3">
                {/* Author + meta */}
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar className="h-8 w-8">
                      <AvatarImage src={comment.user.imageUrl || undefined} />
                      <AvatarFallback>
                        {comment.user.firstName?.[0]}
                        {comment.user.lastName?.[0]}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">
                        {comment.user.firstName} {comment.user.lastName}
                      </div>
                      <div className="text-xs text-muted-foreground truncate">
                        {comment.user.email}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Badge variant="outline" className="text-[10px]">
                      {comment.eventLeague || "Event"}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatRelativeTime(comment.createdAt)}
                    </span>
                  </div>
                </div>

                {/* Comment content */}
                <div className="bg-muted/50 rounded-lg p-3">
                  <p className="text-sm whitespace-pre-wrap break-words">
                    {comment.content}
                  </p>
                  {comment.eventName && (
                    <p className="text-xs text-muted-foreground mt-2">
                      Event: {comment.eventName}
                    </p>
                  )}
                </div>

                {/* Moderation note */}
                {comment.moderationNote && (
                  <div className="flex items-start gap-2 text-xs text-yellow-600 bg-yellow-50 dark:bg-yellow-950/30 rounded-lg p-2">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                    {comment.moderationNote}
                  </div>
                )}

                {/* Reports */}
                {comment.reports.length > 0 && (
                  <div className="text-xs text-muted-foreground">
                    <span className="font-medium">{comment._count.reports} reports:</span>{" "}
                    {comment.reports.map((r) => r.reason).join(", ")}
                  </div>
                )}

                {/* Actions */}
                <div className="flex items-center gap-2 pt-1">
                  {comment.status === "flagged" && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-green-600 border-green-200 hover:bg-green-50"
                        onClick={() => statusMutation.mutate({ id: comment.id, status: "active" })}
                        disabled={statusMutation.isPending}
                      >
                        <CheckCircle className="h-3.5 w-3.5 mr-1.5" />
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-red-600 border-red-200 hover:bg-red-50"
                        onClick={() => statusMutation.mutate({ id: comment.id, status: "removed" })}
                        disabled={statusMutation.isPending}
                      >
                        <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                        Remove
                      </Button>
                    </>
                  )}
                  {comment.status === "removed" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-green-600 border-green-200 hover:bg-green-50"
                      onClick={() => statusMutation.mutate({ id: comment.id, status: "active" })}
                      disabled={statusMutation.isPending}
                    >
                      <CheckCircle className="h-3.5 w-3.5 mr-1.5" />
                      Restore
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-orange-600 border-orange-200 hover:bg-orange-50"
                    onClick={() => setBanTarget(comment)}
                  >
                    <Ban className="h-3.5 w-3.5 mr-1.5" />
                    Ban User
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Ban dialog */}
      <Dialog open={!!banTarget} onOpenChange={(open) => !open && setBanTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ban user from commenting</DialogTitle>
            <DialogDescription>
              {banTarget?.user.firstName} {banTarget?.user.lastName} ({banTarget?.user.email})
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Input
              placeholder="Reason (optional)"
              value={banReason}
              onChange={(e) => setBanReason(e.target.value)}
            />
            <Select value={banDuration} onValueChange={setBanDuration}>
              <SelectTrigger>
                <SelectValue placeholder="Duration" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">Permanent</SelectItem>
                <SelectItem value="1">1 day</SelectItem>
                <SelectItem value="7">7 days</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
                <SelectItem value="90">90 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBanTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => banMutation.mutate()}
              disabled={banMutation.isPending}
            >
              {banMutation.isPending ? "Banning..." : "Ban User"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Banned users tab
// ────────────────────────────────────────────────────────────

function BannedUsersTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();

  // We don't have a dedicated list-bans endpoint, so we'll show the ban count from stats
  // and provide an unban-by-userId action. For now, flagged comments show the ban button.
  // A full banned users list would need a new server endpoint.

  const unbanMutation = useMutation({
    mutationFn: async (userId: string) => {
      const token = await getToken();
      return adminApi.unbanUser(token!, userId);
    },
    onSuccess: () => {
      toast.success("User unbanned");
      queryClient.invalidateQueries({ queryKey: ["comment-stats"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to unban user")),
  });

  const [userId, setUserId] = useState("");

  return (
    <Card>
      <CardHeader className="pb-3">
        <p className="text-sm text-muted-foreground">
          Enter a user ID to unban them from commenting.
        </p>
      </CardHeader>
      <CardContent>
        <div className="flex gap-2">
          <Input
            placeholder="User ID"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            className="max-w-sm"
          />
          <Button
            variant="outline"
            disabled={!userId.trim() || unbanMutation.isPending}
            onClick={() => {
              unbanMutation.mutate(userId.trim());
              setUserId("");
            }}
          >
            Unban
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ────────────────────────────────────────────────────────────
// Banned words tab
// ────────────────────────────────────────────────────────────

function BannedWordsTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [newWord, setNewWord] = useState("");
  const [newLanguage, setNewLanguage] = useState("both");

  const { data, isLoading } = useQuery({
    queryKey: ["banned-words"],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getBannedWords(token!);
      return res.data as { data: BannedWord[] };
    },
  });

  const words = data?.data ?? [];

  const addMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.addBannedWord(token!, { word: newWord.trim(), language: newLanguage });
    },
    onSuccess: () => {
      toast.success("Word added");
      setNewWord("");
      queryClient.invalidateQueries({ queryKey: ["banned-words"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to add word")),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const token = await getToken();
      return adminApi.deleteBannedWord(token!, id);
    },
    onSuccess: () => {
      toast.success("Word removed");
      queryClient.invalidateQueries({ queryKey: ["banned-words"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to remove word")),
  });

  return (
    <div className="space-y-4">
      {/* Add word form */}
      <Card>
        <CardContent className="pt-4">
          <div className="flex gap-2">
            <Input
              placeholder="Add banned word..."
              value={newWord}
              onChange={(e) => setNewWord(e.target.value)}
              className="max-w-xs"
              onKeyDown={(e) => {
                if (e.key === "Enter" && newWord.trim()) addMutation.mutate();
              }}
            />
            <Select value={newLanguage} onValueChange={setNewLanguage}>
              <SelectTrigger className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="both">Both</SelectItem>
                <SelectItem value="es">Spanish</SelectItem>
                <SelectItem value="en">English</SelectItem>
              </SelectContent>
            </Select>
            <Button
              onClick={() => addMutation.mutate()}
              disabled={!newWord.trim() || addMutation.isPending}
            >
              <Plus className="h-4 w-4 mr-1" />
              Add
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Words table */}
      <Card>
        <CardContent className="pt-4">
          {isLoading ? (
            <div className="space-y-2">
              {[...Array(5)].map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : words.length === 0 ? (
            <p className="text-center text-muted-foreground py-6">
              No banned words configured
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Word</TableHead>
                  <TableHead>Language</TableHead>
                  <TableHead>Added</TableHead>
                  <TableHead className="w-16" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {words.map((word) => (
                  <TableRow key={word.id}>
                    <TableCell className="font-mono text-sm">
                      {word.word}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-[10px]">
                        {word.language === "both" ? "ES/EN" : word.language.toUpperCase()}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatRelativeTime(word.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-muted-foreground hover:text-red-500"
                        onClick={() => deleteMutation.mutate(word.id)}
                        disabled={deleteMutation.isPending}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// All comments tab
// ────────────────────────────────────────────────────────────

function AllCommentsTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [comments, setComments] = useState<AdminComment[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);

  const { isLoading, isFetching } = useQuery({
    queryKey: ["all-comments", statusFilter, search, cursor],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { limit: 20 };
      if (statusFilter !== "all") params.status = statusFilter;
      if (search) params.search = search;
      if (cursor) params.cursor = cursor;
      const res = await adminApi.getAllComments(token!, params);
      const result = res.data as { data: { comments: AdminComment[]; hasMore: boolean } };
      if (cursor) {
        setComments((prev) => [...prev, ...result.data.comments]);
      } else {
        setComments(result.data.comments);
      }
      setHasMore(result.data.hasMore);
      return result;
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const token = await getToken();
      return adminApi.updateCommentStatus(token!, id, status);
    },
    onSuccess: () => {
      toast.success("Comment updated");
      queryClient.invalidateQueries({ queryKey: ["all-comments"] });
      queryClient.invalidateQueries({ queryKey: ["comment-stats"] });
      queryClient.invalidateQueries({ queryKey: ["flagged-comments"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to update comment")),
  });

  const handleSearch = () => { setCursor(null); setSearch(searchInput.trim()); };
  const handleStatusChange = (val: string) => { setCursor(null); setStatusFilter(val); };
  const loadMore = () => {
    if (comments.length > 0) setCursor(comments[comments.length - 1].id);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search comments, users..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleSearch(); }}
            className="pl-9"
          />
        </div>
        <Button variant="outline" size="sm" onClick={handleSearch}>Search</Button>
        <Select value={statusFilter} onValueChange={handleStatusChange}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="flagged">Flagged</SelectItem>
            <SelectItem value="removed">Removed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-32" />)}
        </div>
      ) : comments.length === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">
          <MessageCircle className="h-8 w-8 mx-auto mb-2 opacity-40" />
          <p>No comments found</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {comments.map((comment) => (
            <Card key={comment.id} className="overflow-hidden">
              <div className="p-4 space-y-3">
                {/* Author + meta */}
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar className="h-8 w-8">
                      <AvatarImage src={comment.user.imageUrl || undefined} />
                      <AvatarFallback>
                        {comment.user.firstName?.[0]}{comment.user.lastName?.[0]}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">
                        {comment.user.firstName} {comment.user.lastName}
                      </div>
                      <div className="text-xs text-muted-foreground truncate">
                        {comment.user.email}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Badge
                      variant={comment.status === "flagged" ? "destructive" : comment.status === "removed" ? "secondary" : "outline"}
                      className="text-[10px]"
                    >
                      {comment.status}
                    </Badge>
                    {comment.eventLeague && (
                      <Badge variant="outline" className="text-[10px]">
                        {comment.eventLeague}
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {formatRelativeTime(comment.createdAt)}
                    </span>
                  </div>
                </div>

                {/* Comment content */}
                <div className="bg-muted/50 rounded-lg p-3">
                  <p className="text-sm whitespace-pre-wrap break-words">{comment.content}</p>
                  {comment.eventName && (
                    <p className="text-xs text-muted-foreground mt-2">Event: {comment.eventName}</p>
                  )}
                </div>

                {/* Stats row */}
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <span>{comment._count.likes} likes</span>
                  <span>{comment._count.replies} replies</span>
                  {comment._count.reports > 0 && (
                    <span className="text-red-500">{comment._count.reports} reports</span>
                  )}
                </div>

                {/* Moderation note */}
                {comment.moderationNote && (
                  <div className="flex items-start gap-2 text-xs text-yellow-600 bg-yellow-50 dark:bg-yellow-950/30 rounded-lg p-2">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                    {comment.moderationNote}
                  </div>
                )}

                {/* Reports */}
                {comment.reports.length > 0 && (
                  <div className="text-xs text-muted-foreground">
                    <span className="font-medium">Reports:</span>{" "}
                    {comment.reports.map((r) => r.reason).join(", ")}
                  </div>
                )}

                {/* Actions */}
                <div className="flex items-center gap-2 pt-1">
                  {comment.status !== "active" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-green-600 border-green-200 hover:bg-green-50"
                      onClick={() => statusMutation.mutate({ id: comment.id, status: "active" })}
                      disabled={statusMutation.isPending}
                    >
                      <CheckCircle className="h-3.5 w-3.5 mr-1.5" />
                      {comment.status === "removed" ? "Restore" : "Approve"}
                    </Button>
                  )}
                  {comment.status !== "removed" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-red-600 border-red-200 hover:bg-red-50"
                      onClick={() => statusMutation.mutate({ id: comment.id, status: "removed" })}
                      disabled={statusMutation.isPending}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                      Remove
                    </Button>
                  )}
                </div>

                {/* Replies */}
                {comment.replies.length > 0 && (
                  <div className="ml-6 border-l-2 border-muted pl-4 space-y-3 mt-3">
                    {comment.replies.map((reply) => (
                      <div key={reply.id} className="space-y-2">
                        <div className="flex items-center gap-2">
                          <CornerDownRight className="h-3 w-3 text-muted-foreground" />
                          <Avatar className="h-6 w-6">
                            <AvatarImage src={reply.user.imageUrl || undefined} />
                            <AvatarFallback className="text-[10px]">
                              {reply.user.firstName?.[0]}{reply.user.lastName?.[0]}
                            </AvatarFallback>
                          </Avatar>
                          <span className="text-xs font-medium">
                            {reply.user.firstName} {reply.user.lastName}
                          </span>
                          <Badge
                            variant={reply.status === "flagged" ? "destructive" : reply.status === "removed" ? "secondary" : "outline"}
                            className="text-[9px] px-1 py-0"
                          >
                            {reply.status}
                          </Badge>
                          <span className="text-[10px] text-muted-foreground">
                            {formatRelativeTime(reply.createdAt)}
                          </span>
                        </div>
                        <div className="bg-muted/30 rounded p-2">
                          <p className="text-xs whitespace-pre-wrap break-words">{reply.content}</p>
                        </div>
                        {reply.reports.length > 0 && (
                          <div className="text-[10px] text-red-500">
                            {reply._count.reports} reports: {reply.reports.map((r) => r.reason).join(", ")}
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          {reply.status !== "active" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 text-[10px] text-green-600"
                              onClick={() => statusMutation.mutate({ id: reply.id, status: "active" })}
                              disabled={statusMutation.isPending}
                            >
                              Approve
                            </Button>
                          )}
                          {reply.status !== "removed" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 text-[10px] text-red-600"
                              onClick={() => statusMutation.mutate({ id: reply.id, status: "removed" })}
                              disabled={statusMutation.isPending}
                            >
                              Remove
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          ))}
          {hasMore && (
            <div className="flex justify-center pt-2">
              <Button variant="outline" onClick={loadMore} disabled={isFetching}>
                {isFetching ? "Loading..." : "Load More"}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Reports tab
// ────────────────────────────────────────────────────────────

function ReportsTab() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [reasonFilter, setReasonFilter] = useState("all");
  const [reports, setReports] = useState<CommentReport[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);

  const { isLoading, isFetching } = useQuery({
    queryKey: ["comment-reports", reasonFilter, cursor],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { limit: 30 };
      if (reasonFilter !== "all") params.reason = reasonFilter;
      if (cursor) params.cursor = cursor;
      const res = await adminApi.getCommentReports(token!, params);
      const result = res.data as { data: { reports: CommentReport[]; hasMore: boolean } };
      if (cursor) {
        setReports((prev) => [...prev, ...result.data.reports]);
      } else {
        setReports(result.data.reports);
      }
      setHasMore(result.data.hasMore);
      return result;
    },
  });

  const handleReasonChange = (val: string) => { setCursor(null); setReasonFilter(val); };
  const loadMore = () => {
    if (reports.length > 0) setCursor(reports[reports.length - 1].id);
  };

  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const token = await getToken();
      return adminApi.updateCommentStatus(token!, id, status);
    },
    onSuccess: () => {
      toast.success("Comment updated");
      queryClient.invalidateQueries({ queryKey: ["comment-reports"] });
      queryClient.invalidateQueries({ queryKey: ["comment-stats"] });
      queryClient.invalidateQueries({ queryKey: ["flagged-comments"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to update comment")),
  });

  const reasonLabels: Record<string, string> = {
    spam: "Spam",
    harassment: "Harassment",
    hate_speech: "Hate Speech",
    misinformation: "Misinformation",
    other: "Other",
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Select value={reasonFilter} onValueChange={handleReasonChange}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All reasons</SelectItem>
            <SelectItem value="spam">Spam</SelectItem>
            <SelectItem value="harassment">Harassment</SelectItem>
            <SelectItem value="hate_speech">Hate Speech</SelectItem>
            <SelectItem value="misinformation">Misinformation</SelectItem>
            <SelectItem value="other">Other</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24" />)}
        </div>
      ) : reports.length === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">
          <Flag className="h-8 w-8 mx-auto mb-2 opacity-40" />
          <p>No reports found</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {reports.map((report) => (
            <Card key={report.id} className="overflow-hidden">
              <div className="p-4 space-y-3">
                {/* Reporter info */}
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Avatar className="h-7 w-7">
                      <AvatarImage src={report.user.imageUrl || undefined} />
                      <AvatarFallback className="text-[10px]">
                        {report.user.firstName?.[0]}{report.user.lastName?.[0]}
                      </AvatarFallback>
                    </Avatar>
                    <div>
                      <span className="text-sm font-medium">
                        {report.user.firstName} {report.user.lastName}
                      </span>
                      <span className="text-xs text-muted-foreground ml-2">reported</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Badge variant="destructive" className="text-[10px]">
                      {reasonLabels[report.reason] || report.reason}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatRelativeTime(report.createdAt)}
                    </span>
                  </div>
                </div>

                {/* Report details */}
                {report.details && (
                  <p className="text-xs text-muted-foreground italic">
                    &quot;{report.details}&quot;
                  </p>
                )}

                {/* Reported comment */}
                <div className="bg-muted/50 rounded-lg p-3 space-y-1">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-medium">
                      {report.comment.user.firstName} {report.comment.user.lastName}
                    </span>
                    <Badge
                      variant={report.comment.status === "flagged" ? "destructive" : report.comment.status === "removed" ? "secondary" : "outline"}
                      className="text-[9px] px-1 py-0"
                    >
                      {report.comment.status}
                    </Badge>
                  </div>
                  <p className="text-sm whitespace-pre-wrap break-words">
                    {report.comment.content}
                  </p>
                </div>

                {/* Actions on reported comment */}
                <div className="flex items-center gap-2">
                  {report.comment.status !== "removed" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-red-600 border-red-200 hover:bg-red-50"
                      onClick={() => statusMutation.mutate({ id: report.comment.id, status: "removed" })}
                      disabled={statusMutation.isPending}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                      Remove Comment
                    </Button>
                  )}
                  {report.comment.status !== "active" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-green-600 border-green-200 hover:bg-green-50"
                      onClick={() => statusMutation.mutate({ id: report.comment.id, status: "active" })}
                      disabled={statusMutation.isPending}
                    >
                      <CheckCircle className="h-3.5 w-3.5 mr-1.5" />
                      {report.comment.status === "removed" ? "Restore" : "Dismiss"}
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          ))}
          {hasMore && (
            <div className="flex justify-center pt-2">
              <Button variant="outline" onClick={loadMore} disabled={isFetching}>
                {isFetching ? "Loading..." : "Load More"}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Main page
// ────────────────────────────────────────────────────────────

export default function CommentsPage() {
  const { getToken } = useAuth();

  const { data: statsData } = useQuery({
    queryKey: ["comment-stats"],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getCommentStats(token!);
      return res.data as { data: CommentStats };
    },
    refetchInterval: 30000,
  });

  const stats = statsData?.data;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Comment Moderation</h1>

      <StatsCards stats={stats} />

      <Tabs defaultValue="all-comments">
        <TabsList>
          <TabsTrigger value="all-comments" className="gap-1.5">
            <MessageSquare className="h-3.5 w-3.5" />
            All Comments
          </TabsTrigger>
          <TabsTrigger value="flagged" className="gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5" />
            Flagged
            {stats?.flagged ? (
              <Badge variant="destructive" className="ml-1 h-5 px-1.5 text-[10px]">
                {stats.flagged}
              </Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="reports" className="gap-1.5">
            <Flag className="h-3.5 w-3.5" />
            Reports
            {stats?.reportsToday ? (
              <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-[10px]">
                {stats.reportsToday}
              </Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="bans" className="gap-1.5">
            <Ban className="h-3.5 w-3.5" />
            Banned Users
          </TabsTrigger>
          <TabsTrigger value="words" className="gap-1.5">
            <Shield className="h-3.5 w-3.5" />
            Banned Words
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all-comments" className="mt-4">
          <AllCommentsTab />
        </TabsContent>

        <TabsContent value="flagged" className="mt-4">
          <FlaggedTab />
        </TabsContent>

        <TabsContent value="reports" className="mt-4">
          <ReportsTab />
        </TabsContent>

        <TabsContent value="bans" className="mt-4">
          <BannedUsersTab />
        </TabsContent>

        <TabsContent value="words" className="mt-4">
          <BannedWordsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
