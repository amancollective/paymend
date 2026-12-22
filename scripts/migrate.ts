// Applies migrations in ./drizzle to DATABASE_URL (or the local PGlite database).
import { getDb, resetDbForTests } from "../src/lib/db";

async function main() {
  const url = process.env.DATABASE_URL;
  // On a hosted build (Netlify sets NETLIFY=true, CI sets CI) the embedded database
  // would vanish after the build, so stop the deploy until a real Postgres is set.
  if ((process.env.NETLIFY || process.env.CI) && !url?.startsWith("postgres")) {
    console.error("DATABASE_URL is not set to a Postgres connection string. Add it in the host's environment variables, then deploy again.");
    process.exit(1);
  }
  if (url && url.startsWith("postgres")) {
    const pg = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new pg.default.Pool({ connectionString: url });
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
    await pool.end();
  } else {
    await getDb(); // PGlite migrates on open
    await resetDbForTests();
  }
  console.log("Migrations applied.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
