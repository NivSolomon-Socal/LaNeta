"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@tanstack/react-query";
import { adminApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronLeft } from "lucide-react";
import { CampaignEditor } from "@/components/campaigns/CampaignEditor";
import type { Campaign } from "@/types";

export default function EditCampaignPage() {
  const { id } = useParams<{ id: string }>();
  const { getToken } = useAuth();

  const { data: campaign, isLoading } = useQuery({
    queryKey: ["campaign", id],
    queryFn: async () => {
      const token = await getToken();
      const res = await adminApi.getCampaign(token!, id);
      return res.data as Campaign;
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Link href={`/campaigns/${id}`}>
          <Button variant="ghost" size="sm"><ChevronLeft className="h-4 w-4" /> Back to campaign</Button>
        </Link>
        <h1 className="text-2xl font-bold">{isLoading ? "…" : `Edit: ${campaign?.name}`}</h1>
      </div>
      {isLoading || !campaign ? (
        <Skeleton className="h-[600px] w-full" />
      ) : campaign.status !== "draft" ? (
        <div className="rounded-md border bg-muted p-4 text-sm">
          Only draft campaigns can be edited. This campaign is currently <strong>{campaign.status}</strong>.
        </div>
      ) : (
        <CampaignEditor mode="edit" initial={campaign} />
      )}
    </div>
  );
}
