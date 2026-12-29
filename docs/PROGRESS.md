# Progress

Read this at the start of every session and continue from "Next". The
owner's instructions are in [BRIEF.md](BRIEF.md); feature decisions and open
questions are in [PARITY.md](PARITY.md).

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

Done:

- Workspace: npm workspaces, `packages/core`, `packages/data`. `apps/android`
  is not made yet.
- `packages/core`: the old `src/shared` copied with its tests. Left out:
  delivery, counters, phone link, customer screen, price checker, Razorpay,
  serial scale, bill reading, WhatsApp number, keyboard helpers, the IPC
  wrapper. `upi.ts` (pay link, UPI ID check) and `scaleWeight.ts` were lifted
  out of dropped files; `priceListHtml.ts` and `settingsDates.ts` came from
  the old main and renderer folders because core tests use them.
- `packages/data`:
  - `driver.ts`: the async `SqlDriver` interface; `serialized()` queues
    transactions on one connection.
  - `drivers/betterSqlite.ts`: adapter for tests and a later desktop.
  - `migrate.ts`: numbered migrations, each in a transaction; refuses data
    from a newer app.
  - `schema/v1.ts`: devices, users, permissions, settings (key and value),
    activity log, categories, products (with style code, size, colour),
    stock movements, customers and their ledger, suppliers and their ledger,
    cash sessions and movements, bill sequences, invoices, items, payments,
    held bills; local tables for the print queue and the backup log.
  - `device.ts`: device id made once per install, bill letter A, B, C…
  - `totals.ts`: check and rebuild of the running totals.

Verified, and how:

- `npm test` in `packages/core`: 82 files, 511 tests pass (Node 18, Vitest).
- `npm test` in `packages/data`: 3 files, 45 tests pass against an in-memory
  SQLite 3.49 through better-sqlite3. They cover the driver (rollback,
  queueing, nesting), migrations (fresh, repeat, later version, failed
  version, newer data, gaps), the phase-two rules on every shop table (UUID
  text id, stamps, soft delete, device id, whole-number money and
  quantities, no stored stock or balance column), stock and both ledgers as
  sums, one open register day per phone, one bill series per phone.
- `tsc` passes for `packages/core/src` and all of `packages/data`.

Not verified / not done yet:

- Nothing has run on Android. The Capacitor SQLite adapter is not written
  (its package is not in the npm cache; needs a download and a yes).
- Old tests set aside until the code they test is ported: `invoiceValidation`
  (goes into the data layer with bill saving), `theme` (reads the old style
  sheet), the loyalty card sheet (needs the Code 128 drawing from the old
  delivery slips), `permissions`, `auth`, `staffPermissions` (the old check
  is by request name; the new one comes with sign-in in stage 3), `escpos`,
  `receiptHtml`, `receiptSavings`, `registerReport`, `sampleReceipt`,
  `upiQr`, `labels`, `backupCrypto`, `phoneSale` (`saleMath`),
  `scanSharpen` (stage 3 and 5).
- Kept core files still mention delivery in places (`types.ts`,
  `dashboardView.ts`, `health.ts`, `staffPermissions.ts`, `reportCatalog.ts`
  and others; about 150 lines). They compile and their tests pass; they are
  to be pruned file by file.
- No large sample database and no speed test yet.

Next:

1. Prune the delivery leftovers in `packages/core`.
2. Queries in `packages/data` for the stage 3 tables (settings, users,
   categories, products with stock, customers, bill numbers, saving a bill
   in one transaction, held bills, activity log), each with tests. Port
   `invoiceValidation` here.
3. A generator for a large sample database (several years of bills) and
   timing of list and search queries.
4. With a yes for the downloads: `apps/android` (React, Vite, Capacitor) and
   the Capacitor SQLite adapter.
5. Commit, then stage 3.

## Decisions made without asking

- Marked as drop without a question: several delivery addresses per customer
  and map links (they exist for delivery orders); delivery and packing
  targets for staff; touch-mode switch; keyboard-only helpers.
- Razorpay dropped (owner: "do your implementation"); "My attendance / My
  pay" dropped with "ask for leave"; cash drawer built but off by default.
- Money is stored as whole paise and quantities as whole thousandths, so
  sums in SQL are exact. The core rules still work in rupees and units; the
  data layer converts.
- Ids are UUID version 7 (time-ordered), made in `packages/data/src/ids.ts`
  with the platform's random source.
- Settings are rows of key and JSON value, not one wide row, so two phones
  changing different settings will not clash in phase two.
- Stock, customer and supplier totals are kept by triggers in `stock_levels`,
  `customer_balances`, `supplier_balances` for speed. They are local, never
  synced, and rebuilt from the rows by `rebuildTotals`. A ledger row's amount
  cannot be changed and a row cannot be deleted (triggers refuse).
- A bill stores what went on credit when it was made (`credit_paise`); what
  is still due is worked out from the customer ledger, not overwritten.
- Bill line items keep the product name, unit and cost as they were at the
  sale.
- A restored backup keeps the device id of the phone it came from (the new
  phone takes the lost phone's place and its bill series). PHASE2.md must
  cover the case where the old phone is still in use.
- With the device letter the bill prefix can be at most 3 characters to stay
  within 16 (`INV-A-2627-00001`). The old rule allowed 5.
- Schema version 1 is not frozen until the first install in the shop; later
  stages add their tables to it. After that, every change is a migration.

## Environment notes (29 December 2026)

- Disk `/media/jishnu/addon`: 7.9 GB free of 458 GB. Ask before any large
  download.
- `~/.npm` holds an 11 GB cache. `npm install --offline` installs from it
  with no download; everything so far was installed that way (node_modules
  about 75 MB). In the cache: typescript, vitest, vite 5, react 18,
  @vitejs/plugin-react, @capacitor/core, android and cli 6, bcryptjs,
  better-sqlite3 11.10 with its Node 18 binary, fflate, @noble/ciphers,
  @noble/hashes, uuid. Not in the cache (need a download):
  @capacitor-community/sqlite, @capacitor/filesystem, share, preferences,
  app, camera, a biometric plugin, a barcode-scanning plugin, sql.js.
- Node 18 has no global Web Crypto; `packages/data/tests/setup.ts` supplies
  it for tests.
- Node 18.20.8, npm 10.8.2, no pnpm. Android tools in
  `/media/jishnu/addon/android-tools` (jdk, sdk, gradle-home). No emulator.

## Cannot be tested here

- Bluetooth printing, camera scanning, fingerprint: each will get a checklist
  for a real phone.
