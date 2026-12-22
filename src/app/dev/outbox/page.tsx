import { desc } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb, schema } from "@/lib/db";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Local-only view of every email the app would have sent (EMAIL_PROVIDER=log). Hidden in production. */
export default async function Outbox() {
  if (env.isProduction) notFound();
  const db = await getDb();
  const rows = await db.select().from(schema.emailLog).orderBy(desc(schema.emailLog.createdAt)).limit(50);
  return (
    <main className="main" style={{ margin: "0 auto" }}>
      <h1>Dev outbox</h1>
      <p className="muted">The last 50 emails, newest first. Only shown when not running in production.</p>
      {rows.length === 0 && <p>No emails yet.</p>}
      {rows.map((r) => (
        <div className="panel" key={r.id}>
          <div className="small muted">
            {r.createdAt.toISOString()} · {r.kind} · {r.status} · from {r.from} · to {r.to}
            {r.replyTo ? ` · reply-to ${r.replyTo}` : ""}
          </div>
          <h3 style={{ marginTop: 8 }}>{r.subject}</h3>
          <iframe title={r.subject} srcDoc={r.html} sandbox="" style={{ width: "100%", height: 420, border: 0, borderRadius: 10, background: "#fff" }} />
        </div>
      ))}
    </main>
  );
}
