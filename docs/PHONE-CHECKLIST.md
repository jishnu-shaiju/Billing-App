# Checks to run on a real phone

None of this could be run on the development computer (no phone, no
emulator, no printer). Please run each step and write down what happened,
especially where a step asks for a number or says "note".

The app file: `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`
(a test build; it installs beside nothing else and can be removed again).
Copy it to the phone and open it; Android will ask to allow installing from
this source.

Use a spare phone or made-up data first. Do not put the shop's real data in
until section A and D pass.

## A. First start

1. Open the app. It shows "Shop Billing" with two buttons and the language
   switch at the top right. Switch to മലയാളം and back: every word changes
   at once.
2. "Set up a new shop". Make the owner's login. A code of 16 letters and
   digits is shown: write it down.
3. Shop details: enter the name; tick "size and colour" if wanted.
4. Vyapar: choose "Skip" this first time.
5. Backup password: enter one twice. Note how many seconds "Please wait"
   stays (the password is being turned into a key).
6. The home screen opens with the shop's name.
7. Close the app fully (swipe it away) and open it: it asks to sign in.
   Sign in. Note how long sign-in takes.
8. Leave the phone untouched for 2 minutes: the lock screen comes.
   Unlock with the password.

## B. Products and a bill (no printer yet)

1. Products › Add: a product with a typed code, price, stock 5. Save.
2. Add a second product and press "Scan" beside the barcode box. Android
   asks for the camera: allow. Point at any barcode on a packet. Note how
   long it takes to read, and whether it beeps.
3. Deny case: in Android Settings › Apps › Shop Billing › Permissions set
   Camera to "Don't allow", press Scan again: the app must say the camera
   is not allowed, and typing the code must still work. Allow it again.
4. Bill: press Scan and read the packet's barcode: the product is added
   and the camera stays open; read it again after 2 seconds: quantity 2.
5. Type part of the first product's name: it appears; tap it.
6. Pay › Cash › type a larger amount: "Give back" shows the change. Save.
   "Bill saved" appears with "No receipt printer is chosen".
7. Home shows today's sales; Products shows the stock reduced.
8. Bill with a customer: Customer › Add a new customer; Pay › On credit.
   Customers shows what they owe. "Money received" brings it to zero.
9. Focus a box at the bottom of a long screen (Products › a product):
   the keyboard must not cover the box.

## C. PIN, fingerprint, second person

1. More › My PIN and password: set a 4-digit PIN. Lock (More › Lock):
   the number pad appears; the PIN unlocks instantly. Five wrong PINs:
   it must refuse for a while.
2. On a phone with a fingerprint enrolled, tick "Unlock with my
   fingerprint": Android asks for the finger once. Lock: "Use fingerprint"
   unlocks. Cancel the prompt: back at the PIN, no error.
3. A wrong finger 5 times: the PIN still works.
4. On a phone with no fingerprint enrolled the tick box is not shown.
5. More › Staff › Add a cashier with a first password. Sign out, sign in
   as the cashier: the app asks them to choose their own password. Give
   the cashier a PIN. Lock › Switch user: both names are listed; the
   owner's PIN switches to the owner without signing out.

## D. Backup and restore (the important one)

1. More › Backup › "Make a backup now". Open Android's Files app:
   Documents/ShopBackups holds a file `shop-backup-…​.posbackup`, not empty.
   On Android 8 or 9 a storage permission question appears once.
2. "Send backup": the share screen opens. Send it to Google Drive (or
   WhatsApp to yourself). Check the received file has the same size.
3. The home screen's reminder about backups is gone.
4. On a second phone (or after removing and installing the app again):
   open the app › "Restore a backup from another phone" › choose the file
   (from Drive/Downloads). It shows the shop's name, date and number of
   records. Enter a wrong password: it must say so and change nothing.
5. Choose the file again, enter the right password. Note the seconds.
   "The backup is restored" › Continue › sign in with the old username and
   password. Products, stock, customers and bills must be the same as on
   the first phone. Make a bill: its number must follow the last one.
6. After reinstalling, More › Backup lists no old files (Android hides
   files made by the earlier install); the file picker still finds them.
7. Next day: open the app and sign in. A new file appears in
   Documents/ShopBackups by itself.

## E. Vyapar (on a fresh install)

1. In Vyapar: Menu › Backup/Restore › Backup to phone. Note where the
   `.vyb` file went.
2. Fresh app › new shop › at "Bring data from Vyapar" choose that file.
   Note the seconds. The report lists products, categories, customers.
3. Check five products (price, stock) and five customers (what they owe)
   against Vyapar.
4. Choose a photo instead of the `.vyb`: it must say it is not a Vyapar
   backup.

## F. Receipt printer (Posiflow KP307, Android 12 or newer)

1. Switch the printer on. More › Printer › "Open Bluetooth settings": pair
   the printer (PIN is usually 0000 or 1234). Come back. **If the printer
   never appears in Android's Bluetooth list, stop and tell me: it is then
   a low-energy model and needs different code.**
2. "Allow Bluetooth": Android asks for "Nearby devices": allow. The
   printer is listed. Tap it (a tick appears).
3. "Print a test receipt". Note the seconds until paper comes out.
   Check: shop name large and centred; lines not cut at the right edge;
   Malayalam readable, not boxes or question marks; the paper is cut or
   fed far enough to tear.
4. Settings › Receipt language "English only", test again: sharper,
   faster, no Malayalam.
5. Make a bill: the receipt prints by itself. Print again from
   Home › Bills › the bill.
6. Switch the printer off and make a bill: the bill must save at once and
   say the receipt did not print. Note how many seconds until the message.
   Switch the printer on: More › Printer › "Waiting to print" › Print.
7. Leave the printer until it sleeps (or switch it off and on), then make
   one bill: exactly one whole receipt must print. Note if nothing prints,
   or if part of a receipt prints twice.
8. Switch the phone's Bluetooth off and print: "Bluetooth is switched
   off."
9. Android Settings › Apps › Shop Billing › Permissions › Nearby devices
   › Don't allow, then print: "The app is not allowed to use Bluetooth."
   Allow again.
10. A long bill (20 lines) in English and Malayalam: complete, no missing
    bands, no rubbish characters. If there are, tell me: the sending speed
    can be tuned.
11. If the shop has a cash drawer on the printer: Settings › tick "Open
    the cash drawer", make a cash bill: the drawer opens.

## G. Speed

1. After the Vyapar import (about 700 products): type in the bill's search
   box. Results must follow the typing without a wait.
2. Note anything that takes longer than a second anywhere.

## H. Label printer (4BARCODE 4B-2054N / Hirobot)

The label driver was written from the TSPL manual and has never met the
printer. This section finds out whether the printer speaks TSPL at all.

1. **Self-test page.** Load the label roll and switch the printer off. Hold
   FEED, switch on, and release when it starts printing. (If nothing prints,
   hold FEED for 3 to 5 seconds while it is already on.)
2. **Photograph the page.** Note the words on it: "TSPL", "TSPL2" or "TSC"
   (good); "ZPL" or "Zebra"; "EPL"; or a list of emulations with one marked
   current. Note any Bluetooth name and PIN, and the DPI.
3. **Pair.** Android Settings › Bluetooth, pair the printer (PIN usually 0000
   or 1234). If it never shows up, it may be USB only: report that.
4. **Choose it.** In the app: More › Labels. Under "Label printer" tap the
   printer; a ✓ appears. It must not be the receipt printer.
5. **Test label.** Leave the size on 50 × 25 mm and tap "Print one test
   label". A correct label has: exactly one sticker fed; a thin frame just
   inside all four edges; "TEST LABEL - TOP" upright at the top; "50 x 25 mm"
   under it; a barcode the app's scanner reads as TEST-1234; "₹123" in large
   black figures on white at the bottom.
6. **Real label.** Find one product, set 2 copies, print. Scan the barcode on
   the Bill screen and check that it adds that product.
7. **If something is wrong**, send a photo and say which:
   - A blank sticker feeds (one or several?). Check the roll is thermal side
     up: a fingernail scratch leaves a dark mark.
   - Command words are printed ("SIZE 50 mm", "CLS", "TEXT …"): the printer
     is not in TSPL mode. Send the self-test photo.
   - "₹123" is white on a black block: open "If the label prints wrong", tick
     "swap black and white", test again.
   - "₹123" is missing or garbage: choose "One picture" and test; if still
     wrong choose "Letters only". Say which worked.
   - Upside down: tick "The label comes out upside down: turn it".
   - Shifted: say which side is cut and by how many mm, then use "Move right
     / Move down" and test again.
   - Split across two stickers or a blank one between: measure the sticker's
     width, height and gap with a ruler and report them.
   - The barcode prints but does not scan: send a close photo of the bars.
   - The app shows an error: send the exact words.

## I. Back gesture, dark mode and the new look

1. Open More › Stock › Stock table. Swipe back from the edge of the screen (or press the back button). Expect: Stock, then More. One more back: Home. One more: the app goes to the background, it does not close a bill.
2. On Bill, add an item, tap Pay, then go back. Expect: only the Pay sheet closes; the items are still on the bill.
3. On Bill, tap Scan, then go back. Expect: only the camera closes.
4. Lock the app (the lock at the top of Home), then go back. Expect: the lock screen stays.
5. More › Display › Dark. Expect: every page turns dark at once, the status bar too. Close and open the app: still dark.
6. More › Display › Phone setting, then switch the phone itself between light and dark. Expect: the app follows.
7. Home on your phone: say whether everything fits on one screen without scrolling, and whether any text is cut or overlapping (send a screenshot if so). Do the same for Customers, a customer's page, and Products in Malayalam.

## J. New features (photos, designs, quick bill, sharing, orders, reminders)

Before installing: make a backup and send it off the phone (More › Backup). The app upgrades the data on first start.

1. Install over the old app and open it. Expect: all your products, customers and bills are still there.
2. Products › open a product › Photo › Take a photo. Expect: the photo shows on the page, in the product list and when the product is found on the Bill screen. Choose one from the gallery for another product.
3. Products › Designs › New design: one name, sizes S M L, two colours, some stock. Expect: a grid with the stock in each box; tapping a box opens that product. "Print labels for all" opens Labels with them.
4. Bill: after a few sales, "Often sold" shows items — tap one. Tap a category chip and pick an item. Take a line off with −, then "Put it back". On an empty bill tap "Repeat the last bill".
5. Bill › Customer: "Add a new customer" is at the top; type a phone number first and check it is carried into the form.
6. Bill › the microphone: say a product name in English, then in Malayalam. Try once in aeroplane mode. Note which work. (No microphone button means the phone has no speech app.)
7. More › Settings › Shop logo: choose a logo. More › Printer › test receipt: the logo is on top, sharp, about 2.5 cm high at most.
8. After a sale, "Send as a picture" › WhatsApp. Expect: a clean readable bill with the logo. From Bills, also try "Print or save as PDF". Try one credit bill and one with the app in Malayalam.
9. Bill: add items › "Save as estimate". More › Estimates › open it › share it › "Make the bill" › Pay. Expect: stock goes down only at the bill; the estimate then shows as billed.
10. More › Alteration orders › New order with measurements, charge and a promised day. Mark Ready (share the "ready" message), Delivered, then "Make the bill" and take the money. Expect: the order shows as billed.
11. More › Cash register › "Share today’s summary". Check the figures against Home.
12. More › Reports › Slow and old stock. Check two or three lines against what you know has not been selling.
13. More › Reminders: switch on and allow notifications. With no backup sent recently, a reminder should come within a few minutes. Leave the register day open past the closing reminder time: "Close the day" should come. Close the day before that time on another day: none should come.
14. More › Display › Bigger words: look at Home, Bill and a product page for cut-off text.
15. A customer with a birthday: open them on that date (or set today as the birthday to try) and send the greeting. "Bought before" lists their earlier bills.
16. Purchases › open a saved purchase › Photo of the supplier’s bill. Expect: the photo can be read when opened again.
