import type { Prisma } from "@laneta/db";

/**
 * A Prisma transaction client. The same as `Tx` in rewards/points.ts (#32);
 * kept here so this module builds on main without the rewards branch. Use the
 * rewards one once both are on main.
 */
export type Tx = Prisma.TransactionClient;
