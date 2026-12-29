import type { ManualPage } from './index'

export const MANUAL_EN: ManualPage[] = [
  {
    id: 'setup',
    title: 'Setting up a new shop',
    steps: [
      'Open the app and choose [Set up a new shop].',
      'Type [Your name], a [Username] and a [Password], then press [Continue]. This is the owner’s login.',
      'The app shows a recovery code. Write it on paper and keep it away from the phone, then press [I have written it down].',
      'Type the [Shop name], [Address] and [Phone]. Add the GST number if the shop has one. Press [Continue].',
      'If the shop used Vyapar, press [Choose the Vyapar file] to bring products and customers. Otherwise press [Skip: start with an empty shop].',
      'Type a [Backup password] twice and press [Finish]. Write this password down too.',
      'Next, choose the printer in [More] › [Printer] and add products in [Products].',
    ],
    notes: [
      'The recovery code is the only way in if the owner forgets the password.',
      'Without the backup password nobody can open a backup, not even the owner.',
    ],
  },
  {
    id: 'bill',
    title: 'Making a bill',
    steps: [
      'Press [New bill] on the home screen, or the [Bill] tab at the bottom.',
      'Press [Scan] and hold the barcode inside the box, or type in [Find a product] and tap the product.',
      'Tap a line to change its quantity or price, or to give a discount on that line. Press [OK].',
      'For an item that is not in Products, press [Add an item that is not in Products].',
      'To put the bill on a customer’s name, press [Customer] and choose the customer.',
      'Press [Pay]. Choose [Cash], [UPI], [Card], [On credit] or [Split].',
      'For cash, type the [Cash received]; the app shows how much to give back.',
      'Press [Save the bill]. The receipt prints by itself if a printer is chosen.',
      'Press [New bill] for the next customer.',
    ],
    notes: [
      'A customer is not ready to pay yet? Press [Wait]. The bill is kept, and comes back from the waiting list.',
      '[On credit] needs a customer: the amount goes on the customer’s account.',
      'A changed price or a large discount asks for a Manager’s username and password.',
      'To see old bills, open [Bills] from the home screen. From a bill you can print it again or share it.',
    ],
  },
  {
    id: 'returns',
    title: 'Returns and exchange',
    steps: [
      'Open [More] › [Returns].',
      'Find the bill the items were sold on by its number, and tap it.',
      'Set how many of each item came back. Tick [Damaged] for an item that cannot be sold again.',
      'Choose how the money goes back, type the [Reason], and press [Save the return].',
      'For an exchange: open the bill in [Bills], press [Exchange for other items], enter what comes back and press [Go to the new bill]. Then add the new items and take or give the difference.',
    ],
    notes: [
      'An item that is not damaged goes back into stock by itself.',
      'When the customer has no bill, use [Return without a bill]. A Manager may have to approve.',
      'A whole bill made by mistake can be cancelled: open it in [Bills] and press [Cancel this bill].',
    ],
  },
  {
    id: 'customers',
    title: 'Customers and credit',
    steps: [
      'Open the [Customers] tab and press [Add] for a new customer. Type the name and phone, and a credit limit if you want one. Press [Save].',
      'To sell on credit, choose the customer on the bill and pay with [On credit].',
      'When the customer pays, open the customer and press [Money received]. Type the amount, choose how it was paid, and press [Save].',
      'To see everyone who owes, open [More] › [Money to collect].',
      'There you can press [Collect] to take money, [Promise] to note the day the customer said they will pay, and [Reminder] to send a message.',
    ],
    notes: [
      'The amount a customer owes changes only through bills, payments and returns. It cannot be typed over.',
      'Money that will never come can be written off with [Write off]; it needs a reason.',
    ],
  },
  {
    id: 'purchases',
    title: 'Purchases and suppliers',
    steps: [
      'Add the supplier once: [More] › [Suppliers] › [Add].',
      'When goods come, open [More] › [Purchases] and press [New purchase].',
      'Choose the supplier, and type the [Supplier\'s bill number] and the [Date on the bill].',
      'Find or scan each product. Type the quantity and what one cost, then press [Add to the purchase].',
      'Under [Paid now] choose how much was paid. What is not paid goes on the supplier’s account.',
      'Press [Save]. The stock goes up by itself.',
      'To pay a supplier later, open the supplier in [More] › [Suppliers] and press [Pay the supplier].',
    ],
    notes: [
      'Goods that go back to the supplier: open the purchase and press [Send goods back].',
    ],
  },
  {
    id: 'stock',
    title: 'Counting stock',
    steps: [
      'Open [More] › [Stock] and press [Count stock].',
      'Choose what to count: [Everything], [One category] or [One shelf]. Press [Start counting].',
      'For each product, type what is really on the shelf. If it matches the record, press [Same].',
      'When all are counted, press [Finish count]. The stock is corrected to what you counted.',
    ],
    notes: [
      'For one product only, open it in [Products] and press [Correct the stock].',
      'Damaged or expired goods are taken out in [More] › [Stock] › [Wastage].',
      'Products that are running out are in [More] › [Stock] › [Reorder list].',
    ],
  },
  {
    id: 'register',
    title: 'The cash register day',
    steps: [
      'In the morning open [More] › [Cash register]. Count the cash in the drawer, type it, and press [Open the day].',
      'Money put into the drawer that is not a sale: press [Cash in]. Money taken out: press [Cash out]. Give the reason each time.',
      'At night press [Close the day]. Count the cash in the drawer and press [Check].',
      'The app shows whether the cash is short or over. Say how much stays in the drawer for tomorrow, then press [Close the day] again.',
      'Press [Print] for the day report.',
    ],
    notes: [
      'A large difference needs a Manager to approve.',
      'Earlier days are under [Past days].',
    ],
  },
  {
    id: 'expenses',
    title: 'Expenses',
    steps: [
      'Open [More] › [Expenses] and press [Add].',
      'Choose or type what it was for, type the amount, and choose where it was paid from.',
      'Press [Save].',
    ],
    notes: [
      'An expense paid from the drawer comes off the day’s cash by itself.',
    ],
  },
  {
    id: 'reports',
    title: 'Reports',
    steps: [
      'Open [More] › [Reports] and tap the report you want.',
      'Choose the dates.',
      'To give it to the accountant, press [Send as Excel] or [Send as CSV]. To print it or keep it as a PDF, press [Print or save as PDF].',
    ],
  },
  {
    id: 'backup',
    title: 'Backup, and moving to a new phone',
    steps: [
      'The app makes a backup by itself once a day. It stays on the phone, so it is lost if the phone is lost.',
      'Every few days open [More] › [Backup] and press [Send backup]. Send the file to Google Drive, WhatsApp or email.',
      'On a new phone: install the app and choose [Restore a backup from another phone].',
      'Press [Choose the backup file] and pick the newest backup file.',
      'Type the [Backup password] and press [Restore].',
      'Sign in with the same usernames and passwords as on the old phone.',
    ],
    notes: [
      'The home screen reminds you when no backup has left the phone for some days.',
      'Without the backup password the file cannot be opened by anyone.',
    ],
  },
  {
    id: 'printers',
    title: 'Printers',
    steps: [
      'Switch the printer on. Open [More] › [Printer] and press [Open Bluetooth settings]. Pair the printer there.',
      'Come back and press [Look again]. Tap the printer’s name to choose it.',
      'Press [Print a test receipt].',
      'The paper width and the language of the receipt are in [More] › [Settings].',
    ],
    notes: [
      'The label printer is chosen in [More] › [Labels].',
    ],
  },
  {
    id: 'staff',
    title: 'Staff, PIN and lock',
    steps: [
      'Give each person their own login: [More] › [Staff] › [Add]. Type the name, a username and a first password, and choose the role.',
      'The person signs in and is asked to choose their own password.',
      'Each person sets a PIN in [More] › [My PIN and password] with [Set the PIN].',
      'Press [Lock] when you leave the phone. The next person taps their name and types their PIN.',
    ],
    notes: [
      'A Cashier makes bills. A Manager can also approve discounts and returns. The Admin can do everything.',
      'If a person leaves the shop, open them in [Staff] and press [Stop this person signing in].',
    ],
  },
  {
    id: 'noprint',
    title: 'When the printer does not print',
    steps: [
      'Carry on billing. The bill is saved even when the receipt does not print.',
      'Check that the printer is switched on, has paper, and that the lid is closed.',
      'Check that Bluetooth is on in the phone.',
      'Open [More] › [Printer]. Receipts that did not print are under [Waiting to print]. Press [Print] on each one.',
      'If that fails, press [Look again] and tap the printer’s name, then [Print a test receipt].',
      'Still nothing? Switch the printer off and on, and pair it again with [Open Bluetooth settings].',
    ],
    notes: [
      'A receipt you no longer need can be taken off the list with [Drop].',
      'Any old bill can be printed again from [Bills].',
    ],
  },
]
