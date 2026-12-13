// Delivery boundary of campaigns. laneta-server pushed one BullMQ job per recipient
// (services/email/emailQueue.js) and drained the queue on cancel. The queue and its
// worker are not in this package: apps/worker replaces the default dispatcher
// below with a BullMQ one (setCampaignDispatcher) and does the sending.

/** One email to send to one campaign recipient, already rendered. */
export interface CampaignEmailJob {
  /** Null for an address without an account (email_list + allowUnregistered): it has no EmailLog row. */
  emailLogId: string | null;
  campaignId: string;
  campaignStepId: string;
  campaignRecipientId: string;
  to: string;
  /** `Name <address>` when the step has its own fromEmail, else the default sender. */
  from: string;
  subject: string;
  html: string;
  headers: Record<string, string>;
  tags: { name: string; value: string }[];
}

export interface CampaignDispatcher {
  /**
   * Called with batches of up to 100 jobs, after their EmailLog rows exist and the
   * recipients are "queued". Throwing leaves those recipients "queued" (the send
   * route then answers 500) for the worker or an admin to deal with.
   */
  enqueueRecipients(jobs: CampaignEmailJob[]): Promise<void>;
  /**
   * Removes the not-yet-sent jobs of a step (`stepId`) or of a whole campaign's
   * non-step jobs (`campaignId`); returns how many. Jobs already running still send.
   */
  drain(scope: { campaignId: string } | { stepId: string }): Promise<number>;
}

/**
 * The default: nothing is delivered. Recipients stay "queued" with an EmailLog row
 * in status "queued" (the state laneta-server left them in until the worker picked
 * the job up), and there is nothing to drain.
 */
export const noopDispatcher: CampaignDispatcher = {
  async enqueueRecipients() {},
  async drain() {
    return 0;
  },
};

let current: CampaignDispatcher = noopDispatcher;

export function getCampaignDispatcher(): CampaignDispatcher {
  return current;
}

/** Replace the dispatcher (the worker at startup, tests). No argument restores the default. */
export function setCampaignDispatcher(dispatcher?: CampaignDispatcher): void {
  current = dispatcher ?? noopDispatcher;
}
