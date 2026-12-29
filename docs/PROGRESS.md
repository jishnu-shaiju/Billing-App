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

Second round of answers (29 December 2026): Drive backup through "Send
backup" only; receipt printer Posiflow KP307 UEWB; label printer make
Hirobot; updates from a GitHub releases page; size and colour are optional
product fields chosen at set-up (the app is a general billing machine);
monthly profit as proposed.

Third round (29 December 2026): the Vyapar backup was given
(`/home/jishnu/Downloads/SNEHAAS_29-12-2026_10.09.12.vyb`, shop data, never
copy it into the repository); label printer driver name "4BARCODE 4B-2054N".

Fourth round (29 December 2026): the Vyapar import must be offered in the
first set-up of the app; past sales stay in Vyapar; no party is a supplier;
the four transactions of the unknown kind stay behind.

Fifth round (29 December 2026): bring Vyapar's expenses and photos too
(when those screens exist); the update repository is a setting
(`updateRepository`, empty means never look); label printer link given but
the page could not be read.

Sixth round (29 December 2026): downloads approved; the label printer is
Bluetooth (owner's word; its command language is still not confirmed).

Still open: Q3 the label printer's command language (self-test page).

## Stage 2: skeleton, core rules, schema v1, data layer — done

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
  - `context.ts`: `Ctx` (database, device, clock), `Actor`, `ShopError`
    (a message fit to show), insert / update / soft-delete helpers that
    write the stamps.
  - Queries: `settings.ts` (defaults, save with old and new value logged,
    `sizeAndColour` switch), `activity.ts`, `categories.ts`, `products.ts`
    (create, change, delete, scan by code, search, pages, low stock),
    `stock.ts` (movement, adjust, shelf count, history), `billNumbers.ts`
    (`INV-A-2627-00001`, next and preview).

  - `users.ts` (`Users`): first Admin with a recovery code, sign-in with a
    five-tries lock, PIN sign-in and the switch list, approval by a Manager
    on the spot, change and reset of passwords, recovery of the Admin
    password, roles (never without a working Admin), extra permissions.
    Hashes are bcryptjs: cost 10 for passwords and the recovery code, cost 4
    for PINs. `loginThrottle.ts` is the old one, copied.
  - `import/vyapar.ts`: import of a Vyapar backup into an empty shop, in one
    transaction, with a report. Written against Vyapar database format 112.

- `apps/android`: React + Vite + Capacitor 6 app, Android project in
  `apps/android/android` (Kotlin 1.9.22, minSdk 26, Android backup off).
  `ShopSqlitePlugin.kt` is the app's own SQLite plugin (io.requery
  sqlite-android 3.45, one connection, one thread, statements run as
  given). `src/platform/shopSqlite.ts` puts it behind `SqlDriver`. First
  screens, in English and Malayalam: starting, first set-up (owner login,
  recovery code shown once), sign-in, a placeholder home.
- `packages/data/src/splitSql.ts`: cuts a script into statements (the phone
  runs one statement at a time); tested against the whole schema.

Verified, and how:

- A debug APK builds: `npm run apk` in `apps/android` with `JAVA_HOME`,
  `ANDROID_HOME`, `GRADLE_USER_HOME` and `ANDROID_USER_HOME` pointing into
  `/media/jishnu/addon/android-tools` (10.3 MB,
  `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`).
  **It has not been installed or run on a phone.** The Kotlin plugin
  compiles but has never executed. The first build downloaded 375 MB into
  the Gradle cache; npm packages added about 100 MB.
- Vyapar import: `tests/vyapar.test.ts` uses a made-up file. A trial run on
  the shop's real backup (`VYAPAR_FILE=… npm run speed -- vyapar-file`, into
  a throw-away database) brought 666 products (536 with stock, 2,798 units),
  7 categories, 194 customers (30 owe ₹9,631). Stock units and money owed in
  the new database equal Vyapar's totals. Changed on the way: 14 products
  without a code got a shop code, 281 without a category went to "General",
  9 have stock below zero, 1 was in two categories. Left behind: 432 sales,
  28 expenses, 4 transactions of Vyapar kind 65, 8 expense items, 7 expense
  categories, 30 photos, a second firm. The shop has no GST number, no
  purchases, no units and no Malayalam names in Vyapar.
- `npm test` in `packages/core`: 82 files, 511 tests pass (Node 18, Vitest).
- `npm test` in `packages/data`: 6 files, 90 tests pass against an in-memory
  SQLite 3.49 through better-sqlite3. `tests/queries.test.ts` covers every
  query listed above. The schema and driver tests cover the driver (rollback,
  queueing, nesting), migrations (fresh, repeat, later version, failed
  version, newer data, gaps), the phase-two rules on every shop table (UUID
  text id, stamps, soft delete, device id, whole-number money and
  quantities, no stored stock or balance column), stock and both ledgers as
  sums, one open register day per phone, one bill series per phone.
- `tsc` passes for `packages/core/src` and all of `packages/data`.

Not verified / not done yet:

- Nothing has run on a phone yet (see the APK note above).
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
- Speed: `npm run speed` in `packages/data` builds a sample of 15,000
  products, 3,000 customers, 400,000 bills, 1.2 million bill lines and 1.2
  million stock movements, and times the queries on this computer
  (29 December 2026): scan a barcode 5 ms; product search 10–23 ms
  (name, several words, Manglish, part of a barcode, no match); product
  pages 1–14 ms; low-stock list 13 ms; newest bills, a day, a month's
  totals, a customer's bills, one bill, a product's history all under
  2 ms. Limits in the script are a fifth of what a screen can bear, to
  leave room for a phone. **Not measured on a phone**: that needs the
  Android build. Making the sample takes about 80 s, so it is not part of
  `npm test`.

Next:

1. Prune the delivery leftovers in `packages/core`.
2. Remaining queries for stage 3, each with tests: customers, saving a bill in one
   transaction (port `invoiceValidation`; bill, lines, payments, stock
   movements, customer ledger, bill number), held and parked bills, bill
   lists. The core rules use numeric ids (`id: number` in `types.ts`); the
   new ids are text, so the core types need `string` ids as the billing
   rules are wired in.
3. Add the bill and customer queries to the speed script.
4. Give the owner the first phone checklist for the debug APK (install,
   set-up, recovery code, sign-in, language switch, close and reopen), and
   fix what it shows.
5. Commit, then stage 3. The first set-up screen must offer: language, the
   first Admin (show the recovery code once), shop details, the size and
   colour switch, "Import from Vyapar" (pick the `.vyb`, show the report),
   the backup password.

## Stage 3: sign-in, products, billing, receipt, backup and restore — built, waiting for the phone checklist

Commit `f967add`. Set-up wizard (owner, recovery code, shop details, size and
colour option, Vyapar import, backup password), sign-in, PIN lock and user
switching, products, customers, the Bill screen (search, camera scan, cart
kept across restarts, waiting bills, cash / UPI QR / card / credit / split,
Manager approval), bills list with reprint, share and cancel, receipt on the
Bluetooth printer with a print queue, daily encrypted backup with thinning,
Send backup, reminder, restore onto a new phone.

Checked here: one test drives the whole journey on a made-up phone (set-up,
product, bill, receipt bytes, printer off → sale saved and job queued, daily
backup, send, wrong password refused, restore on a second phone with the same
device id, bill numbers and stock). The debug APK builds.

**Not usable in the shop yet in the sense of the brief**: nothing has run on
a real phone. `docs/PHONE-CHECKLIST.md` sections A to G must be run first.

## Stages 4 and 5 — built, same condition

Commit `adadd94`, and the commit after it for offers, accountant files and
settings.

| Area | Data tests | Screen tests | Notes |
| --- | --- | --- | --- |
| Suppliers and purchases, supplier returns | 24 | 2 | No hold/resume of a purchase, no bill photo, no supplier merge or score |
| Cash register day, expenses, Vyapar expenses | 35 | 5 | No spot check, hand-over or safe balance |
| Sales returns, refund, exchange | 21 + 5 | 6 + 1 | Store credit goes on the customer's account, not a voucher |
| Labels (TSPL) | 46 (printing) | 5 | Driver written from the manual; never met the printer |
| Stock table, count, wastage, repack, reorder, seasons, expiry | 30 | 12 | "Shelf empty" at the till is not wired |
| Customer dues follow-up | 22 | 5 | No loyalty cards |
| Employees, attendance, roster, leave, advances, salary | 31 | 3 | No photo or papers; reduced scorecard |
| Reports, monthly profit, CSV / Excel / print | 14 | 2 | See PARITY section 17 for what is left |
| Offers (8 kinds), gift vouchers, loyalty points | 41 | 5 | No warning when an offer sells below cost; no manual points; no loyalty cards |
| GST pack, Tally files, month-end pack, AI file, saved reports, compare, chart | 16 | 4 | No filters, no drill into a line |
| More settings, history, settings file, health check, set-up list, clear trial data, reset, Home tiles, user guide | 20 | 21 | No logo, no free-space line |

Last full run (29 December 2026): core 511, printing 224, data 461, app 79
tests pass; all four type-checks clean; the debug APK builds (12.7 MB).

## Decisions made in stages 3 to 5 (say so if any is wrong)

Money, stock and tax:

- **Monthly profit** = sales without GST (less returns) − purchase cost of
  the goods sold (less the cost of what came back) − stock lost − expenses −
  staff cost. Staff cost is salary handed over + advances given − advances
  paid back, from the Salary screen. A salary also typed under Expenses would
  be counted twice.
- **Stock lost** counts every movement that takes stock out without a sale:
  write-offs, downward corrections, a count that comes up short, and stock
  used in the shop, at the cost stored on the movement.
- **Purchase cost is before GST**; GST is added on top per line. Rounding is
  per line, so a purchase can differ from the supplier's bill by a paisa.
- **A return** gives back what was really paid for the line (bill discount
  shared out, GST inside), first reducing what is still unpaid on that bill.
  Damaged items come back into stock and go straight out as a write-off.
- **Exchange**: the credit note and the new bill are saved together. The
  returned value pays the new bill first; anything left over goes back by
  cash, UPI or card. A bill with a return on it, or paid by exchange, cannot
  be cancelled.
- **Overdue stop rule** (off until set under Money to collect): a cashier
  cannot give more credit to a customer whose oldest bill is long overdue; a
  Manager can approve it on the spot. Writing off dues needs a Manager.
- **Drawer expense** is one cash-out row; the drawer reads cash movements
  only and the profit reads expenses only, so it is counted once in each.
- **Salary and advances paid in cash do not touch the cash register** by
  themselves; the screen reminds the person to enter the cash out.
- **Label price** prints without paise when whole; MRP prints only when above
  the selling price.

- **Offers** are worked out when the bill is saved, from the product
  records; the Bill screen shows the same sums. An automatic offer needs no
  Manager. Points are earned on the bill total after all discounts; a
  cancelled bill gives its points back and a return takes back the points
  earned on what came back.
- **Gift voucher**: cash taken for a voucher counts in that day's drawer. A
  voided voucher is not refunded by the app.
- **IGST**: every bill is CGST + SGST. Nothing sets a bill as inter-state
  yet, so the GST pack has no IGST.
- **The GST pack is net of credit notes; the on-phone GST reports are gross.**
- **Clear the trial data** starts a new data file (the old one is kept on the
  phone, and a backup is made first). Bill numbers start again at 00001 with
  the same letter, so a trial bill number can repeat on a real bill.
- Three settings have a field but nothing reads them yet: void approval
  amount, scale barcodes on the Bill screen, coming offers (receipt only when
  switched on).

Technical:

- A problem a person can cause is a `ShopError` whose English sentence is the
  translation key; screens say it through `t()`.
- Restore writes into a new database file and switches to it; the old file
  stays until the restore has worked.
- A receipt in a language other than English is sent as a picture, because
  the printer has no Malayalam letters.
- Permissions for product, customer, supplier and purchase edits are checked
  on the screens (`can`); the data layer checks seniority for bills, cancels,
  returns, write-offs, pay and credit rules.
- Schema version 1 is written in parts, one file per area, and is not frozen
  until the first install in the shop.
- The backup key is kept in `local_meta` on the phone (never in a backup).
  Fingerprint is a yes/no convenience on top of the PIN, not a key. "Sent off
  the phone" means the share screen was opened; the app cannot know whether
  the file was really saved elsewhere.
- Making a backup blocks the database while it runs (about 4 seconds for
  221,000 rows on this computer).
- The Android manifest has the INTERNET permission from the Capacitor
  template. No code in the app uses the network.
- `@capacitor/share`, `filesystem`, `preferences` and `app` are still listed
  as dependencies but unused; the app's own Kotlin plugins do that work.
- A backup test looked for the two characters `$2` inside encrypted bytes and
  failed by chance now and then; it now looks for `$2b$`.

## Not built in phase one (plain list)

- **Update check against the GitHub releases page** (answer Q7). It is
  network code, and the brief says no network code in phase one. The setting
  for the repository name exists. Needs the owner's word.
- Product photos (and Vyapar's item photos), shop logo.
- Photo and papers of an employee.
- A4 sheets beyond what goes through Android's print screen as a page.
- Loyalty cards as PDF.
- Spot check, hand-over and safe balance in the cash register.
- Hold and resume of a purchase; photo of the supplier's bill; supplier
  merge, score, draft order.
- Report filters and drilling into a line.
- Scale barcode stickers.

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
- Product search: the database picks up to 300 candidates with LIKE on the
  names, codes and a stored loose-spelling key (`products.search_key`); the
  old `productMatchScore` then orders them. Same results as the old
  in-memory search, without loading every product.
- Vyapar's item code becomes the product's barcode (the shop scans it). A
  Vyapar price without tax gets the tax added, because selling prices here
  include tax. Vyapar's stock on the day becomes one opening movement and a
  party's balance one opening ledger row.
- On the phone the importer will need the `.vyb` unzipped (fflate) and the
  `.vyp` opened through the Capacitor SQLite driver; that part waits for the
  Android shell.
- SQLite on the phone: the app's own small plugin, not
  @capacitor-community/sqlite. That plugin rewrites statements (strips
  `--`, splits on `;\n`, special-cases DELETE and RETURNING), which is a
  risk for money data. The bundled SQLite is the same on every Android
  version.
- App id `com.shopbilling.app`, app name "Shop Billing": provisional, the
  owner has not chosen a name.
- A PIN gets a quick hash (bcrypt cost 4) so that unlocking and switching
  user are instant; with only 10,000 to 1,000,000 possible PINs a slow hash
  would not protect it anyway. What protects it is the five-tries lock, and
  the phone's own screen lock if the phone is stolen. Password hashing took
  about 70 ms on this computer; to be measured on the phone.
- The recovery code is 16 letters and digits, kept only as a bcrypt hash in
  the settings table (so it travels with a backup), and replaced by a new
  one each time it is used.
- A product with no barcode gets `BC` + the phone's letter + 7 random
  characters (the old app used `BC` + 8).
- The bill prefix setting defaults to `INV`; auto lock defaults to 2 minutes
  on a phone (the old desktop default was never).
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

Nothing has run on a phone. Everything native is compiled only: the SQLite
plugin, Bluetooth printing, files and share, fingerprint, camera scanning,
the print screen, drawing Malayalam for receipts and labels. The receipt
printer (Posiflow KP307) may be Bluetooth Classic or BLE; the driver assumes
Classic. The label printer's command language is assumed to be TSPL.
`docs/PHONE-CHECKLIST.md` (sections A to H) is the list to run; results are
awaited before the app is used in the shop.

The Malayalam was written by the developer's tools and should be read by a
native speaker before the shop uses it.

## Look and feel pass (29 Dec 2026)

Built:
- The phone's back button and back gesture: `apps/android/src/back.ts`. The camera answers first, then a sheet, then a page with a way back, then the tabs (back to Home); with nothing left the app goes to the background. Uses `@capacitor/app`.
- Light and dark: all colours are variables in `app.css`; the choice (Phone setting / Light / Dark) is in More › Display and is kept on the phone (`theme.ts`).
- Colours carry meaning everywhere: teal = do it, red = danger or out of stock, amber = look at this, blue = money customers owe / good to know, green = fine or paid, violet = people and what the shop owes.
- Home fits one screen: sales and New bill in one card, the most serious warning with the rest folded under "N more to look at", six small tiles, one card that switches between the last 7 days (bars to tap) and today's best sellers. The quick-action buttons were dropped (the tabs do the same).
- Bill: amount above the stepper so long names have room, a plus on each search result with how many are already on the bill, a clear button in the search box, an empty-bill picture.
- Products: category, GST %, unit and stock reason are chips to tap instead of drop-downs; stock shows as a coloured badge.
- Customers: owing filter as chips, initials, amounts as badges, action buttons on an even grid (this was where text and boxes ran into each other).
- More: a grid of named icons in groups (Selling, Money, Stock and buying, People, The shop) in place of one long list.

Decided myself: no figures or rules changed, only how they are shown. Icons are emoji, so nothing was downloaded.

Checked: every main page and every page under More was rendered at phone width in light and dark and looked at (`apps/android/tests/shots.test.tsx`, runs only with `SHOTS=<folder>`). Tests for the back order and the theme choice: `apps/android/tests/back.test.tsx`.

Could not be tested here: the back gesture and dark mode on a real phone, and how the Malayalam text fits the new tiles. Checklist section I.

## Usage features round (29 Dec 2026)

Schema: version 1 is now frozen (the app is on the owner's phone). Version 2 adds only new tables: `photos`, `alteration_orders`, `estimates`. A phone with data gains them at its next start.

Built:
- Product photos (kept inside the shop's data, so the backup carries them), shown in Products, in bill search and in "Often sold".
- Designs: one dress in many sizes and colours as a size × colour grid (Products › Designs, when "size and colour" is on); add many at once; labels for a whole design.
- Bill screen: "Often sold" one-tap items (last 30 days), category chips to browse, "Put it back" after taking a line off, "Repeat the last bill" (at today's prices), new-customer button at the top of the customer sheet, microphone beside the search.
- A bill as a picture or a PDF page to send; shop logo (Settings) on receipts and on shared bills.
- Alteration orders (More › Alteration orders) and Estimates (Bill › "Save as estimate", More › Estimates).
- Daily summary to share (Cash register), Slow and old stock report (Reports), phone reminders (More › Reminders, off until switched on), customer "Bought before" and birthday greeting, text size (More › Display), photo of the supplier's bill on a purchase.

Decided myself (money, stock, tax — say if any should change):
- An alteration order moves no money and no stock. The advance is only a note on the order; the hint tells the shopkeeper to take it on a bill or in Customers › Money received. On delivery "Make the bill" puts the charge on the Bill screen as a one-off line at the shop's default GST rate, and the money is taken the normal way.
- An estimate moves no stock and no money. Made into a bill later, it goes through the Bill screen with the prices it was saved with; the shopkeeper is told to check them.
- "Repeat the last bill" uses today's prices, not the old bill's.
- Slow stock: listed when stock is above zero and nothing sold since the first day of the chosen dates; cancelled bills do not count as sales.
- The daily summary uses only existing totals. The cash-in-drawer line shows only to those who may approve.
- The logo prints whenever one exists (no switch); it is printed black-or-white, so a simple dark logo works best.
- Reminders: at most one per kind per day; between 21:00 and 09:30 they wait until 09:30. Times are not exact (no exact-alarm permission is asked).
- New download: `@capacitor/local-notifications` 6.1.3 (0.4 MB).

Could not be tested here (checklist section J): camera and gallery for photos, the logo on the real printer, the look of the bill picture and sending it by WhatsApp, notifications, the microphone (works without internet only if the phone has the offline speech pack for the language; Malayalam often has none), the upgrade of the data already on the phone to schema 2 (tested on a made-up older database only).
Not restricted by role: anyone signed in can make and cancel alteration orders and estimates (cancels go in the activity log).
