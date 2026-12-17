"use client";

import { useState, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Flame, Play, Clock, Zap, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { toast } from "sonner";
import type { HotGame, SchedulerStatus } from "@/types";

interface HotGamesData {
  hotGames: HotGame[];
  metadata: { count: number; earliestGame: string | null; latestGame: string | null };
  scheduler: SchedulerStatus;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  sports: string[];
}

export default function HotGamesPage() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sportFilter, setSportFilter] = useState("all");
  const [selected, setSelected] = useState<HotGame | null>(null);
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
    queryKey: ["hot-games", page, debouncedSearch, sportFilter],
    queryFn: async () => {
      const token = await getToken();
      const params: Record<string, string | number> = { page, limit: 20 };
      if (debouncedSearch) params.search = debouncedSearch;
      if (sportFilter !== "all") params.sport = sportFilter;
      return (await adminApi.getHotGames(token!, params)).data as HotGamesData;
    },
    refetchInterval: 60000,
  });

  const triggerMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.triggerHotGames(token!);
    },
    onSuccess: () => {
      toast.success("Scheduler triggered! Check back in a few minutes.");
      queryClient.invalidateQueries({ queryKey: ["hot-games"] });
    },
    onError: (err: Error & { response?: { data?: { error?: string } } }) => {
      toast.error(err.response?.data?.error || "Failed to trigger scheduler");
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl md:text-3xl font-bold">Hot Games</h1>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-32" />)}
        </div>
      </div>
    );
  }

  const { hotGames = [], metadata, scheduler, total = 0, totalPages = 1, sports = [] } = data || {};
  const lastExec = scheduler?.lastExecution;
  const config = scheduler?.accumulationConfig;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl md:text-3xl font-bold">Hot Games</h1>
        <Button
          onClick={() => triggerMutation.mutate()}
          disabled={triggerMutation.isPending || scheduler?.isRunning}
        >
          <Play className="h-4 w-4 mr-2" />
          {scheduler?.isRunning ? "Running..." : "Trigger AI Re-ranking"}
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Flame className="h-4 w-4" /> Accumulated Games</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-4xl font-bold">{metadata?.count || 0}</p>
            {metadata?.earliestGame && (
              <p className="text-xs text-muted-foreground mt-2">
                Range: {formatDate(metadata.earliestGame)} - {formatDate(metadata.latestGame)}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Clock className="h-4 w-4" /> Scheduler</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex items-center gap-2">
              <Badge variant={scheduler?.isActive ? "default" : "secondary"}>
                {scheduler?.isActive ? "Active" : "Inactive"}
              </Badge>
              {scheduler?.isRunning && <Badge className="bg-yellow-100 text-yellow-700">Running</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">{scheduler?.schedule}</p>
            {config && (
              <p className="text-xs text-muted-foreground">
                Select {config.newSelectionsPerRun} games, {config.minDaysAhead}-{config.maxDaysAhead} days ahead
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><Zap className="h-4 w-4" /> Last Execution</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {lastExec ? (
              <>
                <Badge variant={lastExec.success ? "default" : "destructive"}>
                  {lastExec.success ? "Success" : "Failed"}
                </Badge>
                <p className="text-xs text-muted-foreground">Duration: {lastExec.duration}</p>
                <p className="text-xs text-muted-foreground">{formatDate(lastExec.timestamp)}</p>
                {lastExec.accumulation && (
                  <div className="text-xs space-y-1 pt-2 border-t">
                    <p>Expired removed: {lastExec.accumulation.expired}</p>
                    <p>Newly selected: {lastExec.accumulation.newlySelected}</p>
                    <p>Total: {lastExec.accumulation.total}</p>
                  </div>
                )}
                {lastExec.error && <p className="text-xs text-red-500">{lastExec.error}</p>}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No executions yet</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Accumulated Hot Games ({total})</CardTitle>
          <CardDescription>Games selected by AI, sorted by excitement score</CardDescription>
          <div className="flex flex-wrap items-center gap-4 mt-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Search game or league..." value={search} onChange={(e) => handleSearch(e.target.value)} className="pl-9" />
            </div>
            {sports.length > 0 && (
              <Select value={sportFilter} onValueChange={(v) => { setSportFilter(v); setPage(1); }}>
                <SelectTrigger className="w-[150px]"><SelectValue placeholder="Sport" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sports</SelectItem>
                  {sports.map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Game</TableHead>
                <TableHead>League</TableHead>
                <TableHead>Sport</TableHead>
                <TableHead>Score</TableHead>
                <TableHead>Start Time</TableHead>
                <TableHead>Selected</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {hotGames.map((game) => (
                <TableRow key={game.event_id} className="cursor-pointer hover:bg-muted/50" onClick={() => setSelected(game)}>
                  <TableCell className="text-sm font-medium max-w-[250px] truncate">{game.name}</TableCell>
                  <TableCell className="text-sm">{game.league_name}</TableCell>
                  <TableCell><Badge variant="outline">{game.sport_code}</Badge></TableCell>
                  <TableCell>
                    <Badge className={game.excitement_score >= 8 ? "bg-green-100 text-green-700" : game.excitement_score >= 5 ? "bg-yellow-100 text-yellow-700" : "bg-gray-100 text-gray-700"}>
                      {game.excitement_score?.toFixed(1) || "N/A"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{formatDate(game.event_start_time)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{formatDate(game.selected_at)}</TableCell>
                </TableRow>
              ))}
              {hotGames.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">No hot games found</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-4 pt-4 border-t">
              <p className="text-sm text-muted-foreground">Page {data?.page || 1} of {totalPages} ({total} games)</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  <ChevronLeft className="h-4 w-4" /> Prev
                </Button>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                  Next <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Detail panel */}
      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent className="sm:max-w-md overflow-y-auto">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle className="text-base leading-snug">{selected.name}</SheetTitle>
              </SheetHeader>
              <div className="mt-6 space-y-5">
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">League</p>
                  <p className="text-sm">{selected.league_name || "—"}</p>
                </div>
                <Separator />
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Sport</p>
                    <Badge variant="outline">{selected.sport_code}</Badge>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Excitement Score</p>
                    <Badge className={selected.excitement_score >= 8 ? "bg-green-100 text-green-700" : selected.excitement_score >= 5 ? "bg-yellow-100 text-yellow-700" : "bg-gray-100 text-gray-700"}>
                      {selected.excitement_score?.toFixed(1) || "N/A"}
                    </Badge>
                  </div>
                </div>
                <Separator />
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Start Time</p>
                    <p className="text-sm">{formatDate(selected.event_start_time)}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">Selected At</p>
                    <p className="text-sm">{formatDate(selected.selected_at)}</p>
                  </div>
                </div>
                <Separator />
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">Event ID</p>
                  <p className="text-sm font-mono">{selected.event_id}</p>
                </div>
                {selected.odds && Object.keys(selected.odds).length > 0 && (
                  <>
                    <Separator />
                    <div>
                      <p className="text-xs font-medium text-muted-foreground mb-1">Odds Data</p>
                      <pre className="text-xs bg-muted p-3 rounded-md overflow-x-auto whitespace-pre-wrap break-all">
                        {JSON.stringify(selected.odds, null, 2)}
                      </pre>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
