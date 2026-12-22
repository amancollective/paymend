import { resetAction } from "@/app/actions/auth";
import { AuthCard } from "@/components/AuthCard";

export const dynamic = "force-dynamic";

export default async function Reset({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  return (
    <AuthCard title="Choose a new password" error={error}>
      <form action={resetAction} className="stack">
        <input type="hidden" name="token" value={token} />
        <label className="field">
          <span>New password (10+ characters)</span>
          <input className="input" name="password" type="password" required minLength={10} autoComplete="new-password" />
        </label>
        <button className="btn btn-block" type="submit">
          Save and log in
        </button>
      </form>
    </AuthCard>
  );
}
