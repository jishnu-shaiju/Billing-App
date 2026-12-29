# The brief

The owner's instructions for this project, as given on 29 December 2026.
Blanks in the original are shown in square brackets with the answer given
later, where there is one. Answers to the parity questions are in
[PARITY.md](PARITY.md).

---

You are building a new point-of-sale system for one supermarket, in this empty
repository. It replaces an existing desktop application whose source you can
read (read only, never change it) at:
/media/jishnu/addon/PROJECT/POS/Repo2/POS/supermarket-billing
Start with its docs/ARCHITECTURE.md, then src/shared, src/main/db and
src/mobile.

## What the product is
Staff run the whole shop from an Android phone: billing, stock, purchases,
customers, cash, reports. Design every screen for a phone held in one hand at
a counter, not as a shrunk desktop page.

Phase one, which is all you are building now, is a fully offline Android app.
It needs no internet and no server for anything. All the shop's data lives in
one phone.

Phase two, later and not to be built now, adds a sync server so several
phones and a laptop share the same data. Phase one must be built so that
phase two is an addition, not a rewrite. The rules for that are under
"Ready for phase two" below.

## Scope
Feature parity with the old application, except:
- no delivery orders, delivery slips or regular (standing) orders
- no customer-facing second screen or price checker page
- no computer-to-computer counter link and no phone companion link
- no serial weighing scale (leave a driver interface for a Bluetooth one)
- nothing that needs the internet to work. Where an old feature used the
  internet (online payment confirmation, update checks, cloud folders),
  mark it "ask" in the parity list.
Your first task is to read the old code and write docs/PARITY.md: every
feature of the old app, one line each, marked keep, drop or ask. Show me that
list and wait for my answer before building features. Anything unclear is
"ask", not a guess.

## Architecture decisions already made
- Monorepo, TypeScript throughout: packages/core (business rules, no
  platform code), packages/data (schema and queries), apps/android (React +
  Capacitor). A later apps/desktop and packages/server must be able to reuse
  core and data unchanged.
- Copy the old src/shared rules and their tests into packages/core rather
  than rewriting them; they are tested and correct. Drop the delivery and
  counter-link parts.
- Data is a SQLite database on the phone. The old query code is synchronous
  better-sqlite3; rewrite the data layer as async behind one interface so
  the same code runs on Android now and on desktop later.
- One fresh schema, version 1, with a migration mechanism for later versions.
  Do not carry the old 77 migrations.
- Sign-in with roles and permissions as in the old app, a PIN plus optional
  fingerprint for quick unlock, passwords hashed with a well-known library,
  and a log of who did what. Several staff share one phone, so switching
  user must be fast.
- English and Malayalam on every screen from the first screen onward.
- Do not write your own encryption anywhere; use well-known libraries.

## Ready for phase two
Build these in now, even though nothing uses them yet:
- Every row has a UUID primary key, created_at, updated_at, deleted_at
  (soft delete, never a real delete of shop records), and the id of the
  device that wrote it. Each install creates its device id once.
- Stock on hand is the sum of stock movement rows, never a number that is
  overwritten. The same for customer and supplier balances.
- Bill numbers are a series per device with a short device prefix.
- Cash register days belong to a device.
- No screen reads or writes the database directly; everything goes through
  the packages/data interface.
Do not build any sync, server, network code or account system in phase one.
Write docs/PHASE2.md, one page, describing how sync would attach to this
design, so the next stage starts from it.

## Backup and restore
All the data is in one phone, which can be lost, stolen or broken, so backup
is part of the first usable version, not a late feature.
- An automatic daily encrypted backup file, kept in [answered: internal
  storage, `Documents/ShopBackups`; a Google Drive backup is also wanted,
  how is still open, PARITY Q8], with old copies thinned out.
- A "send backup" button that hands the file to Android's share sheet, so
  the owner can copy it off the phone.
- A reminder on the home screen when no backup has left the phone for some
  days.
- Restore onto a new phone from a backup file, tested end to end.

## Printing
- Receipts on a Bluetooth thermal printer: [make and model not given; paper
  width 80 mm]. Reuse the ESC/POS builder and receipt layout from the old
  src/main/escpos.ts and receipts.ts.
- Labels on a Bluetooth label printer: [make and model not given; default
  label size 50 mm × 25 mm]. Find out which command language it speaks
  (TSPL, ZPL, CPCL or ESC/POS) before writing the driver.
- Put both behind a printer driver interface. Write a small native Capacitor
  plugin in Kotlin for the Bluetooth connection if no maintained plugin fits,
  handle the Android 12+ Bluetooth permissions, reconnect after the printer
  sleeps, and queue a print that fails so the sale is never blocked.
- Malayalam text on receipts must be printed as an image if the printer has
  no Malayalam font; check how the old app does this.

## Existing data
[Answered: the shop's existing data is in Vyapar, not in the old
application. An importer from Vyapar is wanted; scope and a sample file are
still open, PARITY Q4.]

## Order of work
1. PARITY.md and my answers.
2. Repo skeleton, core rules with tests passing, schema v1, data layer.
3. Sign-in, products, billing, Bluetooth receipt, backup and restore. This
   must be usable in the shop before anything else is added.
4. Stock, purchases, suppliers, customers and credit, cash register.
5. Labels, reports, GST, staff, offers, and the rest of PARITY.md.
6. PHASE2.md.
Keep docs/PROGRESS.md current: what is done, what is verified and how, what
is next. At the start of every session read it and continue from there.

## How to work
- Tests for every rule and every query; run them before you say a stage is
  done. Say plainly what you could not test.
- You cannot test Bluetooth printing, the camera or fingerprint yourself.
  For those, give me an exact checklist to run on a real phone and wait for
  the result.
- Android build tools are in /media/jishnu/addon/android-tools (JDK 17, SDK
  34, no emulator). The disk is nearly full and the machine has 16 GB of
  memory: ask before downloading anything large, and do not run an emulator.
- The app must stay fast with several years of bills in the database on a
  mid-range phone; test list and search screens with a large sample database.
- No secrets, keys or keystores in the repository.
- No function-key shortcuts anywhere.
- Commit at the end of each working stage, on a branch, with a clear message.
- Ask me when a choice changes what the shopkeeper sees or how money, stock
  or tax is counted. Decide yourself on everything else and note it in
  PROGRESS.md.
