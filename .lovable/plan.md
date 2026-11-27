# Hidden NPC Intelligence Records

Your message looks like part of a longer spec (it starts partway through and jumps to section 6). This plan covers what you sent: secret records of enemy plans and of who has studied your character, plus the balancing rule.

## What you'll get
- **Secret plans record:** the GM keeps track of every NPC and faction plan against you or around you, marked active, succeeded or failed, with who is behind it and why. Failed plans make enemies change their approach instead of trying the same thing again.
- **Who knows your habits:** the GM records which NPCs have actually seen your fighting style, routines, weaknesses, favorite tricks or soft spots, and how they found out (watched a fight, heard a report, spied on you). Only those NPCs can use that knowledge against you.
- **Hidden from you:** none of this shows up in your normal HUD or the World tab. It's only visible behind the existing "Show spoilers" switch, so you can peek if you choose to.
- **Balancing rule added to the GM:**
  - Enemies can beat you through preparation, politics or betrayal, but never through knowledge they had no way to get.
  - Psychological pressure, lies and manipulation are allowed, but they never take control of your character's choices. You always decide.
- Nothing else changes, and old saves, exports, rewind and branches keep working.

## Technical details
- `src/lib/prompts.ts`: new `INTEL_RULES` block (plans, learned habits, balancing rule, no mind control) added to `buildContext`. `storyState` gets a GM-only section "NPC SCHEMES & INTEL (player does NOT see this)" listing the records.
- Store the records in the existing world ledger as optional `world.schemes: string[]` ("Who: plan, status, why") and `world.intel: string[]` ("Who knows what about the player, and how they learned it"). This reuses the same store, so saves, exports, `timeline.ts` snapshots and rewind stay compatible. Update the types in `rp.ts` and `timeline.ts`, and make `repair.ts` tolerate a missing value.
- `src/lib/rp.functions.ts`: the memory pass returns the full updated `schemes`/`intel` lists (max 8 each). It records intel only when an exchange shows a plausible way the NPC learned it, marks a plan failed or succeeded only after an explicit event, and the import analysis fills both fields.
- World tab: show both lists only behind "Show spoilers".
- Tests: add a small test that merging or rewinding keeps `schemes`/`intel` and that old saves without them still load.
