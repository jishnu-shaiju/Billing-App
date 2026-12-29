# Progress

Read this at the start of every session and continue from "Next".

Old application (read only, never change):
`/media/jishnu/addon/PROJECT/POS/Repo2/POS/supermarket-billing`

## Stage 1: parity list — done, seven lines still open

Done:

- `docs/PARITY.md` written and answered by the owner (29 December 2026).
  The answers table, the developer's decisions and the open questions are at
  its end.
- The owner added dress-shop needs (size, colour, monthly profit, expenses):
  PARITY.md section 22.

Verified, and how:

- The list was checked against the old user manual
  (`public/user-manual.html`), the request list in `src/main/permissions.ts`,
  the table names in `src/main/db/` and `docs/ARCHITECTURE.md`.
- Not verified: the screens in `src/renderer/` were not read one by one. A
  feature that is in neither the manual nor the request list could be
  missing from PARITY.md.

Still open (none blocks stages 2 and 3): Q2 and Q3 printer models, Q4 Vyapar
sample and scope, Q7 where updates are hosted, Q8 meaning of the Google
Drive backup, Q18 size and colour model, Q19 monthly profit and expenses.

## Stage 2: skeleton, core rules, schema v1, data layer — in progress

See the end of this file for the running state.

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
