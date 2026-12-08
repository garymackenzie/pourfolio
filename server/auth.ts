// Optional sign-in. With POURFOLIO_PASSWORD set, the API and photos need either a
// session cookie (from the sign-in screen) or HTTP basic auth (for scripts).
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./db.js";

const PASSWORD = process.env.POURFOLIO_PASSWORD ?? "";
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.POURFOLIO_TRUST_PROXY ?? "");
const COOKIE = "pourfolio_session";
const SESSION_DAYS = 180;
const MAX_FAILURES = 8;
const LOCK_MS = 15 * 60_000;

export const signInRequired = PASSWORD !== "";

// Sessions are signed with a key kept beside the data and tied to the password,
// so they survive restarts and updates but end when the password changes.
function signingKey(): Buffer {
  const file = path.join(DATA_DIR, "session.key");
  if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
  return createHmac("sha256", fs.readFileSync(file, "utf8").trim()).update(PASSWORD).digest();
}
const key = signInRequired ? signingKey() : Buffer.alloc(0);
const sign = (expires: number) => createHmac("sha256", key).update(String(expires)).digest("hex");
const same = (a: string, b: string) => {
  // Compare digests so neither length nor content leaks through timing.
  const [x, y] = [a, b].map((s) => createHmac("sha256", "compare").update(s).digest());
  return timingSafeEqual(x, y);
};

function validSession(token: string | undefined): boolean {
  const [expires, mac] = (token ?? "").split(".");
  return !!mac && Number(expires) > Date.now() && same(mac, sign(Number(expires)));
}

const isHttps = (c: Context) => (c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "")).split(",")[0].trim() === "https";

/** The address a request came from. Behind a reverse proxy, the address the proxy saw. */
function clientAddress(c: Context): string {
  if (TRUST_PROXY) {
    const forwarded = (c.req.header("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (forwarded.length) return forwarded[forwarded.length - 1];
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}

// Wrong passwords are counted per address; too many locks that address out for a while.
const failures = new Map<string, { count: number; until: number }>();
function lockedOut(addr: string): boolean {
  const f = failures.get(addr);
  if (f && f.until <= Date.now()) failures.delete(addr);
  return !!f && f.until > Date.now() && f.count >= MAX_FAILURES;
}
function recordFailure(addr: string) {
  const f = failures.get(addr);
  failures.set(addr, { count: (f && f.until > Date.now() ? f.count : 0) + 1, until: Date.now() + LOCK_MS });
  if (failures.size > 10_000) for (const [k, v] of failures) if (v.until <= Date.now()) failures.delete(k);
}
const TOO_MANY = "Too many wrong passwords. Wait 15 minutes and try again.";

function basicPassword(c: Context): string | null {
  const m = /^Basic\s+(.+)$/i.exec(c.req.header("authorization") ?? "");
  if (!m) return null;
  const decoded = Buffer.from(m[1], "base64").toString("utf8");
  return decoded.slice(decoded.indexOf(":") + 1);
}

export const isSignedIn = (c: Context) => !signInRequired || validSession(getCookie(c, COOKIE));

/** Guards everything it is mounted on. */
export const requireSignIn: MiddlewareHandler = async (c, next) => {
  if (isSignedIn(c)) return next();
  const basic = basicPassword(c);
  if (basic !== null) {
    const addr = clientAddress(c);
    if (lockedOut(addr)) return c.json({ error: TOO_MANY }, 429);
    if (same(basic, PASSWORD)) return next();
    recordFailure(addr);
  }
  return c.json({ error: "Sign in to open the cellar.", signIn: true }, 401);
};

/** Check a password from the sign-in screen and start a session on this device. */
export function signIn(c: Context, password: unknown): Response {
  if (!signInRequired) return c.json({ ok: true });
  const addr = clientAddress(c);
  if (lockedOut(addr)) return c.json({ error: TOO_MANY }, 429);
  if (typeof password !== "string" || !same(password, PASSWORD)) {
    recordFailure(addr);
    return c.json({ error: "That's not the password." }, 401);
  }
  const expires = Date.now() + SESSION_DAYS * 86400_000;
  setCookie(c, COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isHttps(c),
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
  return c.json({ ok: true });
}

export function signOut(c: Context): Response {
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
}

/** Headers that make browsers stricter; HTTPS-only ones are added when the request came over HTTPS. */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "same-origin");
  if (isHttps(c)) c.header("Strict-Transport-Security", "max-age=15552000");
};
