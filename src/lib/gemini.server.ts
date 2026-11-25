// Server-only: talks to Google Gemini with the user's own key (GEMINI_API_KEY), falling back to the connector.
const GATEWAY_URL = "https://connector-gateway.lovable.dev/udc_google_gemini";
const GOOGLE_URL = "https://generativelanguage.googleapis.com";

// Fastest first; if Google rate-limits or overloads one, the next is tried (each has its own free quota).
// Thinking is kept minimal where the model allows it: first words arrive in ~1s instead of ~5s.
export type GeminiModel = { model: string; thinking?: "minimal" | "low" };
export const GEMINI_MODELS: GeminiModel[] = [
  { model: "gemini-3.5-flash", thinking: "minimal" },
  { model: "gemini-3.5-flash-lite", thinking: "minimal" },
  { model: "gemini-3.1-flash-lite", thinking: "minimal" },
  { model: "gemini-3.8-flash", thinking: "minimal" },
  { model: "gemini-4-hydrogen" },
  { model: "gemini-flash-latest", thinking: "low" },
];

export type ChatTurn = { role: "user" | "model"; text: string };

export class GeminiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function base() {
  return process.env["GEMINI_API_KEY"] ? GOOGLE_URL : GATEWAY_URL;
}

function headers(): Record<string, string> {
  const own = process.env["GEMINI_API_KEY"];
  if (own) return { "content-type": "application/json", "x-goog-api-key": own };
  const lovable = process.env["LOVABLE_API_KEY"];
  const conn = process.env["UDC_GOOGLE_GEMINI_API_KEY"];
  if (!lovable || !conn) throw new GeminiError(500, "Gemini is not connected.");
  return {
    "content-type": "application/json",
    Authorization: `Bearer ${lovable}`,
    "X-Connection-Api-Key": conn,
  };
}

async function open(
  { model, thinking }: GeminiModel,
  instructions: string,
  turns: ChatTurn[],
  json: boolean,
) {
  const body = {
    safetySettings: SAFETY_OFF,
    systemInstruction: { parts: [{ text: instructions }] },
    contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
    generationConfig: {
      temperature: json ? 0.4 : 1,
      ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}),
      ...(json ? { responseMimeType: "application/json" } : {}),
    },
  };
  // Give up on a model that hasn't started answering in time and move to the next one.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FIRST_BYTE_TIMEOUT_MS);
  try {
    return await fetch(`${base()}/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    if (ctrl.signal.aborted) return new Response("timed out waiting for model", { status: 504 });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const FIRST_BYTE_TIMEOUT_MS = 9000;
// If the first model hasn't answered by then, a backup model starts in parallel; the faster one wins.
const HEDGE_AFTER_MS = 1800;
// A model that just hit its limit is skipped for a while instead of being retried every message.
const COOLDOWN_MS = 90_000;
const cooling = new Map<string, number>();

// Unrestricted fiction: Google's adjustable content filters are switched off (its fixed child-safety filter always stays on).
export const SAFETY_OFF = [
  "HARM_CATEGORY_HARASSMENT",
  "HARM_CATEGORY_HATE_SPEECH",
  "HARM_CATEGORY_SEXUALLY_EXPLICIT",
  "HARM_CATEGORY_DANGEROUS_CONTENT",
].map((category) => ({ category, threshold: "OFF" }));

/** Temporary failures (overload, timeout, rate limit, model retired) → try the next model. */
export function shouldTryNextModel(status: number) {
  return status === 403 || status === 404 || status === 408 || status === 429 || status >= 500;
}

/** Every text Gemini model the key can use, newest first (skips image/audio/embedding-only models). */
export function pickChatModels(names: string[]) {
  const ver = (n: string) => parseFloat(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? "0");
  return names
    .map((n) => n.replace(/^models\//, ""))
    .filter((n) => n.startsWith("gemini") && !/image|tts|audio|embedding|live|robotics|computer-use|transcribe|banana|customtools/.test(n))
    .sort((a, b) => ver(b) - ver(a));
}

let listed: { at: number; models: string[] } | null = null;
let listing: Promise<void> | null = null;
async function allModels(): Promise<GeminiModel[]> {
  if (!listed || Date.now() - listed.at > 3600_000) listing ??= refreshList().finally(() => (listing = null));
  // Very first call only: wait for the full list so there are backups beyond the preferred few.
  if (!listed && listing) await Promise.race([listing, new Promise((r) => setTimeout(r, 1500))]);
  const extra = listed?.models ?? [];
  const seen = new Set(GEMINI_MODELS.map((m) => m.model));
  const all = [...GEMINI_MODELS, ...extra.filter((m) => !seen.has(m) && seen.add(m)).map((model) => ({ model }))];
  const now = Date.now();
  const ready = all.filter((m) => (cooling.get(m.model) ?? 0) < now);
  return ready.length ? [...ready, ...all.filter((m) => !ready.includes(m))] : all;
}

async function refreshList() {
  try {
    {
      const r = await fetch(`${base()}/v1beta/models?pageSize=1000`, { headers: headers() });
      if (r.ok) {
        const j = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
        const names = (j.models ?? [])
          .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
          .map((m) => m.name);
        listed = { at: Date.now(), models: pickChatModels(names) };
      }
    }
  } catch (e) {
    console.error("Gemini model list failed", e);
  }
}

/** Streams text deltas from Gemini, falling back to another model on temporary failures. */
export async function geminiStream(instructions: string, turns: ChatTurn[], json = false) {
  const models = await allModels();
  let lastErr = "";
  let lastStatus = 502;
  let next = 0;
  let stop = false;
  const res = await new Promise<Response | null>((resolve) => {
    let running = 0;
    let done = false;
    const launch = () => {
      if (done || stop || next >= models.length) {
        if (!done && running === 0) { done = true; resolve(null); }
        return;
      }
      const m = models[next++]!;
      running++;
      let hedge: ReturnType<typeof setTimeout> | null = setTimeout(() => { hedge = null; if (!done) launch(); }, HEDGE_AFTER_MS);
      open(m, instructions, turns, json)
        .then(async (r) => {
          if (r.ok && r.body) {
            if (done) { r.body.cancel().catch(() => {}); return; }
            done = true;
            resolve(r);
            return;
          }
          lastStatus = r.status;
          lastErr = await r.text();
          console.error(`Gemini ${m.model} failed [${r.status}]: ${lastErr.slice(0, 300)}`);
          if (r.status === 429 || r.status === 403 || r.status === 404) cooling.set(m.model, Date.now() + COOLDOWN_MS);
          else if (r.status >= 500) cooling.set(m.model, Date.now() + 20_000);
          if (!shouldTryNextModel(r.status) && !(r.status === 400 && /model|thinking|not supported/i.test(lastErr))) stop = true;
        })
        .catch((e) => {
          lastErr = e instanceof Error ? e.message : String(e);
          console.error(`Gemini ${m.model} network error: ${lastErr}`);
        })
        .finally(() => {
          running--;
          if (hedge) { clearTimeout(hedge); hedge = null; }
          if (!done) launch();
        });
    };
    launch();
  });
  if (!res || !res.body) throw new GeminiError(lastStatus, lastErr || "Gemini failed");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  return (async function* () {
    let buf = "";
    let got = false;
    let blocked = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        try {
          const ev = JSON.parse(line.slice(5)) as {
            candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
            promptFeedback?: { blockReason?: string };
          };
          const why = ev.promptFeedback?.blockReason || ev.candidates?.[0]?.finishReason || "";
          if (/SAFETY|PROHIBITED|BLOCK|RECITATION/i.test(why)) blocked = why;
          for (const p of ev.candidates?.[0]?.content?.parts ?? []) {
            if (p.text && !p.thought) { got = true; yield p.text; }
          }
        } catch {
          /* ignore partial lines */
        }
      }
    }
    if (!got && blocked) throw new GeminiError(451, `blocked: ${blocked}`);
  })();
}

/** One full answer; retries on its own when Gemini is busy, cut off, blocked or empty. */
export async function geminiText(instructions: string, input: string, json = false) {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      let text = "";
      for await (const d of await geminiStream(instructions, [{ role: "user", text: input }], json)) text += d;
      if (!text.trim()) throw new GeminiError(204, "empty reply");
      return text;
    } catch (e) {
      last = e;
      const st = e instanceof GeminiError ? e.status : 0;
      if (st === 400 || st === 401) break;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw last;
}
