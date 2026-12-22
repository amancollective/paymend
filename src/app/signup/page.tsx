import Link from "next/link";
import { signupAction } from "@/app/actions/auth";
import { AuthCard } from "@/components/AuthCard";
import { hasAnyUser } from "@/lib/auth";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create your account · Paymend" };

export default async function Signup({ searchParams }: { searchParams: Promise<{ error?: string; invite?: string }> }) {
  const { error, invite } = await searchParams;
  const first = !(await hasAnyUser());
  const invited = env.inviteCode !== undefined && invite === env.inviteCode;
  if (!first && !invited) {
    return (
      <AuthCard title="This Paymend is already set up" error={error}>
        <p className="muted">To join it, ask its owner for the invite link.</p>
        <Link className="btn btn-block" href="/login">
          Log in
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={first ? "Set up Paymend" : "Join your team on Paymend"} error={error}>
      {first && <p className="muted small">You&apos;re the first person here, so this creates the account for your business.</p>}
      <form action={signupAction} className="stack">
        <input type="hidden" name="invite" value={invite ?? ""} />
        <label className="field">
          <span>Your name</span>
          <input className="input" name="name" required autoComplete="name" />
        </label>
        {first && (
          <label className="field">
            <span>Business name (shown to your customers)</span>
            <input className="input" name="businessName" required autoComplete="organization" />
          </label>
        )}
        <label className="field">
          <span>Work email</span>
          <input className="input" name="email" type="email" required autoComplete="email" />
        </label>
        <label className="field">
          <span>Password (10+ characters)</span>
          <input className="input" name="password" type="password" required minLength={10} autoComplete="new-password" />
        </label>
        <button className="btn btn-block" type="submit">
          Create account
        </button>
      </form>
      <p className="small muted center" style={{ marginTop: 16 }}>
        Already have an account? <Link href="/login">Log in</Link>
      </p>
    </AuthCard>
  );
}
