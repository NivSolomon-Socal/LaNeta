// The one place campaigns touch @laneta/core/email-templates (merge fields and the
// system-template renderers), so a change there stays in this file.
import {
  extractVariables,
  getRenderer,
  listRenderers,
  renderForCampaign,
  renderTemplate,
} from "../email-templates";

export { extractVariables, getRenderer, listRenderers, renderForCampaign, renderTemplate };

const VAR_REGEX = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

/**
 * A subject line with its `{{name}}` fields filled in as plain text: not HTML-escaped
 * (laneta-server escaped it, so "Tom & Jerry" arrived as "Tom &amp; Jerry"), and with
 * line breaks removed (a header can't contain them). Missing values become "".
 */
export function renderSubject(subject: unknown, params: Record<string, unknown> = {}): string {
  if (typeof subject !== "string") return "";
  return subject
    .replace(VAR_REGEX, (_m, name: string) => {
      const value = Object.hasOwn(params, name) ? params[name] : undefined;
      return value === null || value === undefined ? "" : String(value);
    })
    .replace(/[\r\n]+/g, " ");
}

/** `"Name" <address>`: the name without quotes, backslashes, angle brackets or line breaks. */
export function formatFrom(name: string | null | undefined, address: string): string {
  const clean = (name || "LA NETA").replace(/["\\<>\r\n]/g, "").trim() || "LA NETA";
  return `"${clean}" <${address}>`;
}

/** The address part of a sender (`Name <a@b.c>` or `a@b.c`), lower case. */
export function senderAddress(from: string): string {
  const match = /<([^>]+)>/.exec(from);
  return (match ? match[1]! : from).trim().toLowerCase();
}

/** The domain of an address ("" when there is none). */
export const emailDomain = (address: string) => address.slice(address.lastIndexOf("@") + 1).toLowerCase();
