// Self-repair helpers (pure, browser-safe): fix broken saved stories, retry flaky calls, explain failures plainly.
import type { Story } from "./rp";
import { repairVisuals } from "./context-visuals";

const HUD = { location: "—", time: "—", chapter: "Chapter 1", condition: "—", nearby: [] as string[], threads: [] as string[] };
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Fixes one saved story in place of crashing: missing lists, broken messages, empty half-written reply, duplicate ids. Null if beyond repair. */
export function repairStory(raw: unknown): Story | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  if (typeof s["id"] !== "string" || !s["id"]) return null;
  const seen = new Set<string>();
  let msgs = (Array.isArray(s["messages"]) ? s["messages"] : [])
    .filter((m): m is Story["messages"][number] => !!m && typeof m === "object" && (m.role === "user" || m.role === "gm") && typeof m.text === "string")
    .map((m) => {
      let id = typeof m.id === "string" && m.id ? m.id : Math.random().toString(36).slice(2, 10);
      while (seen.has(id)) id = id + "x";
      seen.add(id);
      return { ...m, id, ...(m.visuals !== undefined ? { visuals: repairVisuals(m.visuals) } : {}) };
    });
  while (msgs.length && msgs[msgs.length - 1]!.role === "gm" && !msgs[msgs.length - 1]!.text.trim()) msgs = msgs.slice(0, -1);
  const hud = (s["hud"] && typeof s["hud"] === "object" ? s["hud"] : {}) as Record<string, unknown>;
  const story = {
    ...(s as unknown as Story),
    title: str(s["title"], "Untitled story"),
    fandom: str(s["fandom"]),
    character: str(s["character"]),
    start: str(s["start"]),
    canon: str(s["canon"]),
    checkpoint: str(s["checkpoint"]),
    facts: (Array.isArray(s["facts"]) ? s["facts"] : []).filter((f) => f && typeof f.text === "string"),
    chapters: (Array.isArray(s["chapters"]) ? s["chapters"] : []).filter((c) => c && typeof c.summary === "string"),
    hud: {
      location: str(hud["location"], HUD.location),
      time: str(hud["time"], HUD.time),
      chapter: str(hud["chapter"], HUD.chapter),
      condition: str(hud["condition"], HUD.condition),
      nearby: strs(hud["nearby"]),
      threads: strs(hud["threads"]),
    },
    messages: msgs,
    summarizedUpTo: Math.min(typeof s["summarizedUpTo"] === "number" ? s["summarizedUpTo"] : 0, msgs.length),
    updatedAt: typeof s["updatedAt"] === "number" ? s["updatedAt"] : Date.now(),
  } as Story;
  if (s["cast"] !== undefined && !Array.isArray(s["cast"])) delete story.cast;
  if (s["seeds"] !== undefined && !Array.isArray(s["seeds"])) delete story.seeds;
  return story;
}

export function repairStories(raw: unknown): Story[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  const out: Story[] = [];
  for (const r of raw) {
    const s = repairStory(r);
    if (s && !ids.has(s.id)) { ids.add(s.id); out.push(s); }
  }
  return out;
}

/** Statuses worth retrying on their own (busy, limit, timeout, dropped connection, empty reply). */
export function isRetryable(status: number) {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

/** Runs fn up to `tries` times, waiting a bit longer each time, while the failure is temporary. */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, tries: number, retry: (e: unknown) => boolean, waitMs = 700): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(i); } catch (e) {
      last = e;
      if (i === tries - 1 || !retry(e)) break;
      await new Promise((r) => setTimeout(r, waitMs * (i + 1)));
    }
  }
  throw last;
}

/** A specific, plain message for a failure that couldn't be fixed automatically. */
export function friendlyError(status: number, detail = ""): string {
  const d = detail.toLowerCase();
  if (status === 0) return "No internet connection. Your story is saved — tap Retry when you're back online.";
  if (/api key not valid|api_key_invalid|invalid api key|unauthenticated|expired/.test(d) || status === 401)
    return "Your Gemini key was rejected (invalid or expired). Add a new Gemini key.";
  if (status === 451 || /blocked|safety|prohibited/.test(d)) return "Google blocked this reply on every model. Try rewording your message.";
  if (status === 429 || /quota|rate limit|resource_exhausted/.test(d))
    return "All Gemini models have hit their free limit. It usually resets in about a minute — tap Retry.";
  if (status === 204) return "Gemini kept sending back empty replies. Tap Retry, or reword your message.";
  if (status >= 500) return "Gemini's servers are overloaded on every model right now. Wait a moment and tap Retry.";
  if (status === 400) return "Gemini refused the request as invalid (the story may be too long). Try Retry; if it repeats, rewind a few messages.";
  return `The Game Master couldn't respond (error ${status}). Tap Retry.`;
}
