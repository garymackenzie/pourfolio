// The Anthropic API key. It can be entered in Settings, in which case it is kept in its
// own file beside the data (never in the database, so it is not in backups or exports),
// or supplied as ANTHROPIC_API_KEY in the environment. A key saved in Settings wins.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./db.js";

const FILE = path.join(DATA_DIR, "anthropic.key");
const fromEnv = () => (process.env.ANTHROPIC_API_KEY ?? "").trim();

function saved(): string {
  try {
    return fs.readFileSync(FILE, "utf8").trim();
  } catch {
    return "";
  }
}

export interface ApiKeyInfo {
  source: "settings" | "environment" | "none";
  /** The last few characters, enough to tell keys apart. The key itself is never sent to the app. */
  hint: string;
}

export const apiKey = {
  get: (): string => saved() || fromEnv(),
  info(): ApiKeyInfo {
    const s = saved();
    const key = s || fromEnv();
    return { source: s ? "settings" : key ? "environment" : "none", hint: key ? `…${key.slice(-4)}` : "" };
  },
  set(key: string) {
    fs.writeFileSync(FILE, key.trim(), { mode: 0o600 });
    fs.chmodSync(FILE, 0o600);
  },
  clear: () => fs.rmSync(FILE, { force: true }),
};
