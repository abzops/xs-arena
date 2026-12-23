// Easy view words, English and Malayalam (same pattern as XS Salon's Easy view).
import { useLang } from '../../lib/view';

const en = {
  home: 'Home', floor: 'Floor', bookings: 'Bookings', bills: 'Bills', more: 'More',
  hello: 'What would you like to do?',
  start: 'Start a game', startSub: (n: number) => (n ? `${n} free now` : 'Nothing free right now'),
  stop: 'Stop and bill', stopSub: (n: number) => (n ? `${n} playing now` : 'No games running'),
  bookingsSub: (n: number) => (n ? `${n} today` : 'None today'),
  free: 'What is free', freeSub: 'Tables, consoles and tracks',
  salesToday: 'Sales today', nBills: (n: number) => `${n} bill${n === 1 ? '' : 's'}`,
  step: (n: number, of: number) => `Step ${n} of ${of}`, back: 'Back',
  whichGame: 'Which game?', whichTable: 'Which one?', howLong: 'How long?', who: 'Who is playing?',
  freeCount: (n: number) => (n ? `${n} free` : 'All busy'), allBusy: 'Everything here is busy right now.',
  noLimit: 'No limit, stop when done', players: 'Players', cars: 'Cars',
  phone: 'Mobile number', name: 'Name', needed: 'Needed for every new customer', optional: 'Optional',
  startIt: (t: string) => `Start ${t}`, timer: 'timer', started: (n: string) => `${n} started`,
  nobodyPlaying: 'No games are running.', playingFor: (t: string) => `Playing ${t}`, paused: 'Paused',
  stopIt: (n: string) => `Stop ${n} and make the bill`, stopping: 'Stopping…', overBy: (t: string) => `${t} over time`, left: (t: string) => `${t} left`,
  sure: (n: string) => `Stop ${n} now?`, sureSub: 'The time stops and the bill is made. This can’t be undone.',
  yesStop: 'Yes, stop', noBack: 'No, go back',
  freeNow: 'Free now', busyNow: 'Playing now', outOfService: 'Out of service', tapToStart: 'Tap one to start a game.',
  nothingSetUp: 'No tables, consoles or tracks yet.',
  fullView: 'Switch to full view', easyView: 'Switch to easy view',
};
type Words = typeof en;

const ml: Words = {
  home: 'ഹോം', floor: 'ഫ്ലോർ', bookings: 'ബുക്കിങ്', bills: 'ബില്ലുകൾ', more: 'കൂടുതൽ',
  hello: 'എന്താണ് ചെയ്യേണ്ടത്?',
  start: 'ഗെയിം തുടങ്ങാം', startSub: (n) => (n ? `${n} എണ്ണം ഒഴിവുണ്ട്` : 'ഇപ്പോൾ ഒന്നും ഒഴിവില്ല'),
  stop: 'നിർത്തി ബിൽ ചെയ്യാം', stopSub: (n) => (n ? `${n} എണ്ണം കളിക്കുന്നു` : 'ഇപ്പോൾ കളി ഒന്നുമില്ല'),
  bookingsSub: (n) => (n ? `ഇന്ന് ${n}` : 'ഇന്ന് ഒന്നുമില്ല'),
  free: 'എന്തൊക്കെ ഒഴിവുണ്ട്', freeSub: 'ടേബിൾ, കൺസോൾ, ട്രാക്ക്',
  salesToday: 'ഇന്നത്തെ വിൽപ്പന', nBills: (n) => `${n} ബിൽ`,
  step: (n, of) => `ഘട്ടം ${n} / ${of}`, back: 'പിന്നോട്ട്',
  whichGame: 'ഏത് ഗെയിം?', whichTable: 'ഏതിൽ?', howLong: 'എത്ര സമയം?', who: 'ആരാണ് കളിക്കുന്നത്?',
  freeCount: (n) => (n ? `${n} ഒഴിവ്` : 'എല്ലാം തിരക്കിൽ'), allBusy: 'ഇതെല്ലാം ഇപ്പോൾ തിരക്കിലാണ്.',
  noLimit: 'സമയപരിധി ഇല്ല, കഴിയുമ്പോൾ നിർത്താം', players: 'കളിക്കാർ', cars: 'കാറുകൾ',
  phone: 'മൊബൈൽ നമ്പർ', name: 'പേര്', needed: 'പുതിയ ആളാണെങ്കിൽ വേണം', optional: 'വേണമെങ്കിൽ മാത്രം',
  startIt: (t) => `${t} തുടങ്ങുക`, timer: 'ടൈമർ', started: (n) => `${n} തുടങ്ങി`,
  nobodyPlaying: 'ഇപ്പോൾ കളി ഒന്നും നടക്കുന്നില്ല.', playingFor: (t) => `${t} ആയി കളിക്കുന്നു`, paused: 'നിർത്തി വെച്ചിരിക്കുന്നു',
  stopIt: (n) => `${n} നിർത്തി ബിൽ ചെയ്യുക`, stopping: 'നിർത്തുന്നു…', overBy: (t) => `${t} അധികം ആയി`, left: (t) => `${t} ബാക്കി`,
  sure: (n) => `${n} ഇപ്പോൾ നിർത്തണോ?`, sureSub: 'സമയം നിൽക്കും, ബിൽ ഉണ്ടാകും. ഇത് പിന്നീട് മാറ്റാൻ പറ്റില്ല.',
  yesStop: 'അതെ, നിർത്തുക', noBack: 'വേണ്ട, തിരികെ',
  freeNow: 'ഇപ്പോൾ ഒഴിവ്', busyNow: 'കളിക്കുന്നു', outOfService: 'കേടാണ്', tapToStart: 'ഗെയിം തുടങ്ങാൻ ഒന്നിൽ തൊടുക.',
  nothingSetUp: 'ടേബിളുകളോ കൺസോളുകളോ ഇതുവരെ ചേർത്തിട്ടില്ല.',
  fullView: 'മുഴുവൻ വ്യൂ കാണുക', easyView: 'എളുപ്പമുള്ള വ്യൂ കാണുക',
};

export function useWords() {
  const [lang] = useLang();
  return lang === 'ml' ? ml : en;
}
