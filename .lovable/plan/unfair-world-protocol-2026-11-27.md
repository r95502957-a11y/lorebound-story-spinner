# Unfair World Protocol

Adds your full "Unfair World Protocol" as a permanent default for every story. Nothing else changes.

## What you'll get
1. **Hidden intentions and deception:** NPCs can lie convincingly, hide their motives, give misleading information, fake loyalty, betray alliances, spread rumors, and pretend to help while chasing their own goals. The narrator never tells you which statements are true.
2. **Psychological warfare:** when you bluff, persuade, intimidate, negotiate or manipulate, each NPC reacts according to their intelligence, personality, experience, knowledge and mood. Some see through it, some misread it, and some pretend not to notice.
3. **NPCs use psychology too:** clever enemies can read your priorities, exploit your impatience, feed you chosen information, or set up situations where every choice costs something. Skill varies, so a shopkeeper is not a mastermind.
4. **No protagonist protection:** you can lose fights, negotiations, alliances and political games. Enemies prepare countermeasures before you arrive, your reputation can be damaged behind your back, and rivals keep advancing their plans while you're busy.
5. **Hidden GM intelligence:** a private record of secret agendas, secret alliances and betrayals, who knows what, who suspects you, who is manipulating whom, which plans are active or have failed, and who has learned your habits and tactics. It is updated every turn and fed to the GM, but hidden from your HUD. You can see it only behind the existing "Show spoilers" switch.
6. **Balancing rule (permanent):** unfair never means arbitrary. Enemies win through preparation, politics or betrayal, never through knowledge they couldn't have discovered. Psychological pressure never takes control of your character's choices. You always decide.

Old saves, exports, imports, rewind and branches keep working.

## Technical details
- `src/lib/prompts.ts`: new `UNFAIR_RULES` block covering sections 1-4 and 6, added to `buildContext`. `storyState` gets a GM-only section "HIDDEN GM INTELLIGENCE (player does NOT know this)" listing the records.
- Records go in the existing world ledger as an optional `world.intel: string[]`. Each entry is a tagged line, e.g. `[agenda] Danzo: ...`, `[alliance]`, `[betrayal]`, `[knows]`, `[suspects]`, `[manipulating]`, `[plan:active|failed|succeeded]`, `[learned-habit]`. This reuses the same store, so snapshots, rewind and exports stay compatible. Update the types in `rp.ts` and `timeline.ts`; `repair.ts` tolerates a missing value.
- `src/lib/rp.functions.ts`: the memory pass returns the full updated `world.intel` (max 16, terse caveman style). Knowledge and suspicion are recorded only with a plausible way the NPC learned it, plan status changes only after an explicit event, and nothing secret goes into player-visible facts or the HUD. The import analysis fills it too.
- World tab: show the intel list only behind "Show spoilers".
- Tests: rewind and branch keep `world.intel`, and old saves without it still load.
