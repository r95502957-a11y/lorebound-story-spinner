import { describe, expect, it } from "vitest";
import { friendlyError, repairStories, repairStory, withRetry } from "@/lib/repair";

describe("self repair", () => {
  it("fills missing lists and drops a half-written empty GM reply", () => {
    const s = repairStory({ id: "a", messages: [{ id: "1", role: "user", text: "hi" }, { id: "2", role: "gm", text: "" }] })!;
    expect(s.messages.length).toBe(1);
    expect(s.facts).toEqual([]);
    expect(s.hud.nearby).toEqual([]);
  });
  it("removes broken messages and fixes duplicate ids", () => {
    const s = repairStory({ id: "a", messages: [{ id: "1", role: "user", text: "a" }, { id: "1", role: "gm", text: "b" }, { role: "x" }, null] })!;
    expect(s.messages.map((m) => m.id)).toEqual(["1", "1x"]);
  });
  it("skips unrepairable stories and duplicates", () => {
    expect(repairStories([{ id: "a" }, { id: "a" }, 5, {}]).length).toBe(1);
    expect(repairStories("garbage")).toEqual([]);
  });
  it("retries temporary failures up to the limit", async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new Error("x"); }, 3, () => true, 1)).rejects.toThrow();
    expect(n).toBe(3);
  });
  it("stops retrying on a permanent failure", async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new Error("x"); }, 3, () => false, 1)).rejects.toThrow();
    expect(n).toBe(1);
  });
  it("names the exact problem", () => {
    expect(friendlyError(429)).toMatch(/free limit/);
    expect(friendlyError(400, "API key not valid")).toMatch(/key was rejected/);
    expect(friendlyError(0)).toMatch(/internet/);
    expect(friendlyError(451)).toMatch(/blocked/);
  });
});
