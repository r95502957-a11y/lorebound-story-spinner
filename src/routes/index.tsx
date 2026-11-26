import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Download, FileText, Plus, Trash2, Upload } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { putStory } from "@/lib/rp";
import { analyzeImport } from "@/lib/rp.functions";
import { deliverFile, exportJson, parseExport, printPdf, safeName, storyFromAnalysis } from "@/lib/transfer";
import { deleteStory, loadStories, type Story } from "@/lib/rp";
import { sceneUrl } from "@/lib/visuals";
import { Pic } from "@/components/visuals";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Absolute RP — Your stories" },
      { name: "description", content: "Canon-accurate AI roleplay with a Game Master that never forgets." },
      { property: "og:title", content: "Absolute RP — Your stories" },
      { property: "og:description", content: "Canon-accurate AI roleplay with a Game Master that never forgets." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Home,
});

function Home() {
  const [stories, setStories] = useState<Story[] | null>(null);
  useEffect(() => setStories(loadStories()), []);
  const analyze = useServerFn(analyzeImport);
  const [busy, setBusy] = useState(false);
  async function onImport(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    try {
      const text = await f.text();
      let story = parseExport(text);
      if (!story) {
        const r = await analyze({ data: { text: text.slice(0, 200000) } });
        if (!r.result) throw new Error(r.error ?? "failed");
        story = storyFromAnalysis(JSON.parse(r.result));
      }
      putStory(story);
      setStories(loadStories());
    } catch {
      alert("Couldn't import that file. Use a .json export or a text file of the RP.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="bg-hero min-h-screen px-4 pb-24 pt-10">
      <div className="mx-auto max-w-2xl">
        <h1 className="font-display text-5xl font-bold text-primary">Absolute RP</h1>
        <p className="mt-2 text-muted-foreground">You control your character. The world remembers everything.</p>

        <Link
          to="/new"
          className="mt-8 flex items-center justify-center gap-2 rounded-2xl bg-primary px-5 py-4 text-lg font-semibold text-primary-foreground shadow-lg transition-transform active:scale-95"
        >
          <Plus className="h-5 w-5" /> New story
        </Link>

        <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-border bg-card px-5 py-3 font-semibold">
          <Upload className="h-4 w-4" /> {busy ? "Reading your RP…" : "Import RP (file, chat log or notes)"}
          <input type="file" accept=".json,.txt,.md,.html,.log,text/*" className="hidden" disabled={busy}
            onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = ""; }} />
        </label>

        <div className="mt-8 space-y-3">
          {stories?.length === 0 && (
            <p className="text-center text-muted-foreground">No stories yet. Start your first one!</p>
          )}
          {stories?.map((s) => {
            const last = s.messages[s.messages.length - 1];
            return (
              <div key={s.id} className="flex items-stretch gap-2 overflow-hidden rounded-2xl border border-border bg-card">
                <Link to="/story/$storyId" params={{ storyId: s.id }} className="flex min-w-0 flex-1 items-center gap-3 p-3">
                  <Pic
                    src={s.cover || (s.coverSource ? sceneUrl(s, `${s.title}, ${s.fandom}`) : undefined)}
                    alt=""
                    className="h-20 w-20 shrink-0 rounded-xl"
                  />
                  <div className="min-w-0 flex-1">
                  <div className="text-xs uppercase tracking-widest text-accent">{s.fandom}</div>
                  {s.branchOf && (
                    <div className="text-xs text-muted-foreground">Branch of {s.branchOf.title} · from message {s.branchOf.at}</div>
                  )}
                  <div className="font-display text-2xl font-bold">{s.title}</div>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{last?.text.replace(/\*/g, "") ?? "…"}</p>
                  </div>
                </Link>
                <button aria-label="Export story file" className="px-2 text-muted-foreground hover:text-primary"
                  onClick={() => void deliverFile(new Blob([exportJson(s)], { type: "application/json" }), `${safeName(s.title)}.json`)}>
                  <Download className="h-4 w-4" />
                </button>
                <button aria-label="Export story as PDF" className="px-2 text-muted-foreground hover:text-primary" onClick={() => printPdf(s)}>
                  <FileText className="h-4 w-4" />
                </button>
                <button
                  aria-label="Delete story"
                  className="px-4 text-muted-foreground hover:text-destructive"
                  onClick={() => {
                    if (!confirm(`Delete "${s.title}"?`)) return;
                    deleteStory(s.id);
                    setStories(loadStories());
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}
