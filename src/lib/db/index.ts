import path from "node:path";
import fs from "node:fs";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { env } from "../env";

export type DB = NodePgDatabase<typeof schema>;

type Holder = { db?: Promise<DB>; close?: () => Promise<void> };
const g = globalThis as unknown as { __paymendDb?: Holder };
const holder: Holder = (g.__paymendDb ??= {});

const migrationsFolder = path.join(process.cwd(), "drizzle");

async function createPglite(dataDir: string | undefined): Promise<DB> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  holder.close = () => client.close();
  return db as unknown as DB;
}

async function createPostgres(url: string): Promise<DB> {
  const pg = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const pool = new pg.default.Pool({ connectionString: url, max: 5 });
  holder.close = () => pool.end();
  return drizzle(pool, { schema });
}

/**
 * Production: DATABASE_URL=postgres://... (run `npm run db:migrate` on deploy).
 * Local dev: leave DATABASE_URL unset to use an embedded Postgres (PGlite) in ./.data,
 * migrated automatically. Tests use DATABASE_URL=pglite:memory.
 */
export function getDb(): Promise<DB> {
  if (!holder.db) {
    const url = env.databaseUrl;
    if (!url) holder.db = createPglite(path.join(process.cwd(), ".data", "pglite"));
    else if (url === "pglite:memory") holder.db = createPglite(undefined);
    else holder.db = createPostgres(url);
  }
  return holder.db;
}

/** Test helper: drop the cached connection so the next getDb() starts fresh. */
export async function resetDbForTests() {
  if (holder.close) await holder.close();
  holder.db = undefined;
  holder.close = undefined;
}

export { schema };
