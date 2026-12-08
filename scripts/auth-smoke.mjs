// End-to-end check of sign-in against a running Pourfolio server started with POURFOLIO_PASSWORD.
// Usage: POURFOLIO_PASSWORD=secret node scripts/auth-smoke.mjs http://localhost:8081
import assert from "node:assert/strict";

const base = process.argv[2] ?? "http://localhost:8081";
const password = process.env.POURFOLIO_PASSWORD;
assert.ok(password, "set POURFOLIO_PASSWORD to the server's password");
const get = (path, headers = {}) => fetch(base + path, { headers });
const login = (pw, headers = {}) =>
  fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ password: pw }) });
const basic = (pw) => ({ Authorization: "Basic " + Buffer.from(`pourfolio:${pw}`).toString("base64") });

// Open without signing in: the health check, the app's own files, and the session question.
assert.equal((await get("/healthz")).status, 200);
assert.match(await (await get("/")).text(), /<title>Pourfolio<\/title>/);
assert.deepEqual(await (await get("/api/session")).json(), { required: true, signedIn: false });

// Closed without signing in: the cellar and its photos, with no browser password popup.
for (const path of ["/api/state", "/api/bottles", "/api/backup", "/api/export", "/photos/anything.jpg"]) {
  const res = await get(path);
  assert.equal(res.status, 401, `${path} needs a sign-in`);
  assert.equal(res.headers.get("www-authenticate"), null);
}
assert.equal((await fetch(base + "/api/restore", { method: "POST", body: "x" })).status, 401);

// Signing in gives this device a session cookie that opens the cellar.
const ok = await login(password, { "X-Forwarded-Proto": "https" });
assert.equal(ok.status, 200);
const set = ok.headers.getSetCookie()[0];
assert.match(set, /HttpOnly/i);
assert.match(set, /SameSite=Lax/i);
assert.match(set, /Secure/i, "the cookie is HTTPS-only when the request came over HTTPS");
const cookie = set.split(";")[0];
assert.equal((await get("/api/bottles", { Cookie: cookie })).status, 200);
assert.equal((await (await get("/api/session", { Cookie: cookie })).json()).signedIn, true);
assert.equal((await get("/api/bottles", { Cookie: cookie.slice(0, -2) + "00" })).status, 401, "a tampered cookie is refused");

// Scripts can use basic auth instead.
assert.equal((await get("/api/bottles", basic(password))).status, 200);

// Browser hardening headers, and HSTS only over HTTPS.
const plain = await get("/");
assert.equal(plain.headers.get("x-content-type-options"), "nosniff");
assert.equal(plain.headers.get("strict-transport-security"), null);
assert.ok((await get("/", { "X-Forwarded-Proto": "https" })).headers.get("strict-transport-security"));

// Guessing is cut off: after enough wrong passwords even the right one is refused for a while.
let last;
for (let i = 0; i < 8; i++) last = await login("wrong-" + i);
assert.equal(last.status, 401);
assert.equal((await login("wrong-again")).status, 429);
assert.equal((await login(password)).status, 429, "locked out even with the right password");
assert.equal((await get("/api/bottles", basic(password))).status, 429);
// A device that was already signed in carries on.
assert.equal((await get("/api/bottles", { Cookie: cookie })).status, 200);
console.log("sign-in: ok");
