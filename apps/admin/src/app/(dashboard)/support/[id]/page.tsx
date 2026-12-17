"use client";

import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { useParams, useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { ArrowLeft, Send, User, Shield, Clock, Mail, MessageSquare, ExternalLink, CircleDot } from "lucide-react";
import { formatDate, formatRelativeTime } from "@/lib/utils";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import { cn } from "@/lib/utils";
import type { SupportTicketDetail, SupportMessage } from "@/types";

const STATUS_CONFIG: Record<string, { label: string; color: string; dot: string }> = {
  open: { label: "Open", color: "bg-yellow-100 text-yellow-700 border-yellow-200", dot: "bg-yellow-500" },
  replied: { label: "Replied", color: "bg-[#FF6B35]/10 text-[#FF6B35] border-[#FF6B35]/20", dot: "bg-[#FF6B35]" },
  closed: { label: "Closed", color: "bg-gray-100 text-gray-600 border-gray-200", dot: "bg-gray-400" },
};

export default function TicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { getToken } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [replyBody, setReplyBody] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const { data: ticket, isLoading } = useQuery({
    queryKey: ["support-ticket", id],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getSupportTicket(token!, id)).data as SupportTicketDetail;
    },
  });

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [ticket?.messages.length]);

  const replyMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.replySupportTicket(token!, id, replyBody);
    },
    onSuccess: () => {
      toast.success("Reply sent!");
      setReplyBody("");
      queryClient.invalidateQueries({ queryKey: ["support-ticket", id] });
      queryClient.invalidateQueries({ queryKey: ["support-tickets"] });
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to send reply")),
  });

  const statusMutation = useMutation({
    mutationFn: async (status: string) => {
      const token = await getToken();
      return adminApi.updateTicketStatus(token!, id, status);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["support-ticket", id] });
      queryClient.invalidateQueries({ queryKey: ["support-tickets"] });
      toast.success("Status updated");
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to update status")),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <Skeleton className="h-96" />
            <Skeleton className="h-32" />
          </div>
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }

  if (!ticket) return <div className="text-muted-foreground">Ticket not found</div>;

  const statusInfo = STATUS_CONFIG[ticket.status];

  return (
    <TooltipProvider>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start gap-3">
          <Button variant="ghost" size="icon" className="shrink-0 mt-0.5" onClick={() => router.push("/support")}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl md:text-2xl font-bold leading-tight">{ticket.subject}</h1>
            <div className="flex flex-wrap items-center gap-2 mt-1.5">
              <Badge className={cn("border", statusInfo.color)} variant="secondary">
                <CircleDot className="h-3 w-3 mr-1" />
                {statusInfo.label}
              </Badge>
              <span className="text-xs text-muted-foreground">#{ticket.id.slice(0, 8)}</span>
              <span className="text-xs text-muted-foreground">opened {formatRelativeTime(ticket.createdAt)}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Conversation */}
          <div className="lg:col-span-2 space-y-4">
            <Card className="overflow-hidden">
              {/* Conversation header */}
              <div className="px-6 py-3 bg-muted/30 border-b flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <MessageSquare className="h-4 w-4" />
                  <span>{ticket.messages.length} message{ticket.messages.length !== 1 ? "s" : ""}</span>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Clock className="h-3.5 w-3.5" />
                  <span>Updated {formatRelativeTime(ticket.updatedAt)}</span>
                </div>
              </div>

              {/* Messages */}
              <CardContent className="p-0">
                <div className="max-h-[550px] overflow-y-auto">
                  <div className="p-6 space-y-6">
                    {ticket.messages.map((msg: SupportMessage, index: number) => {
                      const isInbound = msg.direction === "inbound";
                      const showDateSeparator = index > 0 && new Date(msg.createdAt).toDateString() !== new Date(ticket.messages[index - 1].createdAt).toDateString();

                      return (
                        <div key={msg.id}>
                          {/* Date separator */}
                          {showDateSeparator && (
                            <div className="flex items-center gap-3 my-4">
                              <div className="flex-1 h-px bg-border" />
                              <span className="text-xs text-muted-foreground px-2">
                                {new Date(msg.createdAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
                              </span>
                              <div className="flex-1 h-px bg-border" />
                            </div>
                          )}

                          <div className={cn("flex gap-3", !isInbound && "flex-row-reverse")}>
                            {/* Avatar */}
                            <div className="shrink-0 mt-1">
                              {isInbound ? (
                                ticket.user ? (
                                  <Avatar className="h-9 w-9 ring-2 ring-background shadow-sm">
                                    <AvatarImage src={ticket.user.imageUrl || undefined} />
                                    <AvatarFallback className="bg-orange-100 text-orange-700 text-xs font-medium">
                                      {ticket.user.firstName?.[0]}{ticket.user.lastName?.[0]}
                                    </AvatarFallback>
                                  </Avatar>
                                ) : (
                                  <div className="h-9 w-9 rounded-full bg-orange-100 flex items-center justify-center ring-2 ring-background shadow-sm">
                                    <User className="h-4 w-4 text-orange-600" />
                                  </div>
                                )
                              ) : (
                                <div className="h-9 w-9 rounded-full bg-blue-100 flex items-center justify-center ring-2 ring-background shadow-sm">
                                  <Shield className="h-4 w-4 text-[#FF6B35]" />
                                </div>
                              )}
                            </div>

                            {/* Message bubble */}
                            <div className={cn("max-w-[80%] group", !isInbound && "text-right")}>
                              {/* Sender info */}
                              <div className={cn("flex items-center gap-2 mb-1", !isInbound && "flex-row-reverse")}>
                                <span className="text-xs font-semibold">
                                  {isInbound
                                    ? ticket.user
                                      ? `${ticket.user.firstName} ${ticket.user.lastName}`
                                      : ticket.senderEmail
                                    : msg.admin
                                      ? `${msg.admin.firstName} ${msg.admin.lastName}`
                                      : "Admin"}
                                </span>
                                {isInbound && (
                                  <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 font-normal">Customer</Badge>
                                )}
                                {!isInbound && (
                                  <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 font-normal text-[#FF6B35] border-[#FF6B35]/30">Admin</Badge>
                                )}
                              </div>

                              {/* Bubble */}
                              <div
                                className={cn(
                                  "rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm",
                                  isInbound
                                    ? "bg-muted/80 rounded-tl-md text-left"
                                    : "bg-[#FF6B35] text-white rounded-tr-md text-left"
                                )}
                              >
                                <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                              </div>

                              {/* Timestamp */}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <p className={cn(
                                    "text-[10px] text-muted-foreground mt-1 opacity-0 group-hover:opacity-100 transition-opacity",
                                    !isInbound && "text-right"
                                  )}>
                                    {formatRelativeTime(msg.createdAt)}
                                  </p>
                                </TooltipTrigger>
                                <TooltipContent side="bottom" className="text-xs">
                                  {formatDate(msg.createdAt)}
                                </TooltipContent>
                              </Tooltip>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    <div ref={messagesEndRef} />
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Reply form */}
            {ticket.status !== "closed" ? (
              <Card>
                <CardContent className="pt-5 pb-4">
                  <div className="flex items-center gap-2 mb-3">
                    <Mail className="h-4 w-4 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground">
                      Replying to <span className="font-medium text-foreground">{ticket.senderEmail}</span>
                    </span>
                  </div>
                  <Textarea
                    placeholder="Type your reply..."
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    maxLength={50000}
                    rows={4}
                    className="resize-none border-muted focus-visible:ring-blue-500"
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && replyBody.trim()) {
                        replyMutation.mutate();
                      }
                    }}
                  />
                  <div className="flex justify-between items-center mt-3">
                    <p className="text-[10px] text-muted-foreground">
                      <kbd className="px-1 py-0.5 rounded bg-muted font-mono text-[10px]">⌘↵</kbd> to send
                      {replyBody.length > 45000 && <span className="ml-2 text-orange-500">{replyBody.length.toLocaleString()}/50,000</span>}
                    </p>
                    <Button
                      onClick={() => replyMutation.mutate()}
                      disabled={!replyBody.trim() || replyMutation.isPending}
                      size="sm"
                    >
                      <Send className="h-3.5 w-3.5 mr-2" />
                      {replyMutation.isPending ? "Sending..." : "Send Reply"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="py-6 text-center text-sm text-muted-foreground">
                  This ticket is closed. Change status to reopen.
                </CardContent>
              </Card>
            )}
          </div>

          {/* Sidebar */}
          <div className="space-y-4">
            {/* Status card */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium text-muted-foreground">Status</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <Select value={ticket.status} onValueChange={(v) => statusMutation.mutate(v)}>
                  <SelectTrigger>
                    <div className="flex items-center gap-2">
                      <div className={cn("h-2 w-2 rounded-full", STATUS_CONFIG[ticket.status]?.dot)} />
                      <SelectValue />
                    </div>
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(STATUS_CONFIG).map(([value, { label, dot }]) => (
                      <SelectItem key={value} value={value}>
                        <div className="flex items-center gap-2">
                          <div className={cn("h-2 w-2 rounded-full", dot)} />
                          {label}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </CardContent>
            </Card>

            {/* Contact info */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium text-muted-foreground">Contact</CardTitle>
              </CardHeader>
              <CardContent className="pt-0 space-y-4">
                {ticket.user ? (
                  <div className="flex items-center gap-3">
                    <Avatar className="h-10 w-10">
                      <AvatarImage src={ticket.user.imageUrl || undefined} />
                      <AvatarFallback className="bg-orange-100 text-orange-700 text-sm font-medium">
                        {ticket.user.firstName?.[0]}{ticket.user.lastName?.[0]}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium">{ticket.user.firstName} {ticket.user.lastName}</p>
                      <p className="text-xs text-muted-foreground truncate">{ticket.senderEmail}</p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center">
                      <User className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">{ticket.senderEmail}</p>
                      <p className="text-xs text-muted-foreground">Unregistered user</p>
                    </div>
                  </div>
                )}

                {ticket.user && (
                  <Button variant="outline" size="sm" className="w-full" onClick={() => router.push(`/users/${ticket.user!.id}`)}>
                    <ExternalLink className="h-3.5 w-3.5 mr-2" /> View Profile
                  </Button>
                )}
              </CardContent>
            </Card>

            {/* Details */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium text-muted-foreground">Details</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Created</span>
                    <span>{formatDate(ticket.createdAt)}</span>
                  </div>
                  <Separator />
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Updated</span>
                    <span>{formatDate(ticket.updatedAt)}</span>
                  </div>
                  <Separator />
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Messages</span>
                    <span>{ticket.messages.length}</span>
                  </div>
                  <Separator />
                  <div>
                    <span className="text-muted-foreground text-xs">Ticket ID</span>
                    <p className="font-mono text-xs mt-0.5 text-muted-foreground break-all">{ticket.id}</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Quick actions */}
            <Card>
              <CardContent className="pt-5 space-y-2">
                {ticket.status !== "closed" && (
                  <Button variant="outline" size="sm" className="w-full text-destructive hover:text-destructive" onClick={() => statusMutation.mutate("closed")}>
                    Close Ticket
                  </Button>
                )}
                {ticket.status === "closed" && (
                  <Button variant="outline" size="sm" className="w-full" onClick={() => statusMutation.mutate("open")}>
                    Reopen Ticket
                  </Button>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
