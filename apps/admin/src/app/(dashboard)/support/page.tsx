"use client";

import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Search, ChevronLeft, ChevronRight, Inbox, MessageCircle, Plus } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import { formatRelativeTime } from "@/lib/utils";
import type { SupportTicket } from "@/types";

const STATUS_STYLE: Record<string, string> = {
  open: "bg-yellow-100 text-yellow-700",
  replied: "bg-blue-100 text-blue-700",
  closed: "bg-gray-100 text-gray-700",
};

export default function SupportPage() {
  const { getToken } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("all");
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
    queryKey: ["support-tickets", page, statusFilter, debouncedSearch],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { page, limit: 20 };
      if (statusFilter !== "all") params.status = statusFilter;
      if (debouncedSearch) params.search = debouncedSearch;
      return (await adminApi.getSupportTickets(token!, params)).data as {
        tickets: SupportTicket[]; total: number; page: number; totalPages: number; openCount: number;
      };
    },
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [newTicket, setNewTicket] = useState({ senderEmail: "", subject: "", body: "" });

  const createMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.createSupportTicket(token!, newTicket);
    },
    onSuccess: (res) => {
      toast.success("Ticket created!");
      setNewTicket({ senderEmail: "", subject: "", body: "" });
      setCreateOpen(false);
      queryClient.invalidateQueries({ queryKey: ["support-tickets"] });
      router.push(`/support/${res.data.id}`);
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to create ticket")),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl md:text-3xl font-bold">Support</h1>
          {data?.openCount ? (
            <Badge className="bg-yellow-100 text-yellow-700">{data.openCount} open</Badge>
          ) : null}
        </div>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button><Plus className="h-4 w-4 mr-2" /> Create Ticket</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create Support Ticket</DialogTitle>
              <DialogDescription>Manually create a ticket on behalf of a user</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div><Label>Sender Email</Label><Input value={newTicket.senderEmail} onChange={(e) => setNewTicket({ ...newTicket, senderEmail: e.target.value })} placeholder="user@example.com" /></div>
              <div><Label>Subject</Label><Input value={newTicket.subject} onChange={(e) => setNewTicket({ ...newTicket, subject: e.target.value })} placeholder="Ticket subject..." /></div>
              <div><Label>Message</Label><Textarea value={newTicket.body} onChange={(e) => setNewTicket({ ...newTicket, body: e.target.value })} placeholder="Describe the issue..." rows={4} /></div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending || !newTicket.senderEmail || !newTicket.subject || !newTicket.body}>
                {createMutation.isPending ? "Creating..." : "Create"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: "Open", value: data?.openCount || 0, color: "text-yellow-600" },
          { label: "Total Tickets", value: data?.total || 0, color: "text-foreground" },
          { label: "This Page", value: data?.tickets.length || 0, color: "text-muted-foreground" },
        ].map((s) => (
          <Card key={s.label}>
            <CardContent className="pt-6 text-center">
              <p className={`text-3xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-sm text-muted-foreground">{s.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Search by subject or email..." value={search} onChange={(e) => handleSearch(e.target.value)} className="pl-9" />
            </div>
            <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
              <SelectTrigger className="w-[140px]"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="replied">Replied</SelectItem>
                <SelectItem value="closed">Closed</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
          ) : (
            <>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ticket</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Messages</TableHead>
                    <TableHead>Last Updated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data?.tickets.map((ticket) => (
                    <TableRow key={ticket.id} className="cursor-pointer hover:bg-muted/50" onClick={() => router.push(`/support/${ticket.id}`)}>
                      <TableCell>
                        <p className="text-sm font-medium">{ticket.subject}</p>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {ticket.user ? (
                            <Avatar className="h-6 w-6">
                              <AvatarImage src={ticket.user.imageUrl || undefined} />
                              <AvatarFallback className="text-xs">{ticket.user.firstName?.[0] || "?"}</AvatarFallback>
                            </Avatar>
                          ) : null}
                          <div>
                            {ticket.user && <p className="text-xs font-medium">{ticket.user.firstName} {ticket.user.lastName}</p>}
                            <p className="text-xs text-muted-foreground">{ticket.senderEmail}</p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge className={STATUS_STYLE[ticket.status]} variant="secondary">{ticket.status}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1 text-sm text-muted-foreground">
                          <MessageCircle className="h-3.5 w-3.5" />
                          {ticket._count?.messages || 0}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatRelativeTime(ticket.updatedAt)}</TableCell>
                    </TableRow>
                  ))}
                  {data?.tickets.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-8">
                        <Inbox className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
                        <p className="text-muted-foreground">No support tickets yet</p>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              </div>

              {data && data.totalPages > 1 && (
                <div className="flex items-center justify-between mt-4 pt-4 border-t">
                  <p className="text-sm text-muted-foreground">Page {data.page} of {data.totalPages} ({data.total} tickets)</p>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                    <Button variant="outline" size="sm" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
