"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ChevronLeft } from "lucide-react";
import { CampaignEditor } from "@/components/campaigns/CampaignEditor";

export default function NewCampaignPage() {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Link href="/campaigns">
          <Button variant="ghost" size="sm"><ChevronLeft className="h-4 w-4" /> Back</Button>
        </Link>
        <h1 className="text-2xl font-bold">New campaign</h1>
      </div>
      <CampaignEditor mode="create" />
    </div>
  );
}
