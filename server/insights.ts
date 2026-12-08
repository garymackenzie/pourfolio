import { aiEnabled, explain, weeklyInsights } from "./ai.js";
import { bottles, insights, settings, users, wishlist } from "./db.js";
import type { InsightsStatus } from "../shared/types.js";

const WEEK = 7 * 24 * 3600_000;
const DAY = 24 * 3600_000;

let working = false;
let error = "";
let lastAttempt = 0;

const rated = () => bottles.list().filter((b) => b.ratings.length).length;

export const insightsStatus = (): InsightsStatus => ({ latest: insights.latest(), working, error, rated: rated() });

/** Write a new set of ideas in the background. Returns false if one is already being written. */
export function refreshInsights(): boolean {
  if (working) return false;
  working = true;
  error = "";
  lastAttempt = Date.now();
  void (async () => {
    try {
      const skip = { suggested: insights.recentlySuggested(), wished: wishlist.list().map((w) => [w.producer, w.name].filter(Boolean).join(" ")) };
      insights.save(await weeklyInsights(bottles.list(), users.list(), settings.get(), skip));
    } catch (err) {
      error = explain(err);
      console.error("Could not write this week's ideas:", error);
    } finally {
      working = false;
    }
  })();
  return true;
}

/** Whether the weekly set is due: switched on, something rated, a week since the last one, and no attempt in the last day. */
export function insightsDue(now = Date.now()): boolean {
  if (!settings.get().weekly_insights || !aiEnabled() || working) return false;
  if (now - lastAttempt < DAY) return false;
  const latest = insights.latest();
  if (latest && now - Date.parse(latest.created_at.replace(" ", "T") + "Z") < WEEK) return false;
  return rated() > 0;
}

/** Look once an hour for a weekly set that has come due. */
export function startInsightsSchedule() {
  const tick = () => {
    try {
      if (insightsDue()) refreshInsights();
    } catch (err) {
      console.error("Weekly ideas check failed:", err);
    }
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 3600_000).unref();
}
