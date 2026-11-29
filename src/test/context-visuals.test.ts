import { describe, expect, it } from "vitest";
import { emptyStory, exportJson, parseExport } from "@/lib/transfer";
import { readCandidates, repairVisuals, selectVisuals, visibleVisuals, visualBlockIndex, visualSettings, type VisualCandidate } from "@/lib/context-visuals";
import { applyPictures } from "@/lib/real-pictures";
import { rewindTo } from "@/lib/timeline";

const candidate: VisualCandidate = { kind: "reference", name: "APE council", caption: "APE council chamber", anchor: "The council meets.", important: true };
const msg = { id: "reply", role: "gm" as const, text: "The council meets.\n\nA door opens." };
const story = () => ({ ...emptyStory(), messages: [msg] });

describe("context-aware visual policy", () => {
  it("defaults to Balanced", () => expect(visualSettings(story()).intensity).toBe("balanced"));
  it("Off selects no images", () => expect(selectVisuals({ ...story(), visualSettings: { intensity: "off", generation: false } }, msg, [candidate])).toEqual([]));
  it("Minimal selects only important moments", () => expect(selectVisuals({ ...story(), visualSettings: { intensity: "minimal", generation: false } }, msg, [{ ...candidate, important: false }])).toEqual([]));
  it("Balanced caps visuals at two and Immersive at four", () => {
    const options = Array.from({ length: 6 }, (_, i) => ({ ...candidate, name: `Object ${i}` }));
    expect(selectVisuals(story(), msg, options)).toHaveLength(2);
    expect(selectVisuals({ ...story(), visualSettings: { intensity: "immersive", generation: false } }, msg, options)).toHaveLength(4);
  });
  it("rejects invented paragraphs and duplicate subjects", () => {
    expect(selectVisuals(story(), msg, [{ ...candidate, anchor: "An unseen secret" }])).toEqual([]);
    expect(selectVisuals(story(), msg, [candidate, candidate])).toHaveLength(1);
  });
  it("reuses the player's supplied appearance", () => {
    const s = { ...story(), cast: [{ id: "p", name: "Ren", look: "white hair", portrait: "data:image/png;base64,original", isPlayer: true, custom: true }] };
    const visual = selectVisuals(s, msg, [{ ...candidate, kind: "character", name: "Ren" }])[0];
    expect(visual?.image).toBe("data:image/png;base64,original");
  });
  it("suppresses repetition and reuses older references", () => {
    const visual = selectVisuals(story(), msg, [candidate])[0];
    if (!visual) throw new Error("Expected a visual");
    const old = { ...msg, id: "old", visuals: [{ ...visual, image: "https://example.org/council.png", status: "ready" as const }] };
    expect(selectVisuals({ ...story(), messages: [old, msg] }, msg, [candidate])).toEqual([]);
    const s = { ...story(), messages: [old, { ...msg, id: "gap1" }, { ...msg, id: "gap2" }, msg] };
    expect(selectVisuals(s, msg, [candidate])[0]?.image).toBe("https://example.org/council.png");
  });
  it("anchors to the relevant paragraph instead of the reply end", () => expect(visualBlockIndex(msg.text, "A door opens.")).toBe(1));
  it("gracefully marks a missing image without changing story text or facts", () => {
    const s = { ...story(), messages: [{ ...msg, visuals: selectVisuals(story(), msg, [candidate]) }] };
    const result = applyPictures(s, [{ key: "visual:reply:reference:ape council:", url: null, source: null }]);
    expect(result.messages[0]?.visuals?.[0]?.status).toBe("unavailable");
    expect(result.messages[0]?.text).toBe(msg.text);
    expect(result.facts).toEqual(s.facts);
  });
  it("exports references and removes discarded references on rewind", () => {
    const s = { ...story(), messages: [{ ...msg, visuals: selectVisuals(story(), msg, [candidate]) }] };
    expect(parseExport(exportJson(s))?.messages[0]?.visuals?.[0]?.name).toBe("APE council");
    expect(rewindTo(s, 0).messages).toEqual([]);
  });
  it("ignores malformed analysis", () => expect(readCandidates([null, { name: "wrong" }])).toEqual([]));
  it("repairs malformed saved references without crashing", () => {
    expect(repairVisuals("broken")).toEqual([]);
    expect(repairVisuals([{ ...candidate, image: "javascript:bad" }])[0]?.image).toBe("");
  });
  it("changing to Minimal hides unimportant existing visuals", () => {
    const s = { ...story(), visualSettings: { intensity: "minimal" as const, generation: false } };
    expect(visibleVisuals(s, [{ ...candidate, important: false, key: "ref", image: "" }])).toEqual([]);
  });
});