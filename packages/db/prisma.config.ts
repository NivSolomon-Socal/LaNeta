import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // `prisma generate` doesn't need a database; fall back so it runs without .env (e.g. in CI).
    url: process.env.DATABASE_URL ?? "postgresql://localhost:5432/laneta_dev",
  },
});
