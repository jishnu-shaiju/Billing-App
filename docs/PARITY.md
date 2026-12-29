# Parity list: old desktop application → new Android app (phase one)

Status: **answered by the owner on 29 December 2026**, except the lines still
marked `ask`, which are listed under "Still open" at the end. None of the
open lines blocks stages 2 and 3.

Source: the old application's user manual (`public/user-manual.html`, dated
28 December 2026), its request list (`src/main/permissions.ts`, 480 requests),
its database tables and `docs/ARCHITECTURE.md`.

Marks:

- **keep**: built in phase one, redesigned for a phone.
- **drop**: not built.
- **ask (Qn)**: needs the answer to question n in the last section.

Changes that apply to every kept line and are not repeated below:

- Keyboard shortcuts become buttons. There are no function keys and no
  Ctrl/Alt keys on a phone.
- "Print / PDF" on A4 paper becomes a PDF handed to Android's print and
  share (answer Q9); receipts and slips print on the Bluetooth thermal
  printer.
- "Send on WhatsApp" becomes a general Share button that hands the text or
  PDF to any app (answer Q5).
- "Save a file on this computer" becomes "make the file and open Android's
  share sheet".
- "Counter name" on bills, receipts and the activity log becomes the name of
  the phone (device).
- "Delete" of a shop record becomes a soft delete; nothing is really removed.

## 1. Sign-in, people at the phone, language

- keep — Sign in with username and password.
- keep — Forced password change on first sign-in and after a reset; password rule (8+ characters, letters and numbers).
- keep — Wrong-password throttling.
- keep — Three roles: Cashier, Manager, Admin; each action has a minimum role, checked below the screens.
- keep — Extra permissions for one person: Returns and refunds, Approve for others, See reports, Products and prices, Stock and purchases, Suppliers, Edit customers, Offers and vouchers, Look after staff.
- drop — Extra permission "Run deliveries".
- keep — Manager approval on the spot (discount over the limit, credit over the limit or overdue, removing items over an amount, large cash difference at day close).
- keep — Lock screen by button and after idle time; unlock continues where the person was. New: unlock with PIN or fingerprint.
- keep — Switch user on the lock screen with a PIN; the open bill continues under the new name.
- keep — Sign out (closes an unfinished bill after asking).
- keep — Recovery when the Admin password is forgotten: a recovery code shown once at set-up, to be written down (replaces the start-up switch).
- keep — English and Malayalam on every screen. New: changes at once, no restart.
- keep — Dark or light screen; text size Normal / Large / Larger.
- keep — Reminders at the top: close the day, backup, "day open since …".
- keep — Activity log of who did what, with filters (time, user, kind, important only, search) and CSV export; refused actions are logged too.
- keep — User manual inside the app (Help), English and Malayalam, written at the end of phase one.

## 2. Dashboard

- keep — Today's sales, cash in drawer, cash and UPI, returns today.
- keep — Needs attention list (red / amber / blue) with a button on each line.
- keep — Money owed: by customers, to suppliers.
- keep — Last 7 days, best sellers today, expiry summary, low or out of stock.
- keep — Quick actions.
- drop — Delivery sales tile, delivery stages, cash held by delivery staff.

## 3. Sales: making a bill

- keep — Scan with the phone camera (zoom, torch, sharpened copy, beep and buzz).
- drop — Scan with a Bluetooth barcode scanner (camera only).
- keep — Scan the same item again adds one; quantity stepper and typed quantity.
- keep — Add items by search: name, short name, Malayalam name, code.
- keep — Loose items (Kg, Gram, Litre, ml): weight box with g/kg and quick weights.
- keep — Quick keys for loose items; category order and till colours.
- keep — Scale barcode labels (weight or price in the barcode; price labels billed at the printed price).
- drop — Reading weight from a serial scale. A Bluetooth scale driver interface is left empty.
- keep — One-off item (this bill only).
- keep — New product from the sale screen, also offered when an unknown barcode is scanned.
- keep — Price check without adding (MRP, offer, stock), for staff.
- keep — Paste order: read a customer's message into items, checked line by line before adding.
- keep — Remove a line, undo the last removal or quantity change.
- keep — Removed items recorded with a reason (voids), approval over an amount.
- keep — Only an Admin can change an item's price on the bill.
- keep — "Shelf empty" on a line puts the item on the reorder list; can be taken back.
- keep — Notes under a line: low stock, expiry, how many will be left.
- keep — New sale, after asking.
- keep — Customer on the bill: points, money due, last visit, birthday.
- keep — Repeat last bill; "Usually buys" chips.
- keep — New customer from the sale screen (name only required).
- keep — Settle old dues from the sale screen.
- keep — Add GSTIN for a B2B bill (checked before saving).
- keep — IGST in place of CGST + SGST when the buyer's GSTIN is of another state.
- keep — Park a bill (up to 9) and bring it back.
- keep — Hold a bill for later; resume, print or delete a held bill; clear old held bills (Manager).
- keep — Previous bills: search, reprint, exchange, refund, edit (Manager, empty bill only).
- keep — Last bill strip: reprint the bill just finished.
- keep — Sale is refused with a clear message: no price, not fully paid walk-in, approval pending, out of stock.
- keep — Settings that change billing: round off, sell when stock is short, default GST.
- keep — Bill numbers `INV-A-2627-00001`: prefix, device letter, financial year, number; one series per phone, starting again each financial year; the Admin can change the prefix and the device letter.
- drop — Customer screen on a second monitor or on a phone/tablet browser.
- drop — "Loyalty number on the phone" (customer types their number on the customer screen).
- drop — Price checker page for shoppers.
- drop — Touch mode and on-screen number pad switch (the whole app is touch).
- drop — Keyboard-only helpers: "3* then scan", + / - keys, typing a barcode with Ctrl+S (a "type the barcode" box stays).

## 4. Payment, discounts, offers at the till

- keep — Cash with amount received, change, quick amounts (Exact, ₹100, ₹500…).
- keep — UPI with the shop's own QR for the exact amount, shown on the phone; the cashier checks and presses Paid.
- drop — Razorpay UPI QR that confirms the payment by itself, with chime and spoken amount (needs internet; left to the developer, see Decisions).
- keep — Card, Cheque.
- keep — Split payment across Cash, UPI, Card, Cheque.
- keep — Credit (pay later): needs a customer; credit limit; overdue stop rule; advance used by itself.
- keep — Paid in full button.
- keep — Offers applied by themselves; "Customer saves ₹…"; hints ("Add 1 more: it's free", "Spend ₹… more").
- keep — Bill discount with the approval limit.
- keep — Loyalty points: earn, use, Max; points history.
- keep — Gift voucher: scan or type, check, use; balance stays on the voucher.
- keep — Open the cash drawer after a cash sale and on a cash refund, through the receipt printer. Switched off until the shop has a drawer.

## 5. Receipts

- keep — Thermal receipt on the Bluetooth printer, 58 or 80 mm, 1–3 copies.
- keep — Receipt language English / English + Malayalam; product names in English or Malayalam (printed as an image, as the old app does).
- keep — Logo, footer text, "You saved" breakdown, UPI QR for the amount due, coming offers (not members-only).
- keep — Test print and receipt preview in Settings.
- keep — A print that fails is queued and the sale is still saved (new).
- keep — PDF invoice of a bill, handed to the share sheet.
- keep — Share the bill or credit note (text or PDF) through the share sheet.
- drop — Windows printer driver printing.

## 6. Exchange and refund

- keep — Exchange in the same bill: find the old bill, set quantities back, use the credit, give back any rest.
- keep — Return and refund by Cash, UPI, Card or Store credit (voucher, valid one year).
- keep — Damaged items written off, good items back into stock.
- keep — Return without a bill (price paid back at today's price or less, reason required).
- keep — Credit note print and reprint.
- keep — Refunds need Manager, Admin or the "Returns and refunds" permission.

## 7. Cash register

- keep — Open the day: count notes and coins, type the total, or accept last night's amount.
- keep — Cash in / cash out with reasons; cancel an entry; slip to sign.
- keep — Safe drop when the drawer is over its limit; safe balance.
- keep — Spot check; hand over the drawer to another person.
- keep — X report.
- keep — Close the day: count (expected hidden until counted), check difference, UPI and card totals, reason and approval for a big difference, cash left for tomorrow, Z report.
- keep — Past days with reports and differences per cashier; shortages list.
- keep — Expenses and monthly expense limits by reason.
- keep — Cash movement report.
- keep — The register day belongs to the phone (device) that opened it.
- keep — Open drawer without a sale, logged (shown only when the drawer setting is on).
- keep — Share the Z report through the share sheet.
- drop — "UPI payments not on a bill" tab (Razorpay only).

## 8. Transactions

- keep — Tabs Sales, Purchase, Outstanding; dates and status filters; search.
- keep — Bill menu: collect payment, reprint, return items, cancel bill (Admin, not after a return).
- keep — Bill history: every change made to a bill.
- keep — Held bills list.
- keep — Export the list shown as CSV.
- drop — "Delivery" status filter.

## 9. Delivery

- drop — Delivery orders, board, pack and bill, send out, settle, slots, days, area charges, delivery staff, handovers, complaints, lapsed customers, delivery report.
- drop — Delivery slips, run sheet, picking list.
- drop — Regular (standing) orders and their scheduler.
- drop — Delivery round on a phone, proof of delivery.
- drop — Several delivery addresses per customer and map links (the customer keeps one address and an area).

## 10. Customers

- keep — Add and edit: name, phone, address, area, credit limit, GSTIN, notes, birthday, anniversary.
- keep — Collect a payment; oldest bill is cleared first; cash goes into today's register; payment receipt.
- keep — Paying more than owed becomes an advance; take an advance; advance used by itself.
- keep — Delete a payment entered by mistake (Manager).
- keep — Money to collect: totals, ageing bar, filters, sort, per-row Collect / Promise / Account.
- keep — Payer tag (Good, Slow, Risky) and suggested credit limit.
- keep — Account (khata): every credit bill, payment, return and write-off with running balance; open bills with due dates.
- keep — Payment terms per customer (days, or monthly by a day).
- keep — Promise to pay, follow up today, mark done.
- keep — Credit rules: days to pay, stop new credit when overdue, days between reminders.
- keep — Write off (Manager) and undo (Admin).
- keep — Month by month: given on credit, collected, written off.
- keep — Customer panel: overview, bills by month, points.
- keep — Tiles: who owes, over the limit, birthdays this week, not seen in 60 days.
- keep — Bulk: set credit limit, merge duplicates; customers who owe cannot be deleted.
- keep — Balance is the sum of ledger rows, never an overwritten number (new rule).
- keep — Dues reminder text (Gentle / Firm / Final, English or Malayalam), birthday wishes and payment receipt through the share sheet; UPI QR for the exact due amount.
- keep — Statement, dues list and loyalty cards as PDF.

## 11. Products and categories

- keep — Add and edit: name, Malayalam name, short name, code, category, unit, purchase price, MRP, selling price incl. GST (not above MRP), GST, HSN, barcode, low-stock level, shelf, supplier; profit shown.
- keep — "New code" barcode for loose items.
- keep — Change one price in the list; price % for many; bulk update.
- keep — Find by text or scan; an unknown barcode offers to add the product.
- keep — Deactivate; delete only without sales history.
- keep — Merge duplicates.
- keep — Tiles: all, stock value, needs attention, low, out, missing HSN, not selling.
- keep — Product detail with sales figures; several suppliers per product.
- keep — Product photo (taken with the phone camera).
- keep — Import and export products as CSV (file picker and share sheet).
- keep — Price list for customers as text to share.
- keep — Categories: add, parent category, default GST / HSN / unit / supplier, till colour, quick-key order.
- keep — Category tools: move products, merge, sort uncategorized, set tax for all products, delete empty, delete with move.
- keep — Category tiles and monthly sales and margin.

## 12. Labels

- keep — Barcode stickers and shelf labels on the Bluetooth label printer; choose lines (name, Malayalam name, MRP, price, barcode number), size, direction and offset; test label.
- keep — Default label size 50 × 25 mm.
- ask (Q3) — Label printer: Hirobot, driver name "4BARCODE 4B-2054N". Its command language (TSPL or ZPL) is not confirmed; the printer's self-test page is needed.
- drop — Label printing through a Windows printer driver and its preview window.

## 13. Stock

- keep — Stock on hand as the sum of stock movements (new rule); every change has a reason and a person.
- keep — Stock table with quick edits, saved together.
- keep — Count stock: everything, one category or one shelf; "Same"; short / over total; asks to recount when the item was sold meanwhile.
- keep — Adjust: add or remove with a reason.
- keep — Wastage: write off, totals by reason and product, share of sales.
- keep — Repack bulk into packs, with loss and pack cost; same again; undo.
- keep — Reorder list by supplier with suggested quantity (busy days, festival seasons, last year) and the "Why" column; mark shelves refilled.
- keep — Festival seasons.
- keep — Expiry: batches from purchases, shelf expiry check, expiry warnings, expiry report.
- keep — Low or out list; below-zero warning.
- keep — Share or copy the supplier order.
- keep — Blank count sheet as PDF.

## 14. Purchases and suppliers

- keep — Receive goods: supplier, items by scan or search, quantity, unit cost, batch, expiry, new selling price; supplier bill number; Cash / Online / Cheque / Credit and paid now.
- keep — Margin warnings (cost above selling price, thin margin).
- keep — Repeat last order from this supplier.
- keep — New supplier and new product from the purchase screen.
- keep — Unfinished purchase is kept; hold and resume; history; delete a purchase (Manager, not when it has a return).
- keep — Photograph the supplier's bill and keep it with the purchase.
- drop — Read a supplier's bill by itself (photo, PDF, Excel, CSV or pasted text) and the memory of each supplier's product names. Not for now.
- keep — Suppliers: add, edit, GSTIN, payment terms, opening balance, merge, bulk update.
- keep — Pay a supplier with reference; delete a payment; statement; balances as a sum of ledger rows.
- keep — Tiles: owed, overdue, due this week; price changes; supplier score; supplier's products; draft order.
- keep — Return goods to a supplier with a debit note (DN series); settle against dues or money back; remove a wrong return.

## 15. Offers and gift vouchers

- keep — Offer kinds: % off, ₹ off each, buy X get Y free, quantity price, spend and save, combo, buy X get another, near expiry.
- keep — On a product, a category or everything; dates, weekdays, hours; members only; switch off; biggest discount wins.
- keep — Offer calendar and offer results.
- keep — Expiring offers warning.
- keep — Gift vouchers: issue many, paid by, valid till, void, print; money counted in the register.
- keep — Offers message as text to copy or share.
- keep — Shelf tags (90 × 55 mm) and A4 posters as PDF.

## 16. Employees

- keep — Employee record: phone, job, joined on, leave days, day start and end, pay; photo, ID proof (last four Aadhaar digits only) and papers.
- keep — Clock-in PIN; clock in and out from the shared phone without signing the current person out.
- keep — Login for an employee, link a login to an employee, "left the shop" flow with leaving check.
- keep — Attendance list, fix a time with a reason, month register.
- keep — Shifts and weekly roster, copy week, cover for leave.
- keep — Leave, leave balances, holidays.
- keep — Advances, to one or several people.
- keep — Salary sheet, pay, payslip (draft until paid), late rule, bonus for many, monthly sales target with incentive.
- keep — Scorecard; staff alerts and their review.
- drop — Delivery and packing targets (they count delivery orders).
- drop — "One phone for one person", clock-in from a person's own phone, last-seen time of a person's phone.
- drop — Ask for leave or a correction from the phone, and the manager's answers to such requests.
- drop — "My attendance", "My month", "My pay" pages for the signed-in person (the manager enters and sees everything; see Decisions).
- keep — Share the roster and payslip.
- keep — Roster, month register and payslip as PDF.

## 17. Reports and accountant files

- keep — Report groups: Overview, Sales, GST and tax, Customers, Stock, Suppliers, Staff.
- keep — Sales: daily, weekly, monthly, yearly, by hour, product-wise, profit by product / category, payment methods, discounts and offers.
- keep — GST: by rate, GSTR-1 HSN summary, GSTR-1 B2B invoices, sales returns.
- keep — Customers: customer-wise sales, dues by age.
- keep — Stock: value, low stock, expiry, wastage, movement.
- keep — Suppliers: purchases, money owed, payments made.
- keep — Staff: sales by cashier, items removed from bills.
- keep — Date presets (Today, This month, This GST quarter…), filters, compare with the period before, drill into a line, chart.
- keep — Export CSV and Excel through the share sheet.
- keep — Saved reports (run again with one tap).
- keep — GST filing pack (one Excel workbook).
- keep — Tally export (ledgers and vouchers, ledger names remembered).
- keep — Month-end pack (zip).
- keep — Saved reports written on a schedule into a folder beside the backups.
- keep — "AI export" file with ready questions for an AI tool.
- keep — PDF of a report.

## 18. Settings

- keep — Store: name, phone, address, GST number, logo.
- keep — Set-up list for a new shop.
- keep — Billing and tax: bill prefix, default GST, round off, low-stock level, sell when short, discount approval limit, void approval amount, cash difference limit, drawer cash limit, close-day reminder time.
- keep — Loyalty and expiry: points per ₹100, value of a point, fewest points to use, expiry warning days.
- keep — Shop UPI ID and UPI QR on bills.
- keep — Receipt and printer: choose the Bluetooth printer, paper width, language, copies, footer, coming offers.
- keep — Scale barcode set-up and "Try a label".
- keep — Health check, changed for a phone: data, free space, last backup, backup that left the phone, printers, register day, shop details.
- keep — Users: new, role, reset password, deactivate; who each login belongs to.
- keep — Auto lock time.
- keep — Settings history (who changed what, old and new value, put back).
- keep — Export or load a settings file.
- keep — Find a setting.
- keep — Clear the trial data (backup first); reset to a new application (backup handed out first). Both ask for the password and a typed word.
- drop — Owner's WhatsApp number with Test (the share sheet lets the person choose who gets it).
- drop — Razorpay keys.
- drop — Counters and phones (other counters, phone app joining, phone app update file).
- drop — Customer screen and price checker set-up.
- drop — Serial scale ports and test.
- drop — Windows printer list.

## 19. Backup and restore

- keep — Automatic daily backup; also at day close.
- keep — Backups are always encrypted (old: optional password).
- keep — List of backups, with old ones thinned out; backup history (who, when, failed tries).
- keep — Back up now; delete a backup.
- keep — "Send backup" to the Android share sheet (replaces "Copy off this computer").
- keep — Home-screen reminder when no backup has left the phone for some days.
- keep — Restore from a file on a new phone, checked before it replaces data; undo last restore.
- keep — Automatic backups are kept in internal storage, `Documents/ShopBackups`. The Admin sets the backup password once at set-up; it is needed to restore.
- keep — Google Drive backup by "Send backup": the share sheet opens and the owner picks Drive. Upload by the app itself waits for phase two.
- drop — Automatic copy to a second folder; OneDrive and Dropbox folders.

## 20. Links, network, updates

- drop — Other billing counters over the network (counter mode, counter codes).
- drop — Phone companion link, pairing QR, connection bar, change address.
- drop — Phone app update handed out by the main computer.
- drop — Web server for customer screen and price checker.
- keep — New versions installed by hand from an APK file; the app shows its version.
- keep — Update check when the phone happens to be online: reads the newest version from a GitHub releases page and offers the download. The app works the same with no internet.

## 21. Existing data

- drop — Importer for the old `pos.sqlite` (the shop does not use the old application).
- keep — Importer for the shop's Vyapar backup: shop name, categories, products with stock, parties with what they owe; a report of what was changed and what was left behind.
- ask (Q4) — Whether past sales, expenses and product photos from Vyapar are also brought over.

## 22. Added by the owner on 29 December 2026 (dress stock, accounts)

- keep — Dress name, photo, code: covered by the product name, photo and code/barcode (section 11).
- keep — Size and colour on a product, as optional fields switched on at set-up (and in Settings). The app is a general billing machine; with the option off the fields are not shown.
- keep — Purchase price and selling price (section 11).
- keep — Stock goes down by itself when sold; low stock alert (sections 3 and 13).
- keep — Daily expenses: cash out with a reason, expense limits (section 7).
- keep — Expenses not paid from the drawer (UPI, bank): entered as an expense, counted in profit, not in the drawer.
- keep — Supplier details (section 14).
- keep — Customer credit (കടം): khata, dues, reminders (section 10).
- keep — Monthly profit: sales without GST − purchase cost of the goods sold − wastage − expenses.
- keep — Excel and PDF reports (section 17).

---

## Answers (29 December 2026)

| Q | Answer | Result |
| --- | --- | --- |
| 1 | Internal storage, `Documents/ShopBackups`; also a Google Drive backup | Folder fixed. Drive: see Q8 below |
| 2 | 80 mm | Receipt layout for 80 mm. Make and model still needed for the phone checklist |
| 3 | 50 × 25 mm | Size fixed. Make and model still open |
| 4 | The shop uses Vyapar; import from Vyapar | Old `pos.sqlite` importer dropped. Vyapar importer: still open |
| 5 | (b) general Share button | No WhatsApp-specific code |
| 6 | "Do your implementation" | Decided: Razorpay dropped in phase one |
| 7 | "I need both" | Manual APK kept. Online check: still open |
| 8 | "Yes" | Unclear with Q1: still open |
| 9 | (a) PDF to Android print and share | |
| 10 | Not included now | Dropped |
| 11 | No drawer now, planned | Built behind a setting, off by default |
| 12 | Camera only | |
| 13 | As proposed | `INV-A-2627-00001` |
| 14 | "Ask for leave" not needed now | Self-service dropped |
| 15 | Yes | Recovery code at set-up |
| 16 | Keep | Both kept |
| 17 | Yes | Manual at the end of phase one |

## Decisions made by the developer

- **Razorpay (Q6)** is dropped. It needs the internet, and phase one has no
  network code. The plain shop QR with a "Paid" button is the UPI flow.
- **Backup password (Q1)** follows the proposal, which was not contradicted:
  the Admin sets it once at set-up. Without it no one can open a backup.
- **"My attendance / My pay" (Q14)** is dropped together with "ask for
  leave". Say so if staff should still see their own figures.
- **Cash drawer (Q11)** code is built now (it is one printer command) and
  stays switched off in Settings.

## Second round of answers (29 December 2026)

| Q | Answer | Result |
| --- | --- | --- |
| 8 | (a) now | "Send backup" to the Drive app; automatic upload with phase two |
| 2 | Posiflow KP307 UEWB | 80 mm ESC/POS over Bluetooth; to be confirmed with the phone checklist |
| 3 | Hirobot | Model still needed |
| 7 | GitHub releases page | Update check kept; the repository name is needed when it is built |
| 18 | General billing machine; size and colour are optional product fields chosen at set-up | Built as a setting. Each size and colour of an item is its own product line with its own stock and barcode, sharing a style code (the proposal, not contradicted) |
| 19 | As suggested | Profit formula as proposed; expenses outside the drawer can be entered |

## Still open

**Q4. Vyapar: what else to bring.** The importer is written and was tried on
the shop's backup (see PROGRESS.md for the figures). It brings products,
stock, categories and parties with what they owe. Not brought, and waiting
for a decision:
1. The 432 past sales. Leave them in Vyapar (recommended: stock and dues are
   already right), or bring them as old bills for history and reports?
2. The 28 expenses and their 7 categories (the expenses screen comes in
   stage 4).
3. The 30 product photos (product photos come in stage 5; they can be
   brought then if the import has not been done on the phone yet).
4. Four transactions of a kind the importer does not know (Vyapar kind 65,
   ₹570 in all, not counted in what customers owe). What are they in Vyapar?
5. All 194 parties come in as customers. Are any of them suppliers?

**Q3. Label printer command language.** "4BARCODE 4B-2054N" is a driver name
shared by several relabelled printers; most speak TSPL, some ZPL. Please
print the printer's self-test page (switch off, hold the feed button, switch
on, release after it starts printing) and send a photo of it. Needed before
stage 5.

**Q7. GitHub repository for releases.** Its name is needed when the update
check is built (stage 5). It must be public.

**Downloads.** A yes is still needed for the Capacitor plugins and the first
Android build (asked on 29 December 2026).
