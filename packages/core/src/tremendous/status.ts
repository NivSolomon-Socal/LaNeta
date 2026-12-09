import { Prisma, type TremendousOrder, type TremendousOrderStatus } from "@laneta/db";
import type { Tx } from "../rewards/points";
import { canTransition } from "./mappers";

/** Who to tell about an order's claim (sockets, emails). Captured before the order is detached from its station. */
export interface ClaimInfo {
  userStationId: string;
  userId: string;
  clerkId: string;
  email: string;
  firstName: string;
  stationId: string;
  stationName: string;
  prizeName: string;
}

export interface StatusOutcome {
  order: TremendousOrder;
  previousStatus: TremendousOrderStatus;
  /** False when the status stayed the same or the change wasn't allowed. Send emails and sockets only when true. */
  changed: boolean;
  claim: ClaimInfo | null;
}

export interface ApplyExtras {
  /** Always written (ids from the create response, the last response). */
  data?: Prisma.TremendousOrderUncheckedUpdateInput;
  /** Written only when the status changes (who approved, and when). */
  dataOnChange?: Prisma.TremendousOrderUncheckedUpdateInput;
  webhook?: { event: string; at: Date };
  /** Stored on delivery_failed, order_failed and canceled. */
  failedReason?: string | null;
  /** Shown to the player when a cancel hands the station back. */
  rejectionReason?: string;
}

/** Hands a claimed station back to the player: available again, claim time cleared, rejection noted. */
export async function resetStationToAvailable(tx: Tx, userStationId: string, reason: string): Promise<void> {
  await tx.userStation.updateMany({
    where: { id: userStationId, status: "claimed" },
    data: { status: "available", claimedAt: null, rejectedAt: new Date(), rejectionReason: reason },
  });
}

/**
 * The one place an order's status changes, for webhooks, sync, create,
 * approve, reject and manual mark-delivered. Run it inside a transaction: it
 * locks the order, checks the change is allowed, and updates the order and its
 * station together. (laneta-server wrote the order and the station in
 * separate writes, and its sync path only wrote the status, so a missed
 * webhook recovered by sync left the station unfulfilled.)
 *
 * - delivered: the station becomes fulfilled.
 * - canceled / order_failed: the station goes back to available and the order
 *   is detached from it, so the player can claim again. (The link is unique,
 *   so a dead order left in place blocked a new one.)
 * - delivery_failed, flagged: the order and station stay as they are for an
 *   admin to handle.
 *
 * `next` null only records the extras. A change the order's current status
 * doesn't allow is ignored (`changed: false`) but the extras `data` and the
 * webhook fields are still saved.
 */
export async function applyOrderStatus(
  tx: Tx,
  orderId: string,
  next: TremendousOrderStatus | null,
  extras: ApplyExtras = {},
): Promise<StatusOutcome> {
  await tx.$executeRaw`SELECT id FROM "TremendousOrder" WHERE id = ${orderId} FOR UPDATE`;
  const current = await tx.tremendousOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: { userStation: { include: { station: true, user: true } } },
  });
  const { userStation, ...order } = current;
  const claim: ClaimInfo | null = userStation
    ? {
        userStationId: userStation.id,
        userId: userStation.userId,
        clerkId: userStation.user.clerkId,
        email: userStation.user.email,
        firstName: userStation.user.firstName,
        stationId: userStation.stationId,
        stationName: userStation.station.name,
        prizeName: userStation.station.prizeName,
      }
    : null;

  const changed = next !== null && next !== order.status && canTransition(order.status, next);
  const data: Prisma.TremendousOrderUncheckedUpdateInput = { ...extras.data };
  if (extras.webhook) {
    data.lastWebhookEvent = extras.webhook.event;
    data.lastWebhookAt = extras.webhook.at;
  }

  if (changed && next) {
    const failedReason = extras.failedReason ?? extras.webhook?.event ?? "Canceled";
    Object.assign(data, extras.dataOnChange);
    data.status = next;
    if (next === "delivered") {
      data.deliveredAt = new Date();
      if (claim) {
        await tx.userStation.updateMany({
          where: { id: claim.userStationId, status: "claimed" },
          data: { status: "fulfilled", fulfilledAt: new Date() },
        });
      }
    }
    if (next === "delivery_failed" || next === "order_failed" || next === "canceled") {
      data.failedReason = failedReason;
    }
    if ((next === "canceled" || next === "order_failed") && claim) {
      await resetStationToAvailable(tx, claim.userStationId, extras.rejectionReason ?? failedReason);
      data.userStationId = null;
    }
  }

  const updated = Object.keys(data).length > 0 ? await tx.tremendousOrder.update({ where: { id: orderId }, data }) : order;
  return { order: updated, previousStatus: order.status, changed, claim };
}
