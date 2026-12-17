"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { useMutation } from "@tanstack/react-query";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { Send, Mail, Eye } from "lucide-react";
import { AudienceBuilder } from "./AudienceBuilder";
import type { Campaign, AudienceType, AudienceConfig } from "@/types";

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), { ssr: false });

const VAR_REGEX = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;
function detectVars(html: string): string[] {
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  VAR_REGEX.lastIndex = 0;
  while ((m = VAR_REGEX.exec(html)) !== null) seen.add(m[1]);
  return Array.from(seen);
}

interface Props {
  initial?: Campaign;
  mode: "create" | "edit";
}

export function CampaignEditor({ initial, mode }: Props) {
  const router = useRouter();
  const { getToken } = useAuth();

  const [name, setName] = useState(initial?.name || "");
  const [subject, setSubject] = useState(initial?.subject || "");
  const [fromName, setFromName] = useState(initial?.fromName || "LA NETA");
  const [html, setHtml] = useState(
    initial?.html || `<div style="font-family: Arial, sans-serif; padding: 24px;">
  <h1>Hi {{firstName}},</h1>
  <p>Write your campaign body here.</p>
</div>`,
  );
  const [audienceType, setAudienceType] = useState<AudienceType>(initial?.audienceType || "segment");
  const [audienceConfig, setAudienceConfig] = useState<AudienceConfig>(
    initial?.audienceConfig || { segment: "active" },
  );
  const [sampleParams, setSampleParams] = useState<Record<string, string>>({
    firstName: "Alex",
  });
  const [previewHtml, setPreviewHtml] = useState<string>(html);
  const [testEmail, setTestEmail] = useState<string>("");
  const [savedId, setSavedId] = useState<string | null>(initial?.id || null);

  const detectedVars = useMemo(() => detectVars(html), [html]);

  // Debounced local preview render (client-side mustache)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const rendered = html.replace(VAR_REGEX, (_, n) => {
        const v = sampleParams[n];
        return v === undefined ? "" : escapeHtml(v);
      });
      setPreviewHtml(rendered);
    }, 250);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [html, sampleParams]);

  const buildBody = () => ({
    name: name.trim(),
    subject: subject.trim(),
    fromName: fromName.trim(),
    html,
    variables: detectedVars.map((v) => ({ name: v, defaultValue: sampleParams[v] || "" })),
    audienceType,
    audienceConfig: audienceConfig as Record<string, unknown>,
  });

  const validate = (): string | null => {
    if (!name) return "Name is required";
    if (!subject) return "Subject is required";
    if (!html) return "HTML body is required";
    if (/<script[\s>]/i.test(html)) return "HTML must not contain <script> tags";
    if (audienceType === "email_list") {
      const list = (audienceConfig as { emails?: string[] }).emails || [];
      if (list.length === 0) return "Email list must contain at least one address";
    }
    return null;
  };

  const saveDraft = useMutation({
    mutationFn: async () => {
      const err = validate();
      if (err) throw new Error(err);
      const token = await getToken();
      if (mode === "create" || !savedId) {
        const res = await adminApi.createCampaign(token!, buildBody());
        return res.data as Campaign;
      }
      const res = await adminApi.updateCampaign(token!, savedId, buildBody());
      return res.data as Campaign;
    },
    onSuccess: (c) => {
      toast.success(mode === "create" && !savedId ? "Campaign created" : "Campaign saved");
      setSavedId(c.id);
      if (mode === "create") {
        router.replace(`/campaigns/${c.id}/edit`);
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const sendTest = useMutation({
    mutationFn: async () => {
      if (!savedId) throw new Error("Save the campaign first");
      if (!testEmail) throw new Error("Enter a test email address");
      const token = await getToken();
      return adminApi.testCampaign(token!, savedId, { email: testEmail, params: sampleParams });
    },
    onSuccess: () => toast.success(`Test email sent to ${testEmail}`),
    onError: (e: Error) => toast.error(e.message),
  });

  const sendNow = useMutation({
    mutationFn: async () => {
      if (!savedId) throw new Error("Save the campaign first");
      const token = await getToken();
      return adminApi.sendCampaign(token!, savedId);
    },
    onSuccess: (res) => {
      const enq = res.data?.enqueued ?? 0;
      toast.success(`Campaign sent — ${enq} recipients queued`);
      router.push(`/campaigns/${savedId}`);
    },
    onError: (e: Error) => toast.error(e?.message || "Failed to send"),
  });

  return (
    <div className="space-y-4">
      <div className="grid lg:grid-cols-12 gap-4">
        {/* Left column: form + audience */}
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Campaign details</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label>Name</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Internal name (not visible to recipients)" />
              </div>
              <div>
                <Label>Subject</Label>
                <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Hi {{firstName}}, here's your update" />
              </div>
              <div>
                <Label>From name</Label>
                <Input value={fromName} onChange={(e) => setFromName(e.target.value)} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Audience</CardTitle></CardHeader>
            <CardContent>
              <AudienceBuilder
                audienceType={audienceType}
                audienceConfig={audienceConfig}
                onChange={(t, c) => { setAudienceType(t); setAudienceConfig(c); }}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Sample variables</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              <p className="text-xs text-muted-foreground">
                These are used for preview and tests. Real sends substitute per-recipient values.
              </p>
              {detectedVars.length === 0 && (
                <p className="text-xs italic text-muted-foreground">No {`{{variables}}`} detected in HTML yet.</p>
              )}
              {detectedVars.map((v) => (
                <div key={v} className="flex items-center gap-2">
                  <Badge variant="outline" className="text-xs">{`{{${v}}}`}</Badge>
                  <Input
                    className="h-8 text-sm"
                    value={sampleParams[v] || ""}
                    onChange={(e) => setSampleParams((p) => ({ ...p, [v]: e.target.value }))}
                  />
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        {/* Center column: HTML editor */}
        <div className="lg:col-span-4 space-y-2">
          <div className="flex items-center justify-between">
            <Label>HTML body</Label>
            <span className="text-xs text-muted-foreground">{html.length} chars</span>
          </div>
          <div className="rounded-md border overflow-hidden h-[600px]">
            <MonacoEditor
              height="600px"
              defaultLanguage="html"
              value={html}
              onChange={(val) => setHtml(val ?? "")}
              theme="vs-dark"
              options={{ minimap: { enabled: false }, wordWrap: "on", fontSize: 13 }}
            />
          </div>
        </div>

        {/* Right column: preview */}
        <div className="lg:col-span-4 space-y-2">
          <div className="flex items-center justify-between">
            <Label className="flex items-center gap-1"><Eye className="h-4 w-4" /> Live preview</Label>
            <span className="text-xs text-muted-foreground">{subject || "(no subject)"}</span>
          </div>
          <div className="rounded-md border overflow-hidden bg-white h-[600px]">
            <iframe
              title="campaign-preview"
              sandbox=""
              srcDoc={previewHtml}
              className="w-full h-full"
            />
          </div>
        </div>
      </div>

      {/* Action bar */}
      <div className="sticky bottom-2 z-10 flex flex-wrap gap-2 items-center justify-between rounded-md border bg-background/95 backdrop-blur p-3 shadow-sm">
        <div className="flex items-center gap-2">
          <Input
            className="w-64"
            placeholder="test@email.com"
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={!savedId || !testEmail || sendTest.isPending}
            onClick={() => sendTest.mutate()}
          >
            <Mail className="h-4 w-4 mr-1" />
            {sendTest.isPending ? "Sending…" : "Send test"}
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => saveDraft.mutate()} disabled={saveDraft.isPending}>
            {saveDraft.isPending ? "Saving…" : savedId ? "Save changes" : "Save draft"}
          </Button>
          <Dialog>
            <DialogTrigger asChild>
              <Button disabled={!savedId}>
                <Send className="h-4 w-4 mr-1" /> Send now
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Send campaign?</DialogTitle>
                <DialogDescription>
                  Recipients will be enqueued and emails will start delivering at the queue rate.
                  This action cannot be undone for emails already in flight.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button onClick={() => sendNow.mutate()} disabled={sendNow.isPending}>
                  {sendNow.isPending ? "Sending…" : "Confirm send"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </div>
  );
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string
  ));
}
