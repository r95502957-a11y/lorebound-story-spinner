import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { parseLooseJson } from "./lore";
import { friendlyError } from "./repair";

const why = (e: unknown) => friendlyError((e as { status?: number }).status ?? 500, e instanceof Error ? e.message : "");

async function runText(instructions: string, input: string, json = false) {
  const { geminiText } = await import("./gemini.server");
  return geminiText(instructions, input, json);
}


export const buildCanonSheet = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ fandom: z.string().max(300), character: z.string().max(2000), start: z.string().max(1000) }).parse(d),
  )
  .handler(async ({ data }) => {
    try {
      const text = await runText(
        "You are a meticulous canon lore expert for fiction. Be accurate; never invent canon. If the world is original, build a short consistent world bible instead. These notes are for an AI, not a human: write terse telegraphic bullets (drop articles and filler, keep every name, fact, ability and limit).",
        `Write a compact CANON SHEET (max ~450 words, terse bullet points) for a roleplay.
Fandom/world: ${data.fandom}
Player character: ${data.character}
Starting point: ${data.start || "a canon-appropriate opening"}
Include: exact timeline position (arc + episode/chapter), key characters likely present — for EACH: canon personality at THIS point of the story (not later development), speech style/verbal tics/catchphrases, how they address others, typical reactions and habits, values, abilities and limits, what they know at this point; relevant world rules/power systems, locations, factions, and things that have NOT happened yet at this point.
Start your answer with these 4 lines exactly, then the sheet:
TITLE: a short story title
STYLE: the art style of the source for illustrations (e.g. "Naruto anime style, cel shaded" or "dark realistic medieval fantasy painting")
COVER: one sentence describing a cover illustration showing the world, setting, atmosphere and the player character (no text in image)
PLAYER_LOOK: one sentence of the player character's appearance (face, hair, eyes, age, build, outfit, distinguishing marks); canon-accurate if a canon character
WIKI: the subdomain of this fandom's main fandom.com wiki (e.g. "naruto" for naruto.fandom.com, "bokunoheroacademia" for My Hero Academia), or "none" for an original world
PLAYER_CANON: "yes" if the player character is an existing canon character, otherwise "no"
ARC: the canon arc and exact position at the start (e.g. "Chunin Exams arc — preliminaries just ended, ch.66"), or "original"
TIMELINE: the next 10 canon events in exact canon order, chapter by chapter, separated by " || " (who, what, where), or "none" for an original world`,
      );
      const line = (k: string) => text.match(new RegExp(`^\\s*\\**${k}:?\\**:?\\s*(.+)$`, "m"))?.[1]?.trim() ?? "";
      const canon = text.replace(/^\s*\**(TITLE|STYLE|COVER|PLAYER_LOOK|WIKI|PLAYER_CANON|ARC|TIMELINE):.*\n?/gm, "").trim();
      const tl = line("TIMELINE");
      const timeline = /^none$/i.test(tl) ? [] : tl.split("||").map((x) => x.trim()).filter(Boolean).slice(0, 12);
      const arc = /^original$/i.test(line("ARC")) ? "" : line("ARC");
      return {
        canon,
        title: line("TITLE") || data.fandom,
        style: line("STYLE"),
        cover: line("COVER"),
        playerLook: line("PLAYER_LOOK"),
        wiki: /^none$/i.test(line("WIKI")) ? "" : line("WIKI").replace(/["']/g, ""),
        playerCanon: /^\W*yes/i.test(line("PLAYER_CANON")),
        arc,
        timeline,
        error: null,
      };
    } catch (e) {
      console.error(e);
      return { canon: "", title: data.fandom, style: "", cover: "", playerLook: "", wiki: "", playerCanon: false, arc: "", timeline: [] as string[], error: `Couldn't prepare canon notes. ${why(e)}` };
    }
  });

const UpdateIn = z.object({
  context: z.string().max(60000),
  transcript: z.string().max(60000),
  facts: z.array(z.string()).max(400),
  cast: z.array(z.string().max(400)).max(200).default([]),
  needLooks: z.array(z.string().max(60)).max(30).default([]),
  opening: z.boolean().default(false),
  visualIntensity: z.enum(["off", "minimal", "balanced", "immersive"]).default("balanced"),
  recentVisuals: z.array(z.string().max(250)).max(20).default([]),
  visualOnly: z.boolean().default(false),
});

export const updateLedger = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => UpdateIn.parse(d))
  .handler(async ({ data }) => {
    try {
      const text = await runText(
        "You are the continuity engine of a roleplay. Output ONLY valid JSON.",
        `${data.context}

=== LATEST EXCHANGE ===
${data.transcript}

Update continuity. Return JSON:
{
 "newFacts": [{"text": "...", "level": "confirmed"|"inferred"}],  // only NEW important facts from the latest exchange (events, injuries, items, relationship changes, who-knows-what, promises, NPC states). Max 6. Don't repeat existing ledger facts.
 "removeFacts": ["exact text of ledger facts now outdated"],
 "hud": {"location":"","time":"","chapter":"Chapter N","condition":"","nearby":[""],"threads":[""]},  // only what the player character knows
 "checkpoint": "2-4 sentences: where the story stands right now, pending actions, active conflict",
 "chapterComplete": false,  // true ONLY if a meaningful narrative stopping point was just reached
 "chapterTitle": "",
  "chapterSummary": "",  // if complete: events, character development, NPCs, relationships, discoveries, consequences, world state, unresolved threads, next starting point
  "chapterImage": "",  // if complete: one sentence describing a picture of this chapter's central moment (only things that actually happened)
  "newCast": [{"name": "", "look": "", "canon": true}],  // canon = true if an existing character of the source material, false if original  // appearance for each of these speakers with no portrait yet: ${JSON.stringify(data.needLooks)} plus any other important new character who appeared. look = one sentence: face, hair, eyes, age, build, current outfit, distinguishing marks; canon-accurate for canon characters. Use the exact names given.
  "castChanges": [{"name": "", "look": ""}],  // ONLY if an existing cast member's appearance clearly changed in the latest exchange (new outfit, injury, haircut, transformation): full updated look
  "world": {"arc": "", "offscreen": [""], "upcoming": [""], "intel": [""]},  // intel = HIDDEN GM INTELLIGENCE, FULL updated list (max 16, terse): tagged lines "[agenda] Who: secret goal", "[alliance]", "[betrayal]", "[knows] Who: what, how learned", "[suspects] Who: what about the player", "[manipulating] Who→whom: how", "[plan:active|failed|succeeded] Who: plan", "[learned-habit] Who: player habit/tactic, how observed". Add knowledge/suspicion only with a plausible channel shown or implied; change plan status only after an explicit event; never copy intel into newFacts or hud.  // arc = current canon arc + exact position on the canon timeline (e.g. "Chunin Exams arc — finals, Naruto vs Neji about to start"), advanced as the story moves  // FULL updated lists (max 8 each). offscreen = "Who/faction: what they are doing right now and where it is heading" for important characters, rivals, villains and organisations NOT with the player — advance them for the time that passed, include anything shown in a MEANWHILE cutaway. upcoming = the CANON TIMELINE: the next canon events in exact canon order, chapter by chapter, arc by arc (who, what, where) — keep them exactly as in the source unless the player has explicitly changed something that causally affects them, then adjust only those; soonest first; drop ones that already happened; when the list gets short, append the following canon events.
  "seeds": {"new": [{"seen": "", "truth": "", "origin": "", "ordinary": false, "horizon": "mid"}], "updates": [{"id": "S1", "status": "hinted", "hint": ""}]},  // CHEKHOV'S VAULT. new = distinctive details the GM just planted in the latest exchange that are NOT in the vault yet (max 2; skip plain scenery): seen = exactly what the player character noticed; truth = its hidden truth, decided now and kept forever (canon-accurate deep lore in canon worlds, consistent with the canon sheet and vault); origin = when, by whom and why it came to exist, BEFORE and independently of the player character (golden rule: never invent a past just to justify the present; the truth and origin must never be about the player character or exist for their sake); ordinary = true if it is a false lead that is genuinely mundane (truth = its mundane explanation); horizon = "soon" (pays off within a few chapters, rare), "mid" (around 15 chapters) or "long" (50-100 chapters, most big mysteries). updates = ONLY vault seeds the latest exchange touched: status "hinted" + a one-sentence hint if a new clue pointed back to it, "revealed" if its secret was actually uncovered. Use empty arrays when nothing happened. Never put an unrevealed secret into newFacts.
  "visuals": [{"kind": "character"|"place"|"reference", "name": "exact subject name", "variant": "specific form/era/environmental state, or empty", "caption": "short faithful caption", "anchor": "short EXACT excerpt copied from the GM paragraph this illustrates", "important": false}]
}

CONTEXT-AWARE VISUAL ANALYSIS
- Analyze ONLY the latest GM response for meaningful visual subjects: introduced characters/NPCs; anime/movie/game universes; locations/buildings/environments; factions/councils/groups; weapons/artifacts/abilities/transformations; historical events/scientific concepts/objects; scene changes and major moments. References must match the exact subject, fandom, era and form, not just a shared word. Never expose hidden lore through a picture.
- Intensity: ${data.visualIntensity}. Off = return []; Minimal = at most 1 important introduction/scene change/major moment; Balanced = at most 2 relevant subjects; Immersive = at most 4. Skip repetitive, distracting or unnecessary pictures. No picture per sentence. Opening scene may be important. Recent pictured subjects (avoid repeating): ${JSON.stringify(data.recentVisuals)}.
- kind character = an actual named person appearing, reuse their established portrait; place = actual new location; reference = faction, object, ability/form, concept or event explained in the response. For APE's council use the council's exact name, not an unrelated ape animal. Specific transformations belong to reference with the FULL exact form name and variant. Do not replace established player appearance.
- anchor must be an exact, short text excerpt INSIDE the relevant paragraph or dialogue, not markdown speaker labels. Only describe things actually shown or explained. Environmental variant must capture time/weather when meaningful; don't depict unseen actions or contradictory designs. Empty list when nothing merits a visual.

=== CURRENT CAST (name: look) ===
${data.cast.join("\n") || "(none)"}

PERFORMANCE & DISCOVERY CONTINUITY
- Use newFacts for important established injuries/fatigue (who, severity, affected performance, recovery), equipment (owner, meaningful properties/limits, damage/ammunition/loss/repair), and earned skill progress or demonstrated failures/counters. Combine related changes into concise facts within the existing max 6; never invent numerical stats or advancement not shown in the exchange. hud.condition reflects the player's current injuries and fatigue, not an automatic reset.
- Remove a condition or equipment/skill fact ONLY when an explicit event makes it outdated; include its updated replacement when still relevant. Omission from the latest scene is not recovery, repair or forgetting. Preserve enduring properties and mastery limits.
- Each new mystery needs a fixed underlying answer and independent origin, including secret identities/hidden histories when relevant; respect canon and existing vault truths. Record genuinely new clues in seeds.updates.hint, across chapters; do not rewrite a secret to match speculation. False leads have a coherent mundane explanation or an established mistaken/lying source, not random deception.
- A discovery is confirmed only if actually demonstrated/revealed, not guessed. Record the discovered truth and who learned it in newFacts ONLY after revelation; carry causal changes to relationships, access, conflicts and faction plans into checkpoint, chapterSummary and world.offscreen/upcoming as applicable. Do not expose unrevealed secrets in player-facing facts/HUD, or grant absent NPCs unexplained knowledge. Preserve unaffected canon events.
${data.visualOnly ? "OVERRIDE: This is a pure out-of-character explanation. Output ONLY {\"visuals\": [...]} using the visual analysis rules above. Do NOT update facts, HUD, chapters, cast, world or lore; the story has not moved." : ""}`,
        true,
      );
      return { result: JSON.stringify(parseLooseJson(text)), error: null };
    } catch (e) {
      console.error(e);
      return { result: null, error: "update failed" };
    }
  });

export const analyzeImport = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ text: z.string().min(1).max(200000) }).parse(d))
  .handler(async ({ data }) => {
    try {
      const text = await runText(
        "You read roleplay material (chat logs, summaries, character/world notes, or a mix) and rebuild it so the story can continue exactly where it ended. Be faithful; never invent events. Output ONLY valid JSON.",
        `=== MATERIAL ===
${data.text.slice(-180000)}

Return JSON:
{"title":"","fandom":"source/world or 'Original world'","character":"player character name + short description","canon":"terse bullet canon/world sheet: characters present with their canon personality at this point, world rules, abilities and limits",
"arc":"current canon arc + exact position, or ''","upcoming":["next canon events in order (max 10), [] if original"],"intel":["hidden NPC agendas, alliances, betrayals, who knows/suspects what, manipulation, plan status, learned player habits, as tagged lines e.g. [agenda] Who: goal (max 16)"],
"facts":["important established facts: events, injuries, items, relationships, who knows what, promises (max 40)"],
"chapters":[{"title":"","summary":""}],"checkpoint":"2-4 sentences: exactly where the story stands now, pending actions",
"hud":{"location":"","time":"","condition":"","nearby":[""],"threads":[""]},
"messages":[{"role":"user"|"gm","text":""}]  // the LAST up to 12 roleplay messages verbatim if the material contains chat; player turns = user. If no chat, one gm message that recaps the current scene and ends on the player's turn.
}`,
        true,
      );
      return { result: JSON.stringify(parseLooseJson(text)), error: null };
    } catch (e) {
      console.error(e);
      return { result: null, error: `Couldn't read that file. ${why(e)}` };
    }
  });
