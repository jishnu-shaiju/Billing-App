/* Malayalam for the day's summary message, the phone's reminders, the slow stock report and speaking a product name. */
export const REMINDERS_ML: Record<string, string> = {
  // The day's summary, shared as a message
  'Share today’s summary': 'ഇന്നത്തെ ചുരുക്കം അയയ്ക്കുക',
  'Summary of {date}': '{date}-ലെ ചുരുക്കം',
  'Bills: {count}': 'ബില്ലുകൾ: {count}',
  'Sales: {amount}': 'വിൽപ്പന: {amount}',
  'Cash: {amount}': 'പണം: {amount}',
  'UPI: {amount}': 'UPI: {amount}',
  'Card: {amount}': 'കാർഡ്: {amount}',
  'Credit: {amount}': 'ക്രെഡിറ്റ്: {amount}',
  'Other ways of paying: {amount}': 'മറ്റു രീതികളിൽ കിട്ടിയത്: {amount}',
  'Returns: {amount} ({count})': 'റിട്ടേൺ: {amount} ({count} എണ്ണം)',
  'Expenses: {amount}': 'ചെലവുകൾ: {amount}',
  'Cash that should be in the drawer: {amount}': 'ഡ്രോയറിൽ ഉണ്ടാകേണ്ട പണം: {amount}',
  'Customers owe in total: {amount} ({count} customers)': 'കസ്റ്റമർമാർ ആകെ തരാനുള്ളത്: {amount} ({count} പേർ)',
  'Low stock: {low} · Out of stock: {out}': 'സ്റ്റോക്ക് കുറവ്: {low} · സ്റ്റോക്ക് ഇല്ല: {out}',
  'Sold most:': 'കൂടുതൽ വിറ്റത്:',

  // Reminders on the phone (the sentences come from the data layer's remindersDue)
  'Send a backup': 'ബാക്കപ്പ് അയയ്ക്കുക',
  'No backup has left this phone yet. If the phone is lost, the shop’s data is lost.': 'ഇതുവരെ ഒരു ബാക്കപ്പും ഈ ഫോണിന് പുറത്തേക്ക് പോയിട്ടില്ല. ഫോൺ നഷ്ടപ്പെട്ടാൽ കടയുടെ വിവരങ്ങളും നഷ്ടപ്പെടും.',
  'No backup has left this phone for {days} days.': '{days} ദിവസമായി ഒരു ബാക്കപ്പും ഈ ഫോണിന് പുറത്തേക്ക് പോയിട്ടില്ല.',
  'The register day is still open. Count the cash and close it.': 'ഇന്നത്തെ കണക്ക് ഇനിയും ക്ലോസ് ചെയ്തിട്ടില്ല. പണം എണ്ണി ദിവസം ക്ലോസ് ചെയ്യുക.',
  '{count} customers to follow up today.': 'ഇന്ന് {count} കസ്റ്റമർമാരെ പണത്തിനായി വിളിക്കാനുണ്ട്.',
  '{count} products have run out of stock.': '{count} ഉൽപ്പന്നങ്ങളുടെ സ്റ്റോക്ക് തീർന്നു.',
  '{expired} batches are past their expiry date and {soon} more expire within {days} days.': '{expired} ബാച്ചുകളുടെ കാലാവധി കഴിഞ്ഞു; {soon} എണ്ണം കൂടി {days} ദിവസത്തിനകം തീരും.',
  '{count} batches expire within {days} days.': '{count} ബാച്ചുകളുടെ കാലാവധി {days} ദിവസത്തിനകം തീരും.',
  'Alteration orders': 'ആൾട്ടറേഷൻ ഓർഡറുകൾ',
  '{today} alteration orders are due today and {late} are late.': 'ഇന്ന് കൊടുക്കേണ്ട ആൾട്ടറേഷൻ ഓർഡറുകൾ {today}; വൈകിയവ {late}.',

  // Slow and old stock report
  'Slow and old stock': 'വിൽക്കാതെ കിടക്കുന്ന സ്റ്റോക്ക്',
  'Products in stock that have not sold since the first day of the dates chosen, the most money stuck first.': 'തിരഞ്ഞെടുത്ത തീയതികളുടെ ആദ്യ ദിവസം മുതൽ വിൽക്കാത്ത, സ്റ്റോക്കിലുള്ള ഉൽപ്പന്നങ്ങൾ; കൂടുതൽ പണം കുടുങ്ങിയത് ആദ്യം.',
  'Days unsold': 'വിൽക്കാതെ കിടന്ന ദിവസം',

  // Speaking a product name
  'This phone has no app that can listen to speech.': 'സംസാരം കേട്ട് എഴുതുന്ന ആപ്പ് ഈ ഫോണിൽ ഇല്ല.',
}
