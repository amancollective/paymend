import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "./db";
import type { Recovery } from "./db/schema";

export interface MonthRow {
  month: string; // YYYY-MM
  failedCount: number;
  failedAmount: number;
  recoveredCount: number;
  recoveredAmount: number;
  atRiskAmount: number;
  lostAmount: number;
}

export interface DashboardStats {
  currency: string;
  recoveredAllTime: number;
  recoveredThisMonth: number;
  atRisk: number;
  atRiskCount: number;
  lost: number;
  failedCount: number;
  recoveredCount: number;
  recoveryRate: number | null; // recovered / closed, by amount
  byChannel: { retry: number; card_update: number; customer: number };
  months: MonthRow[];
  otherCurrencies: string[];
}

function monthKey(d: Date) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Pure: computes the dashboard from recovery rows (only the main currency is summed). */
export function computeStats(rows: Recovery[], now = new Date()): DashboardStats {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.currency, (counts.get(r.currency) ?? 0) + r.amountDue);
  const currency = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "usd";
  const main = rows.filter((r) => r.currency === currency);
  const thisMonth = monthKey(now);

  const s: DashboardStats = {
    currency,
    recoveredAllTime: 0,
    recoveredThisMonth: 0,
    atRisk: 0,
    atRiskCount: 0,
    lost: 0,
    failedCount: main.length,
    recoveredCount: 0,
    recoveryRate: null,
    byChannel: { retry: 0, card_update: 0, customer: 0 },
    months: [],
    otherCurrencies: [...counts.keys()].filter((c) => c !== currency),
  };
  const months = new Map<string, MonthRow>();
  for (const r of main) {
    const key = monthKey(r.failedAt);
    const m = months.get(key) ?? { month: key, failedCount: 0, failedAmount: 0, recoveredCount: 0, recoveredAmount: 0, atRiskAmount: 0, lostAmount: 0 };
    m.failedCount++;
    m.failedAmount += r.amountDue;
    if (r.status === "recovered") {
      const amt = r.recoveredAmount ?? r.amountDue;
      s.recoveredAllTime += amt;
      s.recoveredCount++;
      if (r.recoveredAt && monthKey(r.recoveredAt) === thisMonth) s.recoveredThisMonth += amt;
      const ch = (r.recoveredBy ?? "customer") as keyof DashboardStats["byChannel"];
      if (ch in s.byChannel) s.byChannel[ch] += amt;
      m.recoveredCount++;
      m.recoveredAmount += amt;
    } else if (r.status === "active") {
      s.atRisk += r.amountDue;
      s.atRiskCount++;
      m.atRiskAmount += r.amountDue;
    } else if (r.status === "lost") {
      s.lost += r.amountDue;
      m.lostAmount += r.amountDue;
    }
    months.set(key, m);
  }
  const closed = s.recoveredAllTime + s.lost;
  s.recoveryRate = closed > 0 ? s.recoveredAllTime / closed : null;
  s.months = [...months.values()].sort((a, b) => (a.month < b.month ? 1 : -1));
  return s;
}

export async function getDashboard(businessId: string) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(schema.recoveries)
    .where(eq(schema.recoveries.businessId, businessId))
    .orderBy(desc(schema.recoveries.failedAt));
  return { stats: computeStats(rows), recent: rows.slice(0, 25), all: rows };
}

export async function getRecoveryWithEvents(businessId: string, recoveryId: string) {
  const db = await getDb();
  const [r] = await db
    .select()
    .from(schema.recoveries)
    .where(and(eq(schema.recoveries.businessId, businessId), eq(schema.recoveries.id, recoveryId)));
  if (!r) return null;
  const events = await db
    .select()
    .from(schema.recoveryEvents)
    .where(eq(schema.recoveryEvents.recoveryId, recoveryId))
    .orderBy(schema.recoveryEvents.createdAt);
  return { recovery: r, events };
}
