// Export / import of whole stories. Browser-safe and pure where possible.
import { emptyHud, uid, type Msg, type Story } from "./rp";

export const FILE_KIND = "absolute-rp-story";

/** The whole story (messages, memory, lore, cast, timeline, setup) as one file. */
export function exportJson(s: Story): string {
  return JSON.stringify({ kind: FILE_KIND, version: 1, exportedAt: Date.now(), story: s }, null, 1);
}

/** Reads an exported file back; returns null if it's not one of ours. Gets a fresh id so nothing is overwritten. */
export function parseExport(text: string): Story | null {
  try {
    const d = JSON.parse(text);
    const s = d?.kind === FILE_KIND ? d.story : d?.messages && d?.fandom !== undefined ? d : null;
    if (!s || !Array.isArray(s.messages)) return null;
    return { ...emptyStory(), ...s, id: uid(), updatedAt: Date.now() } as Story;
  } catch {
    return null;
  }
}

export function emptyStory(): Story {
  return {
    id: uid(), title: "Imported story", fandom: "", character: "", start: "", canon: "",
    facts: [], chapters: [], checkpoint: "", hud: emptyHud, messages: [], summarizedUpTo: 0, updatedAt: Date.now(),
  };
}

type Analysis = {
  title?: string; fandom?: string; character?: string; canon?: string; checkpoint?: string; arc?: string;
  facts?: string[]; chapters?: { title?: string; summary?: string }[]; upcoming?: string[]; intel?: string[];
  hud?: Partial<Story["hud"]>; messages?: { role?: string; text?: string }[];
};

/** Turns the AI's reading of any pasted/loaded RP text into a playable story that continues where it ended. */
export function storyFromAnalysis(a: Analysis): Story {
  const base = emptyStory();
  const messages: Msg[] = (a.messages ?? [])
    .filter((m) => m.text?.trim())
    .map((m) => ({ id: uid(), role: m.role === "user" ? "user" : "gm", text: m.text!.trim() }));
  const chapters = (a.chapters ?? []).filter((c) => c.title || c.summary)
    .map((c) => ({ title: c.title || "Chapter", summary: c.summary || "", endsAt: 0 }));
  return {
    ...base,
    title: a.title || base.title,
    fandom: a.fandom || "Original world",
    character: a.character || "",
    canon: a.canon || "",
    checkpoint: a.checkpoint || "",
    facts: (a.facts ?? []).filter(Boolean).map((t) => ({ id: uid(), text: t, level: "confirmed" as const })),
    chapters,
    hud: { ...emptyHud, ...a.hud, chapter: `Chapter ${chapters.length + 1}`, nearby: a.hud?.nearby ?? [], threads: a.hud?.threads ?? [] },
    world: { offscreen: [], upcoming: a.upcoming ?? [], arc: a.arc || undefined, intel: a.intel ?? [] },
    messages,
    summarizedUpTo: 0,
  };
}

const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const md = (t: string) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>").replace(/\n/g, "<br>");

/** A printable page of the whole story; the browser's print dialog saves it as PDF. */
export function storyHtml(s: Story): string {
  const list = (h: string, xs: string[]) => (xs.length ? `<h2>${h}</h2><ul>${xs.map((x) => `<li>${md(x)}</li>`).join("")}</ul>` : "");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(s.title)}</title><style>
@page{size:A4;margin:14mm}body{font-family:Georgia,serif;line-height:1.5;color:#111;max-width:760px;margin:auto}
h1{margin:0}h2{border-bottom:1px solid #999;margin-top:24px}.m{margin:10px 0;break-inside:avoid}.u{background:#eef;padding:6px 10px;border-radius:6px}.meta{color:#555}
</style></head><body>
<h1>${esc(s.title)}</h1><p class="meta">${esc(s.fandom)} · ${esc(s.character)}</p>
${s.canon ? `<h2>Canon notes</h2><p>${md(s.canon)}</p>` : ""}
${s.world?.arc ? `<p><b>Arc:</b> ${esc(s.world.arc)}</p>` : ""}
${list("Chapters", s.chapters.map((c) => `**${c.title}** — ${c.summary}`))}
${s.checkpoint ? `<h2>Where it stands</h2><p>${md(s.checkpoint)}</p>` : ""}
${list("Memory", s.facts.map((f) => f.text))}
${list("Cast", (s.cast ?? []).map((c) => `**${c.name}** — ${c.look}`))}
${list("Upcoming events", s.world?.upcoming ?? [])}
${list("Off-screen", s.world?.offscreen ?? [])}
<h2>Story</h2>${s.messages.map((m) => `<div class="m ${m.role === "user" ? "u" : ""}">${m.role === "user" ? "<b>You:</b> " : ""}${md(m.text)}</div>`).join("")}
</body></html>`;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** On phones, opens the native share sheet so the story can be saved to Files; elsewhere downloads normally. */
export async function deliverFile(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: blob.type });
  const touch = matchMedia("(pointer: coarse)").matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if ((e as DOMException).name === "AbortError") return;
    }
  }
  downloadBlob(blob, filename);
}

export function printPdf(s: Story) {
  const w = window.open("", "_blank");
  if (!w) return alert("Please allow pop-ups to save the PDF.");
  w.document.write(storyHtml(s));
  w.document.close();
  setTimeout(() => w.print(), 400);
}

export const safeName = (t: string) => t.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "story";
