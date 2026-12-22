"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  authenticate,
  createPasswordReset,
  createSession,
  createUserWithBusiness,
  destroySession,
  hasAnyUser,
  resetPassword,
  SESSION_COOKIE,
  setSessionCookie,
} from "@/lib/auth";
import { env } from "@/lib/env";
import { sendPasswordReset } from "@/lib/system-email";

const signupSchema = z.object({
  name: z.string().trim().min(1, "Please enter your name.").max(100),
  businessName: z.string().trim().max(100).optional(),
  email: z.string().trim().email("Please enter a valid email."),
  password: z.string().min(10, "Use at least 10 characters for your password.").max(200),
  invite: z.string().optional(),
});

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

export async function signupAction(form: FormData) {
  const parsed = signupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) fail("/signup", parsed.error.issues[0].message);
  const { invite, ...data } = parsed.data;
  if ((await hasAnyUser()) && (!env.inviteCode || invite !== env.inviteCode)) {
    fail("/signup", "This Paymend already has an account. Ask its owner for the invite link.");
  }
  let userId: string;
  try {
    ({ userId } = await createUserWithBusiness(data));
  } catch (e) {
    fail("/signup", (e as Error).message);
  }
  const s = await createSession(userId);
  await setSessionCookie(s.token, s.expires);
  redirect("/app/onboarding");
}

export async function loginAction(form: FormData) {
  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");
  const user = await authenticate(email, password);
  if (!user) fail("/login", "That email and password don't match.");
  const s = await createSession(user.id);
  await setSessionCookie(s.token, s.expires);
  redirect("/app");
}

export async function logoutAction() {
  const jar = await cookies();
  await destroySession(jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

export async function forgotAction(form: FormData) {
  const email = String(form.get("email") ?? "");
  const reset = await createPasswordReset(email);
  if (reset) await sendPasswordReset(reset.user.email, reset.token);
  redirect("/forgot?sent=1"); // same answer whether or not the account exists
}

export async function resetAction(form: FormData) {
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  if (password.length < 10) fail(`/reset/${encodeURIComponent(token)}`, "Use at least 10 characters for your password.");
  const userId = await resetPassword(token, password);
  if (!userId) fail("/forgot", "That reset link has expired. Ask for a new one.");
  const s = await createSession(userId);
  await setSessionCookie(s.token, s.expires);
  redirect("/app");
}
