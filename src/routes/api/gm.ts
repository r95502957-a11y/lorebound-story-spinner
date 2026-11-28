import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { friendlyError } from "@/lib/repair";

const Body = z.object({
  instructions: z.string().max(3_000_000),
  messages: z.array(z.object({ role: z.enum(["user", "gm"]), text: z.string().max(400_000) })).max(2000),
});

export const Route = createFileRoute("/api/gm")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const parsed = Body.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return new Response("Your message couldn't be read by the server. Tap Retry; if it repeats, reload the page — your story is saved.", { status: 400 });
        const { geminiStream } = await import("@/lib/gemini.server");
        const { instructions, messages } = parsed.data;
        // Gemini rejects two turns in a row from the same side, so merge them.
        const turns: { role: "user" | "model"; text: string }[] = [];
        for (const m of messages.slice(-80)) {
          if (!m.text.trim()) continue;
          const role = m.role === "user" ? ("user" as const) : ("model" as const);
          const prev = turns[turns.length - 1];
          if (prev && prev.role === role) prev.text += "\n\n" + m.text;
          else turns.push({ role, text: m.text });
        }
        if (turns.length === 0 || turns[0]?.role !== "user")
          turns.unshift({ role: "user", text: "Begin the story with the opening scene." });
        try {
          const stream = await geminiStream(instructions, turns);
          const enc = new TextEncoder();
          const body = new ReadableStream({
            async start(controller) {
              try {
                for await (const d of stream) controller.enqueue(enc.encode(d));
              } catch (err) {
                console.error(err);
                // tells the page the reply was cut off, so it can continue it by itself
                const st = (err as { status?: number }).status ?? 0;
                controller.enqueue(enc.encode(`\u0000CUT:${st}`));
              }
              controller.close();
            },
          });
          return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
        } catch (err) {
          console.error(err);
          const status = (err as { status?: number }).status ?? 500;
          return new Response(friendlyError(status, (err as Error).message ?? ""), { status });
        }
      },
    },
  },
});
