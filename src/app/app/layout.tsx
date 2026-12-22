import Link from "next/link";
import { redirect } from "next/navigation";
import { logoutAction } from "@/app/actions/auth";
import { currentAccount } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const acct = await currentAccount();
  if (!acct) redirect("/login");
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link href="/app">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/paymend-logo.svg" alt="Paymend" />
        </Link>
        <Link className="nav" href="/app">Dashboard</Link>
        <Link className="nav" href="/app/onboarding">Setup</Link>
        <Link className="nav" href="/app/settings">Settings</Link>
        <div className="foot stack">
          <div>{acct.business.name}</div>
          <div className="small">{acct.user.email}</div>
          <form action={logoutAction}>
            <button className="btn btn-ghost btn-small" type="submit">Log out</button>
          </form>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
