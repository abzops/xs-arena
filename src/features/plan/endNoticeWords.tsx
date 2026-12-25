// XS Arena words for the shared plan-end notice (src/components/end-notice), copied from XS Gym's
// (feat/trial-end-notice 561869b, UX review of 24 Dec 2026, section B) with Arena's page names.
// Every date and number comes from the server or the pricing data.
import type { BannerWords, PopupWords } from '../../components/end-notice/EndNotice';
import { dateTimeEn, dateTimeMl, timeEn, timeMl } from '../../components/end-notice/endDates';
import type { EndNotice } from '../../lib/billingApi';

/** Price line for the popup, from the pricing data only. null = leave the sentence out. */
export type NoticePrice = { amount: string; yearly: boolean; plan?: string } | null;

const trial = (n: EndNotice) => n.kind === 'trial';

/** Banner (line at the top), in the app's one language. `payHref` = the owner's Plan page; null for staff. */
export function bannerWords(n: EndNotice, payHref: string | null, lang: 'en' | 'ml' = 'en'): BannerWords {
  const w = bannerBoth(n, payHref);
  return { ...w, lines: w.lines.filter((l) => l.lang === lang),
    action: w.action && { ...w.action, label: lang === 'ml' ? 'അടയ്ക്കൂ' : w.action.label } };
}

function bannerBoth(n: EndNotice, payHref: string | null): BannerWords {
  const staff = !payHref;
  const action = payHref ? { label: 'Pay', href: payHref } : undefined;
  const en = (t: string) => ({ lang: 'en', text: t }), ml = (t: string) => ({ lang: 'ml', text: t });
  const tell = (e: string, m: string) => (staff ? [en(`${e}. Please tell the owner`), ml(`${m}. ഉടമയോട് പറയൂ`)] : [en(e), ml(m)]);
  switch (n.stage) {
    case 'ending': {
      const d = n.days_left ?? 0;
      const T = trial(n) ? 'Your free trial' : 'Your plan', M = trial(n) ? 'ഫ്രീ ട്രയൽ' : 'പ്ലാൻ';
      const lines = d <= 0 ? [en(`${T} ends today`), ml(`${M} ഇന്ന് തീരും`)]
        : d === 1 ? [en(`${T} ends tomorrow`), ml(`${M} നാളെ തീരും`)]
          : [en(`${T} ends in ${d} days`), ml(`${M} ${d} ദിവസം കൂടി മാത്രം`)];
      return { lines, tone: 'info', action };
    }
    case 'pay_by':
      return { lines: tell(`${trial(n) ? 'Free trial' : 'Plan'} ended. Pay by ${dateTimeEn(n.pay_by)}`,
        `${trial(n) ? 'ട്രയൽ' : 'പ്ലാൻ'} കഴിഞ്ഞു. ${dateTimeMl(n.pay_by)}-ന് മുമ്പ് പണം അടയ്ക്കൂ`), tone: 'warn', action };
    case 'last_day':
      return { lines: tell(`Last day to pay: today until ${timeEn(n.pay_by)}`, `പണം അടയ്ക്കാൻ ഇന്ന് ${timeMl(n.pay_by)} വരെ മാത്രം`), tone: 'warn', action };
    default:
      return staff
        ? { lines: [en('View only: plan not paid. Please tell the owner'), ml('ഇപ്പോൾ കാണാൻ മാത്രം. പണം അടച്ചിട്ടില്ല. ഉടമയോട് പറയൂ')], tone: 'bad' }
        : { lines: [en('View only. Pay to add or change again'), ml('ഇപ്പോൾ കാണാൻ മാത്രം. തുടരാൻ പണം അടയ്ക്കൂ')], tone: 'bad', action };
  }
}

/** Popup after the end, during the extra days. One language at a time (switch at the top). */
export function popupWords(n: EndNotice, isOwner: boolean, price: NoticePrice): PopupWords {
  const last = n.stage === 'last_day';
  const priceEn = !price ? '' : price.plan
    ? <> Your {price.plan} plan is <b>{price.amount}</b> {price.yearly ? 'a year' : 'a month'}.</>
    : <> From <b>{price.amount}</b> {price.yearly ? 'a year' : 'a month'}.</>;
  const priceMl = !price ? '' : price.plan
    ? <> {price.plan} പ്ലാൻ: {price.yearly ? 'വർഷം' : 'മാസം'} <b>{price.amount}</b>.</>
    : <> {price.yearly ? 'വർഷം' : 'മാസം'} <b>{price.amount}</b> മുതൽ.</>;
  return {
    en: {
      title: trial(n) ? 'Your free trial has ended' : 'Your plan has ended',
      lines: [
        last ? <><b>Today is the last day to pay.</b> The app works until {timeEn(n.pay_by)} tonight.</>
          : <>The app works as usual until <b>{dateTimeEn(n.pay_by)}</b>.</>,
        isOwner ? <>{last ? 'Pay today to keep using it.' : 'Pay before then to keep using it.'}{priceEn}</>
          : (last ? 'The owner must pay today to keep using it.' : 'The owner must pay before then to keep using it.'),
        isOwner ? "If you don't pay, you can only view and download. Nothing is deleted." : <b>Please tell the owner.</b>,
      ],
      primary: isOwner ? 'Pay' : 'OK',
      secondary: isOwner ? 'Later' : undefined,
    },
    ml: {
      title: trial(n) ? 'ഫ്രീ ട്രയൽ കഴിഞ്ഞു' : 'പ്ലാൻ കഴിഞ്ഞു',
      lines: [
        last ? <><b>പണം അടയ്ക്കാൻ ഇന്നാണ് അവസാന ദിവസം.</b> ഇന്ന് {timeMl(n.pay_by)} വരെ ആപ്പ് ഉപയോഗിക്കാം.</>
          : <><b>{dateTimeMl(n.pay_by)}</b> വരെ ആപ്പ് പഴയതുപോലെ ഉപയോഗിക്കാം.</>,
        isOwner ? <>{last ? 'തുടർന്നും ഉപയോഗിക്കാൻ ഇന്നുതന്നെ പണം അടയ്ക്കൂ.' : 'തുടർന്നും ഉപയോഗിക്കാൻ അതിനു മുമ്പ് പണം അടയ്ക്കൂ.'}{priceMl}</>
          : (last ? 'തുടർന്നും ഉപയോഗിക്കാൻ ഉടമ ഇന്നുതന്നെ പണം അടയ്ക്കണം.' : 'തുടർന്നും ഉപയോഗിക്കാൻ അതിനു മുമ്പ് ഉടമ പണം അടയ്ക്കണം.'),
        isOwner ? 'പണം അടച്ചില്ലെങ്കിൽ കാണാനും ഡൗൺലോഡ് ചെയ്യാനും മാത്രമേ പറ്റൂ. ഒന്നും ഡിലീറ്റ് ആകില്ല.' : <b>ദയവായി ഉടമയോട് പറയൂ.</b>,
      ],
      primary: isOwner ? 'പണം അടയ്ക്കാം' : 'ശരി',
      secondary: isOwner ? 'പിന്നീട്' : undefined,
    },
  };
}

/** One sentence for the Plan page, in the app's one language. */
export function statusWords(n: EndNotice, lang: 'en' | 'ml' = 'en'): string {
  const T = trial(n) ? 'Your free trial' : 'Your plan', M = trial(n) ? 'ഫ്രീ ട്രയൽ' : 'പ്ലാൻ';
  if (lang === 'ml') {
    const by = dateTimeMl(n.pay_by);
    switch (n.stage) {
      case 'ending': return `${M} ${n.days_left === 0 ? 'ഇന്ന്' : n.days_left === 1 ? 'നാളെ' : `${n.days_left} ദിവസം കഴിഞ്ഞ്`} തീരും. അതിനു മുമ്പ് പണം അടച്ചാൽ ഇത് തീരുമ്പോൾ പുതിയ കാലാവധി തുടങ്ങും.`;
      case 'pay_by': case 'last_day': return `${M} കഴിഞ്ഞു. ${by} വരെ ആപ്പ് പഴയതുപോലെ ഉപയോഗിക്കാം.`;
      default: return `${M} കഴിഞ്ഞു. കാണാനും ഡൗൺലോഡ് ചെയ്യാനും പറ്റും; ഒന്നും ഡിലീറ്റ് ആകില്ല. വീണ്ടും മാറ്റങ്ങൾ വരുത്താൻ പണം അടയ്ക്കൂ.`;
    }
  }
  const by = dateTimeEn(n.pay_by);
  switch (n.stage) {
    case 'ending': return `${T} ends ${n.days_left === 0 ? 'today' : n.days_left === 1 ? 'tomorrow' : `in ${n.days_left} days`}. Pay before then and the new period starts when this one ends.`;
    case 'pay_by': case 'last_day': return `${T} has ended. The app works as usual until ${by}.`;
    default: return `${T} ended. You can view and download; nothing is deleted. Pay to add or change again.`;
  }
}
