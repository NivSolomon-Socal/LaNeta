import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FeatureArea, FeatureButton, FeatureLink } from "./feature";
import { featureReason, FeatureDisabledError, type FeatureId } from "@/lib/features";
import { createApiClient } from "@/lib/api";

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ getToken: async () => null, isSignedIn: true }),
  useUser: () => ({ user: { id: "user_1" } }),
}));
const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: "x1" }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@monaco-editor/react", () => ({ default: () => null }));

/** Server-renders a page the way its route layout shows it while the feature is off. */
function renderOff(feature: FeatureId, Page: ComponentType) {
  return renderToString(
    <TooltipProvider>
      <FeatureArea feature={feature}>
        <Page />
      </FeatureArea>
    </TooltipProvider>,
  );
}

const disabledPages: [FeatureId, string, () => Promise<{ default: ComponentType }>][] = [
  ["campaigns", "/campaigns", () => import("@/app/(dashboard)/campaigns/page")],
  ["campaigns", "/campaigns/new", () => import("@/app/(dashboard)/campaigns/new/page")],
  ["campaigns", "/campaigns/[id]", () => import("@/app/(dashboard)/campaigns/[id]/page")],
  ["campaigns", "/campaigns/[id]/edit", () => import("@/app/(dashboard)/campaigns/[id]/edit/page")],
  ["rewards", "/rewards", () => import("@/app/(dashboard)/rewards/page")],
  ["reports", "/reports", () => import("@/app/(dashboard)/reports/page")],
  ["reports", "/reports/[id]", () => import("@/app/(dashboard)/reports/[id]/page")],
  ["reports", "/reports/builder", () => import("@/app/(dashboard)/reports/builder/page")],
  ["support", "/support", () => import("@/app/(dashboard)/support/page")],
  ["support", "/support/[id]", () => import("@/app/(dashboard)/support/[id]/page")],
];

describe("disabled pages", () => {
  it.each(disabledPages)("%s %s renders without data, inert, under its reason", async (feature, _path, load) => {
    const { default: Page } = await load();
    const html = renderOff(feature, Page);
    expect(html).toContain(featureReason(feature).replace(/&/g, "&amp;").replace(/>/g, "&gt;"));
    expect(html).toMatch(/<div inert="" aria-disabled="true"/);
    expect(html).toMatch(/<fieldset disabled=""/);
  });
});

describe("campaigns layout", () => {
  const render = async (pathname: string, load: () => Promise<{ default: ComponentType }>) => {
    nav.pathname = pathname;
    const { default: Layout } = await import("@/app/(dashboard)/campaigns/layout");
    const { default: Page } = await load();
    // As in app/providers.tsx: the app's own query client, which never fetches here (SSR).
    return renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <Layout>
            <Page />
          </Layout>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  };

  it("keeps the system email templates usable: their API exists", async () => {
    const html = await render("/campaigns/templates", () => import("@/app/(dashboard)/campaigns/templates/page"));
    expect(html).not.toContain("inert");
    expect(html).toContain("System templates");
  });

  it("disables the campaigns pages", async () => {
    const html = await render("/campaigns", () => import("@/app/(dashboard)/campaigns/page"));
    expect(html).toContain('inert=""');
    expect(html).toContain(featureReason("campaigns"));
  });
});

describe("FeatureLink and FeatureButton", () => {
  it("a disabled feature's link has no href and is marked disabled", () => {
    const html = renderToString(
      <TooltipProvider>
        <FeatureLink feature="campaigns" href="/campaigns">Campaigns</FeatureLink>
      </TooltipProvider>,
    );
    expect(html).not.toContain("href=");
    expect(html).toContain('aria-disabled="true"');
  });

  it("a navigable link to a disabled feature can still be followed", () => {
    const html = renderToString(
      <FeatureLink feature="rewards" href="/rewards" navigable>Rewards</FeatureLink>,
    );
    expect(html).toContain('href="/rewards"');
    expect(html).not.toContain('aria-disabled');
  });

  it("an enabled feature's link is a normal link", () => {
    const html = renderToString(<FeatureLink feature="users" href="/users">Users</FeatureLink>);
    expect(html).toContain('href="/users"');
  });

  it("a disabled feature's button is disabled", () => {
    const html = renderToString(
      <TooltipProvider>
        <FeatureButton feature="emailSends">Send</FeatureButton>
      </TooltipProvider>,
    );
    expect(html).toMatch(/<button[^>]*disabled=""/);
  });
});

describe("createApiClient", () => {
  it("refuses a disabled feature's URL without sending it", async () => {
    const client = createApiClient("t");
    const adapter = vi.fn();
    client.defaults.adapter = adapter;
    await expect(client.get("/api/admin/campaigns")).rejects.toBeInstanceOf(FeatureDisabledError);
    await expect(client.post("/api/admin/rewards/claims/c1/approve-send")).rejects.toBeInstanceOf(FeatureDisabledError);
    expect(adapter).not.toHaveBeenCalled();
  });

  it("sends an enabled feature's URL", async () => {
    const client = createApiClient("t");
    const adapter = vi.fn().mockResolvedValue({ data: {}, status: 200, statusText: "OK", headers: {}, config: {} });
    client.defaults.adapter = adapter;
    await client.get("/api/admin/stats");
    expect(adapter).toHaveBeenCalledTimes(1);
  });
});
