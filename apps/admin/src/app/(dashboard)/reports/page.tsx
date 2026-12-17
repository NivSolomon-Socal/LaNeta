"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { FileBarChart, TrendingUp, Mail, Users, ChevronLeft, ChevronRight, Wrench } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import type { Report, ReportType } from "@/types";

const REPORT_TYPES: { value: ReportType; label: string; icon: typeof FileBarChart; desc: string }[] = [
  { value: "user_growth", label: "User Growth", icon: Users, desc: "New users, growth rate, onboarding, signup methods" },
  { value: "email_performance", label: "Email Performance", icon: Mail, desc: "Delivery rates, open/click/bounce, daily volume" },
  { value: "engagement", label: "Engagement", icon: TrendingUp, desc: "Segment distribution, suppression, re-engagement" },
];

const TYPE_BADGE: Record<string, string> = {
  user_growth: "bg-blue-100 text-blue-700",
  email_performance: "bg-purple-100 text-purple-700",
  engagement: "bg-green-100 text-green-700",
};

export default function ReportsPage() {
  const { getToken } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [selectedType, setSelectedType] = useState<ReportType>("user_growth");
  const [startDate, setStartDate] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 30);
    return d.toISOString().split("T")[0];
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().split("T")[0]);

  const { data, isLoading } = useQuery({
    queryKey: ["reports", page],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getReports(token!, { page, limit: 10 })).data as {
        reports: Report[]; total: number; page: number; totalPages: number;
      };
    },
  });

  const generateMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.generateReport(token!, { type: selectedType, startDate, endDate });
    },
    onSuccess: (res) => {
      toast.success("Report generated!");
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      router.push(`/reports/${res.data.id}`);
    },
    onError: (err) => toast.error(errorMessage(err, "Failed to generate report")),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl md:text-3xl font-bold">Reports</h1>
        <Button onClick={() => router.push("/reports/builder")}>
          <Wrench className="h-4 w-4 mr-2" />
          Custom report builder
        </Button>
      </div>

      {/* Generate new report */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Generate Report</CardTitle>
          <CardDescription>Select a report type and date range</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex-1 min-w-[180px]">
              <Label className="mb-1.5 block text-sm">Type</Label>
              <Select value={selectedType} onValueChange={(v) => setSelectedType(v as ReportType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REPORT_TYPES.map((rt) => (
                    <SelectItem key={rt.value} value={rt.value}>{rt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block text-sm">From</Label>
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div>
              <Label className="mb-1.5 block text-sm">To</Label>
              <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
            <Button onClick={() => generateMutation.mutate()} disabled={generateMutation.isPending}>
              <FileBarChart className="h-4 w-4 mr-2" />
              {generateMutation.isPending ? "Generating..." : "Generate"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground mt-3">
            {REPORT_TYPES.find((r) => r.value === selectedType)?.desc}
          </p>
        </CardContent>
      </Card>

      {/* Report type quick cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {REPORT_TYPES.map((rt) => {
          const Icon = rt.icon;
          return (
            <Card key={rt.value} className="cursor-pointer hover:border-primary/50 transition-colors" onClick={() => setSelectedType(rt.value)}>
              <CardContent className="pt-6 flex items-center gap-3">
                <div className="h-10 w-10 rounded-lg bg-[#FF6B35]/10 flex items-center justify-center shrink-0">
                  <Icon className="h-5 w-5 text-[#FF6B35]" />
                </div>
                <div>
                  <p className="text-sm font-medium">{rt.label}</p>
                  <p className="text-xs text-muted-foreground">{rt.desc}</p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Saved reports history */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Report History</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">{[...Array(3)].map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : (
            <>
              <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Report</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead>Generated By</TableHead>
                    <TableHead>Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data?.reports.map((report) => (
                    <TableRow key={report.id} className="cursor-pointer hover:bg-muted/50" onClick={() => router.push(`/reports/${report.id}`)}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Badge className={TYPE_BADGE[report.type] || ""} variant="secondary">
                            {report.title}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground whitespace-nowrap">
                        {new Date(report.periodStart).toLocaleDateString()} — {new Date(report.periodEnd).toLocaleDateString()}
                      </TableCell>
                      <TableCell className="text-sm">{report.admin.firstName} {report.admin.lastName}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatDate(report.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                  {data?.reports.length === 0 && (
                    <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground py-8">No reports generated yet</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
              </div>

              {data && data.totalPages > 1 && (
                <div className="flex items-center justify-between mt-4 pt-4 border-t">
                  <p className="text-sm text-muted-foreground">Page {data.page} of {data.totalPages}</p>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button variant="outline" size="sm" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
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
