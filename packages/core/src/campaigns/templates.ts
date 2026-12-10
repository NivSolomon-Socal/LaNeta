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
