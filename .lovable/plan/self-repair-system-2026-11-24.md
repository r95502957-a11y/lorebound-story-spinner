# Self-repair system

Goal: the app fixes problems on its own, and when it truly can't, it shows a clear message saying exactly what went wrong and what to do.

## What will repair itself

1. **Story replies (Game Master)**
   - Gemini busy, out of limit, timed out, or connection dropped: retry on its own up to 3 times with short waits (and the model switching already in place) before showing anything.
   - Empty reply: retry automatically once with the same message.
   - Reply cut off mid-way (connection lost): keep what arrived and ask Gemini to continue from that exact point, instead of the "story was interrupted" note.
   - Blocked/refused reply from Google: retry with another model.

2. **Memory update (facts, HUD, chapters, hidden details)**
   - If the background memory step fails or returns broken data, retry up to 2 more times.
   - If still failing, remember that it's pending and run it again after your next message, so nothing gets lost.
   - Broken pieces of returned data (wrong types, missing fields) are cleaned up instead of crashing.

3. **Saved stories**
   - On load, every story is checked and repaired: missing lists filled in, broken messages removed, a half-written empty Game Master reply removed, duplicate IDs fixed.
   - If the saved data is unreadable, a backup copy (kept automatically on every save) is restored instead of showing an empty home page.
   - Storage full: old picture caches and old snapshots are trimmed automatically, then saving is tried again before warning you.

4. **Campaign building and import**
   - Canon notes or file reading fails: retry automatically before giving up.

5. **Page crashes**
   - If a page crashes, it reloads the story once by itself; if it crashes again, it shows a clear message with a "Repair and reload" button.

## When it can't fix it — clear messages

Instead of vague errors, you'll see a specific one, for example:
- "All Gemini models have hit their free limit. It resets in about a minute — tap Retry."
- "Your Gemini key was rejected (invalid or expired). Add a new key."
- "No internet connection. Your story is saved; tap Retry when you're back online."
- "Google blocked this reply on every model. Try rewording your message."
- "Device storage is full even after cleanup. Export and remove an old story."
- "Memory update failed 3 times; it will retry after your next message."

A small note like "Fixed a connection hiccup automatically" appears briefly when a repair happened, so you know.

Nothing else about the story rules, memory, speed or models changes.

## Technical details

- `gemini.server.ts`: classify final failures into codes (`rate_limit`, `bad_key`, `blocked`, `overloaded`, `network`, `empty`) and throw `GeminiError` with code; detect `promptFeedback.blockReason` / `finishReason: SAFETY` and fall to next model.
- `/api/gm`: return JSON-coded error messages per code; on mid-stream failure emit a marker so the client can request continuation.
- New `src/lib/repair.ts` (pure): `repairStory`, `repairStories`, `withRetry`, `friendlyError(code)`; unit tests in `src/test/repair.test.ts` (retry counts, story repair cases, error messages).
- `rp.ts`: run `repairStories` in `loadStories`; keep backup key on save; restore on parse failure; trim on quota error then retry.
- Story page: wrap `generate` in auto-retry + continuation; `runLedger` retries and sets `story.pendingLedger` to rerun next turn; route error boundary with one auto-reload.
- `rp.functions.ts`: retry wrapper on `runText`, return error codes.
