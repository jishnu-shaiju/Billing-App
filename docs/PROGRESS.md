# Progress

Read this at the start of every session and continue from "Next".

Old application (read only, never change):
`/media/jishnu/addon/PROJECT/POS/Repo2/POS/supermarket-billing`

## Stage 1: parity list — waiting for the owner

Done:

- `docs/PARITY.md` written (29 December 2026): every feature of the old
  application marked keep, drop or ask, with 17 questions at the end.

Verified, and how:

- The list was checked against the old user manual
  (`public/user-manual.html`), the request list in `src/main/permissions.ts`,
  the table names in `src/main/db/` and `docs/ARCHITECTURE.md`.
- Not verified: the screens in `src/renderer/` were not read one by one. A
  feature that is in neither the manual nor the request list could be
  missing from PARITY.md.

Waiting for:

- The owner's answers to Q1–Q17 in PARITY.md. Q1–Q4 were blanks in the brief
  (backup folder, receipt printer, label printer, old data).
- No feature, skeleton or dependency is built or downloaded before that.

## Next

1. Record the answers in PARITY.md (turn every `ask` into keep or drop).
2. Stage 2: monorepo skeleton (`packages/core`, `packages/data`,
   `apps/android`), copy the old `src/shared` rules and tests into
   `packages/core` without the delivery and counter-link parts, schema v1,
   async data layer, tests passing.

## Decisions made without asking

- Marked as drop without a question: several delivery addresses per customer
  and map links (they exist for delivery orders); delivery and packing
  targets for staff; touch-mode switch; keyboard-only helpers.

## Environment notes (29 December 2026)

- Disk `/media/jishnu/addon`: 7.9 GB free of 458 GB. Ask before any large
  download. `npm install` for the monorepo and the Gradle dependencies of
  the Android build will each need an estimate and a yes first.
- Node 18.20.8, npm 10.8.2, no pnpm. Android tools in
  `/media/jishnu/addon/android-tools` (jdk, sdk, gradle-home). No emulator.

## Cannot be tested here

- Bluetooth printing, camera scanning, fingerprint: each will get a checklist
  for a real phone.
