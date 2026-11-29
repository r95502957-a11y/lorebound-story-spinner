// Browser-safe visual policy. References belong to replies, not the ordinary fact ledger.
import type { Msg, Story } from "./rp";
import { findCast, normName, parseBlocks, speakersIn } from "./visuals";

export const VISUAL_MODES = ["off", "minimal", "balanced", "immersive"] as const;
export type VisualIntensity = (typeof VISUAL_MODES)[number];
export type VisualSettings = { intensity: VisualIntensity; generation: boolean };
export type VisualCandidate = {
  kind: "character" | "place" | "reference";
  name: string;
  caption: string;
  anchor: string; // exact excerpt of the paragraph being illustrated
  important: boolean;
  variant?: string; // specific transformation, outfit, era or environmental state
};
export type ReplyVisual = VisualCandidate & {
  key: string;
  image: string;
  source?: "wiki" | "photo" | "ai" | "upload";
  status?: "pending" | "ready" | "unavailable";
};

export function visualSettings(s: Pick<Story, "visualSettings">): VisualSettings {
  const mode = s.visualSettings?.intensity;
  return { intensity: VISUAL_MODES.find((v) => v === mode) ?? "balanced", generation: s.visualSettings?.generation === true };
}

export const visualLimit = (mode: VisualIntensity) => ({ off: 0, minimal: 1, balanced: 2, immersive: 4 })[mode];
export const visualKey = (v: VisualCandidate) => `${v.kind}:${normName(v.name)}:${normName(v.variant ?? "")}`;

export function visibleVisuals(s: Story, visuals: ReplyVisual[]): ReplyVisual[] {
  const mode = visualSettings(s).intensity;
  return visuals.filter((v) => mode !== "minimal" || v.important).slice(0, visualLimit(mode));
}

export function repairVisuals(raw: unknown): ReplyVisual[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value): ReplyVisual[] => {
    const candidate = readCandidates([value])[0];
    if (!candidate || !value || typeof value !== "object") return [];
    const v = value as Record<string, unknown>;
    const image = typeof v["image"] === "string" && /^(https:\/\/|data:image\/)/.test(v["image"]) ? v["image"] : "";
    const source = ["wiki", "photo", "ai", "upload"].find((src) => src === v["source"]) as ReplyVisual["source"];
    return [{ ...candidate, key: visualKey(candidate), image, status: image ? "ready" : v["status"] === "unavailable" ? "unavailable" : "pending", ...(source ? { source } : {}) }];
  }).slice(0, 4);
}

export function readCandidates(raw: unknown): VisualCandidate[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 8).flatMap((value): VisualCandidate[] => {
    if (!value || typeof value !== "object") return [];
    const v = value as Record<string, unknown>;
    if (!["character", "place", "reference"].includes(String(v["kind"])) || typeof v["name"] !== "string" || typeof v["anchor"] !== "string" || typeof v["caption"] !== "string") return [];
    if (!v["name"].trim() || !v["anchor"].trim()) return [];
    return [{ kind: v["kind"] as VisualCandidate["kind"], name: v["name"].trim().slice(0, 150), caption: v["caption"].trim().slice(0, 300), anchor: v["anchor"].trim().slice(0, 200), important: v["important"] === true, ...(typeof v["variant"] === "string" ? { variant: v["variant"].trim().slice(0, 100) } : {}) }];
  });
}

export function selectVisuals(story: Story, msg: Msg, candidates: VisualCandidate[]): ReplyVisual[] {
  const settings = visualSettings(story);
  const limit = visualLimit(settings.intensity);
  if (!limit) return [];
  const index = story.messages.findIndex((m) => m.id === msg.id);
  const earlier = story.messages.slice(0, index < 0 ? story.messages.length : index);
  const recent = new Set(earlier.filter((m) => m.role === "gm").slice(-2).flatMap((m) => (m.visuals ?? []).map((v) => v.key)));
  const reused = new Map(earlier.flatMap((m) => (m.visuals ?? []).filter((v) => v.image && v.status !== "unavailable").map((v) => [v.key, v] as const)));
  const selected: ReplyVisual[] = [];
  const seen = new Set<string>();
  for (const v of [...candidates].sort((a, b) => Number(b.important) - Number(a.important))) {
    const key = visualKey(v);
    if (!msg.text.includes(v.anchor) || seen.has(key) || recent.has(key) || (settings.intensity === "minimal" && !v.important)) continue;
    seen.add(key);
    const member = v.kind === "character" ? findCast(story.cast, v.name) : undefined;
    if (settings.intensity !== "minimal" && member && speakersIn(msg.text).some((speaker) => findCast(story.cast, speaker)?.id === member.id)) continue;
    // A character reference must reuse its identity; never fetch another design for an established player.
    if (member && v.variant && !member.custom) continue;
    const prior = reused.get(key);
    const image = member?.portrait || prior?.image || "";
    const source = member?.source ?? prior?.source;
    if (image && selected.some((item) => item.image === image)) continue;
    selected.push({ ...v, key, image, status: image ? "ready" : "pending", ...(source ? { source } : {}) });
    if (selected.length >= limit) break;
  }
  return selected;
}

/** Anchors only to the correct paragraph, including speaker and cutaway content. */
export function visualBlockIndex(text: string, anchor: string): number {
  return parseBlocks(text).findIndex((b) => b.kind === "meanwhile" ? b.blocks.some((x) => "text" in x && x.text.includes(anchor)) : b.text.includes(anchor) || (b.kind === "speech" && anchor.includes(b.speaker) && anchor.includes(b.text.slice(0, 30))));
}