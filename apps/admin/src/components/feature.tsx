"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import Link from "next/link";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { featureReason, isFeatureEnabled, type FeatureId } from "@/lib/features";
import { cn } from "@/lib/utils";

// Features whose API isn't in apps/api yet (lib/features.ts) stay visible but
// can't be used: these components disable their links, buttons and whole areas.

function ReasonTooltip({ feature, children, side }: { feature: FeatureId; children: ReactNode; side?: "top" | "right" | "bottom" | "left" }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>{featureReason(feature)}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A link that, when its feature is off, keeps its look but can't be followed.
 * With `navigable` (the main navigation) it can: the page opens inert, under its
 * reason (FeatureArea), and the link looks like any other.
 */
export function FeatureLink({
  feature,
  href,
  className,
  onClick,
  tooltipSide = "right",
  navigable = false,
  children,
}: {
  feature: FeatureId;
  href: string;
  className?: string;
  onClick?: () => void;
  tooltipSide?: "top" | "right" | "bottom" | "left";
  navigable?: boolean;
  children: ReactNode;
}) {
  if (navigable && !isFeatureEnabled(feature)) {
    return (
      <Link href={href} className={className} title={featureReason(feature)} onClick={onClick}>
        {children}
      </Link>
    );
  }
  if (isFeatureEnabled(feature)) {
    return (
      <Link href={href} className={className} onClick={onClick}>
        {children}
      </Link>
    );
  }
  return (
    <ReasonTooltip feature={feature} side={tooltipSide}>
      <span role="link" aria-disabled="true" tabIndex={0} className={cn(className, "cursor-not-allowed opacity-50")}>
        {children}
      </span>
    </ReasonTooltip>
  );
}

/** A button that, when its feature is off, is disabled and explains why on hover. */
export function FeatureButton({ feature, ...props }: { feature: FeatureId } & ComponentProps<typeof Button>) {
  if (isFeatureEnabled(feature)) return <Button {...props} />;
  return (
    <ReasonTooltip feature={feature}>
      {/* A disabled button gets no pointer events, so the wrapper carries the tooltip. */}
      <span tabIndex={0} className="inline-flex cursor-not-allowed">
        <Button {...props} onClick={undefined} disabled aria-disabled="true" />
      </span>
    </ReasonTooltip>
  );
}

/**
 * A page or section of a feature. When the feature is off it still renders, under
 * a line giving the reason, but nothing in it can be used: buttons and inputs are
 * disabled, links and clicks are inert, and its queries don't run (it gets its own
 * query client that never fetches; lib/api.ts also refuses the feature's URLs).
 */
export function FeatureArea({
  feature,
  className,
  children,
}: {
  feature: FeatureId;
  /** Layout classes for the children's container (e.g. "space-y-3"), used only while the feature is off. */
  className?: string;
  children: ReactNode;
}) {
  const [offline] = useState(
    () => new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false }, mutations: { retry: false } } }),
  );
  if (isFeatureEnabled(feature)) return <>{children}</>;
  return (
    <div data-feature-off={feature}>
      <div className="mb-4 flex items-center gap-2 rounded-lg border border-dashed border-yellow-500/40 bg-yellow-500/10 px-3 py-2 text-sm text-yellow-700 dark:text-yellow-300">
        <Lock className="h-4 w-4 shrink-0" />
        <span>{featureReason(feature)}</span>
      </div>
      <QueryClientProvider client={offline}>
        <div inert aria-disabled="true" className="select-none opacity-60">
          {/* A disabled fieldset disables every button, input and select inside it. */}
          <fieldset disabled className={cn("m-0 min-w-0 border-0 p-0", className)}>
            {children}
          </fieldset>
        </div>
      </QueryClientProvider>
    </div>
  );
}
