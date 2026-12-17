"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@tanstack/react-query";
import { adminApi } from "@/lib/api";
import { isFeatureEnabled } from "@/lib/features";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import type { AudienceType, AudienceConfig } from "@/types";

interface Props {
  audienceType: AudienceType;
  audienceConfig: AudienceConfig;
  onChange: (audienceType: AudienceType, audienceConfig: AudienceConfig) => void;
}

export function AudienceBuilder({ audienceType, audienceConfig, onChange }: Props) {
  const { getToken } = useAuth();
  const [debouncedConfig, setDebouncedConfig] = useState({ audienceType, audienceConfig });

  useEffect(() => {
    const t = setTimeout(() => setDebouncedConfig({ audienceType, audienceConfig }), 400);
    return () => clearTimeout(t);
  }, [audienceType, audienceConfig]);

  const { data: preview, isFetching } = useQuery({
    queryKey: ["audience-preview", debouncedConfig.audienceType, JSON.stringify(debouncedConfig.audienceConfig)],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.previewAudience(token!, {
        audienceType: debouncedConfig.audienceType,
        audienceConfig: debouncedConfig.audienceConfig as Record<string, unknown>,
      });
      return res.data;
    },
    enabled: isFeatureEnabled("campaigns") && !!debouncedConfig.audienceType,
    staleTime: 5_000,
  });

  const segCfg = (audienceConfig as { segment?: string }) || {};
  const filterCfg = (audienceConfig as { filter?: Record<string, unknown> })?.filter || {};
  const listCfg = audienceConfig as { emails?: string[]; allowUnregistered?: boolean; respectOptOuts?: boolean };

  const updateSegment = (segment: string) => onChange("segment", { segment });

  const updateFilter = (patch: Record<string, unknown>) => {
    onChange("filter", { filter: { ...filterCfg, ...patch } });
  };

  const updateList = (patch: Partial<typeof listCfg>) => {
    onChange("email_list", { ...listCfg, ...patch });
  };

  return (
    <div className="space-y-4">
      <Tabs value={audienceType} onValueChange={(v) => {
        if (v === "segment") onChange("segment", { segment: "active" });
        else if (v === "filter") onChange("filter", { filter: {} });
        else if (v === "email_list") onChange("email_list", { emails: [] });
      }}>
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="segment">Segment</TabsTrigger>
          <TabsTrigger value="filter">Filter</TabsTrigger>
          <TabsTrigger value="email_list">Email list</TabsTrigger>
        </TabsList>

        <TabsContent value="segment" className="space-y-3">
          <Label>Engagement segment</Label>
          <Select value={segCfg.segment || "active"} onValueChange={updateSegment}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active (engaged in last 3 days)</SelectItem>
              <SelectItem value="cooling">Cooling (delivered but no recent opens)</SelectItem>
              <SelectItem value="all_subscribers">All subscribers (alerts ON)</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Dead users (no engagement in 7d) are always excluded.
          </p>
        </TabsContent>

        <TabsContent value="filter" className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Subscription</Label>
              <Select
                value={(filterCfg.subscriptionType as string) || "any"}
                onValueChange={(v) => updateFilter({ subscriptionType: v === "any" ? null : v })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any</SelectItem>
                  <SelectItem value="free">Free only</SelectItem>
                  <SelectItem value="premium">Premium only</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Language</Label>
              <Select
                value={(filterCfg.language as string) || "any"}
                onValueChange={(v) => updateFilter({ language: v === "any" ? undefined : v })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any</SelectItem>
                  <SelectItem value="spanish">Spanish</SelectItem>
                  <SelectItem value="english">English</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Last sign-in before (days ago)</Label>
              <Input
                type="number"
                value={(filterCfg.lastSignedInBeforeDays as number) ?? ""}
                onChange={(e) => updateFilter({
                  lastSignedInBeforeDays: e.target.value ? Number(e.target.value) : undefined,
                })}
                placeholder="e.g. 30"
              />
            </div>
            <div>
              <Label>Last sign-in within (days)</Label>
              <Input
                type="number"
                value={(filterCfg.lastSignedInAfterDays as number) ?? ""}
                onChange={(e) => updateFilter({
                  lastSignedInAfterDays: e.target.value ? Number(e.target.value) : undefined,
                })}
                placeholder="e.g. 7"
              />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="onboarded">Only onboarded users</Label>
            <Switch
              id="onboarded"
              checked={filterCfg.hasOnboardingCompleted === true}
              onCheckedChange={(v) => updateFilter({ hasOnboardingCompleted: v ? true : undefined })}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="promotions">Has promotions enabled</Label>
            <Switch
              id="promotions"
              checked={filterCfg.promotionsEnabled === true}
              onCheckedChange={(v) => updateFilter({ promotionsEnabled: v ? true : undefined })}
            />
          </div>
        </TabsContent>

        <TabsContent value="email_list" className="space-y-3">
          <Label>Email addresses (one per line)</Label>
          <Textarea
            rows={6}
            value={(listCfg.emails || []).join("\n")}
            onChange={(e) => {
              const list = e.target.value
                .split(/[\n,;\s]+/)
                .map((s) => s.trim())
                .filter(Boolean);
              updateList({ emails: list });
            }}
            placeholder="user@example.com"
          />
          <div className="flex items-center justify-between">
            <Label htmlFor="allow-unreg">Allow unregistered emails</Label>
            <Switch
              id="allow-unreg"
              checked={listCfg.allowUnregistered === true}
              onCheckedChange={(v) => updateList({ allowUnregistered: v })}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="opt-outs">Respect opt-outs (alerts toggle)</Label>
            <Switch
              id="opt-outs"
              checked={listCfg.respectOptOuts !== false}
              onCheckedChange={(v) => updateList({ respectOptOuts: v })}
            />
          </div>
        </TabsContent>
      </Tabs>

      <div className="rounded-md border p-3 bg-muted/30">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Recipient count</span>
          {isFetching ? <Skeleton className="h-5 w-20" /> :
            preview?.error ? <Badge variant="destructive">{preview.error}</Badge> :
            <Badge variant="secondary" className="text-base">{preview?.count ?? 0}</Badge>
          }
        </div>
        {preview?.sample && preview.sample.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground truncate">
            Sample: {preview.sample.slice(0, 5).map((s: { email: string }) => s.email).join(", ")}
            {preview.count > preview.sample.length ? "…" : ""}
          </p>
        )}
      </div>
    </div>
  );
}
