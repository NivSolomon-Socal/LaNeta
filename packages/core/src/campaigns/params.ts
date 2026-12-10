import { buildUnsubscribeUrl } from "../email/unsubscribe";
import type { AudienceRecipient } from "./audience";

/** `{name, defaultValue}` entries of a variables JSON list, as a map. */
export function getVariableDefaults(variables: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!Array.isArray(variables)) return out;
  for (const v of variables) {
    if (v && typeof v === "object" && "name" in v && v.name && "defaultValue" in v && v.defaultValue !== undefined) {
      out[String(v.name)] = v.defaultValue;
    }
  }
  return out;
}

/**
 * Per-recipient values merged into the template (stored in
 * CampaignRecipient.paramsSnapshot at creation and frozen from then on).
 * Variable defaults < the campaign's static params < the user's own fields:
 * firstName, lastName, email, userId, language, clickId, network, unsubscribeUrl.
 * A bare address (no user) only gets `email`.
 */
export function buildParamsSnapshot({
  recipient,
  staticParams = {},
  variableDefaults = {},
}: {
  recipient: AudienceRecipient;
  staticParams?: Record<string, unknown>;
  variableDefaults?: Record<string, unknown>;
}): Record<string, unknown> {
  const base: Record<string, unknown> = { ...variableDefaults, ...staticParams };
  if (!recipient.id) {
    base.email = recipient.email;
    return base;
  }
  base.firstName = recipient.firstName || base.firstName || "";
  base.lastName = recipient.lastName || base.lastName || "";
  base.email = recipient.email;
  base.userId = recipient.id;
  base.language = recipient.preferences?.language || base.language || "spanish";
  base.clickId = recipient.clickId || base.clickId || "";
  base.network = recipient.network || base.network || "";
  base.unsubscribeUrl = buildUnsubscribeUrl(recipient.id);
  return base;
}
