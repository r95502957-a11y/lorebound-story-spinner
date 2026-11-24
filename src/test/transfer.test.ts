import { expect, it } from "vitest";
import { emptyStory, exportJson, parseExport } from "@/lib/transfer";
it("export then import keeps every message and memory, under a new id", () => {
  const s = { ...emptyStory(), title: "X", messages: [{ id: "m", role: "gm" as const, text: "hi" }], facts: [{ id: "f", text: "a", level: "confirmed" as const }] };
  const back = parseExport(exportJson(s))!;
  expect(back.messages).toEqual(s.messages);
  expect(back.facts).toEqual(s.facts);
  expect(back.id).not.toBe(s.id);
});
