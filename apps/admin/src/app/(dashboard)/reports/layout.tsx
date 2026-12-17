import { FeatureArea } from "@/components/feature";

// Visible but unusable while the feature's API isn't in apps/api (lib/features.ts).
export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureArea feature="reports">{children}</FeatureArea>;
}
