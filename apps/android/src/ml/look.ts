/* Malayalam for the home screen, the More menu and the light/dark choice. */
export const LOOK_ML: Record<string, string> = {
  Display: 'സ്ക്രീൻ നിറം',
  'Phone setting': 'ഫോണിലേതുപോലെ',
  Light: 'വെളുപ്പ്',
  Dark: 'ഇരുണ്ടത്',
  'Nothing sold yet today.': 'ഇന്ന് ഇതുവരെ ഒന്നും വിറ്റിട്ടില്ല.',
  'Show less': 'കുറച്ച് കാണിക്കുക',
  'Stock and buying': 'സ്റ്റോക്കും വാങ്ങലും',
  'The shop': 'കട',
  '{count} more to look at': 'ശ്രദ്ധിക്കേണ്ട {count} കാര്യങ്ങൾ കൂടി',
  '{qty} on the bill': 'ബില്ലിൽ {qty}',
}

/* Malayalam for pictures. */
export const PHOTO_ML: Record<string, string> = {
  'Take a photo': 'ഫോട്ടോ എടുക്കുക',
  'Choose from the phone': 'ഫോണിൽ നിന്ന് തിരഞ്ഞെടുക്കുക',
  'Remove the photo': 'ഫോട്ടോ നീക്കുക',
  'Save it first, then add the photo.': 'ആദ്യം സേവ് ചെയ്യുക, പിന്നെ ഫോട്ടോ ചേർക്കുക.',
  'The photo must be a JPEG or PNG picture.': 'ഫോട്ടോ JPEG അല്ലെങ്കിൽ PNG ചിത്രം ആയിരിക്കണം.',
  'The photo could not be read. Take it again.': 'ഫോട്ടോ വായിക്കാൻ കഴിഞ്ഞില്ല. വീണ്ടും എടുക്കുക.',
  'The photo is too big. Take it again.': 'ഫോട്ടോ വളരെ വലുതാണ്. വീണ്ടും എടുക്കുക.',
}

/* Malayalam for the quicker bill screen, text size and the customer's history. */
export const QUICK_ML: Record<string, string> = {
  'Often sold': 'കൂടുതൽ വിൽക്കുന്നവ',
  'Repeat the last bill': 'കഴിഞ്ഞ ബിൽ ആവർത്തിക്കുക',
  'There is no earlier bill to repeat.': 'ആവർത്തിക്കാൻ മുമ്പത്തെ ബിൽ ഇല്ല.',
  'The items of the last bill are no longer sold.': 'കഴിഞ്ഞ ബില്ലിലെ സാധനങ്ങൾ ഇപ്പോൾ വിൽക്കുന്നില്ല.',
  'The items of bill {number} are on the bill, at today’s prices.': '{number} ബില്ലിലെ സാധനങ്ങൾ ഇന്നത്തെ വിലയിൽ ബില്ലിൽ ചേർത്തു.',
  'This product is no longer sold.': 'ഈ സാധനം ഇപ്പോൾ വിൽക്കുന്നില്ല.',
  '{name} was taken off the bill.': '{name} ബില്ലിൽ നിന്ന് മാറ്റി.',
  'Put it back': 'തിരികെ ചേർക്കുക',
  'No customer found. Add them as a new customer.': 'ഉപഭോക്താവിനെ കണ്ടില്ല. പുതിയ ഉപഭോക്താവായി ചേർക്കുക.',
  'Size of the words': 'അക്ഷരങ്ങളുടെ വലുപ്പം',
  'Normal words': 'സാധാരണ',
  'Big words': 'വലുത്',
  'Bigger words': 'കൂടുതൽ വലുത്',
  'Birthday greeting': 'ജന്മദിനാശംസ',
  'Birthday today. Tap to send a greeting.': 'ഇന്ന് ജന്മദിനമാണ്. ആശംസ അയയ്ക്കാൻ തൊടുക.',
  'Bought before': 'മുമ്പ് വാങ്ങിയവ',
}

/* Malayalam for linking estimates, alteration orders, reminders and the microphone. */
export const LINKS_ML: Record<string, string> = {
  Alteration: 'ആൾട്ടറേഷൻ',
  'Alteration order {number} is on the bill. Take the money as usual.': 'ആൾട്ടറേഷൻ ഓർഡർ {number} ബില്ലിൽ ചേർത്തു. പതിവുപോലെ പണം വാങ്ങുക.',
  'Estimate {number} is on the bill. Check the prices, then take the money.': 'എസ്റ്റിമേറ്റ് {number} ബില്ലിൽ ചേർത്തു. വില പരിശോധിച്ച് പണം വാങ്ങുക.',
  'Saved as estimate {number}. Find it in More › Estimates.': 'എസ്റ്റിമേറ്റ് {number} ആയി സേവ് ചെയ്തു. കൂടുതൽ › എസ്റ്റിമേറ്റുകൾ എന്നതിൽ കാണാം.',
  'Save as estimate': 'എസ്റ്റിമേറ്റായി സേവ് ചെയ്യുക',
  Reminders: 'ഓർമ്മപ്പെടുത്തലുകൾ',
  'Remind me on this phone: backup, closing the day, follow-ups, stock that ran out': 'ഈ ഫോണിൽ ഓർമ്മിപ്പിക്കുക: ബാക്കപ്പ്, ദിവസം അടയ്ക്കൽ, ഫോളോ-അപ്പ്, തീർന്ന സ്റ്റോക്ക്',
  'Notifications are blocked for this app. Allow them in the phone’s settings, then switch this on again.': 'ഈ ആപ്പിന് അറിയിപ്പുകൾ തടഞ്ഞിരിക്കുന്നു. ഫോണിന്റെ സെറ്റിങ്സിൽ അനുവദിച്ച ശേഷം ഇത് വീണ്ടും ഓൺ ചെയ്യുക.',
  'Say the product name': 'സാധനത്തിന്റെ പേര് പറയുക',
}
