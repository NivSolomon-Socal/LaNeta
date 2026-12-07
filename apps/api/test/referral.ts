import { prisma, type PrismaClient } from "@laneta/db";
import type * as Rewards from "@laneta/core/rewards";

/** Test switches for applyReferral. Tests set and reset them. */
export const referralControls = {
  /**
   * Treat the referral task as active inside applyReferral's transaction only, so the
   * real points writer awards the referrer. The seeded task (inactive) is never changed:
   * other workspaces' tests read it at the same time.
   */
  taskActive: false,
  /** The next applyReferral call throws (rewards down). */
  failNext: false,
  reset() {
    this.taskActive = false;
    this.failNext = false;
  },
};

/** The app's client, except that rewardTask.findUnique inside $transaction reports the task active. */
function withActiveTasks(db: PrismaClient): PrismaClient {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop !== "$transaction") return Reflect.get(target, prop, receiver);
      return (fn: (tx: unknown) => Promise<unknown>, options?: unknown) =>
        target.$transaction(
          (tx) =>
            fn(
              new Proxy(tx, {
                get(txTarget, txProp, txReceiver) {
                  const value = Reflect.get(txTarget, txProp, txReceiver);
                  if (txProp !== "rewardTask") return value;
                  return new Proxy(value, {
                    get(delegate, method, delegateReceiver) {
                      const original = Reflect.get(delegate, method, delegateReceiver);
                      if (method !== "findUnique") return original;
                      return async (args: unknown) => {
                        const task = await original.call(delegate, args);
                        return task && { ...task, isActive: true };
                      };
                    },
                  });
                },
              }),
            ),
          options as never,
        );
    },
  }) as PrismaClient;
}

/**
 * For vi.mock("@laneta/core/rewards"): the real module, with applyReferral following
 * referralControls above.
 *
 *   vi.mock("@laneta/core/rewards", async (importOriginal) =>
 *     (await import("@/test/referral")).withReferralControls(await importOriginal()));
 */
export function withReferralControls(actual: typeof Rewards): typeof Rewards {
  return {
    ...actual,
    applyReferral: async (userId, code, db = prisma) => {
      if (referralControls.failNext) {
        referralControls.failNext = false;
        throw new Error("rewards unavailable");
      }
      return actual.applyReferral(userId, code, referralControls.taskActive ? withActiveTasks(db) : db);
    },
  };
}
