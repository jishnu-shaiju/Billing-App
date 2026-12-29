# Phase two: more than one phone, and a desktop

Phase one keeps the whole shop in one phone. Phase two adds a small server
in the shop (or rented) so that several phones and a desktop show the same
shop. This page says what was already done in phase one to make that an
addition and not a rewrite, and what phase two has to build. Nothing on this
page is built yet: phase one has no sync, server, network or account code.

## What phase one already does for it

- **Layers.** `packages/core` (rules) and `packages/data` (schema, queries)
  have no Android code. `apps/desktop` and `packages/server` can use both as
  they are. Every query goes through the async `SqlDriver` interface, so a
  server database driver is one more adapter beside the phone's and the
  test one.
- **Ids.** Every row of every shop table has a UUID (version 7) made on the
  phone that wrote it. Two phones can never make the same id.
- **Stamps.** Every shop row carries `created_at`, `updated_at`, `deleted_at`
  and `device_id` (the phone that last wrote it). Nothing is really deleted:
  a removed record is a row with `deleted_at`, so a removal can be sent to
  other phones like any other change.
- **Sums, not numbers.** Stock is the sum of `stock_movements`; what a
  customer or supplier owes is the sum of `customer_ledger` /
  `supplier_ledger`. Two phones selling the same product each add their own
  rows; merging them is adding rows, and the stock comes out right without
  deciding whose number wins. The running totals (`stock_levels`,
  `customer_balances`, `supplier_balances`) are local and rebuilt from the
  rows (`rebuildTotals`).
- **Bill numbers.** Each phone has its own letter and its own series
  (`INV-A-2627-00001`, `INV-B-…`), so numbers never clash and each phone's
  series has no gaps. `bill_sequences` rows belong to one device.
- **Cash register days** belong to a device (`cash_sessions.device_id`, one
  open day per phone).
- **Which tables travel.** `SHOP_TABLES` in `packages/data/src/schema/v1.ts`
  lists the tables to sync; `LOCAL_TABLES` (print queue, backup history,
  running totals, the backup key, this phone's identity) never leave the
  phone. The backup file already uses exactly this split.
- **Settings** are one row per setting, so two phones changing different
  settings do not overwrite each other.
- **Users** are shop rows with hashed passwords and PINs; the same sign-in
  works on every phone once the rows are there.

## What phase two has to build

1. **`packages/server`**: the same schema in a server database, an HTTPS
   API, and device enrolment (a phone is added by an Admin and gets a key).
   This is where accounts, TLS and keys come in; none of it exists now.
2. **A change feed.** Each phone sends rows whose `updated_at` is newer than
   what the server acknowledged, and pulls rows changed by others. A local
   table records how far each side has got. Add an index on `updated_at` to
   each shop table (a migration) when this is built.
3. **Rules for two phones changing the same row.** Ledger and movement rows
   are only ever added, so they need none. For the rest (a product's price,
   a customer's phone number, a setting): the later `updated_at` wins, per
   row; phone clocks must be checked against the server at each sync and a
   phone that is far off must be refused. Per-column merging is only worth
   it for products; decide then.
4. **Things that must be unique across phones** and are now only unique on
   one: barcodes and item codes, usernames, customer phone numbers, a
   supplier's bill number, the device bill letter. The server refuses the
   second one and the phone must show the clash for a person to settle.
5. **Rules that look at totals across phones**: selling the last piece on
   two phones at once, a credit limit used up on two phones, at most one
   working Admin. Offline, each phone can only check what it knows; the
   server finds the breach after the fact and the app must report it
   (negative stock list, over-limit list) instead of hiding it.
6. **Product photos** (files, not rows) need their own upload and download.
7. **`apps/desktop`**: the screens for a wide window, with `core` and `data`
   unchanged.

## Cases to settle before starting

- **A restored backup keeps the old phone's identity.** Restoring onto a new
  phone gives it the lost phone's device id, bill letter and bill series,
  so the series carries on. If the old phone is found and used again, two
  phones share one identity and will make the same bill numbers. In phase
  one the restore screen warns about this. In phase two the server must
  know one device id is live in one place only: on enrolment after a
  restore, either the old phone is retired on the server, or the restored
  phone is given a new device id and letter and starts a new series.
- **A phone that was offline for weeks** sends old rows with old dates. Day
  reports that were already printed can change. Decide whether closed
  register days and filed GST months are locked on the server.
- **Schema version 1 is frozen the day the app is first used in the shop.**
  From then on every change is a numbered migration, and the server must
  refuse a phone whose schema is older than it can read or newer than its
  own.
- **The backup key** is kept in the phone's database (`local_meta`). With a
  server the backup of record is the server's; decide whether phones still
  make their own.
