// Dates for plan-end notices, always in India time, from server timestamps (never the phone clock).
// Shared: no app words here. Copy this folder as it is into XS Salon or XS Arena.
// Non-breaking spaces keep "2 Jan" and "11:59 pm" on one line.

const TZ = 'Asia/Kolkata';
const NB = '\u00a0';

const parts = (iso: string) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
  .formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ML_MONTHS = ['ജനുവരി', 'ഫെബ്രുവരി', 'മാർച്ച്', 'ഏപ്രിൽ', 'മേയ്', 'ജൂൺ', 'ജൂലൈ', 'ഓഗസ്റ്റ്', 'സെപ്റ്റംബർ', 'ഒക്ടോബർ', 'നവംബർ', 'ഡിസംബർ'];

/** "11:59 pm" */
export function timeEn(iso: string): string {
  const { hour, minute } = parts(iso); const h = Number(hour);
  return `${h % 12 === 0 ? 12 : h % 12}:${minute}${NB}${h < 12 ? 'am' : 'pm'}`;
}
/** "രാത്രി 11:59" */
export function timeMl(iso: string): string {
  const { hour, minute } = parts(iso); const h = Number(hour);
  const part = h < 12 ? 'രാവിലെ' : h < 16 ? 'ഉച്ചയ്ക്ക്' : h < 19 ? 'വൈകുന്നേരം' : 'രാത്രി';
  return `${part}${NB}${h % 12 === 0 ? 12 : h % 12}:${minute}`;
}
/** "2 Jan, 11:59 pm" */
export function dateTimeEn(iso: string): string {
  const { day, month } = parts(iso);
  return `${Number(day)}${NB}${EN_MONTHS[Number(month) - 1]}, ${timeEn(iso)}`;
}
/** "ജനുവരി 2, രാത്രി 11:59" */
export function dateTimeMl(iso: string): string {
  const { day, month } = parts(iso);
  return `${ML_MONTHS[Number(month) - 1]}${NB}${Number(day)}, ${timeMl(iso)}`;
}
