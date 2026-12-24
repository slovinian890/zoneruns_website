/* Heroes: grouped by rarity, locked ones as shapes with their real price. */
import { count, t } from './i18n.js';
import { h, icon, num } from './util.js';
import { costToFinal, MAX_FORM, RARITY } from './data.js';
import { accentOf, btn, busy, note, pageHead, sprite, tabs, toast } from './ui.js';

const ORDER = ['legendary', 'epic', 'rare', 'common'], NAMES = { legendary: 'Legendary', epic: 'Epic', rare: 'Rare', common: 'Common' };
const SHAPE_FORM = 12;                                         // a grown form makes the better silhouette

export const page = async (ctx) => {
  const { d } = ctx, body = h('div'), head = h('div'); let show = 'all', chosen = null, jump = null;
  const banner = (x, span) => {
    const last = x.owned && x.form >= MAX_FORM, short = x.cost - d.coins();
    const evolve = btn(t('Evolve for {coins}', { coins: count(x.cost, 'coin') }), { disabled: short > 0, onclick: () => busy(evolve, async () => { jump = x.id; await d.evolve(x); toast(t('{name} is now form {n}.', { name: x.name, n: x.form + 1 })); }) });
    const unlock = btn(x.cost ? t('Unlock for {coins}', { coins: count(x.cost, 'coin') }) : t('Unlock'), { disabled: short > 0, onclick: () => busy(unlock, async () => { jump = x.id; await d.unlock(x); toast(t('{name} is yours.', { name: x.name })); }) });
    const stand = btn(t('Put on my land'), { kind: 'line', onclick: () => busy(stand, async () => { await d.chooseHero(x); toast(t('{name} stands on your land now.', { name: x.name })); }) });
    const say = x.owned ? [h('b', { text: last ? t('Final form') : t('Form {n}', { n: x.form + 1 }) }), note(last ? t('{name} doesn’t get stronger than this.', { name: x.name }) : t('{name}’s next form. {coins} to the final one.', { name: x.name, coins: count(costToFinal(x.form), 'coin') }))] : [h('b', { text: x.name }), note(t('Starts as form 1 and grows with your coins.'))];
    return h('div', { class: 'evo', style: { '--span': span, '--c': accentOf(x.slug) } }, h('div', { class: 'evo__art' }, x.owned ? [h('span', { class: jump === x.id ? 'is-jump' : null }, sprite(x.slug, x.form, { alt: x.name })), last ? null : [icon('right'), sprite(x.slug, x.form + 1)]] : [sprite(x.slug, 1), icon('right'), sprite(x.slug, SHAPE_FORM, { shape: true })]),
      h('div', { class: 'evo__say' }, say, h('div', { class: 'row' }, x.owned && !x.active ? stand : null, x.owned ? (last ? null : evolve) : unlock), short > 0 && !last ? note(t('{coins} short.', { coins: count(short, 'coin') })) : null));
  };
  const paint = () => {
    const all = d.heroList(), mine = all.filter((x) => x.owned), coins = d.coins(), locked = all.filter((x) => !x.owned), can = locked.filter((x) => x.cost <= coins);
    chosen = all.find((x) => chosen && x.id === chosen.id) || d.activeHero() || all[0];
    const list = all.filter((x) => (show === 'mine' ? x.owned : show === 'can' ? x.cost <= coins && !(x.owned && x.form >= MAX_FORM) : true));
    head.replaceChildren(pageHead(t('Heroes'), `${t('{n} of {all} collected.', { n: mine.length, all: all.length })} ${!locked.length ? t('That is all of them.') : can.length === locked.length ? t('You have enough coins for any of them.') : can.length ? t('You have enough coins for {n} more.', { n: can.length }) : t('The next one costs {coins}.', { coins: count(Math.min(...locked.map((x) => num(x.cost))), 'coin') })}`,
      tabs([['all', t('All')], ['mine', t('Yours')], ['can', t('Can afford')]], show, (v) => { show = v; paint(); }, t('Show'))));
    const groups = ORDER.map((r) => [r, list.filter((x) => x.rarity === r).sort((a, b) => b.owned - a.owned || num(a.sort_order) - num(b.sort_order))]).filter((g) => g[1].length);
    body.replaceChildren(...(groups.length ? groups.map(([r, xs]) => h('section', { class: 'herogroup' }, h('h2', { style: { color: RARITY[r] }, text: t(NAMES[r]) }), h('div', { class: 'herogrid' }, xs.map((x) => h('button', { type: 'button', class: `hc${x.active ? ' is-active' : ''}${x.id === chosen.id ? ' is-chosen' : ''}`, 'aria-pressed': String(x.id === chosen.id), onclick: () => { chosen = x; jump = null; const y = window.scrollY; paint(); window.scrollTo(0, y); } },
      sprite(x.slug, x.owned ? x.form : SHAPE_FORM, { shape: !x.owned }), h('b', { text: x.name }), h('span', { class: 'note', text: x.owned ? t('Form {n} of {all}', { n: x.form, all: MAX_FORM }) : x.cost ? count(x.cost, 'coin') : t('Free') }))),
    xs.some((x) => x.id === chosen.id) ? banner(chosen, 7 - (xs.length % 7) >= 4 && xs.length % 7 ? 7 - (xs.length % 7) : 7) : null))) : [note(show === 'can' ? t('Nothing for {coins} yet. Runs and the daily reward bring more.', { coins: count(coins, 'coin') }) : t('No heroes yet.'))]));
    if (!mine.length) { const go = btn(t('Meet your first hero'), { onclick: () => busy(go, () => d.starterHero()) }); body.prepend(h('p', {}, go)); }
  };
  paint(); ctx.cleanup(d.on('hero', paint)); ctx.cleanup(d.on('coins', paint));
  return h('div', { class: 'wrap page' }, head, body);
};
