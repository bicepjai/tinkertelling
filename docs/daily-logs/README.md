# Daily Engineering Logs (`docs/daily-logs/`)

Chronological daily activity logs for **Tinkertelling**, recording architecture decisions, engine/story/UI work, review assessments (accepted bugs vs. rejected churn), and verification status.

- **Schedule:** Compiled and finalized automatically every day at **11:50 PM (`50 23 * * *`)** and updated incrementally during active work sessions.
- **Format:** Block diagrams, compact activity tables, key files touched, and open items (zero prose essays).

| Date | Milestone Summary | Commit / State |
| :--- | :--- | :--- |
| [2026-11-30](./2026-11-30.md) | Initial repo (`73dacd8`), scroll-driven 3D stage prototype, `Point → Torus` sample, Beat scroll & Param reset rules, Play/cue foundation | `73dacd8` |
| [2026-12-01](./2026-12-01.md) | Clean semantic `$lib/engine` API (zero Manim naming, zero engine CSS/colors), `/engine` showcase, `/` Riemann zeta hero, build-time Vite MathJax `Formula` design | Working tree |
| [2026-12-02](./2026-12-02.md) | Build-time Vite MathJax `Formula` + `LiveNumber` plugin, parallel Quantum Physics historical transcript extraction (`batch_00`–`batch_19`) | Working tree |
| [2026-12-03](./2026-12-03.md) | NYT single-focus `[Beat Card → Animation → Tinker]` scroll-phase table, 150px smooth Param unwind, 4-control Tinker cap, Desktop & Mobile modes | Working tree |
| [2026-12-04](./2026-12-04.md) | Ocean Coral & Carbon themes, persistent bottom `Scrubber`, dead-code prune, `pulse()` `defaultRateFunc` & 32-bit `hashPathSet` FNV-1a fixes | Working tree |
| [2026-12-05](./2026-12-05.md) | Strict 3-layer split (`$lib/engine` · `$lib/story` · `$lib/ui`), IBM Plex typography isolated in `$lib/ui`, mobile burger nav, `Actor` rigs, `Point({ at })` fix | Working tree |
| [2026-12-06](./2026-12-06.md) | Committed `55dc22c`; configurable per-beat `StoryUIConfig`; removed `carryOver` & browser `<audio>` sync; per-step `transformSteps` & `frameCamera` bounds | `55dc22c` |
| [2026-12-07](./2026-12-07.md) | Theme extensibility audit, Round-3 boundary/engine fixes, scroll-stutter diagnosis (`tickIdle` vs. manual scroll & per-frame MathML), 3-tier morph discussion | Working tree |
| [2026-12-08](./2026-12-08.md) | Eliminated scroll stutter (idle pause + settled MathML), unified 4 scale verbs, `Formula` `\class` key stability, live-center single-shape scale-across-morph | Working tree |
| [2026-12-09](./2026-12-09.md) | Formalized `RenderTier` (`mobile \| desktop \| video`) in `$lib/engine`, committed `72d8873`, replaced `O(N²)` live Group pivot with `O(1)` excursion pivot + `DeckScrollSync` | `72d8873` |
| [2026-12-10](./2026-12-10.md) | Optional-origin `growFrom(shape)`, 4 Hz idle MathML throttle, client-compiled `Deck`/`Stage` runes probe, `knip` + `prettier` + `noUnusedLocals`, 100% `412px` Mobile preview consistency | Working tree |
| [2026-12-11](./2026-12-11.md) | Encapsulated `GroupExcursion` (`Shape` dropped 8 hooks), pre-rotated `Group` release, `S2–S6` cleanups, established zero-churn review rejection rule in `CLAUDE.md` | Working tree |
| [2026-12-12](./2026-12-12.md) | Tightened `AGENTS.md` / `DESIGN.md` / `CLAUDE.md` with mandatory world-`(center, span)` proof gate; rejected bogus `L=0` patch; confirmed `baseScale = s0` discontinuity | Working tree |
| [2026-12-13](./2026-12-13.md) | Daily log archive + 11:50 PM cron, unified `Shape.resolveRestScale()` (`s0`), squashed `79d3fa3` onto `main`, pure block-diagram `DESIGN.md`s + `README.md`s, and `$lib/{engine,ui}` subfolders | `79d3fa3` + working tree |
| [2026-12-14](./2026-12-14.md) | Unified stories under `src/routes/tinkertales/<slug>/`, pruned `/sample` + added orphan-route guard, added `scripts/code_quality.sh`, made `[ Desktop \| Mobile ]` dev-only & site-wide, hardened `CLAUDE.md`/`AGENTS.md` anti-churn docs | `8e510cf`, `70a9377` |
