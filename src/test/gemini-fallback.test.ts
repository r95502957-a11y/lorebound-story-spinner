import { describe, expect, it } from "vitest";
import { pickChatModels, shouldTryNextModel } from "@/lib/gemini.server";

describe("Gemini model fallback", () => {
  it("moves to the next model when Google is overloaded (503)", () => {
    expect(shouldTryNextModel(503)).toBe(true);
  });
  it("moves to the next model when the request times out (502/504)", () => {
    expect(shouldTryNextModel(502)).toBe(true);
    expect(shouldTryNextModel(504)).toBe(true);
  });
  it("moves to the next model when rate-limited (429)", () => {
    expect(shouldTryNextModel(429)).toBe(true);
  });
  it("stops on a bad request (400) instead of retrying", () => {
    expect(shouldTryNextModel(400)).toBe(false);
  });
  it("moves to the next model when out of quota (403)", () => {
    expect(shouldTryNextModel(403)).toBe(true);
  });
  it("uses every text Gemini model, newest first", () => {
    expect(
      pickChatModels(["models/gemini-2.5-flash", "models/gemini-3.5-pro", "models/text-embedding-004", "models/gemini-2.5-flash-image"]),
    ).toEqual(["gemini-3.5-pro", "gemini-2.5-flash"]);
  });
});
