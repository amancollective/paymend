import bcrypt from "bcryptjs";
import { and, eq, gt, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb, schema } from "./db";
import type { Business, User } from "./db/schema";
import { newId, newToken, sha256 } from "./ids";
import { env } from "./env";

export const SESSION_COOKIE = "paymend_session";
const SESSION_DAYS = 30;

let dummy: string | undefined;
function dummyHash() {
  return (dummy ??= bcrypt.hashSync("not-a-real-password", 11));
}

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 11);
}

export async function verifyPassword(pw: string, hash: string) {
  return bcrypt.compare(pw, hash);
}

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export async function hasAnyUser(): Promise<boolean> {
  const db = await getDb();
  const [u] = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
  return Boolean(u);
}

/** Teammates join the existing business; the very first sign-up also creates it. */
export async function createUserWithBusiness(input: { email: string; password: string; name: string; businessName?: string }) {
  const db = await getDb();
  const email = normalizeEmail(input.email);
  const [exists] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
  if (exists) throw new Error("An account with that email already exists. Try logging in.");
  const userId = newId("usr");
  await db.insert(schema.users).values({ id: userId, email, name: input.name.trim(), passwordHash: await hashPassword(input.password) });
  const [existing] = await db.select({ id: schema.businesses.id }).from(schema.businesses).limit(1);
  if (existing) return { userId, businessId: existing.id };
  if (!input.businessName?.trim()) throw new Error("Please enter your business name.");
  const businessId = newId("biz");
  await db.insert(schema.businesses).values({
    id: businessId,
    ownerUserId: userId,
    name: input.businessName.trim(),
    senderName: `The ${input.businessName.trim()} team`,
    replyToEmail: email,
  });
  return { userId, businessId };
}

export async function authenticate(email: string, password: string): Promise<User | null> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, normalizeEmail(email)));
  if (!u) {
    await bcrypt.compare(password, dummyHash()); // keep timing similar for unknown emails
    return null;
  }
  return (await verifyPassword(password, u.passwordHash)) ? u : null;
}

/** Creates a session row and returns the raw token for the cookie. */
export async function createSession(userId: string): Promise<{ token: string; expires: Date }> {
  const db = await getDb();
  const token = newToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  await db.insert(schema.sessions).values({ id: sha256(token), userId, expiresAt: expires });
  return { token, expires };
}

export async function userForSessionToken(token: string | undefined | null) {
  if (!token) return null;
  const db = await getDb();
  const [row] = await db
    .select({ user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(and(eq(schema.sessions.id, sha256(token)), gt(schema.sessions.expiresAt, new Date())));
  return row?.user ?? null;
}

export async function destroySession(token: string | undefined) {
  if (!token) return;
  const db = await getDb();
  await db.delete(schema.sessions).where(eq(schema.sessions.id, sha256(token)));
}

export async function setSessionCookie(token: string, expires: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return userForSessionToken(token);
}

/** Everyone who can sign in works on the one business this install serves. */
export async function businessForUser(_userId: string): Promise<Business | null> {
  const db = await getDb();
  const [b] = await db.select().from(schema.businesses).orderBy(schema.businesses.createdAt).limit(1);
  return b ?? null;
}

/** For server components/route handlers: the signed-in user and their business, or null. */
export async function currentAccount(): Promise<{ user: User; business: Business } | null> {
  const user = await currentUser();
  if (!user) return null;
  const business = await businessForUser(user.id);
  if (!business) return null;
  return { user, business };
}

// ----- password reset -----

export async function createPasswordReset(email: string): Promise<{ token: string; user: User } | null> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, normalizeEmail(email)));
  if (!u) return null;
  const token = newToken(32);
  await db.insert(schema.passwordResets).values({ id: sha256(token), userId: u.id, expiresAt: new Date(Date.now() + 3600 * 1000) });
  return { token, user: u };
}

export async function resetPassword(token: string, newPassword: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.passwordResets)
    .where(and(eq(schema.passwordResets.id, sha256(token)), isNull(schema.passwordResets.usedAt), gt(schema.passwordResets.expiresAt, new Date())));
  if (!row) return null;
  await db.update(schema.users).set({ passwordHash: await hashPassword(newPassword) }).where(eq(schema.users.id, row.userId));
  await db.update(schema.passwordResets).set({ usedAt: new Date() }).where(eq(schema.passwordResets.id, row.id));
  await db.delete(schema.sessions).where(eq(schema.sessions.userId, row.userId)); // sign out everywhere
  return row.userId;
}
