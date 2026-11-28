// Shared, browser-safe story types + localStorage store.
import type { LoreSeed } from "./lore";
import type { Snap } from "./timeline";
import { repairStories } from "./repair";
import type { ReplyVisual, VisualSettings } from "./context-visuals";
export type Msg = {
  id: string;
  role: "user" | "gm";
  text: string;
  ooc?: boolean; // out-of-character talk between player and GM; the story doesn't move
  // wide scene picture shown above this GM reply; place/photo drive the real-picture lookup
  scene?: { image: string; caption: string; source?: PicSource; place?: string; photo?: string };
  after?: Snap; // story memory right after this reply was absorbed — lets you rewind/branch here
  visuals?: ReplyVisual[];
};

export type PicSource = "wiki" | "photo" | "ai" | "upload";

export type CastMember = {
  id: string;
  name: string;
  look: string; // stable appearance description used for the portrait
  portrait: string; // image URL or uploaded data URL
  custom?: boolean; // true when the player supplied their own picture
  canon?: boolean; // canon character → look for their official art
  source?: PicSource | undefined; // where the current portrait came from; unset = look it up
  isPlayer?: boolean;
  pastLooks?: string[]; // visual timeline: earlier appearances are kept, never overwritten
};

export type Hud = {
  location: string;
  time: string;
  chapter: string;
  condition: string;
  nearby: string[];
  threads: string[];
};

export type Fact = { id: string; text: string; level: "confirmed" | "inferred" };
export type Chapter = { title: string; summary: string; image?: string; endsAt?: number }; // endsAt = message count when it closed

export type Story = {
  id: string;
  title: string;
  fandom: string;
  character: string;
  start: string;
  canon: string;
  facts: Fact[];
  chapters: Chapter[];
  checkpoint: string;
  hud: Hud;
  messages: Msg[];
  summarizedUpTo: number; // messages before this index are folded into chapters/checkpoint
  updatedAt: number;
  style?: string; // art style for every picture in this story, e.g. "Naruto anime art style"
  cover?: string;
  coverSource?: PicSource;
  wiki?: string; // fandom wiki subdomain used for real pictures, e.g. "naruto"
  cast?: CastMember[];
  visualSettings?: VisualSettings;
  // living world: what others are doing off-screen + canon events approaching on the timeline
  world?: { offscreen: string[]; upcoming: string[]; arc?: string | undefined; intel?: string[] | undefined };
  setup?: StorySetup; // everything the player chose before the story began
  seeds?: LoreSeed[]; // Chekhov's vault: planted details + their hidden truths
  // set when this story is a branch: which story/message it split from
  branchOf?: { id: string; title: string; at: number; rootId: string; rootTitle: string };
};

/** Full story setup chosen on the "Begin a story" screen. Empty strings = GM's choice. */
export type StorySetup = {
  canonMode: string; // "Strict canon" | "Canon, changed by my choices" | "Alternate universe"
  worldChanges: string;
  name: string;
  isCanonCharacter: boolean;
  age: string;
  look: string;
  personality: string;
  abilities: string;
  backstory: string;
  goal: string;
  relationships: string;
  premise: string;
  genres: string[];
  tone: string;
  pace: string;
  romance: string;
  violence: string;
  avoid: string;
  length: string;
  pov: string;
  oocQuestions: string;
};

/** The setup as plain lines for the Game Master; unset choices are skipped. */
export function setupLines(s: StorySetup | undefined): string[] {
  if (!s) return [];
  const rows: [string, string][] = [
    ["Canon mode", s.canonMode],
    ["What's different in this world", s.worldChanges],
    ["Player character name", s.name + (s.isCanonCharacter ? " (an existing canon character)" : " (original character)")],
    ["Age", s.age],
    ["Appearance", s.look],
    ["Personality", s.personality],
    ["Abilities and their limits", s.abilities],
    ["Backstory", s.backstory],
    ["Goal / motivation", s.goal],
    ["Starting relationships", s.relationships],
    ["Story premise / what it's about", s.premise],
    ["Genres", s.genres.join(", ")],
    ["Tone", s.tone],
    ["Pacing", s.pace],
    ["Romance", s.romance],
    ["Violence / gore", s.violence],
    ["Never include", s.avoid],
    ["Reply length", s.length],
    ["Narration point of view", s.pov],
    ["GM asking OOC questions", s.oocQuestions],
  ];
  return rows.filter(([, v]) => v.trim()).map(([k, v]) => `${k}: ${v.trim()}`);
}

const KEY = "absolute-rp-stories-v1";

export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

const BACKUP = KEY + "-backup";

/** Loads stories, repairing broken ones; falls back to the automatic backup if the save is unreadable. */
export function loadStories(): Story[] {
  if (typeof window === "undefined") return [];
  for (const k of [KEY, BACKUP]) {
    try {
      const raw = localStorage.getItem(k);
      if (raw == null) continue;
      return repairStories(JSON.parse(raw));
    } catch (e) {
      console.error(`Saved stories unreadable (${k}), trying backup`, e);
    }
  }
  return [];
}

/** Frees space: keeps only the newest rewind snapshot per story and drops uploaded-picture copies in old snapshots. */
function slim(s: Story[]): Story[] {
  return s.map((st) => {
    let kept = 0;
    const messages = [...st.messages].reverse().map((m): Msg => { if (m.after && kept++ >= 1) { const { after: _drop, ...rest } = m; return rest; } return m; }).reverse();
    return { ...st, messages };
  });
}

function write(s: Story[]) {
  const json = JSON.stringify(s);
  localStorage.setItem(KEY, json);
  try { localStorage.setItem(BACKUP, json); } catch { localStorage.removeItem(BACKUP); }
}

export function saveStories(s: Story[]) {
  try {
    write(s);
  } catch (e) {
    console.error("Storage full, cleaning up and retrying", e);
    try {
      localStorage.removeItem(BACKUP);
      for (const k of Object.keys(localStorage)) if (/picture|cache/i.test(k) && k !== KEY) localStorage.removeItem(k);
      localStorage.setItem(KEY, JSON.stringify(slim(s)));
    } catch (e2) {
      console.error("Couldn't save stories even after cleanup", e2);
      if (typeof window !== "undefined")
        alert("Device storage is full even after automatic cleanup. Export and remove an old story, or remove uploaded pictures.");
    }
  }
}

export function getStory(id: string) {
  return loadStories().find((s) => s.id === id);
}

export function putStory(story: Story) {
  const all = loadStories().filter((s) => s.id !== story.id);
  saveStories([{ ...story, updatedAt: Date.now() }, ...all]);
}

export function deleteStory(id: string) {
  saveStories(loadStories().filter((s) => s.id !== id));
}

export const emptyHud: Hud = {
  location: "—",
  time: "—",
  chapter: "Chapter 1",
  condition: "—",
  nearby: [],
  threads: [],
};

export const RECENT_WINDOW = 30;
