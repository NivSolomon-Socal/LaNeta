"use client";

import { useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Search, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { formatRelativeTime, formatDate } from "@/lib/utils";
import type { User } from "@/types";

export default function UsersPage() {
  const { getToken } = useAuth();
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [segmentFilter, setSegmentFilter] = useState("all");
  const [selected, setSelected] = useState<User | null>(null);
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
    queryKey: ["users", page, debouncedSearch, roleFilter, segmentFilter],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { page, limit: 20 };
      if (debouncedSearch) params.search = debouncedSearch;
      if (roleFilter !== "all") params.role = roleFilter;
      if (segmentFilter !== "all") params.segment = segmentFilter;
      const res = await adminApi.getUsers(token!, params);
      return res.data as { users: User[]; total: number; page: number; limit: number; totalPages: number };
    },
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl md:text-3xl font-bold">Users</h1>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Search users..." value={search} onChange={(e) => handleSearch(e.target.value)} className="pl-9" />
            </div>
            <Select value={roleFilter} onValueChange={(v) => { setRoleFilter(v); setPage(1); }}>
              <SelectTrigger className="w-[150px]"><SelectValue placeholder="Role" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Roles</SelectItem>
                <SelectItem value="user">User</SelectItem>
                <SelectItem value="admin">Admin</SelectItem>
                <SelectItem value="superadmin">Superadmin</SelectItem>
              </SelectContent>
            </Select>
            <Select value={segmentFilter} onValueChange={(v) => { setSegmentFilter(v); setPage(1); }}>
              <SelectTrigger className="w-[150px]"><SelectValue placeholder="Segment" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Segments</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="cooling">Cooling</SelectItem>
                <SelectItem value="dead">Dead</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">
              {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12" />)}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Subscription</TableHead>
                    <TableHead>Alerts</TableHead>
                    <TableHead>Last Active</TableHead>
                    <TableHead>Joined</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data?.users.map((user) => (
                    <TableRow key={user.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setSelected(user)}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <Avatar className="h-8 w-8">
                            <AvatarImage src={user.imageUrl || undefined} />
                            <AvatarFallback>{user.firstName?.[0] || user.email[0].toUpperCase()}</AvatarFallback>
                          </Avatar>
                          <div>
                            <p className="text-sm font-medium">{user.firstName} {user.lastName}</p>
                            <p className="text-xs text-muted-foreground">{user.email}</p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell><Badge variant="outline" className="capitalize">{user.role}</Badge></TableCell>
                      <TableCell><Badge variant="secondary" className="capitalize">{user.subscription?.type || "free"}</Badge></TableCell>
                      <TableCell>
                        {user.preferences?.alerts ? (
                          <Badge className="bg-green-100 text-green-700 hover:bg-green-100">On</Badge>
                        ) : (
                          <Badge variant="secondary">Off</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatRelativeTime(user.lastSignedInAt)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatRelativeTime(user.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                  {data?.users.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-muted-foreground py-8">No users found</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              </div>

              {data && data.totalPages > 1 && (
                <div className="flex items-center justify-between mt-4 pt-4 border-t">
                  <p className="text-sm text-muted-foreground">
                    Page {data.page} of {data.totalPages} ({data.total} users)
                  </p>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                      <ChevronLeft className="h-4 w-4" /> Prev
                    </Button>
                    <Button variant="outline" size="sm" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>
                      Next <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Detail panel */}
      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent className="sm:max-w-md overflow-y-auto">
          {selected && (
            <>
              <SheetHeader>
                <div className="flex items-center gap-3">
                  <Avatar className="h-12 w-12">
                    <AvatarImage src={selected.imageUrl || undefined} />
                    <AvatarFallback>{selected.firstName?.[0] || selected.email[0].toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div>
                    <SheetTitle className="text-base">{selected.firstName} {selected.lastName}</SheetTitle>
                    <p className="text-sm text-muted-foreground">{selected.email}</p>
                  </div>
                </div>
              </SheetHeader>
              <div className="mt-6 space-y-5">
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline" className="capitalize">{selected.role}</Badge>
                  <Badge variant="secondary" className="capitalize">{selected.subscription?.type || "free"}</Badge>
                  {selected.preferences?.alerts ? (
                    <Badge className="bg-green-100 text-green-700 hover:bg-green-100">Alerts On</Badge>
                  ) : (
                    <Badge variant="secondary">Alerts Off</Badge>
                  )}
                </div>
                <Separator />
                <div className="grid grid-cols-2 gap-y-3 text-sm">
                  <span className="text-muted-foreground">Clerk ID</span>
                  <span className="font-mono text-xs truncate">{selected.clerkId}</span>
                  <span className="text-muted-foreground">Signup</span>
                  <span className="capitalize">{selected.signupMethod}</span>
                  <span className="text-muted-foreground">Timezone</span>
                  <span>{selected.timeZone}</span>
                  <span className="text-muted-foreground">Onboarding</span>
                  <span>{selected.onboardingCompleted ? "Done" : "Pending"}</span>
                  <span className="text-muted-foreground">Last Active</span>
                  <span>{formatDate(selected.lastSignedInAt)}</span>
                  <span className="text-muted-foreground">Joined</span>
                  <span>{formatDate(selected.createdAt)}</span>
                </div>
                {selected.preferences && (
                  <>
                    <Separator />
                    <div>
                      <p className="text-xs font-medium text-muted-foreground mb-2">Email Preferences</p>
                      <div className="flex flex-wrap gap-2">
                        {(["alerts", "sportsAlerts", "weeklyDigest", "promotions"] as const).map((key) => (
                          <Badge key={key} variant={selected.preferences?.[key] ? "default" : "secondary"} className="text-xs">
                            {key === "sportsAlerts" ? "Sports" : key === "weeklyDigest" ? "Digest" : key.charAt(0).toUpperCase() + key.slice(1)}
                            {selected.preferences?.[key] ? " ✓" : " ✗"}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  </>
                )}
                <Separator />
                <Button variant="outline" className="w-full" onClick={() => { setSelected(null); router.push(`/users/${selected.id}`); }}>
                  <ExternalLink className="h-4 w-4 mr-2" /> View Full Profile
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
