import { describe, expect, it } from "vitest";
import { isCharacterMatch, isPlaceMatch, isSubjectMatch, wikiCandidates } from "@/lib/pictures.server";

describe("real picture matching", () => {
  it("matches the actual council rather than the animal sharing its keyword", () => {
    expect(isSubjectMatch("APE council", "Ape")).toBe(false);
    expect(isSubjectMatch("APE council", "APE Council")).toBe(true);
  });
  it("requires the exact transformation and not the base character", () => {
    expect(isSubjectMatch("Naruto Six Paths Sage Mode", "Naruto Uzumaki")).toBe(false);
    expect(isSubjectMatch("Six Paths Sage Mode", "Six Paths Sage Mode")).toBe(true);
  });
  it("uses the character's own wiki page, not a related page", () => {
    expect(isCharacterMatch("Kakashi", "Kakashi Hatake")).toBe(true);
    expect(isCharacterMatch("Bakugo", "Katsuki Bakugo/Relationships")).toBe(false);
  });
  it("never gives an original character a canon character's picture", () => {
    expect(isCharacterMatch("Ren Aburame", "Aburame Clan")).toBe(false);
    expect(isCharacterMatch("Ren Aburame", "Shino Aburame")).toBe(false);
  });
  it("matches canon places by name", () => {
    expect(isPlaceMatch("Training Ground 3", "Third Training Ground")).toBe(true);
    expect(isPlaceMatch("Hokage Office", "Ichiraku Ramen")).toBe(false);
  });
  it("tries the wiki the canon notes named, then a guess from the fandom", () => {
    expect(wikiCandidates("My Hero Academia", "bokunoheroacademia")).toEqual(["bokunoheroacademia", "myheroacademia"]);
  });
});
