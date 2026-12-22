import Link from "next/link";
import { currentAccount } from "@/lib/auth";
import { formatMoney } from "@/lib/money";
import { canAct } from "@/lib/recovery/engine";
import { getDashboard } from "@/lib/stats";
import { StatusPill, categoryLabel } from "@/components/Status";

export const dynamic = "force-dynamic";

function fmtDate(d: Date | null) {
  return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
}

export default async function Dashboard() {
  const { business } = (await currentAccount())!;
  const { stats, recent } = await getDashboard(business.id);
  const m = (n: number) => formatMoney(n, stats.currency);
  const channelTotal = stats.byChannel.retry + stats.byChannel.card_update + stats.byChannel.customer;

  return (
    <>
      <h1>Recovered revenue</h1>

      {!business.stripeCheckedAt && (
        <div className="warn" style={{ marginBottom: 16 }}>
          Check your Stripe key to start catching failed payments. <Link href="/app/onboarding">Finish setup</Link>
        </div>
      )}
      {business.stripeCheckedAt && !business.recoveryEnabled && (
        <div className="warn" style={{ marginBottom: 16 }}>
          Recovery is switched off. <Link href="/app/settings">Turn it back on</Link>
        </div>
      )}

      <div className="cards">
        <div className="card">
          <div className="label">Recovered this month</div>
          <div className="value mint">{m(stats.recoveredThisMonth)}</div>
        </div>
        <div className="card">
          <div className="label">Recovered all time</div>
          <div className="value">{m(stats.recoveredAllTime)}</div>
        </div>
        <div className="card">
          <div className="label">Still at risk ({stats.atRiskCount})</div>
          <div className="value amber">{m(stats.atRisk)}</div>
        </div>
        <div className="card">
          <div className="label">Recovery rate</div>
          <div className="value">{stats.recoveryRate === null ? "–" : `${Math.round(stats.recoveryRate * 100)}%`}</div>
        </div>
      </div>

      {channelTotal > 0 && (
        <div className="panel">
          <h3>How it came back</h3>
          {(
            [
              ["Smart retries", stats.byChannel.retry],
              ["Card-update page", stats.byChannel.card_update],
              ["Customer paid another way", stats.byChannel.customer],
            ] as const
          ).map(([label, v]) => (
            <div key={label} style={{ marginTop: 12 }}>
              <div className="row small">
                <span>{label}</span>
                <span className="spacer" />
                <span>{m(v)}</span>
              </div>
              <div className="bar">
                <span style={{ width: `${(v / channelTotal) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="panel">
        <h3>Recent failed payments</h3>
        {recent.length === 0 ? (
          <p className="muted">
            {canAct(business)
              ? "No failed payments yet. When one happens in Stripe, it shows up here within seconds."
              : "Nothing here yet. Failed payments will show up once Stripe is connected."}
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="num">Amount</th>
                  <th>Reason</th>
                  <th>Failed</th>
                  <th>Status</th>
                  <th>Next step</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/app/recoveries/${r.id}`}>{r.customerName || r.customerEmail || r.stripeCustomerId}</Link>
                    </td>
                    <td className="num">{formatMoney(r.amountDue, r.currency)}</td>
                    <td>{categoryLabel(r.declineCategory)}</td>
                    <td>{fmtDate(r.failedAt)}</td>
                    <td>
                      <StatusPill status={r.status} />
                    </td>
                    <td className="small muted">
                      {r.status !== "active"
                        ? fmtDate(r.closedAt)
                        : r.nextRetryAt
                          ? `Retry ${fmtDate(r.nextRetryAt)}`
                          : r.nextEmailAt
                            ? `Reminder ${fmtDate(r.nextEmailAt)}`
                            : "Waiting for card update"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel">
        <h3>Monthly report</h3>
        {stats.months.length === 0 ? (
          <p className="muted">Your first monthly report appears after the first failed payment.</p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Failed</th>
                <th className="num">Recovered</th>
                <th className="num">Still at risk</th>
                <th className="num">Lost</th>
              </tr>
            </thead>
            <tbody>
              {stats.months.map((row) => (
                <tr key={row.month}>
                  <td>{new Date(`${row.month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}</td>
                  <td className="num">
                    {m(row.failedAmount)} <span className="muted small">({row.failedCount})</span>
                  </td>
                  <td className="num">{m(row.recoveredAmount)}</td>
                  <td className="num">{m(row.atRiskAmount)}</td>
                  <td className="num">{m(row.lostAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {stats.otherCurrencies.length > 0 && (
          <p className="small muted" style={{ marginTop: 12 }}>
            Totals are in {stats.currency.toUpperCase()}. Payments in {stats.otherCurrencies.map((c) => c.toUpperCase()).join(", ")} are
            listed above but not added in.
          </p>
        )}
      </div>
    </>
  );
}
