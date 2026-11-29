// Browser-safe: decides which pictures still need a real-picture lookup and applies the results.
// Order of preference: official wiki art / canon place → real photo → AI picture (last resort).
import type { Story } from "./rp";
import { findCast, portraitUrl, sceneUrl } from "./visuals";
import { visualSettings } from "./context-visuals";

export type PicReq = { key: string; kind: "character" | "place" | "cover" | "reference"; name: string; photo?: string; variant?: string };
export type PicRes = { key: string; url: string | null; source: "wiki" | "photo" | null };

export function pendingPictures(s: Story): PicReq[] {
  const out: PicReq[] = [];
  if (!s.coverSource) out.push({ key: "cover", kind: "cover", name: s.title });
  for (const c of s.cast ?? []) {
    if (c.custom || c.source || c.canon === false) continue;
    out.push({ key: `cast:${c.id}`, kind: "character", name: c.name });
  }
  for (const m of s.messages) {
    for (const v of m.visuals ?? []) {
      if (v.status !== "pending" || v.image) continue;
      const member = v.kind === "character" ? findCast(s.cast, v.name) : undefined;
      if (member) continue; // cast lookup owns the portrait, never run a second identity search
      out.push({ key: `visual:${m.id}:${v.key}`, kind: v.kind, name: v.name, ...(v.variant ? { variant: v.variant } : {}) });
    }
    const sc = m.scene;
    if (!sc || sc.source) continue;
    out.push({ key: `scene:${m.id}`, kind: "place", name: sc.place ?? "", photo: sc.photo || sc.caption.split(/[,.;]/)[0]?.slice(0, 60) || "" });
  }
  return out;
}

/** Originals and anything with no real picture fall back to an AI picture. */
export function needsAiOnly(s: Story) {
  return (s.cast ?? []).some((c) => !c.custom && !c.source && c.canon === false);
}

export function applyPictures(s: Story, results: PicRes[]): Story {
  const byKey = new Map(results.map((r) => [r.key, r]));
  const next: Story = { ...s };
  const cov = byKey.get("cover");
  if (cov) {
    next.cover = cov.url ?? s.cover ?? sceneUrl(s, `${s.title}, ${s.fandom}`);
    next.coverSource = cov.url ? (cov.source ?? "wiki") : "ai";
  }
  next.cast = (s.cast ?? []).map((c) => {
    if (c.custom || c.source) return c;
    const r = byKey.get(`cast:${c.id}`);
    if (c.canon === false) return { ...c, portrait: portraitUrl(s, c.name, c.look), source: "ai" as const };
    if (!r) return c;
    return r.url
      ? { ...c, portrait: r.url, source: r.source ?? ("wiki" as const) }
      : { ...c, portrait: portraitUrl(s, c.name, c.look), source: "ai" as const };
  });
  next.messages = s.messages.map((m) => {
    const visuals = (m.visuals ?? []).map((v) => {
      const member = v.kind === "character" ? findCast(next.cast, v.name) : undefined;
      if (member?.portrait) return { ...v, image: member.portrait, status: "ready" as const, ...(member.source ? { source: member.source } : {}) };
      const hit = byKey.get(`visual:${m.id}:${v.key}`);
      if (!hit) return v;
      if (hit.url) return { ...v, image: hit.url, caption: v.kind === "place" ? `Location reference · ${v.name}` : v.caption, source: hit.source ?? "wiki" as const, status: "ready" as const };
      // Generate only when explicitly enabled; never invent an established character's design.
      const settings = visualSettings(s);
      if (settings.generation && v.kind !== "character") {
        const looks = (s.cast ?? []).map((c) => `${c.name}: ${c.look}`).join("; ");
        return { ...v, image: sceneUrl(s, `${v.caption}. ${v.name} ${v.variant ?? ""}. Established appearances if present: ${looks}`), source: "ai" as const, status: "ready" as const };
      }
      return { ...v, status: "unavailable" as const };
    });
    const withVisuals = m.visuals ? { ...m, visuals } : m;
    const r = byKey.get(`scene:${m.id}`);
    if (!r || !m.scene) return withVisuals;
    return {
      ...withVisuals,
      scene: r.url
        ? { ...m.scene, image: r.url, source: r.source ?? ("photo" as const) }
        : { ...m.scene, image: sceneUrl(s, m.scene.caption), source: "ai" as const },
    };
  });
  return next;
}
