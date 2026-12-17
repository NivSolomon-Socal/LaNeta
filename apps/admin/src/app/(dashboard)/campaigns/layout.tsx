"use client";

import { usePathname } from "next/navigation";
import { FeatureArea } from "@/components/feature";

// Visible but unusable while the feature's API isn't in apps/api (lib/features.ts).
// The system email templates live under /campaigns but have their own API, which exists.
export default function CampaignsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const feature = pathname.startsWith("/campaigns/templates") ? "emailTemplates" : "campaigns";
  return <FeatureArea feature={feature}>{children}</FeatureArea>;
}
