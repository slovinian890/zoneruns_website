/* Language switch. The English sentence is the key, so a missing translation simply shows English.
   js/app/sl.js holds the Slovenian ones. */
import { SL, SL_NOUNS } from './sl.js';

const KEY = 'zoneruns-lang';
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
let lang = read() === 'sl' ? 'sl' : 'en';

export const getLang = () => lang;
export const setLang = (next) => {
  lang = next === 'sl' ? 'sl' : 'en';
  try { localStorage.setItem(KEY, lang); } catch { /* private mode: lasts until reload */ }
  document.documentElement.lang = lang;
};
export const locale = () => (lang === 'sl' ? 'sl-SI' : 'en-GB');

export const t = (text, vars = {}) => {
  const line = (lang === 'sl' && SL[text]) || text;
  const said = line.replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  return lang === 'en' ? said.replace(/s’s /g, 's’ ') : said;       // the Night Owls’ tiles
};

const EN_NOUNS = {
  tile: ['tile', 'tiles'], tileAcc: ['tile', 'tiles'], day: ['day', 'days'], run: ['run', 'runs'], coin: ['coin', 'coins'],
  bounty: ['bounty', 'bounties'], reward: ['daily reward', 'daily rewards'], comment: ['comment', 'comments'], member: ['member', 'members'],
  follower: ['follower', 'followers'], form: ['form', 'forms'], refund: ['bounty refund', 'bounty refunds'], fortify: ['tile fortified', 'tiles fortified'],
  payout: ['bounty collected', 'bounties collected'], badge: ['badge', 'badges'],
};
export const formatNumber = (n, digits = 0) => new Intl.NumberFormat(lang === 'sl' ? 'sl-SI' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);

/** Slovenian has four forms: 1 ploščica, 2 ploščici, 3–4 ploščice, 5 ploščic. */
export const noun = (n, word) => {
  const abs = Math.abs(Math.round(n));
  if (lang === 'sl') {
    const forms = SL_NOUNS[word], m = abs % 100;
    return forms[m === 1 ? 0 : m === 2 ? 1 : m === 3 || m === 4 ? 2 : 3];
  }
  return EN_NOUNS[word][abs === 1 ? 0 : 1];
};
export const count = (n, word) => `${formatNumber(n)} ${noun(n, word)}`;
