"use client";

import { loadStripe, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { useEffect, useRef, useState } from "react";

type Phase = "loading" | "ready" | "working" | "done" | "error";

export function CardUpdateForm({ token, publishableKey, payLabel }: { token: string; publishableKey: string; payLabel: string }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const stripeRef = useRef<Stripe | null>(null);
  const elementsRef = useRef<StripeElements | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/update/${encodeURIComponent(token)}/setup-intent`, { method: "POST" });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error === "paid" ? "This payment has already been made." : "This link can't be used anymore.");
        const stripe = await loadStripe(body.publishableKey ?? publishableKey);
        if (!stripe || cancelled || !mountRef.current) return;
        const elements = stripe.elements({ clientSecret: body.clientSecret, appearance: { theme: "stripe" } });
        elements.create("payment", { layout: "tabs" }).mount(mountRef.current);
        stripeRef.current = stripe;
        elementsRef.current = elements;
        setPhase("ready");
      } catch (e) {
        setMessage((e as Error).message);
        setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, publishableKey]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const stripe = stripeRef.current;
    const elements = elementsRef.current;
    if (!stripe || !elements) return;
    setPhase("working");
    setMessage(null);
    const { error, setupIntent } = await stripe.confirmSetup({ elements, redirect: "if_required" });
    if (error || !setupIntent) {
      setMessage(error?.message ?? "Your card couldn't be saved. Please try again.");
      setPhase("ready");
      return;
    }
    const res = await fetch(`/api/update/${encodeURIComponent(token)}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setupIntentId: setupIntent.id }),
    });
    const body = await res.json();
    if (!res.ok) {
      setMessage(body.error ?? "Something went wrong. Please try again.");
      setPhase("ready");
      return;
    }
    if (body.status === "requires_action") {
      const r = await stripe.handleNextAction({ clientSecret: body.clientSecret });
      if (r.error) {
        setMessage(r.error.message ?? "Your bank didn't confirm the payment. Please try again or use another card.");
        setPhase("ready");
        return;
      }
      setMessage("Payment confirmed. You're all set, thank you!");
      setPhase("done");
      return;
    }
    if (body.status === "payment_failed") {
      setMessage(body.message);
      setPhase("ready");
      return;
    }
    setMessage(body.message);
    setPhase("done");
  }

  if (phase === "done") return <p className="ok">{message}</p>;

  return (
    <form onSubmit={submit}>
      <div ref={mountRef} />
      {phase === "loading" && <p className="fine">Loading secure card form…</p>}
      {message && <p className="bad">{message}</p>}
      {phase !== "error" && (
        <button className="btn-pay" type="submit" disabled={phase !== "ready"}>
          {phase === "working" ? "Saving…" : payLabel}
        </button>
      )}
    </form>
  );
}
