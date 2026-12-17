import { FeatureArea } from "@/components/feature";

// Visible but unusable while the feature's API isn't in apps/api (lib/features.ts).
export default function RewardsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureArea feature="rewards">{children}</FeatureArea>;
}
