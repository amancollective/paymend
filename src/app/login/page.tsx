import Link from "next/link";
import { loginAction } from "@/app/actions/auth";
import { AuthCard } from "@/components/AuthCard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Log in · Paymend" };

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <AuthCard title="Log in to Paymend" error={error}>
      <form action={loginAction} className="stack">
        <label className="field">
          <span>Email</span>
          <input className="input" name="email" type="email" required autoComplete="email" />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" name="password" type="password" required autoComplete="current-password" />
        </label>
        <button className="btn btn-block" type="submit">
          Log in
        </button>
      </form>
      <p className="small muted center" style={{ marginTop: 16 }}>
        <Link href="/forgot">Forgot your password?</Link>
      </p>
    </AuthCard>
  );
}
