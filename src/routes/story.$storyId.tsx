import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, GitBranch, Globe2, History, MessageCircleQuestion, Pencil, RotateCcw, Send, Trash2, X } from "lucide-react";
import { getStory, loadStories, putStory, saveStories, setupLines, uid, type CastMember, type Fact, type Hud, type Msg, type Story } from "@/lib/rp";
import { buildContext, gmText, playerName, recentTranscript, storyState } from "@/lib/prompts";
import { branchFrom, rewindTo, withSnap } from "@/lib/timeline";
import { updateLedger } from "@/lib/rp.functions";
import { mergeSeeds, type SeedResult } from "@/lib/lore";
import { friendlyError, isRetryable } from "@/lib/repair";
import { findPictures } from "@/lib/pictures.functions";
import { applyPictures, needsAiOnly, pendingPictures } from "@/lib/real-pictures";
import {
  findCast,
  newCastMember,
  parseBlocks,
  portraitUrl,
  sceneUrl,
  seedFrom,
  speakersIn,
  type Block,
} from "@/lib/visuals";
import { Avatar, Pic, PictureControls, usePictureUrl, useTypewriter } from "@/components/visuals";
import { ContextPicture, VisualPreferences } from "@/components/context-visuals";
import { readCandidates, selectVisuals, visibleVisuals, visualBlockIndex, visualSettings, type ReplyVisual } from "@/lib/context-visuals";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/story/$storyId")({
  head: () => ({
    meta: [
      { title: "Story — Absolute RP" },
      { name: "description", content: "Your ongoing roleplay with the Absolute RP Game Master." },
      { property: "og:title", content: "Story — Absolute RP" },
      { property: "og:description", content: "Your ongoing roleplay with the Absolute RP Game Master." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: StoryPage,
  errorComponent: ({ error }) => <StoryCrash error={error as Error} />,
});

/** Self-repair for page crashes: repair saved data and reload once by itself, then offer a button. */
function StoryCrash({ error }: { error: Error }) {
  useEffect(() => {
    saveStories(loadStories());
    if (!sessionStorage.getItem("rp-auto-reloaded")) {
      sessionStorage.setItem("rp-auto-reloaded", "1");
      window.location.reload();
    }
    const t = setTimeout(() => sessionStorage.removeItem("rp-auto-reloaded"), 15000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="mx-auto max-w-md p-6 text-sm">
      <p className="font-semibold">This story page crashed and couldn't fix itself.</p>
      <p className="mt-2 text-muted-foreground">Problem: {error?.message || "unknown error"}. Your story is saved.</p>
      <button
        className="mt-4 rounded-lg border border-border px-3 py-2"
        onClick={() => { saveStories(loadStories()); sessionStorage.removeItem("rp-auto-reloaded"); window.location.reload(); }}
      >
        Repair and reload
      </button>
      <Link to="/" className="ml-3 underline">Home</Link>
    </div>
  );
}

function renderText(text: string) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**"))
      return <strong key={i} className="text-primary">{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2)
      return <em key={i}>{part.slice(1, -1)}</em>;
    return <span key={i}>{part}</span>;
  });
}

type Look = { name?: string; look?: string; canon?: boolean };
type LedgerResult = {
  newFacts?: { text?: string; level?: string }[];
  removeFacts?: string[];
  hud?: Partial<Hud>;
  checkpoint?: string;
  chapterComplete?: boolean;
  chapterTitle?: string;
  chapterSummary?: string;
  chapterImage?: string;
  newCast?: Look[];
  castChanges?: Look[];
  scene?: { show?: boolean; description?: string; place?: string; photo?: string };
  world?: { offscreen?: unknown[]; upcoming?: unknown[]; arc?: unknown; intel?: unknown[] };
  seeds?: SeedResult;
  visuals?: unknown;
};

function cleanList(v: unknown[] | undefined, fallback: string[]) {
  if (!Array.isArray(v)) return fallback;
  const out = v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()).slice(0, 8);
  return out.length ? out : fallback;
}

function StoryPage() {
  const { storyId } = Route.useParams();
  const [story, setStory] = useState<Story | null | undefined>(undefined);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [panel, setPanel] = useState(false);
  const [activeMsg, setActiveMsg] = useState<string | null>(null);
  const [typingId, setTypingId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [ooc, setOoc] = useState(false);
  const [syncing, setSyncing] = useState(0);
  const navigate = useNavigate();
  const ref = useRef<Story | null>(null);
  const scroller = useRef<HTMLElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const box = useRef<HTMLTextAreaElement>(null);
  const ledgerFn = useServerFn(updateLedger);
  const started = useRef(false);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(""), 6000);
    return () => clearTimeout(t);
  }, [note]);

  const commit = useCallback((s: Story) => {
    ref.current = s;
    setStory(s);
    putStory(s);
  }, []);

  const runLedger = useCallback(
    async (s: Story, visualOnly = false) => {
      if (visualOnly && visualSettings(s).intensity === "off") return;
      const recent = s.messages
        .slice(-4)
        .map((m) => `${m.role === "user" ? (m.ooc ? "PLAYER (out of character, to the GM)" : "PLAYER") : m.ooc ? "GM (out of character)" : "GM"}: ${m.text}`)
        .join("\n\n");
      const lastGm = [...s.messages].reverse().find((m) => m.role === "gm" && (visualOnly || !m.ooc));
      const cast = s.cast ?? [];
      const needLooks = speakersIn(s.messages.slice(-4).filter((m) => m.role === "gm").map((m) => m.text).join("\n\n")).filter(
        (n) => !findCast(cast, n),
      );
      setSyncing((n) => n + 1);
      const input = {
          context: storyState(s),
          transcript: recent,
          facts: s.facts.map((f) => f.text),
          cast: cast.map((c) => `${c.name}${c.isPlayer ? " (player character)" : ""}: ${c.look}`),
          needLooks,
          opening: s.messages.filter((m) => m.role === "gm").length === 1,
          visualIntensity: visualSettings(s).intensity,
          visualOnly,
          recentVisuals: s.messages.slice(-6).flatMap((m) => (m.visuals ?? []).map((v) => v.name)).slice(0, 20),
      };
      // self-repair: retry the memory step up to 3 times; if it still fails, the next reply's update covers it
      let r: LedgerResult | null = null;
      for (let i = 0; i < 3 && !r; i++) {
        if (i) await new Promise((w) => setTimeout(w, 800 * i));
        const res = await ledgerFn({ data: input }).catch(() => null);
        try {
          const j = res?.result ? (JSON.parse(res.result) as unknown) : null;
          if (j && typeof j === "object" && !Array.isArray(j)) r = j as LedgerResult;
        } catch { /* broken data → retry */ }
      }
      setSyncing((n) => n - 1);
      if (!r) setNote(visualOnly ? "Pictures couldn't be checked; your reply and story are saved." : "Memory update failed 3 times; it will catch up after your next message.");
      if (r) {
        if (!Array.isArray(r.newFacts)) r.newFacts = [];
        if (!Array.isArray(r.removeFacts)) r.removeFacts = [];
        if (!Array.isArray(r.newCast)) r.newCast = [];
        if (!Array.isArray(r.castChanges)) r.castChanges = [];
        if (r.hud && typeof r.hud !== "object") delete r.hud;
        if (r.hud) for (const k of ["nearby", "threads"] as const) if (r.hud[k] !== undefined && !Array.isArray(r.hud[k])) delete r.hud[k];
      }
      const cur = ref.current;
      if (!r || !cur || cur.id !== s.id) return;
      // the reply was rewound or regenerated meanwhile → this memory belongs to a timeline that no longer exists
      if (lastGm && !cur.messages.some((m) => m.id === lastGm.id)) return;
      if (visualOnly && lastGm) {
        const visuals = selectVisuals(cur, lastGm, readCandidates(r.visuals));
        commit({ ...cur, messages: cur.messages.map((m) => m.id === lastGm.id ? { ...m, visuals } : m) });
        return;
      }
      const remove = new Set(r.removeFacts ?? []);
      const added: Fact[] = (r.newFacts ?? [])
        .filter((f) => f.text)
        .map((f) => ({ id: uid(), text: String(f.text), level: f.level === "inferred" ? "inferred" : "confirmed" }));
      const next: Story = {
        ...cur,
        facts: [...cur.facts.filter((f) => !remove.has(f.text)), ...added],
        hud: { ...cur.hud, ...(r.hud ?? {}), nearby: r.hud?.nearby ?? cur.hud.nearby, threads: r.hud?.threads ?? cur.hud.threads },
        checkpoint: r.checkpoint || cur.checkpoint,
        world: {
          offscreen: cleanList(r.world?.offscreen, cur.world?.offscreen ?? []),
          upcoming: cleanList(r.world?.upcoming, cur.world?.upcoming ?? []),
          intel: cleanList(r.world?.intel, cur.world?.intel ?? []),
          arc: typeof r.world?.arc === "string" && r.world.arc.trim() ? r.world.arc.trim().slice(0, 300) : cur.world?.arc,
        },
        seeds: mergeSeeds(cur.seeds ?? [], r.seeds, { chapter: cur.chapters.length + 1, messages: s.messages.length, player: playerName(cur) }),
      };

      // Visual identity ledger: register new characters, track appearance changes (keeping the old look).
      let nextCast: CastMember[] = [...(cur.cast ?? [])];
      for (const c of r.newCast ?? []) {
        if (!c.name?.trim() || findCast(nextCast, c.name)) continue;
        nextCast.push(newCastMember(next, c.name.trim(), c.look?.trim() ?? "", false, c.canon !== false));
      }
      for (const c of r.castChanges ?? []) {
        const m = c.name ? findCast(nextCast, c.name) : undefined;
        if (!m || !c.look?.trim() || c.look.trim() === m.look) continue;
        const look = c.look.trim();
        nextCast = nextCast.map((x) =>
          x.id === m.id
            ? {
                ...x,
                pastLooks: [...(x.pastLooks ?? []), x.look],
                look: look,
                // official art stays; only AI portraits are redrawn for the new look
                portrait: x.custom || x.source !== "ai" ? x.portrait : portraitUrl(next, x.name, look),
              }
            : x,
        );
      }
      next.cast = nextCast;

      if (lastGm) {
        const candidates = readCandidates(r.visuals);
        // Compatibility with a continuity response produced before the visual upgrade.
        if (!candidates.length && r.scene?.show && r.scene.description) {
          const first = parseBlocks(lastGm.text)[0];
          if (first && "text" in first) candidates.push({ kind: "place", name: r.scene.place || r.scene.description.slice(0, 100), caption: r.scene.description, anchor: first.text.slice(0, 80), important: true });
        }
        const visuals = selectVisuals(next, lastGm, candidates);
        next.messages = next.messages.map((m) => m.id === lastGm.id ? { ...m, visuals } : m);
      }

      if (r.chapterComplete && r.chapterSummary) {
        next.chapters = [
          ...cur.chapters,
          {
            title: r.chapterTitle || `Chapter ${cur.chapters.length + 1}`,
            summary: r.chapterSummary,
            image: sceneUrl(next, r.chapterImage || r.chapterTitle || r.chapterSummary.slice(0, 200)),
            endsAt: cur.messages.length,
          },
        ];
        next.summarizedUpTo = cur.messages.length;
        next.hud = { ...next.hud, chapter: `Chapter ${next.chapters.length + 1}` };
      }
      // remember the memory as it stands right after this reply, so you can rewind or branch here later
      commit(lastGm ? withSnap(next, lastGm.id) : next);
    },
    [ledgerFn, commit],
  );

  const generate = useCallback(
    async (base: Story) => {
      setBusy(true);
      setError("");
      const gmId = uid();
      setTypingId(gmId);
      stick.current = true;
      let s: Story = { ...base, messages: [...base.messages, { id: gmId, role: "gm", text: "" }] };
      commit(s);
      try {
        const msgs = recentTranscript(base).map((m) => ({ role: m.role, text: gmText(m) }));
        let text = "";
        let fixed = "";
        let lastStatus = 0;
        let ok = false;
        // self-repair: retry busy/limit/network/empty failures, and continue a reply that got cut off mid-way
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt) await new Promise((w) => setTimeout(w, 700 * attempt));
          if (typeof navigator !== "undefined" && !navigator.onLine) { lastStatus = 0; continue; }
          const send = text
            ? [...msgs, { role: "gm" as const, text }, { role: "user" as const, text: "((Your last reply was cut off. Continue it seamlessly from the exact last word. Do not repeat anything.))" }]
            : msgs;
          let res: Response;
          try {
            res = await fetch("/api/gm", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ instructions: buildContext(base), messages: send }),
            });
          } catch { lastStatus = 0; fixed = "a connection hiccup"; continue; }
          if (!res.ok || !res.body) {
            lastStatus = res.status;
            const msg = await res.text().catch(() => "");
            if (!isRetryable(res.status)) throw new Error(msg || friendlyError(res.status));
            fixed = "a busy Gemini model";
            continue;
          }
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          const before = text;
          let chunk = "";
          let cut = false;
          for (;;) {
            const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined, broke: true }) as const);
            if (done) break;
            chunk += dec.decode(value, { stream: true });
            const i = chunk.indexOf("\u0000CUT:");
            if (i >= 0) { lastStatus = Number(chunk.slice(i + 5)) || 500; chunk = chunk.slice(0, i); cut = true; }
            text = before + (before && chunk && !/^\s/.test(chunk) ? " " : "") + chunk;
            s = { ...s, messages: s.messages.map((m) => (m.id === gmId ? { ...m, text } : m)) };
            ref.current = s;
            setStory(s);
            if (cut) break;
          }
          if (cut && lastStatus === 451 && !chunk.trim() && !before) throw new Error(friendlyError(451));
          if (cut || !chunk.trim()) { if (!chunk.trim() && !cut) lastStatus = 204; fixed = cut ? "a cut-off reply" : "an empty reply"; continue; }
          ok = true;
          break;
        }
        if (!text.trim()) throw new Error(friendlyError(lastStatus));
        if (!ok) setNote(`This reply may be incomplete: ${friendlyError(lastStatus)}`);
        else if (fixed) setNote(`Fixed ${fixed} automatically.`);
        // A pure out-of-character answer doesn't move the story, so memory stays as it is.
        const asked = base.messages[base.messages.length - 1];
        const pureOoc = !!asked?.ooc && parseBlocks(text).every((b) => b.kind === "ooc");
        if (pureOoc) s = { ...s, messages: s.messages.map((m) => (m.id === gmId ? { ...m, ooc: true } : m)) };
        commit(s);
        setBusy(false);
        box.current?.focus();
        void runLedger(s, pureOoc);
      } catch (e) {
        commit(base);
        setError(e instanceof Error && e.message ? e.message : "The Game Master couldn't respond.");
        setBusy(false);
      }
    },
    [commit, runLedger],
  );

  useEffect(() => {
    const s = getStory(storyId) ?? null;
    ref.current = s;
    setStory(s);
    if (s && s.messages.length === 0 && !started.current) {
      started.current = true;
      void generate(s);
    }
  }, [storyId, generate]);

  // Real pictures: look up official art / real places for anything new; AI picture only as a fallback.
  const resolving = useRef(new Set<string>());
  useEffect(() => {
    if (!story || visualSettings(story).intensity === "off") return;
    const todo = pendingPictures(story).filter((r) => !resolving.current.has(r.key)).slice(0, 20);
    if (!todo.length) {
      if (needsAiOnly(story)) commit(applyPictures(story, []));
      return;
    }
    todo.forEach((r) => resolving.current.add(r.key));
    void findPictures({ data: { fandom: story.fandom, wiki: story.wiki || undefined, items: todo.slice(0, 20) } })
      .catch(() => ({ results: todo.map((r) => ({ key: r.key, url: null, source: null })) }))
      .then(({ results }) => {
        todo.forEach((r) => resolving.current.delete(r.key));
        const cur = ref.current;
        if (cur && cur.id === story.id) commit(applyPictures(cur, results));
      });
  }, [story, commit]);

  // Keep the newest words in view while they appear, unless the reader scrolled up.
  useEffect(() => {
    const el = scroller.current;
    const content = inner.current;
    if (!el || !content) return;
    const onScroll = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    };
    el.addEventListener("scroll", onScroll);
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(content);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [story === undefined || story === null]);

  function send() {
    const cur = ref.current;
    const text = input.trim();
    if (!cur || !text || busy) return;
    setInput("");
    setOoc(false);
    void generate({ ...cur, messages: [...cur.messages, { id: uid(), role: "user", text, ...(ooc ? { ooc: true } : {}) }] });
  }

  function answerOoc() {
    setOoc(true);
    box.current?.focus();
  }

  function regenerate() {
    const cur = ref.current;
    if (!cur || busy) return;
    let keep = cur.messages.length;
    while (keep && cur.messages[keep - 1]?.role === "gm") keep--;
    // memory from the discarded reply is undone too
    void generate(rewindTo(cur, keep));
  }

  /** Go back to this message: everything after it (and what memory learned from it) is undone. */
  function rewind(m: Msg) {
    const cur = ref.current;
    if (!cur || busy) return;
    const i = cur.messages.findIndex((x) => x.id === m.id);
    if (i < 0) return;
    const later = cur.messages.length - i - 1;
    if (m.role === "user") {
      if (!confirm(`Rewind to this message so you can rewrite it? It and ${later} later message${later === 1 ? "" : "s"} will be removed.`)) return;
      commit(rewindTo(cur, i));
      setInput(m.text);
      setOoc(!!m.ooc);
      box.current?.focus();
    } else {
      if (!later) return;
      if (!confirm(`Rewind to here? ${later} later message${later === 1 ? "" : "s"} will be removed, and memory goes back to this point.`)) return;
      commit(rewindTo(cur, i + 1));
    }
    setActiveMsg(null);
  }

  /** Start a separate copy of the story that continues from this message. The original stays as it is. */
  function branch(m: Msg) {
    const cur = ref.current;
    if (!cur || busy) return;
    const i = cur.messages.findIndex((x) => x.id === m.id);
    if (i < 0) return;
    const b = branchFrom(cur, m.role === "user" ? i : i + 1, uid(), loadStories());
    putStory(b);
    setActiveMsg(null);
    if (m.role === "user") setInput(m.text);
    void navigate({ to: "/story/$storyId", params: { storyId: b.id } });
  }

  function editMsg(m: Msg) {
    const cur = ref.current;
    if (!cur) return;
    const t = prompt("Edit message", m.text);
    if (t == null) return;
    commit({ ...cur, messages: cur.messages.map((x) => (x.id === m.id ? { ...x, text: t } : x)) });
  }

  function deleteMsg(m: Msg) {
    const cur = ref.current;
    if (!cur) return;
    commit({ ...cur, messages: cur.messages.filter((x) => x.id !== m.id) });
  }

  if (story === undefined) return <div className="min-h-screen bg-background" />;
  if (story === null)
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background">
        <p>Story not found.</p>
        <Link to="/" className="text-primary underline">Back home</Link>
      </div>
    );

  const lastGmId = [...story.messages].reverse().find((m) => m.role === "gm")?.id;
  const player = story.cast?.find((c) => c.isPlayer);
  const cover = story.cover || undefined;
  const imagesOn = visualSettings(story).intensity !== "off";
  const chapterAt = new Map(story.chapters.map((c, i) => [c.endsAt ?? -1, { c, i }]));

  return (
    <div className="bg-hero flex h-[100dvh] flex-col bg-background">
      <header className="flex items-center gap-3 border-b border-border bg-background/80 px-3 py-3 backdrop-blur">
        <Link to="/" aria-label="Back" className="p-1 text-muted-foreground"><ArrowLeft className="h-5 w-5" /></Link>
        {imagesOn && <Pic src={cover} alt="" className="h-10 w-10 shrink-0 rounded-lg" />}
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-xl font-bold leading-tight">{story.title}</div>
          <div className="truncate text-xs text-muted-foreground">
            {story.branchOf && <span className="text-accent"><GitBranch className="mr-0.5 inline h-3 w-3" />Branch · </span>}
            {story.hud.chapter} · {story.hud.location}
            {syncing > 0 && <span className="animate-pulse"> · updating memory…</span>}
          </div>
        </div>
        <button onClick={() => setPanel(true)} className="flex items-center gap-1 rounded-full bg-secondary px-3 py-1.5 text-sm">
          <BookOpen className="h-4 w-4" /> Story
        </button>
      </header>

      <main ref={scroller} className="flex-1 overflow-y-auto px-4 py-4">
        <div ref={inner} className="mx-auto max-w-2xl space-y-5">
          {imagesOn && <button onClick={() => cover && setZoom(cover)} className="block w-full overflow-hidden rounded-2xl border border-border text-left">
            <Pic src={cover} alt={story.title} className="aspect-video w-full" />
            <div className="bg-card px-4 py-3">
              <div className="text-xs uppercase tracking-widest text-accent">{story.fandom}</div>
              <div className="font-display text-2xl font-bold">{story.title}</div>
            </div>
          </button>}

          {story.messages.map((m, idx) => (
            <div key={m.id} className="space-y-5">
              {m.role === "user" ? (
                <div className="flex items-end justify-end gap-2">
                  {activeMsg === m.id && !busy && <MsgActions onEdit={() => editMsg(m)} onDelete={() => deleteMsg(m)} onRewind={() => rewind(m)} onBranch={() => branch(m)} />}
                  {m.ooc ? (
                    <button onClick={() => setActiveMsg(activeMsg === m.id ? null : m.id)} className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-sm border border-dashed border-accent/70 bg-secondary/60 px-4 py-2.5 text-left text-sm">
                      <span className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-accent">OOC · to the GM</span>
                      {m.text}
                    </button>
                  ) : (
                    <button onClick={() => setActiveMsg(activeMsg === m.id ? null : m.id)} className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-user-bubble px-4 py-2.5 text-left text-user-bubble-foreground">
                      {m.text}
                    </button>
                  )}
                  {imagesOn && visualSettings(story).intensity !== "minimal" && player && <Avatar src={player.portrait} name={player.name} size="sm" />}
                </div>
              ) : (
                <div onClick={() => setActiveMsg(activeMsg === m.id ? null : m.id)}>
                  {imagesOn && m.scene && (
                    <figure className="mb-4 overflow-hidden rounded-2xl border border-border" onClick={(e) => { e.stopPropagation(); if (m.scene?.image) setZoom(m.scene.image); }}>
                      <Pic src={m.scene.image} alt={m.scene.caption} className="aspect-video w-full" />
                      <figcaption className="bg-card px-3 py-2 text-xs text-muted-foreground">
                        <span className="font-semibold uppercase tracking-widest text-accent">Scene · </span>{m.scene.caption}
                      </figcaption>
                    </figure>
                  )}
                  <GmText msg={m} story={story} typing={m.id === typingId} onZoom={setZoom} onAnswer={answerOoc} />
                  {activeMsg === m.id && !busy && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {m.id === lastGmId && (
                        <button onClick={regenerate} className="flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-xs"><RotateCcw className="h-3 w-3" /> Regenerate</button>
                      )}
                      <MsgActions onEdit={() => editMsg(m)} onDelete={() => deleteMsg(m)} onRewind={m.id === story.messages[story.messages.length - 1]?.id ? undefined : () => rewind(m)} onBranch={() => branch(m)} />
                    </div>
                  )}
                </div>
              )}
              {chapterAt.has(idx + 1) && <ChapterCard {...chapterAt.get(idx + 1)!} onZoom={setZoom} imagesOn={imagesOn} />}
            </div>
          ))}
          {note && !error && (
            <div className="rounded-xl border border-border p-2 text-xs text-muted-foreground" onAnimationEnd={() => undefined}>
              {note} <button className="underline" onClick={() => setNote("")}>OK</button>
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-destructive p-3 text-sm text-destructive">
              {error} <button className="underline" onClick={regenerate}>Retry</button>
            </div>
          )}
        </div>
      </main>

      <form
        onSubmit={(e) => { e.preventDefault(); send(); }}
        className="border-t border-border bg-background/90 px-3 py-3 backdrop-blur"
      >
        {ooc && (
          <div className="mx-auto mb-2 max-w-2xl text-xs text-accent">
            Out of character: ask the GM anything, or answer their question. The story won't move until you write in character again.
          </div>
        )}
        <div className="mx-auto flex max-w-2xl items-end gap-2">
          <button
            type="button"
            onClick={() => setOoc(!ooc)}
            aria-pressed={ooc}
            aria-label="Talk out of character"
            className={`flex h-12 shrink-0 items-center justify-center rounded-full px-3 text-xs font-bold tracking-widest ${ooc ? "bg-accent text-accent-foreground" : "bg-secondary text-muted-foreground"}`}
          >
            OOC
          </button>
          <textarea
            ref={box}
            autoFocus
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && window.innerWidth > 768) { e.preventDefault(); send(); } }}
            placeholder={ooc ? "Ask or tell the GM…" : "What do you do?"}
            className={`max-h-40 min-h-[48px] min-w-0 flex-1 resize-none rounded-2xl border bg-card px-4 py-3 text-base outline-none focus:border-ring ${ooc ? "border-dashed border-accent" : "border-input"}`}
          />
          <button disabled={busy || !input.trim()} aria-label="Send" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40">
            <Send className="h-5 w-5" />
          </button>
        </div>
      </form>

      {panel && <StoryPanel story={story} onClose={() => setPanel(false)} onChange={commit} onZoom={setZoom} />}
      {zoom && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/90 p-4" onClick={() => setZoom(null)}>
          <ZoomImg src={zoom} />
        </div>
      )}
    </div>
  );
}

function ZoomImg({ src }: { src: string }) {
  const url = usePictureUrl(src);
  if (!url) return <p className="text-muted-foreground">This picture is still being painted…</p>;
  return <img src={url} alt="" className="max-h-full max-w-full rounded-2xl" />;
}

function GmText({ msg, story, typing, onZoom, onAnswer }: { msg: Msg; story: Story; typing: boolean; onZoom: (u: string) => void; onAnswer: () => void }) {
  const text = useTypewriter(msg.text, typing);
  if (!msg.text) return <span className="animate-pulse font-display text-[1.2rem] text-muted-foreground">The world stirs…</span>;
  return <Blocks blocks={parseBlocks(text)} story={story} onZoom={onZoom} onAnswer={typing ? undefined : onAnswer} visuals={visibleVisuals(story, msg.visuals ?? [])} fullText={text} />;
}

function Blocks({ blocks, story, onZoom, onAnswer, visuals = [], fullText = "" }: { blocks: Block[]; story: Story; onZoom: (u: string) => void; onAnswer?: (() => void) | undefined; visuals?: ReplyVisual[]; fullText?: string }) {
  const mode = visualSettings(story).intensity;
  const seenSpeakers = new Set<string>();
  const attached = (i: number) => mode === "off" ? null : visuals.filter((v) => visualBlockIndex(fullText, v.anchor) === i).map((v) => <ContextPicture key={v.key} visual={v} onZoom={onZoom} />);
  return (
    <div className="space-y-4">
      {blocks.map((b, i) =>
        b.kind === "narration" ? (
          <div key={i}><p className="whitespace-pre-wrap font-display text-[1.2rem] leading-relaxed">{renderText(b.text)}</p>{attached(i)}</div>
        ) : b.kind === "speech" ? (
          <div key={i}><SpeechBlock speaker={b.speaker} text={b.text} member={findCast(story.cast, b.speaker)} onZoom={onZoom} showPortrait={mode !== "off" && mode !== "minimal" && !seenSpeakers.has(b.speaker) && !!seenSpeakers.add(b.speaker)} />{attached(i)}</div>
        ) : b.kind === "ooc" ? (
          <section key={i} className="rounded-2xl border border-dashed border-accent/70 bg-secondary/60 p-3 text-sm">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-accent">
              <MessageCircleQuestion className="h-3.5 w-3.5" /> OOC · Game Master
            </div>
            <p className="whitespace-pre-wrap">{renderText(b.text)}</p>
            {attached(i)}
            {onAnswer && (
              <button type="button" onClick={(e) => { e.stopPropagation(); onAnswer(); }} className="mt-2 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-foreground">
                Answer out of character
              </button>
            )}
          </section>
        ) : (
          <section key={i} className="rounded-2xl border border-dashed border-accent/60 bg-secondary/40 p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-accent">
              <Globe2 className="h-3.5 w-3.5" /> Meanwhile{b.place ? ` · ${b.place}` : ""}
            </div>
            {b.blocks.length ? (
              <Blocks blocks={b.blocks} story={story} onZoom={onZoom} visuals={visuals.filter((v) => b.blocks.some((block) => "text" in block && block.text.includes(v.anchor)))} fullText={b.blocks.map((block) => "text" in block ? block.text : "").join("\n\n")} />
            ) : (
              <span className="animate-pulse text-sm text-muted-foreground">Elsewhere…</span>
            )}
            <p className="mt-3 text-[11px] italic text-muted-foreground">Your character doesn't know this.</p>
          </section>
        ),
      )}
    </div>
  );
}

function SpeechBlock({ speaker, text, member, onZoom, showPortrait }: { speaker: string; text: string; member?: CastMember | undefined; onZoom: (u: string) => void; showPortrait: boolean }) {
  return (
    <div className="flex gap-3 rounded-2xl border border-border bg-card/60 p-3">
      {showPortrait && <Button variant="ghost" aria-label={`Expand ${member?.name ?? speaker} portrait`} type="button" onClick={(e) => { e.stopPropagation(); if (member?.portrait) onZoom(member.portrait); }} className="h-auto shrink-0 self-start p-0">
        <Avatar src={member?.portrait} name={member?.name ?? speaker} />
      </Button>}
      <div className="min-w-0 flex-1">
        <div className="text-xs font-bold uppercase tracking-widest text-primary">{member?.name ?? speaker}</div>
        <p className="whitespace-pre-wrap font-display text-[1.15rem] leading-relaxed">{renderText(text)}</p>
      </div>
    </div>
  );
}

function ChapterCard({ c, i, onZoom, imagesOn }: { c: Story["chapters"][number]; i: number; onZoom: (u: string) => void; imagesOn: boolean }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-accent/50 bg-card">
      {imagesOn && c.image && (
        <button className="block w-full" onClick={() => onZoom(c.image!)}>
          <Pic src={c.image} alt={c.title} className="aspect-video w-full" />
        </button>
      )}
      <div className="p-4">
        <div className="text-xs font-semibold uppercase tracking-widest text-accent">Chapter {i + 1} completed</div>
        <div className="font-display text-xl font-bold">{c.title}</div>
      </div>
    </div>
  );
}

function MsgActions({ onEdit, onDelete, onRewind, onBranch }: { onEdit: () => void; onDelete: () => void; onRewind?: (() => void) | undefined; onBranch?: (() => void) | undefined }) {
  return (
    <div className="flex flex-wrap items-center gap-1 self-center">
      {onRewind && (
        <button onClick={(e) => { e.stopPropagation(); onRewind(); }} className="flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-xs"><History className="h-3 w-3" /> Rewind here</button>
      )}
      {onBranch && (
        <button onClick={(e) => { e.stopPropagation(); onBranch(); }} className="flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-xs"><GitBranch className="h-3 w-3" /> Branch</button>
      )}
      <button onClick={(e) => { e.stopPropagation(); onEdit(); }} aria-label="Edit" className="rounded-full bg-secondary p-1.5"><Pencil className="h-3 w-3" /></button>
      <button onClick={(e) => { e.stopPropagation(); onDelete(); }} aria-label="Delete" className="rounded-full bg-secondary p-1.5"><Trash2 className="h-3 w-3" /></button>
    </div>
  );
}

function StoryPanel({ story, onClose, onChange, onZoom }: { story: Story; onClose: () => void; onChange: (s: Story) => void; onZoom: (u: string) => void }) {
  const [tab, setTab] = useState<"status" | "cast" | "world" | "lore" | "memory" | "chapters" | "canon" | "visuals">("status");
  const h = story.hud;
  const cast = story.cast ?? [];
  const setMember = (id: string, patch: Partial<CastMember>) =>
    onChange({ ...story, cast: cast.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const cover = story.cover || undefined;
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-background/60 backdrop-blur-sm" onClick={onClose}>
      <div className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t border-border bg-card p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-2xl font-bold">{story.title}</h2>
          <button onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="mb-4 flex gap-2 overflow-x-auto">
          {(["status", "cast", "world", "lore", "memory", "chapters", "canon", "visuals"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`rounded-full px-4 py-1.5 text-sm capitalize ${tab === t ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>{t}</button>
          ))}
        </div>
        {tab === "status" && (
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="col-span-2 overflow-hidden rounded-xl bg-secondary">
              <button className="block w-full" onClick={() => cover && onZoom(cover)}><Pic src={cover} alt="Story cover" className="aspect-video w-full" /></button>
              <div className="flex items-center justify-between gap-2 p-3">
                <dt className="text-xs text-muted-foreground">Story cover</dt>
                <PictureControls
                  maxUpload={1024}
                  onReroll={() => onChange({ ...story, coverSource: "ai", cover: sceneUrl(story, `${story.title}, ${story.fandom}`, Math.floor(Math.random() * 1e6)) })}
                  onSet={(u) => onChange({ ...story, coverSource: "upload", cover: u })}
                />
              </div>
            </div>
            {[["Location", h.location], ["Time", h.time], ["Chapter", h.chapter], ["Condition", h.condition]].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-secondary p-3"><dt className="text-xs text-muted-foreground">{k}</dt><dd>{v}</dd></div>
            ))}
            <div className="col-span-2 rounded-xl bg-secondary p-3"><dt className="text-xs text-muted-foreground">Nearby</dt><dd>{h.nearby.join(", ") || "—"}</dd></div>
            <div className="col-span-2 rounded-xl bg-secondary p-3"><dt className="text-xs text-muted-foreground">Active threads</dt><dd><ul className="list-disc pl-4">{h.threads.map((t) => <li key={t}>{t}</li>)}</ul>{!h.threads.length && "—"}</dd></div>
          </dl>
        )}
        {tab === "cast" && (
          <ul className="space-y-3 text-sm">
            {!cast.length && <p className="text-muted-foreground">Characters appear here when they first speak.</p>}
            {cast.map((c) => (
              <li key={c.id} className="flex gap-3 rounded-xl bg-secondary p-3">
                <button onClick={() => onZoom(c.portrait)} className="self-start"><Avatar src={c.portrait} name={c.name} size="lg" /></button>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="font-display text-lg font-bold leading-tight">{c.name}{c.isPlayer && <span className="ml-2 rounded bg-primary px-1.5 text-[10px] uppercase text-primary-foreground">You</span>}</div>
                  <p className="text-muted-foreground">{c.look || "—"}</p>
                  <PictureControls
                    onReroll={() => setMember(c.id, { custom: false, source: "ai", portrait: portraitUrl(story, c.name, c.look, seedFrom(c.name) + Math.floor(Math.random() * 1e5)) })}
                    onSet={(u) => setMember(c.id, { custom: true, source: "upload", portrait: u })}
                  />
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="text-muted-foreground">{c.source === "wiki" ? "Official art" : c.source === "upload" ? "Your picture" : c.source === "ai" ? "AI picture" : "Finding picture…"}</span>
                    {c.source !== "wiki" && (
                      <button className="text-primary underline" onClick={() => setMember(c.id, { custom: false, canon: true, source: undefined })}>Find real picture</button>
                    )}
                  </div>
                  <button
                    className="text-xs text-primary underline"
                    onClick={() => {
                      const t = prompt(`How does ${c.name} look?`, c.look);
                      if (t == null || t.trim() === c.look) return;
                      setMember(c.id, {
                        look: t.trim(),
                        pastLooks: [...(c.pastLooks ?? []), c.look],
                        portrait: c.custom || c.source !== "ai" ? c.portrait : portraitUrl(story, c.name, t.trim()),
                      });
                    }}
                  >
                    Edit appearance
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {tab === "memory" && (
          <ul className="space-y-2 text-sm">
            {!story.facts.length && <p className="text-muted-foreground">Facts appear here as the story unfolds.</p>}
            {story.facts.map((f) => (
              <li key={f.id} className="flex items-start gap-2 rounded-xl bg-secondary p-3">
                <span className={`mt-0.5 rounded px-1.5 text-[10px] uppercase ${f.level === "confirmed" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{f.level}</span>
                <span className="flex-1">{f.text}</span>
                <button aria-label="Edit fact" onClick={() => { const t = prompt("Edit fact", f.text); if (t) onChange({ ...story, facts: story.facts.map((x) => (x.id === f.id ? { ...x, text: t } : x)) }); }}><Pencil className="h-3.5 w-3.5" /></button>
                <button aria-label="Delete fact" onClick={() => onChange({ ...story, facts: story.facts.filter((x) => x.id !== f.id) })}><Trash2 className="h-3.5 w-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
        {tab === "chapters" && (
          <div className="space-y-3 text-sm">
            {story.chapters.map((c, i) => (
              <div key={i} className="overflow-hidden rounded-xl bg-secondary">
                {c.image && <button className="block w-full" onClick={() => onZoom(c.image!)}><Pic src={c.image} alt={c.title} className="aspect-video w-full" /></button>}
                <div className="p-3">
                  <div className="font-display text-lg font-bold">Chapter {i + 1}: {c.title}</div>
                  <p className="whitespace-pre-wrap text-muted-foreground">{c.summary}</p>
                  <div className="mt-2">
                    <PictureControls
                      maxUpload={1024}
                      onReroll={() => onChange({ ...story, chapters: story.chapters.map((x, j) => (j === i ? { ...x, image: sceneUrl(story, x.title, Math.floor(Math.random() * 1e6)) } : x)) })}
                      onSet={(u) => onChange({ ...story, chapters: story.chapters.map((x, j) => (j === i ? { ...x, image: u } : x)) })}
                    />
                  </div>
                </div>
              </div>
            ))}
            <div className="rounded-xl border border-border p-3"><div className="text-xs text-muted-foreground">Current checkpoint (in progress)</div><p>{story.checkpoint || "—"}</p></div>
          </div>
        )}
        {tab === "visuals" && <VisualPreferences story={story} onChange={onChange} />}
        {tab === "world" && <WorldTab story={story} />}
        {tab === "lore" && <LoreTab story={story} />}
        {tab === "canon" && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{story.canon}</p>}
      </div>
    </div>
  );
}

function WorldTab({ story }: { story: Story }) {
  const [spoilers, setSpoilers] = useState(false);
  const off = story.world?.offscreen ?? [];
  const up = story.world?.upcoming ?? [];
  const intel = story.world?.intel ?? [];
  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-widest text-accent">Elsewhere, right now</div>
        {!off.length && <p className="text-muted-foreground">The wider world fills in after the first few replies.</p>}
        <ul className="space-y-2">
          {off.map((x) => (
            <li key={x} className="rounded-xl bg-secondary p-3">{x}</li>
          ))}
        </ul>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-widest text-accent">{spoilers && story.world?.arc ? `Now: ${story.world.arc}` : "Coming on the timeline"}</span>
          <button onClick={() => setSpoilers(!spoilers)} className="rounded-full bg-secondary px-3 py-1 text-xs">
            {spoilers ? "Hide" : "Show spoilers"}
          </button>
        </div>
        {spoilers ? (
          up.length ? (
            <ol className="list-decimal space-y-2 pl-5">{up.map((x) => <li key={x}>{x}</li>)}</ol>
          ) : (
            <p className="text-muted-foreground">Nothing planned yet.</p>
          )
        ) : (
          <p className="text-muted-foreground">{up.length} upcoming event{up.length === 1 ? "" : "s"} hidden.</p>
        )}
      </div>
      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-widest text-accent">Hidden intelligence</div>
        {spoilers ? (
          intel.length ? (
            <ul className="space-y-2">{intel.map((x) => <li key={x} className="rounded-xl bg-secondary p-3">{x}</li>)}</ul>
          ) : (
            <p className="text-muted-foreground">No secret records yet.</p>
          )
        ) : (
          <p className="text-muted-foreground">{intel.length} secret record{intel.length === 1 ? "" : "s"} hidden.</p>
        )}
      </div>
      <p className="text-xs italic text-muted-foreground">Your character only knows what they've seen or heard.</p>
    </div>
  );
}

function LoreTab({ story }: { story: Story }) {
  const [secrets, setSecrets] = useState(false);
  const seeds = story.seeds ?? [];
  const open = seeds.filter((s) => s.status !== "revealed");
  const done = seeds.filter((s) => s.status === "revealed");
  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-widest text-accent">Details you noticed</span>
          <button onClick={() => setSecrets(!secrets)} className="rounded-full bg-secondary px-3 py-1 text-xs">
            {secrets ? "Hide secrets" : "Show secrets"}
          </button>
        </div>
        {!open.length && <p className="text-muted-foreground">Small details with hidden meaning collect here as the story goes on.</p>}
        <ul className="space-y-2">
          {open.map((s) => (
            <li key={s.id} className="space-y-1 rounded-xl bg-secondary p-3">
              <div className="flex items-start gap-2">
                <span className={`mt-0.5 shrink-0 rounded px-1.5 text-[10px] uppercase ${s.status === "hinted" ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>{s.status === "hinted" ? "Clues found" : "Unexplained"}</span>
                <span className="flex-1">{s.seen}</span>
              </div>
              <p className="text-xs text-muted-foreground">Noticed in chapter {s.plantedChapter}{s.hints.length ? ` · ${s.hints.length} clue${s.hints.length === 1 ? "" : "s"} since` : ""}</p>
              {secrets && (
                <>
                  {s.hints.map((h) => <p key={h} className="border-l-2 border-accent pl-2 text-xs text-muted-foreground">{h}</p>)}
                  <p className="rounded-lg border border-dashed border-border p-2 text-xs italic">Secret: {s.truth}</p>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      {done.length > 0 && (
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-widest text-accent">Revealed</div>
          <ul className="space-y-2">
            {done.map((s) => (
              <li key={s.id} className="rounded-xl bg-secondary p-3">
                <p>{s.seen}</p>
                <p className="mt-1 font-semibold text-primary">→ {s.truth}</p>
                <p className="mt-1 text-xs text-muted-foreground">Chapter {s.plantedChapter} → revealed in chapter {s.revealedChapter ?? "?"}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs italic text-muted-foreground">Secrets stay hidden from your character until the story uncovers them.</p>
    </div>
  );
}
