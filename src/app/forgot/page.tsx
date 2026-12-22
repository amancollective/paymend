import Link from "next/link";
import { forgotAction } from "@/app/actions/auth";
import { AuthCard } from "@/components/AuthCard";

export const dynamic = "force-dynamic";

export default async function Forgot({ searchParams }: { searchParams: Promise<{ error?: string; sent?: string }> }) {
  const { error, sent } = await searchParams;
  return (
    <AuthCard
      title="Reset your password"
      error={error}
      notice={sent ? "If that email has a Paymend account, a reset link is on its way. It works for one hour." : undefined}
    >
      <form action={forgotAction} className="stack">
        <label className="field">
          <span>Email</span>
          <input className="input" name="email" type="email" required autoComplete="email" />
        </label>
        <button className="btn btn-block" type="submit">
          Email me a reset link
        </button>
      </form>
      <p className="small muted center" style={{ marginTop: 16 }}>
        <Link href="/login">Back to log in</Link>
      </p>
    </AuthCard>
  );
}
