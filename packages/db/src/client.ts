import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

export function createPrismaClient(connectionString = process.env.DATABASE_URL): PrismaClient {
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

// Reuse one client across Next.js hot reloads in dev, so each reload doesn't open a new pool.
const globalForPrisma = globalThis as unknown as { __lanetaPrisma?: PrismaClient };

function getPrisma(): PrismaClient {
  globalForPrisma.__lanetaPrisma ??= createPrismaClient();
  return globalForPrisma.__lanetaPrisma;
}

// Lazy: the client (and its env check) is created on first use, not at import time,
// so importing @laneta/db during a build without DATABASE_URL doesn't throw.
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getPrisma();
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
