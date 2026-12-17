"use client";

import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Send, Users, Wifi } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import type { OnlineUser } from "@/types";

export default function NotificationsPage() {
  const { getToken } = useAuth();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [type, setType] = useState("info");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const { data } = useQuery({
    queryKey: ["online-users"],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getOnlineUsers(token!)).data as { count: number; users: OnlineUser[] };
    },
    refetchInterval: 10000,
  });

  const sendMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.sendNotification(token!, { title, message, type });
    },
    onSuccess: (res) => {
      toast.success(`Notification sent to ${res.data.recipientCount} users`);
      setTitle("");
      setMessage("");
      setType("info");
      setConfirmOpen(false);
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to send notification")),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold">Notifications</h1>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Broadcast form */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Send className="h-4 w-4" /> Real-time Broadcast</CardTitle>
            <CardDescription>Send a push notification to all connected users via WebSocket</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>Title</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Notification title..." />
            </div>
            <div>
              <Label>Message</Label>
              <Textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Notification message..." rows={3} />
            </div>
            <div>
              <Label>Type</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="info">Info</SelectItem>
                  <SelectItem value="success">Success</SelectItem>
                  <SelectItem value="warning">Warning</SelectItem>
                  <SelectItem value="error">Error</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
              <DialogTrigger asChild>
                <Button disabled={!title || !message} onClick={() => setConfirmOpen(true)}>
                  <Send className="h-4 w-4 mr-2" /> Send to {data?.count || 0} users
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Confirm Broadcast</DialogTitle>
                  <DialogDescription>Send &quot;{title}&quot; to {data?.count || 0} connected users?</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setConfirmOpen(false)}>Cancel</Button>
                  <Button onClick={() => sendMutation.mutate()} disabled={sendMutation.isPending}>
                    {sendMutation.isPending ? "Sending..." : "Send"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </CardContent>
        </Card>

        {/* Online users */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Wifi className="h-4 w-4" /> Online Users
              <Badge variant="secondary" className="ml-auto">{data?.count || 0}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data?.users && data.users.length > 0 ? (
              <div className="space-y-3 max-h-[400px] overflow-y-auto">
                {data.users.map((user) => (
                  <div key={user.id} className="flex items-center gap-3">
                    <div className="relative">
                      <Avatar className="h-8 w-8">
                        <AvatarImage src={user.imageUrl || undefined} />
                        <AvatarFallback>{user.firstName?.[0] || user.email[0].toUpperCase()}</AvatarFallback>
                      </Avatar>
                      <div className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-green-500 border-2 border-white" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{user.firstName} {user.lastName}</p>
                      <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                    </div>
                    {user.socketCount > 1 && (
                      <Badge variant="outline" className="text-xs">{user.socketCount} tabs</Badge>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                <Users className="h-8 w-8 mb-2" />
                <p className="text-sm">No users online</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
