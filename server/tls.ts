// HTTPS inside the container, without a reverse proxy. Two ways to get a certificate:
//   POURFOLIO_TLS_DOMAIN            a free Let's Encrypt certificate for that name, renewed automatically
//   POURFOLIO_TLS_CERT + _KEY       certificate and key files you supply
// With either, the app is served over HTTPS on PORT, and a small plain-HTTP listener on
// POURFOLIO_HTTP_PORT answers certificate checks and sends everything else to HTTPS.
import { serve } from "@hono/node-server";
import acme from "acme-client";
import type { Hono } from "hono";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { DATA_DIR } from "./db.js";

const DOMAIN = (process.env.POURFOLIO_TLS_DOMAIN ?? "").trim().toLowerCase();
const EMAIL = (process.env.POURFOLIO_TLS_EMAIL ?? "").trim();
const CERT_FILE = process.env.POURFOLIO_TLS_CERT ?? "";
const KEY_FILE = process.env.POURFOLIO_TLS_KEY ?? "";
const HTTP_PORT = Number(process.env.POURFOLIO_HTTP_PORT ?? 8000);
const RENEW_DAYS = 30;

const DIRECTORIES: Record<string, string> = {
  "": acme.directory.letsencrypt.production,
  production: acme.directory.letsencrypt.production,
  staging: acme.directory.letsencrypt.staging,
};
const directoryUrl = DIRECTORIES[process.env.POURFOLIO_ACME_DIRECTORY ?? ""] ?? process.env.POURFOLIO_ACME_DIRECTORY!;

export type TlsMode = "off" | "files" | "letsencrypt";
export const tlsMode: TlsMode = CERT_FILE || KEY_FILE ? "files" : DOMAIN ? "letsencrypt" : "off";

export interface TlsStatus {
  mode: TlsMode;
  /** The name on the certificate in use, if there is one yet. */
  name: string;
  valid_until: string | null;
  /** Why there is no certificate yet, or why the last renewal failed. */
  problem: string;
}
const status: TlsStatus = { mode: tlsMode, name: DOMAIN, valid_until: null, problem: "" };
export const tlsStatus = (): TlsStatus => ({ ...status });

interface Pair {
  cert: string;
  key: string;
}
let secure: https.Server | null = null;
const challenges = new Map<string, string>();

function describe(pair: Pair) {
  const x = new X509Certificate(pair.cert);
  return { until: new Date(x.validTo), name: /CN=([^\n,]+)/.exec(x.subject)?.[1] ?? "", x };
}

/** Start serving HTTPS with this certificate, or swap it in if already serving. */
function use(app: Hono, port: number, pair: Pair) {
  const d = describe(pair);
  status.valid_until = d.until.toISOString();
  if (tlsMode === "files") status.name = d.name;
  if (secure) {
    secure.setSecureContext(pair);
    console.log(`HTTPS certificate replaced; valid until ${d.until.toDateString()}.`);
    return;
  }
  secure = serve({ fetch: app.fetch, port, createServer: https.createServer, serverOptions: pair }) as https.Server;
  console.log(`Pourfolio is pouring on https://${status.name || "localhost"} (port ${port}); certificate valid until ${d.until.toDateString()}.`);
}

/** Plain HTTP: certificate checks, the health check, and a redirect to HTTPS for everything else. */
function startHttpHelper() {
  http
    .createServer((req, res) => {
      const url = req.url ?? "/";
      const token = /^\/\.well-known\/acme-challenge\/([A-Za-z0-9_-]+)$/.exec(url)?.[1];
      if (token && challenges.has(token)) {
        res.writeHead(200, { "Content-Type": "text/plain" }).end(challenges.get(token));
      } else if (url === "/healthz") {
        res.writeHead(secure ? 200 : 503, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: !!secure, ...status }));
      } else if (secure) {
        const host = DOMAIN || (req.headers.host ?? "").replace(/:\d+$/, "");
        res.writeHead(308, { Location: `https://${host}${url}` }).end();
      } else {
        res
          .writeHead(503, { "Content-Type": "text/plain; charset=utf-8" })
          .end(`Pourfolio is waiting for its HTTPS certificate.\n\n${status.problem || "Asking for one now; this usually takes under a minute."}\n`);
      }
    })
    .listen(HTTP_PORT, () => console.log(`Plain HTTP on port ${HTTP_PORT}: certificate checks and redirects to HTTPS.`));
}

// ---------- A certificate you supply ----------

function readFiles(): Pair {
  if (!CERT_FILE || !KEY_FILE) throw new Error("Set both POURFOLIO_TLS_CERT and POURFOLIO_TLS_KEY, or neither.");
  let pair: Pair;
  try {
    pair = { cert: fs.readFileSync(CERT_FILE, "utf8"), key: fs.readFileSync(KEY_FILE, "utf8") };
  } catch (err) {
    throw new Error(`Can't read the HTTPS certificate or key: ${(err as Error).message}`);
  }
  https.createServer(pair).close(); // throws if the key does not match the certificate
  return pair;
}

function serveFiles(app: Hono, port: number) {
  use(app, port, readFiles());
  // Pick up a replaced certificate (renewed by something else) without a restart.
  let seen = fs.statSync(CERT_FILE).mtimeMs + fs.statSync(KEY_FILE).mtimeMs;
  setInterval(() => {
    try {
      const now = fs.statSync(CERT_FILE).mtimeMs + fs.statSync(KEY_FILE).mtimeMs;
      if (now === seen) return;
      use(app, port, readFiles());
      seen = now;
      status.problem = "";
    } catch (err) {
      status.problem = (err as Error).message;
      console.error("could not load the replaced HTTPS certificate; keeping the old one:", status.problem);
    }
  }, 60_000).unref();
}

// ---------- Let's Encrypt ----------

const TLS_DIR = path.join(DATA_DIR, "tls");
const stored = { cert: path.join(TLS_DIR, `${DOMAIN}.crt`), key: path.join(TLS_DIR, `${DOMAIN}.key`), account: path.join(TLS_DIR, "account.key") };

function loadStored(): Pair | null {
  try {
    const pair = { cert: fs.readFileSync(stored.cert, "utf8"), key: fs.readFileSync(stored.key, "utf8") };
    const d = describe(pair);
    return d.until.getTime() > Date.now() && d.x.checkHost(DOMAIN) ? pair : null;
  } catch {
    return null;
  }
}

async function obtain(): Promise<Pair> {
  fs.mkdirSync(TLS_DIR, { recursive: true });
  if (!fs.existsSync(stored.account)) fs.writeFileSync(stored.account, await acme.crypto.createPrivateEcdsaKey(), { mode: 0o600 });
  const client = new acme.Client({ directoryUrl, accountKey: fs.readFileSync(stored.account) });
  const [key, csr] = await acme.crypto.createCsr({ commonName: DOMAIN, altNames: [DOMAIN] }, await acme.crypto.createPrivateEcdsaKey());
  const cert = await client.auto({
    csr,
    email: EMAIL || undefined,
    termsOfServiceAgreed: true,
    challengePriority: ["http-01"],
    // The check from inside often fails at home (routers that don't loop back), so leave it to the authority.
    skipChallengeVerification: true,
    challengeCreateFn: async (_authz, challenge, keyAuthorization) => void challenges.set(challenge.token, keyAuthorization),
    challengeRemoveFn: async (_authz, challenge) => void challenges.delete(challenge.token),
  });
  const pair = { cert, key: key.toString() };
  fs.writeFileSync(stored.key, pair.key, { mode: 0o600 });
  fs.writeFileSync(stored.cert, pair.cert);
  return pair;
}

const HINT = `Check that ${DOMAIN} points at this network and that port 80 from the internet reaches this container's port ${HTTP_PORT}.`;

function serveLetsEncrypt(app: Hono, port: number) {
  let current = loadStored();
  if (current) use(app, port, current);
  let busy = false;
  const check = async () => {
    const daysLeft = current ? (describe(current).until.getTime() - Date.now()) / 86400_000 : 0;
    if (busy || daysLeft > RENEW_DAYS) return;
    busy = true;
    try {
      console.log(current ? `Renewing the HTTPS certificate for ${DOMAIN}.` : `Asking Let's Encrypt for a certificate for ${DOMAIN}.`);
      current = await obtain();
      use(app, port, current);
      status.problem = "";
    } catch (err) {
      status.problem = `Could not get a certificate for ${DOMAIN}: ${(err as Error).message} ${HINT} Trying again in an hour.`;
      console.error(status.problem);
    } finally {
      busy = false;
    }
  };
  void check();
  // Hourly: a no-op until the certificate is within 30 days of expiring, and the retry after a failure.
  setInterval(check, 3600_000).unref();
}

/** Start listening: plain HTTP when TLS is off, otherwise HTTPS plus the plain-HTTP helper. */
export function listen(app: Hono, port: number, onReady: () => void) {
  if (tlsMode === "off") {
    serve({ fetch: app.fetch, port }, () => {
      console.log(`Pourfolio is pouring on http://localhost:${port}`);
      onReady();
    });
    return;
  }
  if (tlsMode === "files") serveFiles(app, port);
  else {
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(DOMAIN)) {
      throw new Error(`POURFOLIO_TLS_DOMAIN must be a full domain name such as wine.example.com, not "${DOMAIN}".`);
    }
    serveLetsEncrypt(app, port);
  }
  startHttpHelper();
  onReady();
}
