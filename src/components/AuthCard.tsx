import Link from "next/link";

export function AuthCard({ title, children, error, notice }: { title: string; children: React.ReactNode; error?: string; notice?: string }) {
  return (
    <main className="auth-wrap">
      <div className="auth-card">
        <Link href="/">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="logo" src="/paymend-logo.svg" alt="Paymend" />
        </Link>
        <h2>{title}</h2>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {notice && <p className="notice">{notice}</p>}
        {children}
      </div>
    </main>
  );
}
