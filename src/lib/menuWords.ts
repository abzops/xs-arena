// Menu words in the app's one language (xs-standard 3b). English is the key; a label without a
// Malayalam word stays in English. Screens not yet translated keep their English content.
import type { Lang } from './lang';

const ML: Record<string, string> = {
  Home: 'ഹോം', Floor: 'ഫ്ലോർ', 'XS AI': 'XS AI', Bookings: 'ബുക്കിങ്', Bills: 'ബില്ലുകൾ', Customers: 'കസ്റ്റമർമാർ',
  'Day summary': 'ദിവസ സംഗ്രഹം', Expenses: 'ചെലവുകൾ', 'Shift & cash': 'ഷിഫ്റ്റും ക്യാഷും', Snacks: 'സ്നാക്സ്', 'Send offer': 'ഓഫർ അയയ്ക്കാം',
  'RC fleet': 'RC കാറുകൾ', Repairs: 'റിപ്പയർ', Assets: 'സാധനങ്ങൾ', 'Floor designer': 'ഫ്ലോർ ഡിസൈൻ', Prices: 'നിരക്കുകൾ', Team: 'ടീം',
  'Plan & payment': 'പ്ലാനും പേയ്മെന്റും', Settings: 'സെറ്റിങ്സ്', More: 'കൂടുതൽ', 'More tools': 'മറ്റു ടൂളുകൾ', Setup: 'സെറ്റപ്പ്',
  'How to use': 'ഉപയോഗിക്കുന്ന വിധം', 'How to use XS Arena': 'XS Arena ഉപയോഗിക്കുന്ന വിധം', 'Sign out': 'സൈൻ ഔട്ട്',
  'Switch to full view': 'മുഴുവൻ വ്യൂ കാണുക', 'Switch to easy view': 'എളുപ്പമുള്ള വ്യൂ കാണുക',
  'Trial ends today': 'ട്രയൽ ഇന്ന് തീരും', 'Trial ends tomorrow': 'ട്രയൽ നാളെ തീരും',
};

/** The menu word for `label` in `lang`. */
export function menuWord(label: string, lang: Lang): string {
  return lang === 'ml' ? ML[label] ?? label : label;
}
