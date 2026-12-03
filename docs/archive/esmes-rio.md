# Esme's Rio: shelved 2026-12-03

Esme: "I actually want to can the esmes rio project for a while; store it safely and remove it."

## Where it is kept
- Git tag `archive/esmes-rio-2026-12-03` and branch `archive/esmes-rio`, both at `eef7852` (publish-1203c, the last live version with the game).
- An offline copy of both: `~/Documents/coding/esmeworld-notes/archive/esmes-rio-2026-12-03.bundle` (`git bundle verify` passes).
- The design notes stay in `~/Documents/coding/esmeworld-notes/` (`rio-design.md`, decisions record).

## What was removed
- `hub/src/rio/` (map, areas, game menu, UI kit), `hub/src/assets/rio/` and `hub/src/assets/rio-ui/` (about 11 MB of art).
- The game page (`farm/FarmPage.tsx`) and its pieces: the companion nook (sidebar and phone), the pop-ins, the farm scene, the sprite drawing, `farm.css`, `e2e/farm.spec.ts`.

## What was kept (so nothing earned is lost)
- The earning engine and its data: `farm/catalogue.ts`, `earning.ts`, `journalFacts.ts`, `state.ts`, `world.ts`, `FarmContext.tsx`, `farmRepo.ts`; the `farm` table, its sync and its place in backups. Rows only the game used (placed, spots, hidden, outfits, visited) stay stored, untouched.
- `assets/farm/manifest.json` (the sticker list) and `fx-sparkle.png` (the tick celebration).

## What replaced it
The Stickers page, `/stickers` (`farm/StickersPage.tsx`): every sticker, grouped by what it's for, earned ones in colour. Old `/farm` links open it.

## To bring Rio back
`git checkout archive/esmes-rio-2026-12-03 -- hub/src/rio hub/src/assets/rio hub/src/assets/rio-ui hub/src/farm hub/src/App.tsx hub/src/ui/AppShell.tsx hub/src/ui/Sidebar.tsx hub/src/ui/areas.ts hub/e2e/farm.spec.ts`, then reconcile with whatever changed since in those shell files. Without network: `git fetch ~/Documents/coding/esmeworld-notes/archive/esmes-rio-2026-12-03.bundle 'refs/tags/*:refs/tags/*'` first.
