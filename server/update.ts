import type { UpdateCheck } from "../shared/types.js";

const KEEP_MS = 10 * 60_000;
let last: { at: number; result: UpdateCheck } | null = null;

/**
 * Compare the running build with the newest commit on the main branch of the repository
 * the image was built from. Every such commit is published as an image a few minutes later.
 */
export async function checkForUpdate(
  fresh = false,
  running = process.env.POURFOLIO_VERSION || "dev",
  repo = process.env.POURFOLIO_REPO || "",
  get: typeof fetch = fetch,
): Promise<UpdateCheck> {
  if (!fresh && last && Date.now() - last.at < KEEP_MS) return last.result;
  const done = (r: Omit<UpdateCheck, "checked_at">): UpdateCheck => {
    last = { at: Date.now(), result: { ...r, checked_at: new Date().toISOString() } };
    return last.result;
  };
  if (!/^[0-9a-f]{40,64}$/.test(running) || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    return done({ status: "unknown", reason: "This build was not made by the release process, so there is nothing to compare it with.", latest: null });
  }
  try {
    const res = await get(`https://api.github.com/repos/${repo}/commits/main`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "pourfolio" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return done({ status: "unknown", reason: `GitHub answered ${res.status} when asked for the newest version.`, latest: null });
    const c = (await res.json()) as { sha: string; commit: { message: string; committer: { date: string } } };
    const latest = { version: c.sha, released_at: c.commit.committer.date, title: c.commit.message.split("\n")[0]!.slice(0, 200) };
    return done({ status: c.sha === running ? "latest" : "behind", reason: "", latest });
  } catch {
    return done({ status: "unknown", reason: "GitHub could not be reached to check for a newer version.", latest: null });
  }
}
