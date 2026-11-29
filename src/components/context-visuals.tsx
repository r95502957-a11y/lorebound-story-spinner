import { ImageOff, Images, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Pic } from "@/components/visuals";
import { VISUAL_MODES, visualSettings, type ReplyVisual } from "@/lib/context-visuals";
import type { Story } from "@/lib/rp";

export function VisualPreferences({ story, onChange }: { story: Story; onChange: (s: Story) => void }) {
  const settings = visualSettings(story);
  return (
    <section className="space-y-5 text-sm">
      <div className="flex items-center gap-2 font-display text-lg font-semibold"><Images className="h-5 w-5 text-accent" /> Reply pictures</div>
      <div className="space-y-2">
        <label id="visual-intensity-label">Visual intensity</label>
        <Select value={settings.intensity} onValueChange={(value) => {
          const intensity = VISUAL_MODES.find((mode) => mode === value);
          if (intensity) onChange({ ...story, visualSettings: { ...settings, intensity } });
        }}>
          <SelectTrigger aria-labelledby="visual-intensity-label"><SelectValue /></SelectTrigger>
          <SelectContent>{VISUAL_MODES.map((mode) => <SelectItem value={mode} key={mode}><span className="capitalize">{mode}</span></SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-4">
        <label htmlFor="visual-generation">Generate missing illustrations</label>
        <Switch id="visual-generation" checked={settings.generation} disabled={settings.intensity === "off"} onCheckedChange={(generation) => onChange({ ...story, visualSettings: { ...settings, generation } })} />
      </div>
    </section>
  );
}

export function ContextPicture({ visual, onZoom }: { visual: ReplyVisual; onZoom: (src: string) => void }) {
  const fallback = <div className="flex aspect-video w-full items-center justify-center gap-2 bg-secondary px-3 text-xs text-muted-foreground"><ImageOff className="h-4 w-4" /> Picture unavailable</div>;
  return (
    <figure className="my-4 w-full max-w-lg overflow-hidden rounded-lg border border-border">
      {visual.status === "unavailable" ? fallback : visual.image ? (
        <Button variant="ghost" className="relative block h-auto w-full overflow-hidden rounded-none p-0" aria-label={`Expand ${visual.name}`} onClick={(e) => { e.stopPropagation(); onZoom(visual.image); }}>
          <Pic src={visual.image} alt={visual.caption || visual.name} className="aspect-video max-h-72 w-full" fallback={fallback} fit="contain" />
          <Maximize2 className="absolute right-2 top-2 rounded bg-background/80 p-0.5 text-foreground" />
        </Button>
      ) : <div className="flex aspect-video w-full animate-pulse items-center justify-center bg-secondary text-xs text-muted-foreground">Finding picture…</div>}
      <figcaption className="bg-card px-3 py-2 text-xs text-muted-foreground">
        {visual.caption || visual.name}{visual.source === "ai" && <span className="ml-2 text-accent">Illustration</span>}
      </figcaption>
    </figure>
  );
}