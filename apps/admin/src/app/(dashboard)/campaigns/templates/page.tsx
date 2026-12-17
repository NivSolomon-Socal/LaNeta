"use client";

import { useState } from "react";
import { FeatureLink } from "@/components/feature";
import { useAuth } from "@clerk/nextjs";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { adminApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger,
} from "@/components/ui/sheet";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ChevronLeft, FileText, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import type { EmailTemplate } from "@/types";

export default function TemplatesPage() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<EmailTemplate | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["email-templates"],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getEmailTemplates(token!);
      return res.data as { items: EmailTemplate[] };
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <FeatureLink feature="campaigns" href="/campaigns" tooltipSide="bottom">
          <Button variant="ghost" size="sm" tabIndex={-1}><ChevronLeft className="h-4 w-4" /> Back</Button>
        </FeatureLink>
        <h1 className="text-2xl font-bold flex items-center gap-2"><FileText className="h-6 w-6" /> System templates</h1>
      </div>
      <p className="text-sm text-muted-foreground">
        These are the transactional emails the system sends automatically (welcome, hot game alert, etc.).
        You can customize the subject, intro/outro copy, and CTA text/URL. The dynamic body (game lists,
        testimonial picker, etc.) lives in code and is not editable here.
      </p>

      <Card>
        <CardHeader><CardTitle className="text-base">Templates</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data?.items.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">{t.name}</TableCell>
                    <TableCell><Badge variant="outline">{t.type}</Badge></TableCell>
                    <TableCell className="text-xs">{t.subject}</TableCell>
                    <TableCell>{t.isActive ? <Badge>active</Badge> : <Badge variant="outline">inactive</Badge>}</TableCell>
                    <TableCell>
                      <Sheet open={editing?.id === t.id} onOpenChange={(o) => setEditing(o ? t : null)}>
                        <SheetTrigger asChild>
                          <Button variant="outline" size="sm">Edit</Button>
                        </SheetTrigger>
                        <TemplateEditor
                          template={t}
                          onSaved={() => {
                            queryClient.invalidateQueries({ queryKey: ["email-templates"] });
                            setEditing(null);
                          }}
                        />
                      </Sheet>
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

function TemplateEditor({ template, onSaved }: { template: EmailTemplate; onSaved: () => void }) {
  const { getToken } = useAuth();
  const [subject, setSubject] = useState(template.subject || "");
  const [introHtml, setIntroHtml] = useState(template.introHtml || "");
  const [outroHtml, setOutroHtml] = useState(template.outroHtml || "");
  const [ctaText, setCtaText] = useState(template.ctaText || "");
  const [ctaUrl, setCtaUrl] = useState(template.ctaUrl || "");

  const save = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.updateEmailTemplate(token!, template.type, {
        subject, introHtml: introHtml || null, outroHtml: outroHtml || null,
        ctaText: ctaText || null, ctaUrl: ctaUrl || null,
      });
    },
    onSuccess: () => { toast.success("Template saved"); onSaved(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const reset = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return adminApi.resetEmailTemplate(token!, template.type);
    },
    onSuccess: () => {
      toast.success("Reset to defaults");
      setIntroHtml(""); setOutroHtml(""); setCtaText(""); setCtaUrl("");
      onSaved();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <SheetContent className="w-[600px] sm:max-w-[600px] overflow-y-auto">
      <SheetHeader>
        <SheetTitle>{template.name}</SheetTitle>
      </SheetHeader>
      <div className="space-y-3 mt-4">
        <div>
          <Label>Subject</Label>
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        <div>
          <Label>Intro HTML <span className="text-xs text-muted-foreground">(rendered above the dynamic body)</span></Label>
          <Textarea rows={6} value={introHtml} onChange={(e) => setIntroHtml(e.target.value)} placeholder="<p>Hola {{firstName}},</p>" />
        </div>
        <div>
          <Label>Outro HTML <span className="text-xs text-muted-foreground">(rendered below)</span></Label>
          <Textarea rows={4} value={outroHtml} onChange={(e) => setOutroHtml(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label>CTA text</Label>
            <Input value={ctaText} onChange={(e) => setCtaText(e.target.value)} />
          </div>
          <div>
            <Label>CTA URL</Label>
            <Input value={ctaUrl} onChange={(e) => setCtaUrl(e.target.value)} />
          </div>
        </div>
        <div className="flex gap-2 pt-2">
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          {template.isSystem && (
            <Button variant="outline" onClick={() => reset.mutate()} disabled={reset.isPending}>
              <RotateCcw className="h-4 w-4 mr-1" /> Reset to defaults
            </Button>
          )}
        </div>
      </div>
    </SheetContent>
  );
}
