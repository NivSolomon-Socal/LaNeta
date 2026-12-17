"use client";

import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/api";
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import {
  ArrowLeft, Sparkles, Wand2, Play, Save, FileSpreadsheet, FileText,
  TrendingUp, TrendingDown, X, ChevronRight, ChevronDown, Plus, Search,
} from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/http-errors";
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import type {
  CustomReportSchema, CustomReportRequest, CustomReportResult,
  NLGenerationResult, CatalogMetric, CatalogColumn,
  WhereRow, HavingRow, FilterOperator,
} from "@/types";

const CHART_COLORS = ["#FF6B35", "#2DD4A0", "#3B82F6", "#A855F7", "#EAB308", "#EF4444"];

const SUGGESTED_QUESTIONS = [
  "Open rate by signup method, last 30 days",
  "Top 10 referrers by signups this quarter",
  "Daily new users by signup channel",
  "Reward claim status by week",
  "Comments per day, by status",
  "Email bounce rate over the last 90 days",
  "Premium users who haven't logged in in 30 days",
  "Total points earned by task type",
];

function todayISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().split("T")[0];
}

function formatCell(value: unknown, format?: string) {
  if (value == null || value === "") return "—";
  if (typeof value === "number") {
    if (format === "percent") return `${value}%`;
    if (format === "currency") return `$${value.toLocaleString()}`;
    return value.toLocaleString();
  }
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return new Date(value).toLocaleDateString();
  }
  return String(value);
}

function formatDelta(d: { delta: number; percentChange: number | null }, format?: string) {
  const sign = d.delta > 0 ? "+" : "";
  const value = format === "percent" ? `${sign}${d.delta}pp` : `${sign}${d.delta.toLocaleString()}`;
  const pct = d.percentChange != null ? ` (${sign}${d.percentChange}%)` : "";
  return `${value}${pct}`;
}

// Operators available per column type (for the Where/Having UI)
const OPERATORS_BY_TYPE: Record<string, { value: FilterOperator; label: string }[]> = {
  string: [
    { value: "eq", label: "equals" },
    { value: "ne", label: "not equal" },
    { value: "in", label: "any of" },
    { value: "notIn", label: "not any of" },
    { value: "contains", label: "contains" },
    { value: "startsWith", label: "starts with" },
    { value: "endsWith", label: "ends with" },
    { value: "isNull", label: "is empty" },
    { value: "isNotNull", label: "is not empty" },
  ],
  enum: [
    { value: "eq", label: "is" },
    { value: "ne", label: "is not" },
    { value: "in", label: "is any of" },
    { value: "notIn", label: "is none of" },
    { value: "isNull", label: "is empty" },
    { value: "isNotNull", label: "is not empty" },
  ],
  number: [
    { value: "eq", label: "=" },
    { value: "ne", label: "≠" },
    { value: "gt", label: ">" },
    { value: "lt", label: "<" },
    { value: "gte", label: "≥" },
    { value: "lte", label: "≤" },
    { value: "isNull", label: "is empty" },
    { value: "isNotNull", label: "is not empty" },
  ],
  date: [
    { value: "eq", label: "on" },
    { value: "gt", label: "after" },
    { value: "lt", label: "before" },
    { value: "gte", label: "on or after" },
    { value: "lte", label: "on or before" },
    { value: "isNull", label: "is empty" },
    { value: "isNotNull", label: "is not empty" },
  ],
  bool: [
    { value: "eq", label: "is" },
    { value: "isNull", label: "is empty" },
    { value: "isNotNull", label: "is not empty" },
  ],
  array: [
    { value: "any", label: "contains" },
    { value: "notAny", label: "does not contain" },
    { value: "isNull", label: "is empty" },
    { value: "isNotNull", label: "is not empty" },
  ],
  id: [
    { value: "eq", label: "=" },
    { value: "ne", label: "≠" },
    { value: "in", label: "any of" },
    { value: "notIn", label: "not any of" },
    { value: "isNull", label: "is empty" },
    { value: "isNotNull", label: "is not empty" },
  ],
};

function FilterRowEditor({
  kind, row, columns, metrics, columnByKey, onChange, onDelete,
}: {
  kind: "where" | "having";
  row: WhereRow | HavingRow;
  columns: (CatalogColumn & { tableName: string })[];
  metrics: CatalogMetric[];
  columnByKey: Record<string, CatalogColumn & { tableName: string }>;
  onChange: (next: WhereRow | HavingRow) => void;
  onDelete: () => void;
}) {
  const targetKey = kind === "where" ? (row as WhereRow).col : (row as HavingRow).metric;
  const colDef = kind === "where" && targetKey ? columnByKey[targetKey] : null;
  const colType: string = colDef ? (colDef.isArray ? "array" : colDef.type) : (kind === "having" ? "number" : "string");
  const ops = OPERATORS_BY_TYPE[colType] || OPERATORS_BY_TYPE.string;
  const noValueOps: FilterOperator[] = ["isNull", "isNotNull"];

  const setTarget = (val: string) => {
    if (kind === "where") onChange({ col: val, op: row.op, value: (row as WhereRow).value });
    else onChange({ metric: val, op: row.op, value: (row as HavingRow).value });
  };
  const setOp = (op: FilterOperator) => {
    if (kind === "where") onChange({ col: targetKey, op, value: (row as WhereRow).value });
    else onChange({ metric: targetKey, op, value: (row as HavingRow).value });
  };
  const setValue = (v: string) => {
    if (kind === "where") onChange({ col: targetKey, op: row.op, value: v });
    else onChange({ metric: targetKey, op: row.op, value: v });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 bg-muted/40 border rounded p-2">
      <Badge variant="secondary" className="capitalize">{kind === "where" ? "row" : "result"}</Badge>

      {/* Column / metric picker */}
      <Select value={targetKey || "__pick"} onValueChange={(v) => v !== "__pick" && setTarget(v)}>
        <SelectTrigger className="h-8 w-56">
          <SelectValue placeholder={kind === "where" ? "pick a column" : "pick a metric"} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__pick" disabled>{kind === "where" ? "pick a column" : "pick a metric"}</SelectItem>
          {kind === "where"
            ? columns.map(c => (
                <SelectItem key={c.key} value={c.key}>
                  <span className="text-xs text-muted-foreground mr-1">{c.tableName}</span>{c.label}
                </SelectItem>
              ))
            : metrics.map(m => (
                <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>
              ))
          }
        </SelectContent>
      </Select>

      {/* Operator picker */}
      <Select value={row.op} onValueChange={(v) => setOp(v as FilterOperator)}>
        <SelectTrigger className="h-8 w-32"><SelectValue /></SelectTrigger>
        <SelectContent>
          {ops.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>

      {/* Value editor */}
      {!noValueOps.includes(row.op) && (
        colDef?.type === "enum" && colDef.enumValues && !colDef.isArray ? (
          <Select value={String(row.value || "__pick")} onValueChange={setValue}>
            <SelectTrigger className="h-8 w-44"><SelectValue placeholder="value" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__pick" disabled>pick a value</SelectItem>
              {colDef.enumValues.map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : colDef?.type === "bool" ? (
          <Select value={String(row.value ?? "true")} onValueChange={setValue}>
            <SelectTrigger className="h-8 w-24"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="true">Yes</SelectItem>
              <SelectItem value="false">No</SelectItem>
            </SelectContent>
          </Select>
        ) : colDef?.type === "date" ? (
          <Input type="date" value={String(row.value || "")} onChange={(e) => setValue(e.target.value)} className="h-8 w-40" />
        ) : (
          <Input
            value={String(row.value ?? "")}
            onChange={(e) => setValue(e.target.value)}
            placeholder={row.op === "in" || row.op === "notIn" ? "v1, v2, v3" : "value"}
            className="h-8 w-44"
            type={colType === "number" ? "number" : "text"}
          />
        )
      )}

      <Button variant="ghost" size="sm" onClick={onDelete} className="ml-auto">
        <X className="h-3 w-3" />
      </Button>
    </div>
  );
}

export default function CustomReportBuilderPage() {
  const { getToken } = useAuth();
  const router = useRouter();

  // Schema
  const { data: schema, isLoading: schemaLoading } = useQuery({
    queryKey: ["report-schema-v2"],
    queryFn: async () => {
      const token = await getToken();
      return (await adminApi.getCustomReportSchema(token!)).data as CustomReportSchema;
    },
    staleTime: 60 * 60 * 1000,
  });

  // Question
  const [question, setQuestion] = useState<string>("");

  // Active query state (driven by NL or manual edits — same shape as request)
  const [baseTable, setBaseTable] = useState<string>("");
  const [dimensions, setDimensions] = useState<string[]>([]);
  const [metrics, setMetrics] = useState<string[]>([]);
  const [from, setFrom] = useState<string>(todayISO(-30));
  const [to, setTo] = useState<string>(todayISO(0));
  const [dateBucket, setDateBucket] = useState<"day" | "week" | "month">("day");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [whereRows, setWhereRows] = useState<WhereRow[]>([]);
  const [havingRows, setHavingRows] = useState<HavingRow[]>([]);
  const [limit, setLimit] = useState<number>(100);
  const [compareTo, setCompareTo] = useState<"" | "previous">("");

  // UI state
  const [nlResult, setNlResult] = useState<NLGenerationResult | null>(null);
  const [result, setResult] = useState<CustomReportResult | null>(null);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [refineMetricSearch, setRefineMetricSearch] = useState("");
  const [refineDimSearch, setRefineDimSearch] = useState("");

  const allMetrics: CatalogMetric[] = useMemo(() => {
    if (!schema?.tables) return [];
    return schema.tables.flatMap((t) => t.metrics);
  }, [schema]);

  const allColumns: (CatalogColumn & { tableName: string })[] = useMemo(() => {
    if (!schema?.tables) return [];
    return schema.tables.flatMap((t) =>
      t.columns.map((c) => ({ ...c, tableName: t.name }))
    );
  }, [schema]);

  const metricByKey = useMemo(() => {
    const map: Record<string, CatalogMetric> = {};
    for (const m of allMetrics) map[m.key] = m;
    return map;
  }, [allMetrics]);

  const columnByKey = useMemo(() => {
    const map: Record<string, CatalogColumn & { tableName: string }> = {};
    for (const c of allColumns) map[c.key] = c;
    return map;
  }, [allColumns]);

  const applyConfig = (cfg: CustomReportRequest) => {
    setBaseTable(cfg.baseTable);
    setDimensions(cfg.dimensions || []);
    setMetrics(cfg.metrics || []);
    setDateBucket(cfg.dateBucket || "day");
    if (cfg.filters?.from) setFrom(String(cfg.filters.from));
    if (cfg.filters?.to) setTo(String(cfg.filters.to));
    const otherFilters: Record<string, string> = {};
    for (const [k, v] of Object.entries(cfg.filters || {})) {
      if (k !== "from" && k !== "to" && v != null) otherFilters[k] = String(v);
    }
    setFilters(otherFilters);
    setWhereRows(cfg.where || []);
    setHavingRows(cfg.having || []);
    setLimit(cfg.limit || 100);
    setCompareTo((cfg.compareTo === "previous" ? "previous" : "") as "previous" | "");
  };

  const buildRequest = (overrides?: Partial<CustomReportRequest>): CustomReportRequest => ({
    baseTable,
    dimensions,
    metrics,
    dateBucket,
    filters: { ...filters, from, to },
    where: whereRows.filter(r => r.col && r.op),
    having: havingRows.filter(r => r.metric && r.op),
    limit,
    compareTo: compareTo || undefined,
    ...overrides,
  });

  const nlMutation = useMutation({
    mutationFn: async (opts: { question: string; model: "default" | "strong" }) => {
      const token = await getToken();
      return (await adminApi.generateNLReport(token!, opts)).data as NLGenerationResult;
    },
    onSuccess: (data) => {
      setNlResult(data);
      if ("error" in data) {
        toast.error(data.error);
      } else {
        applyConfig(data.config);
        toast.success("Generated. Review and click Run.");
      }
    },
    onError: (err: unknown) => {
      const e = err as { response?: { data?: { error?: string } }; message?: string };
      toast.error(e?.response?.data?.error || e?.message || "Generation failed");
    },
  });

  const runMutation = useMutation({
    mutationFn: async (opts?: { save?: { name: string }; configOverride?: CustomReportRequest }) => {
      const token = await getToken();
      const body = opts?.configOverride
        ? { ...opts.configOverride, ...(opts.save ? { save: true, name: opts.save.name } : {}) }
        : buildRequest(opts?.save ? { save: true, name: opts.save.name } : {});
      return (await adminApi.runCustomReport(token!, body as unknown as Record<string, unknown>))
        .data as CustomReportResult;
    },
    onSuccess: (data, opts) => {
      setResult(data);
      if (opts?.save) {
        toast.success(`Saved as "${opts.save.name}"`);
        setSaveOpen(false);
        setSaveName("");
      } else {
        toast.success(`${data.rowCount} rows in ${data.durationMs}ms`);
      }
    },
    onError: (err: unknown) => {
      const e = err as { response?: { data?: { error?: string; details?: { joinErrors?: unknown } } }; message?: string };
      const data = e?.response?.data;
      if (data?.details?.joinErrors) {
        toast.error("Tables have multiple relationships — pick which one in the Refine panel.");
      } else {
        toast.error(data?.error || e?.message || "Failed to run report");
      }
    },
  });

  const exportMutation = useMutation({
    mutationFn: async (format: "csv" | "xlsx") => {
      const token = await getToken();
      const body = { ...buildRequest(), format };
      const response = await adminApi.exportCustomReport(token!, body as unknown as Record<string, unknown>);
      return { blob: response.data as Blob, format };
    },
    onSuccess: ({ blob, format }) => {
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${baseTable || "report"}-${todayISO(0)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Exported ${format.toUpperCase()}`);
    },
    onError: (err) => toast.error(errorMessage(err, "Export failed")),
  });

  const askQuestion = (q?: string) => {
    const text = (q ?? question).trim();
    if (!text) return;
    setQuestion(text);
    nlMutation.mutate({ question: text, model: "default" });
  };

  const canRun = !!baseTable && metrics.length > 0;
  const schemaIsStale = !!schema && !Array.isArray(schema.tables);

  // Chart-ready when there's a date dimension
  const chartReady = useMemo(() => {
    if (!result || !result.rows.length) return false;
    return result.columns.some((c) => c.kind === "dimension" && c.type === "date") &&
      result.columns.some((c) => c.kind === "metric");
  }, [result]);

  const chartData = useMemo(() => {
    if (!chartReady || !result) return [];
    const dateCol = result.columns.find((c) => c.kind === "dimension" && c.type === "date");
    return result.rows.map((row) => {
      const out: Record<string, unknown> = { ...row };
      const d = dateCol ? row[dateCol.key] : null;
      if (d) {
        const dt = new Date(String(d));
        out.dateLabel = isNaN(dt.getTime()) ? String(d) : dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      }
      return out;
    });
  }, [chartReady, result]);

  const metricColumns = result?.columns.filter((c) => c.kind === "metric") ?? [];

  // Filter helpers for popovers
  const filteredMetrics = allMetrics.filter((m) =>
    !refineMetricSearch || m.label.toLowerCase().includes(refineMetricSearch.toLowerCase()) || m.key.toLowerCase().includes(refineMetricSearch.toLowerCase())
  );
  const filteredColumns = allColumns.filter((c) =>
    !refineDimSearch || c.label.toLowerCase().includes(refineDimSearch.toLowerCase()) || c.key.toLowerCase().includes(refineDimSearch.toLowerCase())
  );

  const toggleMetric = (key: string) => {
    const m = metricByKey[key];
    if (!m) return;
    setMetrics((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
    // Auto-set base table if not yet
    if (!baseTable && m.requires.length) setBaseTable(m.requires[0]);
  };
  const toggleDimension = (key: string) => {
    const c = columnByKey[key];
    if (!c) return;
    setDimensions((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
    if (!baseTable) setBaseTable(c.tableName);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => router.push("/reports")}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Back to Reports
        </Button>
        <h1 className="text-2xl md:text-3xl font-bold">Reports</h1>
      </div>

      {schemaIsStale && (
        <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/20">
          <CardContent className="pt-4">
            <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
              Backend out of date — restart the API server.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ============ ASK ============ */}
      <Card className="border-2 border-[#FF6B35]/30">
        <CardContent className="pt-6 pb-5 space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#FF6B35]" />
            <h2 className="text-lg font-semibold">What do you want to know?</h2>
          </div>
          <Textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") askQuestion();
            }}
            placeholder='Try: "Open rate by signup channel last month"  /  "Top 10 referrers by signups"  /  "Reward claims by week"'
            rows={2}
            disabled={!schema?.aiAvailable}
            className="text-base"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="lg"
              onClick={() => askQuestion()}
              disabled={!schema?.aiAvailable || !question.trim() || nlMutation.isPending}
            >
              <Wand2 className="h-4 w-4 mr-2" />
              {nlMutation.isPending ? "Generating…" : "Ask"}
            </Button>
            {!schema?.aiAvailable && !schemaLoading && (
              <p className="text-xs text-amber-600">
                AI generation isn&apos;t configured. Add OPENAI_API_KEY to the server and restart.
              </p>
            )}
            <span className="text-xs text-muted-foreground ml-auto">⌘ + Enter to ask</span>
          </div>

          {/* Suggested questions */}
          <div>
            <p className="text-xs text-muted-foreground mb-2">Or try one of these:</p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  onClick={() => askQuestion(q)}
                  disabled={!schema?.aiAvailable || nlMutation.isPending}
                  className="text-xs px-2.5 py-1 rounded-full bg-muted hover:bg-muted-foreground/20 disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* AI declined */}
      {nlResult && "error" in nlResult && (
        <Card className="border-amber-300">
          <CardContent className="pt-4">
            <p className="text-sm font-medium text-amber-700">Couldn&apos;t generate</p>
            <p className="text-sm mt-1">{nlResult.error}</p>
            {nlResult.suggestion && (
              <p className="text-sm text-muted-foreground mt-2">Try: {nlResult.suggestion}</p>
            )}
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => nlMutation.mutate({ question, model: "strong" })}
              disabled={nlMutation.isPending}
            >
              Retry with stronger model
            </Button>
          </CardContent>
        </Card>
      )}

      {/* AI generated */}
      {nlResult && "config" in nlResult && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              Here&apos;s what I&apos;ll show you
              <Badge variant="secondary">{nlResult.confidence}</Badge>
            </CardTitle>
            <CardDescription>{nlResult.explanation}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="lg"
                onClick={() => runMutation.mutate({ configOverride: nlResult.config })}
                disabled={runMutation.isPending}
              >
                <Play className="h-4 w-4 mr-2" />
                {runMutation.isPending ? "Running…" : "Run report"}
              </Button>
              <Button variant="outline" onClick={() => setSaveOpen(true)} disabled={runMutation.isPending}>
                <Save className="h-4 w-4 mr-2" /> Save
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">
                ${nlResult.costUsd.toFixed(4)} • {nlResult.durationMs}ms • {nlResult.model}
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ============ REFINE PANEL — plain language ============ */}
      {(metrics.length > 0 || dimensions.length > 0) && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Refine</CardTitle>
            <CardDescription>Click any pill to change it. Plus to add more.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-base leading-loose flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground">Showing</span>

              {/* metric pills */}
              {metrics.map((k) => {
                const m = metricByKey[k];
                return (
                  <Badge
                    key={k}
                    className="cursor-pointer bg-orange-100 text-orange-900 hover:bg-orange-200 text-sm py-1 px-2"
                    onClick={() => toggleMetric(k)}
                  >
                    {m?.label || k} <X className="h-3 w-3 ml-1" />
                  </Badge>
                );
              })}

              {/* + metric */}
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 px-2">
                    <Plus className="h-3 w-3 mr-1" /> {metrics.length === 0 ? "what to measure" : "another"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[400px] p-0">
                  <div className="p-2 border-b">
                    <div className="flex items-center gap-2">
                      <Search className="h-4 w-4 text-muted-foreground" />
                      <Input
                        autoFocus
                        value={refineMetricSearch}
                        onChange={(e) => setRefineMetricSearch(e.target.value)}
                        placeholder="Search metrics…"
                        className="h-8"
                      />
                    </div>
                  </div>
                  <div className="max-h-[320px] overflow-y-auto">
                    {filteredMetrics.length === 0 && (
                      <p className="text-xs text-muted-foreground p-4 text-center">No metrics match</p>
                    )}
                    {filteredMetrics.map((m) => (
                      <button
                        key={m.key}
                        onClick={() => toggleMetric(m.key)}
                        className={`w-full text-left px-3 py-1.5 text-sm hover:bg-muted ${metrics.includes(m.key) ? "bg-orange-50" : ""}`}
                      >
                        <span className="font-medium">{m.label}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{m.key}</span>
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              {dimensions.length > 0 && <span className="text-muted-foreground">grouped by</span>}

              {/* dimension pills */}
              {dimensions.map((k) => {
                const c = columnByKey[k];
                return (
                  <Badge
                    key={k}
                    className="cursor-pointer bg-blue-100 text-blue-900 hover:bg-blue-200 text-sm py-1 px-2"
                    onClick={() => toggleDimension(k)}
                  >
                    {c ? `${c.label}` : k} <X className="h-3 w-3 ml-1" />
                  </Badge>
                );
              })}

              {/* + dimension */}
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 px-2">
                    <Plus className="h-3 w-3 mr-1" /> {dimensions.length === 0 ? "group by something" : "another grouping"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[400px] p-0">
                  <div className="p-2 border-b">
                    <div className="flex items-center gap-2">
                      <Search className="h-4 w-4 text-muted-foreground" />
                      <Input
                        autoFocus
                        value={refineDimSearch}
                        onChange={(e) => setRefineDimSearch(e.target.value)}
                        placeholder="Search columns…"
                        className="h-8"
                      />
                    </div>
                  </div>
                  <div className="max-h-[320px] overflow-y-auto">
                    {filteredColumns.length === 0 && (
                      <p className="text-xs text-muted-foreground p-4 text-center">No columns match</p>
                    )}
                    {filteredColumns.map((c) => (
                      <button
                        key={c.key}
                        onClick={() => toggleDimension(c.key)}
                        className={`w-full text-left px-3 py-1.5 text-sm hover:bg-muted ${dimensions.includes(c.key) ? "bg-blue-50" : ""}`}
                      >
                        <span className="font-medium">{c.label}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{c.tableName}</span>
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              <span className="text-muted-foreground">for</span>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-auto" />
              <span className="text-muted-foreground">to</span>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-auto" />

              {dimensions.some((d) => columnByKey[d]?.type === "date") && (
                <>
                  <span className="text-muted-foreground">bucketed by</span>
                  <Select value={dateBucket} onValueChange={(v) => setDateBucket(v as "day" | "week" | "month")}>
                    <SelectTrigger className="h-8 w-24"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {schema?.dateBuckets?.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </>
              )}
            </div>

            {/* WHERE / HAVING filter rows */}
            <div className="mt-4 pt-4 border-t space-y-2">
              <div className="flex items-center gap-2">
                <Label className="text-sm font-medium">Where</Label>
                <span className="text-xs text-muted-foreground">conditions narrow which rows are included</span>
              </div>
              {whereRows.map((row, i) => (
                <FilterRowEditor
                  key={`w-${i}`}
                  kind="where"
                  row={row}
                  columns={allColumns}
                  metrics={[]}
                  columnByKey={columnByKey}
                  onChange={(next) => setWhereRows(rs => rs.map((r, j) => j === i ? next as WhereRow : r))}
                  onDelete={() => setWhereRows(rs => rs.filter((_, j) => j !== i))}
                />
              ))}
              {havingRows.map((row, i) => (
                <FilterRowEditor
                  key={`h-${i}`}
                  kind="having"
                  row={row}
                  columns={[]}
                  metrics={allMetrics}
                  columnByKey={columnByKey}
                  onChange={(next) => setHavingRows(rs => rs.map((r, j) => j === i ? next as HavingRow : r))}
                  onDelete={() => setHavingRows(rs => rs.filter((_, j) => j !== i))}
                />
              ))}
              <div className="flex gap-2">
                <Button
                  variant="outline" size="sm"
                  onClick={() => setWhereRows(rs => [...rs, { col: "", op: "eq", value: "" }])}
                >
                  <Plus className="h-3 w-3 mr-1" /> Add row filter
                </Button>
                <Button
                  variant="outline" size="sm"
                  onClick={() => setHavingRows(rs => [...rs, { metric: "", op: "gt", value: "" }])}
                  disabled={metrics.length === 0 || dimensions.length === 0}
                >
                  <Plus className="h-3 w-3 mr-1" /> Add result filter (HAVING)
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 mt-4 pt-4 border-t">
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground">Show top</Label>
                <Input
                  type="number"
                  min={1}
                  max={5000}
                  value={limit}
                  onChange={(e) => setLimit(Math.max(1, parseInt(e.target.value) || 100))}
                  className="h-8 w-20"
                />
              </div>
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground">Compare to</Label>
                <Select
                  value={compareTo || "__none"}
                  onValueChange={(v) => setCompareTo(v === "__none" ? "" : (v as "previous"))}
                >
                  <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">No comparison</SelectItem>
                    <SelectItem value="previous">Previous period</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1" />
              <Button onClick={() => runMutation.mutate({})} disabled={!canRun || runMutation.isPending}>
                <Play className="h-4 w-4 mr-2" /> {runMutation.isPending ? "Running…" : "Run"}
              </Button>
              <Button variant="outline" onClick={() => setSaveOpen(true)} disabled={!canRun}>
                <Save className="h-4 w-4 mr-2" /> Save
              </Button>
              <Button variant="outline" onClick={() => exportMutation.mutate("csv")} disabled={!canRun}>
                <FileText className="h-4 w-4 mr-2" /> CSV
              </Button>
              <Button variant="outline" onClick={() => exportMutation.mutate("xlsx")} disabled={!canRun}>
                <FileSpreadsheet className="h-4 w-4 mr-2" /> Excel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ============ RESULTS ============ */}
      {result && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {metricColumns.map((c) => {
              const val = result.totals[c.key] ?? 0;
              const cmp = result.comparison?.deltas?.[c.key];
              return (
                <Card key={c.key}>
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-muted-foreground">{c.label}</p>
                    <p className="text-2xl font-bold mt-1">{formatCell(val, c.format)}</p>
                    {cmp && (
                      <div className="flex items-center gap-1 mt-1 text-xs">
                        {cmp.delta > 0 ? <TrendingUp className="h-3 w-3 text-emerald-500" /> :
                          cmp.delta < 0 ? <TrendingDown className="h-3 w-3 text-red-500" /> : null}
                        <span className={cmp.delta > 0 ? "text-emerald-600" : cmp.delta < 0 ? "text-red-600" : "text-muted-foreground"}>
                          {formatDelta(cmp, c.format)}
                        </span>
                        <span className="text-muted-foreground">vs prev</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {chartReady && (
            <Card>
              <CardHeader><CardTitle className="text-base">Trend</CardTitle></CardHeader>
              <CardContent>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    {metricColumns.some((m) => m.chartType === "line") ? (
                      <LineChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="dateLabel" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        {metricColumns.map((m, i) => (
                          <Line key={m.key} type="monotone" dataKey={m.key} stroke={CHART_COLORS[i % CHART_COLORS.length]} strokeWidth={2} dot={false} name={m.label} />
                        ))}
                      </LineChart>
                    ) : (
                      <BarChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="dateLabel" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        {metricColumns.map((m, i) => (
                          <Bar key={m.key} dataKey={m.key} fill={CHART_COLORS[i % CHART_COLORS.length]} name={m.label} radius={[4, 4, 0, 0]} />
                        ))}
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                Results
                <Badge variant="secondary">{result.rowCount} rows</Badge>
                <Badge variant="secondary">{result.durationMs}ms</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {result.columns.map((c) => (
                        <TableHead key={c.key} className={c.kind === "metric" ? "text-right" : ""}>
                          {c.label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.rows.map((row, i) => (
                      <TableRow key={i}>
                        {result.columns.map((c) => (
                          <TableCell key={c.key} className={c.kind === "metric" ? "text-right tabular-nums" : ""}>
                            {formatCell(row[c.key], c.format)}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                    {result.rows.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={result.columns.length} className="text-center text-muted-foreground py-8">
                          No data for this configuration. Try widening filters.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {/* ============ POWER USER: BROWSE ALL DATA ============ */}
      <Card>
        <CardHeader className="cursor-pointer" onClick={() => setBrowseOpen(!browseOpen)}>
          <CardTitle className="text-sm flex items-center gap-2 text-muted-foreground hover:text-foreground">
            {browseOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            Browse all available data ({schema?.tables?.length ?? 0} tables)
          </CardTitle>
        </CardHeader>
        {browseOpen && (
          <CardContent>
            {schemaLoading && <Skeleton className="h-32" />}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[500px] overflow-y-auto">
              {schema?.tables?.map((t) => (
                <div key={t.name} className="border rounded p-2 text-sm">
                  <button
                    onClick={() => setExpandedTables((prev) => {
                      const next = new Set(prev);
                      if (next.has(t.name)) next.delete(t.name); else next.add(t.name);
                      return next;
                    })}
                    className="flex items-center w-full hover:bg-muted/60 rounded px-1 py-0.5"
                  >
                    {expandedTables.has(t.name) ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    <span className="font-medium ml-1">{t.label}</span>
                    <span className="text-xs text-muted-foreground ml-auto">
                      {t.columns.length} fields · {t.metrics.length} metrics
                    </span>
                  </button>
                  {expandedTables.has(t.name) && (
                    <div className="ml-4 mt-1 space-y-0.5 text-xs">
                      {t.metrics.length > 0 && (
                        <div className="font-medium text-orange-600">Metrics</div>
                      )}
                      {t.metrics.map((m) => (
                        <button key={m.key} onClick={() => toggleMetric(m.key)} className="block hover:underline text-left">
                          {m.label}
                        </button>
                      ))}
                      {t.columns.length > 0 && (
                        <div className="font-medium text-blue-600 mt-1">Group / filter by</div>
                      )}
                      {t.columns.map((c) => (
                        <button key={c.key} onClick={() => toggleDimension(c.key)} className="block hover:underline text-left">
                          {c.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        )}
      </Card>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save report</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Label>Name</Label>
            <Input
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder={question.slice(0, 60) || "e.g. Weekly user growth"}
              autoFocus
            />
            <p className="text-xs text-muted-foreground">
              Saved reports can be re-run anytime.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button
              onClick={() => runMutation.mutate({ save: { name: saveName.trim() || question.slice(0, 60) || `Report` } })}
              disabled={runMutation.isPending}
            >
              {runMutation.isPending ? "Saving…" : "Run + save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
