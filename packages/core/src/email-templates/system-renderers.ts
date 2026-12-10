import {
  buildCalienteAffiliateUrl,
  calienteAffiliateBaseUrl,
  REWARDS_PROGRAM_PREVIEW,
  REWARDS_PROGRAM_SUBJECT,
  rewardsProgramContent,
} from "./rewards-program";

// Ported from laneta-server services/email/systemTemplateRenderers.js.
// Maps a system template key to a function rendering its canonical version as a
// Mustache string (literal `{{name}}` placeholders for per-user values), ready
// for Campaign.html. System templates are code, so they can't be edited as plain HTML.

export interface CampaignVariable {
  name: string;
  required: boolean;
  defaultValue: string;
}

export interface SystemTemplateStep {
  name?: string;
  subject: string;
  html: string;
  audienceFilter?: Record<string, unknown>;
  triggerType: "absolute" | "relative_to_previous";
  offsetMinutes?: number;
  /** Ordinal (1-based) of the parent step. */
  offsetFromOrdinal?: number;
}

export interface SystemTemplateRender {
  subject: string;
  preview: string | null;
  /** Top-level html/variables are kept for code that doesn't read `steps` yet (as in laneta-server). */
  html: string;
  variables: CampaignVariable[];
  defaultAudienceType: "segment";
  defaultAudienceConfig: Record<string, unknown>;
  steps: SystemTemplateStep[];
}

export type SystemTemplateRenderer = () => SystemTemplateRender;

/**
 * Per-user CTA URL with raw placeholders. `&` stays unescaped: the template's
 * esc(url) turns it into `&amp;` for the href.
 */
function calienteAffiliateUrlTemplate(): string {
  const base = calienteAffiliateBaseUrl();
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}var1={{network}}&var2={{clickId}}`;
}

export const RENDERERS: Record<string, SystemTemplateRenderer> = {
  rewards_program: () => {
    const html = rewardsProgramContent({
      firstName: "{{firstName}}",
      ctaUrl: calienteAffiliateUrlTemplate(),
      recipientEmail: "{{email}}",
      unsubscribeUrl: "{{unsubscribeUrl}}",
    });
    return {
      subject: REWARDS_PROGRAM_SUBJECT,
      preview: REWARDS_PROGRAM_PREVIEW,
      html,
      variables: [
        { name: "firstName", required: false, defaultValue: "estratega" },
        { name: "clickId", required: false, defaultValue: "" },
        { name: "network", required: false, defaultValue: "" },
        { name: "email", required: false, defaultValue: "" },
        { name: "unsubscribeUrl", required: false, defaultValue: "" },
      ],
      defaultAudienceType: "segment",
      // all_subscribers only filters isBanned=false and preferences.alerts=true; it does not
      // exclude the dead segment, which is what the rewards announcement wants.
      defaultAudienceConfig: { segment: "all_subscribers" },
      steps: [{ name: "Announcement", subject: REWARDS_PROGRAM_SUBJECT, html, audienceFilter: {}, triggerType: "absolute" }],
    };
  },
};

export function listRenderers(): string[] {
  return Object.keys(RENDERERS);
}

export function getRenderer(type: string): SystemTemplateRenderer | null {
  return Object.hasOwn(RENDERERS, type) ? RENDERERS[type]! : null;
}

export function renderForCampaign(type: string): SystemTemplateRender {
  const fn = getRenderer(type);
  if (!fn) throw new Error(`No system-template renderer registered for type: ${type}`);
  return fn();
}

export { buildCalienteAffiliateUrl };
