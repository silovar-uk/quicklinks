'use strict';
/*
 * ui.js — 描画・操作・シート・スマホの外枠・引き出しの整理の画面・管理・
 * ブックマークレット(#add=)の受け取りをここにまとめる。データは core.js を使う。
 */

const ICON = {
  all: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16"/></svg>',
  unopened: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle class="f" cx="12" cy="12" r="2.5"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 4 2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.3 7.2 18.9l.9-5.4-3.9-3.8 5.4-.8z"/></svg>',
  prompt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19h4l10-10-4-4L5 15v4Z"/><path d="m13.5 6.5 4 4"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.3 5.1L10.6 2.5L13.4 2.5L13.7 5.1L15.7 5.9L17.7 4.3L19.7 6.3L18.1 8.3L18.9 10.3L21.5 10.6L21.5 13.4L18.9 13.7L18.1 15.7L19.7 17.7L17.7 19.7L15.7 18.1L13.7 18.9L13.4 21.5L10.6 21.5L10.3 18.9L8.3 18.1L6.3 19.7L4.3 17.7L5.9 15.7L5.1 13.7L2.5 13.4L2.5 10.6L5.1 10.3L5.9 8.3L4.3 6.3L6.3 4.3L8.3 5.9Z"/><circle cx="12" cy="12" r="2.9"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="f" cx="5" cy="12" r="1.5"/><circle class="f" cx="12" cy="12" r="1.5"/><circle class="f" cx="19" cy="12" r="1.5"/></svg>',
  undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
  organize: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h11M4 17h7"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5"/></svg>'
};

// 画面だけのはたらき(検索欄の値・引き出し・見る長さ・選択中など)。保存データには入れない
const U = { view: 'links', drawer: 'ALL', kind: 'all', query: '', active: -1, sel: null, organize: false, scroll: {} };
const mqHand = matchMedia('(max-width: 899px)');
const hand = () => mqHand.matches;
const find = (kind, id) => (kind === 'link' ? state.items : state.promptMemos).find(x => x.id === id);
const dot = name => `<span class="dot" style="--c:${escapeHtml(getProjectColor(name).border || getProjectColor(name).text || '#bbb')}" aria-hidden="true"></span>`;

/* ============ フォーカスの保存・復元(innerHTML再描画でbodyへ落ちるのを防ぐ) ============ */
function focusLocator(el) {
  if (!el || el === document.body) return null;
  if (el.id) return { by: 'id', value: el.id };
  for (const attr of ['data-rail', 'data-kind', 'data-seg', 'data-strip', 'data-id', 'data-cat', 'data-org']) {
    if (el.hasAttribute(attr)) return { by: 'attr', attr, value: el.getAttribute(attr) };
  }
  return null;
}
function restoreFocus(locator) {
  if (!locator) return;
  let el = null;
  try {
    el = locator.by === 'id' ? document.getElementById(locator.value) : document.querySelector(`[${locator.attr}="${CSS.escape(locator.value)}"]`);
  } catch { /* CSS.escapeが使えない環境では諦める */ }
  el?.focus?.({ preventScroll: true });
}

/* ============ 引き出し(左のrail・スマホのボタンと札のシート) ============ */
function moodCounts() {
  const m = new Map();
  state.items.filter(i => !i.archived).forEach(item => { const p = item.projectName || '未分類'; m.set(p, (m.get(p) || 0) + 1); });
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
}
function railItem(key, icon, name, n, current) {
  return `<button class="rail-item" type="button" data-rail="${escapeHtml(key)}" aria-current="${current}">${icon}<span class="nm">${escapeHtml(name)}</span><span class="n">${n}</span></button>`;
}
function currentRailKey() {
  if (U.view === 'manage') return 'manage';
  if (U.view === 'prompts') return 'prompts';
  if (U.drawer === 'ALL') return 'all';
  if (U.drawer === 'UNOPENED') return 'unopened';
  if (U.drawer === 'FAV') return 'fav';
  return 'cat:' + U.drawer;
}
function tagRank(kind,name,key) {
  const k=tagKey(name);
  if(k===key)return 0;
  const {words,prefixes}=categoryTerms(kind,name);
  const keys=words.map(tagKey), romans=prefixes.map(tagKey);
  if(keys.includes(key)||romans.includes(key))return 1;
  if(k.startsWith(key)||keys.some(v=>v.startsWith(key))||romans.some(v=>v.startsWith(key)))return 2;
  return k.includes(key)||keys.some(v=>v.includes(key)) ? 3 : 4;
}
function categoryTile(name,count,aliases,attrs,classes='') {
  const h=escapeHtml;
  return `<button type="button" class="tag category-tile ${classes}" ${attrs} style="${tileStyle(name)}" aria-label="${h(name)} ${count}件${aliases?' 別名 '+h(aliases):''}">
    <span class="nm">${capHtml(name)}</span><span class="n">${count}件</span>
    ${aliases?`<small class="alias-line">${h(aliases)}</small>`:''}</button>`;
}
function orgHtml(kind = 'links') {
  const c=organizerConfig[kind], h=escapeHtml;
  const list=c.names().map(n=>[n,c.count(n)]).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ja'));
  const drag=window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
  return `<div class="org-head" id="organizer"><b>${h(c.label)}を整理</b>
    <div class="m-row"><button class="btn" type="button" data-org-done>完了</button><button class="btn" type="button" data-ce-open="${kind}">一括編集</button><button class="btn" type="button" data-tidy-open="${kind}">まとめて整理</button></div>
    <input class="inp org-find" type="search" autocomplete="off" placeholder="名前・よみ・別名で探す" aria-label="${h(c.label)}を名前・よみ・別名で探す">
    <span><span data-org-total role="status">${list.length}個</span>・タップで編集${drag?'・重ねて統合':''}</span></div>
    <div class="category-grid">${list.map(([name,count])=>`<div class="org-row" data-org="${h(name)}" data-category-kind="${kind}">
      ${categoryTile(name,count,categoryAliases(kind,name),`data-org-more="${h(name)}" data-org-kind="${kind}" ${drag?'draggable="true"':''}`,drag?'org-more org-drag':'org-more')}
    </div>`).join('')}</div>`;
}
function filterOrganizer(root,kind){
  const input=root.querySelector('.org-find');
  const key=tagKey(input.value);
  let count=0;
  for(const row of root.querySelectorAll('[data-org]')){
    const rank=key ? tagRank(kind,row.dataset.org,key) : 0;
    row.hidden=rank===4;
    row.style.order=rank;
    if(!row.hidden)count++;
  }
  root.querySelector('[data-org-total]').textContent=count ? count+'個' : '該当なし';
}
function refreshOrganizer(kind){
  const root=$('catSheet').open ? $('catMenu') : U.organize ? $('rail') : null;
  const find=root?.querySelector('.org-find')?.value||'';
  const top=root?.scrollTop||0;
  render();
  refreshDrawerSheet();
  refreshSaveTags();
  if(!root)return;
  if(root===$('catMenu')){root.innerHTML=orgHtml(kind);bindOrganizerDrag(root,kind);}
  root.querySelector('.org-find').value=find;
  filterOrganizer(root,kind);
  root.scrollTop=top;
}
function renderRail() {
  const cur = currentRailKey();
  const favs = state.items.filter(i => !i.archived && isFavorite(i)).length;
  const drawers = U.organize ? orgHtml() : moodCounts().map(([n, c]) => railItem('cat:' + n, dot(n), n, c, String(cur === 'cat:' + n))).join('') + railItem('organize', ICON.organize, '引き出しを整理', '', 'false');
  const activeLinks = state.items.filter(i => !i.archived).length;
  $('rail').innerHTML = `<div class="rail-label">リンク</div>${railItem('all', ICON.all, 'ぜんぶ', activeLinks, String(cur === 'all'))}${railItem('unopened', ICON.unopened, 'まだ開いていない', state.items.filter(i => !i.archived && !Number(i.clickCount || 0)).length, String(cur === 'unopened'))}${favs ? railItem('fav', ICON.star, 'お気に入り', favs, String(cur === 'fav')) : ''}<div class="rail-label">引き出しで絞る</div>${drawers}<div class="rail-label">プロンプト</div>${railItem('prompts', ICON.prompt, 'すべてのプロンプト', state.promptMemos.length, String(cur === 'prompts'))}<div class="rail-sep"></div>${railItem('manage', ICON.gear, '管理', '', String(cur === 'manage'))}`;
  if (U.organize) bindOrganizerDrag($('rail'), 'links');
  noteArrival();
  playArrival($$('#rail [data-rail]').find(el => el.dataset.rail === 'cat:' + arrival.name)?.querySelector('.n'));
}
/* ---------- 引き出しの動き。見た目だけで、動かなくても結果は同じ ---------- */
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// 1件だけ増えた引き出しを覚える。同期や読み込みでまとめて増えたときは動かさない
const arrival = { counts: null, name: '', at: 0 };
function noteArrival() {
  const now = new Map(moodCounts()), was = arrival.counts;
  arrival.counts = now;
  if (!was?.size) return;
  const up = [...now].filter(([n, c]) => c > (was.get(n) || 0));
  if (up.length === 1 && up[0][1] === (was.get(up[0][0]) || 0) + 1) Object.assign(arrival, { name: up[0][0], at: performance.now() });
}
// 続けて描き直されても、途中から続ける
function playArrival(el) {
  const past = performance.now() - arrival.at;
  if (!el || !arrival.name || past > 700 || calm()) return;
  el.animate([{ translate: '0 0' }, { translate: '0 -5px', offset: .35 }, { translate: '0 2px', offset: .7 }, { translate: '0 0' }], { duration: 420, delay: 240, easing: 'ease-out' }).currentTime = past;
}
// 引き出しを開けたとき、上の数件が順に出てくる
function slideOut() {
  if (calm()) return;
  $$('#lib .item').slice(0, 6).forEach((el, i) => el.animate([{ opacity: 0, translate: '0 -14px' }, { opacity: 1, translate: '0 0' }], { duration: 240, delay: i * 35, fill: 'backwards', easing: 'cubic-bezier(.2,.8,.2,1)' }));
}
const MOODS = { ALL: 'ぜんぶ', UNOPENED: 'まだ開いていない', FAV: 'お気に入り' };
const drawerTitle = () => MOODS[U.drawer] || U.drawer;
const SORTS = [['recent', '新しい順'], ['oldest', '寝かせた順(古い順)'], ['unopened', 'まだ開いていない順'], ['clicked', '最近開いた順'], ['clicks', 'よく開く順'], ['project', '引き出し順'], ['title', '名前順']];
const sortOptions = () => SORTS.map(([v, t]) => `<option value="${v}" ${state.linkSort === v ? 'selected' : ''}>${t}</option>`).join('');
// スマホで引き出しを絞っているか。このあいだは「めくる」を隠して、該当する一覧だけを見せる
const narrowed = () => hand() && U.drawer !== 'ALL';
mqHand.addEventListener('change', () => { if (U.view === 'links' && U.drawer !== 'ALL') render(); });
// 上の種類の切り替えと、スマホの「いま見ている引き出し」のボタン。ボタンは作り直さず、文字と色だけを変える(揺らさない)
function renderTop() {
  const seg = U.view === 'prompts' ? 'prompts' : 'links';
  $$('#seg [data-seg]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.seg === seg)));
  const active = state.items.filter(i => !i.archived);
  $('segLinks').textContent = active.length;
  $('segPrompts').textContent = state.promptMemos.length;
  const bar = $('drawerBar'), on = U.drawer !== 'ALL';
  bar.hidden = U.view !== 'links';
  bar.classList.toggle('is-on', on);
  bar.style.cssText = on && !MOODS[U.drawer] ? (c => `--c:${c.border};--bg:${c.bg};--tx:${c.text}`)(getProjectColor(U.drawer)) : '';
  $('drawerName').textContent = drawerTitle();
  $('drawerCount').textContent = `${on ? active.filter(passesUi).length : active.length}件`;
  $('drawerClear').hidden = !on;
  renderStrip(active);
}
// スマホ:引き出しを上に並べ、1回押せば絞れるようにする。多いときは最近使った順に12個までで、残りはシートで選ぶ
const STRIP_MAX = 12;
let stripHtml = '', stripDrawer = 'ALL';
function renderStrip(active) {
  const strip = $('drawerStrip'), counts = new Map(moodCounts());
  const all = recentCats(Infinity).filter(n => counts.has(n)).sort((a, b) => isUncategorizedCategory(a) - isUncategorizedCategory(b));
  const names = all.slice(0, STRIP_MAX);
  if (counts.has(U.drawer) && !names.includes(U.drawer)) names.push(U.drawer);
  const chip = (key, mark, name, n) => `<button type="button" class="strip-chip" data-strip="${escapeHtml(key)}">${mark}<span class="nm">${escapeHtml(name)}</span><span class="n">${n}</span></button>`;
  const favs = active.filter(isFavorite).length, fresh = active.filter(i => !Number(i.clickCount || 0)).length;
  const html = chip('ALL', '', MOODS.ALL, active.length) + names.map(n => chip(n, dot(n), n, counts.get(n))).join('') +
    (fresh || U.drawer === 'UNOPENED' ? chip('UNOPENED', ICON.unopened, MOODS.UNOPENED, fresh) : '') + (favs || U.drawer === 'FAV' ? chip('FAV', ICON.star, MOODS.FAV, favs) : '') +
    (all.length > names.length ? `<button type="button" class="strip-chip" data-strip-all aria-haspopup="dialog">ほか${all.length - names.length}個</button>` : '');
  if (html !== stripHtml) { strip.innerHTML = html; stripHtml = html; }
  const chips = [...strip.querySelectorAll('[data-strip]')];
  chips.forEach(el => el.setAttribute('aria-pressed', String(el.dataset.strip === U.drawer)));
  playArrival(chips.find(el => el.dataset.strip === arrival.name)?.querySelector('.n'));
  if (stripDrawer === U.drawer) return;
  stripDrawer = U.drawer;
  const cur = chips.find(el => el.dataset.strip === U.drawer);
  if (cur) strip.scrollTo({ left: cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2, behavior: calm() ? 'auto' : 'smooth' });
}
// 引き出しの札のシート。保存のときと同じ札・同じ並び(最近使った順)で、押すとその引き出しだけになる
function renderDrawerSheet() {
  const active = state.items.filter(i => !i.archived), counts = new Map(moodCounts());
  const mood = (key, icon, n) => `<button type="button" class="tag tag-mood" data-drawer="${key}" aria-pressed="${U.drawer === key}" ${n || key === 'ALL' ? '' : 'disabled'}>${icon}<span class="nm">${MOODS[key]}</span><span class="n">${n}</span></button>`;
  $('dMoods').innerHTML = mood('ALL', ICON.all, active.length) + mood('UNOPENED', ICON.unopened, active.filter(i => !Number(i.clickCount || 0)).length) + mood('FAV', ICON.star, active.filter(isFavorite).length);
  const names = recentCats(Infinity).filter(n => counts.has(n)).sort((a, b) => (b === U.born) - (a === U.born) || isUncategorizedCategory(a) - isUncategorizedCategory(b));
  $('dTags').innerHTML = names.map(n => `<button type="button" class="tag${n === U.born ? ' is-born' : ''}" data-drawer="${escapeHtml(n)}" aria-pressed="${U.drawer === n}" aria-label="${escapeHtml(n)} ${counts.get(n)}件" style="${tileStyle(n)}">${dot(n)}<span class="nm">${capHtml(n)}</span><span class="n">${counts.get(n)}</span></button>`).join('');
  $('dSort').innerHTML = sortOptions();
}
function openDrawerSheet() {
  $('dFind').value = '';
  $('dTags').style.minHeight = '';
  renderDrawerSheet();
  filterDrawerSheet();
  showSheet($('drawerSheet'));
  $('dTags').style.minHeight = $('dTags').offsetHeight + 'px'; // 名前で絞っても、シートの高さを変えない
}
// 札の編集から戻ったとき、探している言葉とスクロール位置を残したまま、名前と件数だけを新しくする
// 引き出しの名前が変わった・まとめた・消えたとき、絞り込みと、保存シートで選んでいる札も付いていく(to が空なら消えた)
function followDrawer(kind, from, to) {
  if (kind !== 'links') return;
  if (U.drawer === from) U.drawer = to || 'ALL';
  if (U.born === from) U.born = to;
  if (F.cat === from) F.cat = to;
}
// 保存シートを開いたまま札を直したとき、書きかけの内容と位置を残して、札だけを新しくする
function refreshSaveTags() {
  if (!$('linkSheet').open) return;
  const body = $('fTags').closest('.sheet-body'), top = body.scrollTop;
  F.sug = []; // 前の名前のおすすめを残さない
  setCat(F.cat);
  renderLinkSuggestions();
  if (!$('fDup').hidden) checkDup();
  body.scrollTop = top;
}
function refreshDrawerSheet() {
  if (!$('drawerSheet').open) return;
  const body = $('dTags').closest('.sheet-body'), top = body.scrollTop;
  renderDrawerSheet();
  filterDrawerSheet();
  body.scrollTop = top;
}
function filterDrawerSheet() {
  const key = tagKey(normalizeSpaces($('dFind').value));
  const tags = [...$('dTags').children];
  tags.forEach(el => { el.hidden = !!key && tagRank('links',el.dataset.drawer,key)===4; });
  $('dNone').hidden = !key || tags.some(el => !el.hidden);
}
function showDrawer(name) {
  if (document.activeElement === $('dFind')) $('dFind').blur();
  // 絞った画面には「さっと・じっくり」の切り替えが出ないので、ぜんぶの長さで見せる
  Object.assign(U, { view: 'links', drawer: name, kind: 'all' });
  closeSheet($('drawerSheet'));
  render();
  $('center').scrollTop = 0;
  slideOut();
}

// リンクの札(いまの引き出し)。押すと、その場で掛け替えのシートが開く(計画書4.3)。mood は束・一覧と同じ「引き出し名」の目印
function tagBtnHtml(item) {
  const name = item.projectName || '未分類';
  return `<button class="tag-btn mood" type="button" data-refile="${escapeHtml(item.id)}" aria-label="引き出しを掛け替える(いまは${escapeHtml(name)})">${dot(name)}<span>${escapeHtml(name)}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 10 4 4 4-4"/></svg></button>`;
}

// Keep the internal recovery viewer; GPT search is an explicit action.
function recoveryGptLink(item, cls='btn') {
  return sourceOf(item.url).src==='復元待ち' ? `<a class="${cls}" href="${escapeHtml(recoverySearchUrl(item))}" target="_blank" rel="noopener noreferrer">GPTで検索</a>` : '';
}
/* ============ めくる束 ============ */
function cardHtml(item, i, cur, mem) {
  if (item?.phrase) return QLPhrases.card(item,i,cur);
  const v = view(item), r = reasonOf(item, mem);
  return `<article class="card${i === cur ? ' is-current' : ''}" data-id="${escapeHtml(item.id)}" data-index="${i}" aria-label="${i + 1}枚目">
    <div class="card-meta"><span class="src">${escapeHtml(v.sourceLabel)}</span>${tagBtnHtml(item)}<span class="card-reason${r.hot ? ' hot' : ''}">${escapeHtml(r.text)}</span></div>
    <h3 class="card-title ${v.postText ? 'x-deck-text clamp4' : v.desc ? 'clamp3' : 'clamp6 text'}">${escapeHtml(v.postText || v.title)}</h3>
    ${v.by ? `<span class="card-by">${escapeHtml(v.by)}</span>` : ''}
    ${v.postText ? '' : v.desc ? `<p class="card-desc clamp4">${escapeHtml(v.desc)}</p>` : v.title.length < 30 ? `<p class="card-desc"><button class="btn quiet" type="button" data-refetch style="padding:0;height:auto">説明がありません。ページ情報を取り直す</button></p>` : ''}
    <div class="card-actions"><a class="btn primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener" data-open>${v.src === '復元待ち' ? '復元詳細' : '開く'}</a>${recoveryGptLink(item,'btn quiet')}<button class="btn quiet" type="button" data-letgo>削除</button><button class="btn quiet more" type="button" data-more aria-label="${escapeHtml(v.title.slice(0, 20))}の詳細と操作">${v.postText ? '全文を読む' : ICON.more}</button></div>
  </article>`;
}
// 束は枚数ぶんの枠だけ置き、中身は今のカードの前後だけ描く(全件を描くと、件数に比例して重くなる)
const DECK_NEAR = 15;
let deckMake = null;
function deckCards(n, pos, idAt, make) {
  deckMake = make;
  const all = n <= DECK_NEAR * 2 + 10;
  return Array.from({ length: n }, (_, i) => all || Math.abs(i - pos) <= DECK_NEAR ? make(i) : `<article class="card is-blank" data-id="${escapeHtml(idAt(i))}" data-index="${i}" aria-hidden="true"></article>`).join('');
}
function fillDeck(pos) {
  const track = $('deckTrack');
  let filled = false;
  for (let i = Math.max(0, pos - DECK_NEAR); i <= pos + DECK_NEAR; i++) {
    const el = track.children[i];
    if (!el) break;
    if (el.classList.contains('is-blank') && deckMake) { el.outerHTML = deckMake(i); filled = true; }
  }
  return filled;
}
function renderDeck() {
  const show = U.view === 'links' && !U.query.trim() && (!narrowed() || state.items.some(x=>x.phrase && x.projectName === U.drawer));
  $('deck').hidden = !show;
  if (!show) return;
  const mk = deck(U.drawer, U.kind);
  if (window.QLThoughts?.renderMixedDeck?.({ U, mk, cardHtml, findLink: id => find('link', id), markShown })) return;
  const n = mk.order.length, pos = Math.min(mk.pos, Math.max(0, n - 1));
  $('deckCount').textContent = n ? `今日の束 ${pos + 1} / ${n}` : '';
  $$('.kinds [data-kind]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === U.kind)));
  const track = $('deckTrack');
  track.innerHTML = n
    ? deckCards(n, pos, i => mk.order[i], i => cardHtml(find('link', mk.order[i]), i, pos, mk.mem)) + `<div class="card-end">今日の束はここまで。<br>明日はまた違う順番で並びます。</div>`
    : `<div class="card-end">この条件の束はありません。</div>`;
  const card = track.children[pos];
  if (card) track.scrollLeft = card.offsetLeft - 16;
  markShown(mk.order[pos]);
  $('deckPrev').disabled = pos <= 0;
  $('deckNext').disabled = n === 0 || pos >= n - 1;
}
// 「いまの1枚」を決めて表示だけ直す。スクロールはしない(自分からスクロールし直すと途中で引き戻す)
function markCurrent(p) {
  if (window.QLThoughts?.isMixed?.(U)) return window.QLThoughts.markCurrent(p);
  const key = `${U.drawer}|${U.kind}`;
  const mk = deck(U.drawer, U.kind);
  const n = mk.order.length;
  if (!n) return 0;
  p = Math.max(0, Math.min(n - 1, p));
  deckSetPos(key, p);
  fillDeck(p);
  $$('#deckTrack .card').forEach((c, i) => c.classList.toggle('is-current', i === p));
  $('deckCount').textContent = `今日の束 ${p + 1} / ${n}`;
  $('deckPrev').disabled = p <= 0;
  $('deckNext').disabled = p >= n - 1;
  markShown(mk.order[p]);
  return p;
}
function setPos(p, { smooth = true } = {}) {
  if (window.QLThoughts?.isMixed?.(U)) { window.QLThoughts.setPos(p, smooth); return; }
  p = markCurrent(p);
  const track = $('deckTrack'), card = track.children[p];
  if (card) track.scrollTo({ left: card.offsetLeft - 16, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
}

/* ============ 一覧(棚) ============ */
function passesUi(item) {
  if (U.drawer === 'UNOPENED' && Number(item.clickCount || 0) > 0) return false;
  if (U.drawer === 'FAV' && !isFavorite(item)) return false;
  if (!['ALL', 'UNOPENED', 'FAV'].includes(U.drawer) && (item.projectName || '未分類') !== U.drawer) return false;
  const k = item.phrase ? 'quick' : sourceOf(item.url).kind;
  if (U.kind === 'quick' && k !== 'quick') return false;
  if (U.kind === 'deep' && k !== 'deep') return false;
  return true;
}
// 一覧は少しずつ描く(件数・検索・並べ替えは、いつも全件が対象)。
// 「ぜんぶ」を新しい順で見ているときは直近1か月分、ほかは60件から。続きはボタンで足す
const LIST_STEP = 60, LIST_MIN = 30;
const listPage = { key: '', shown: {}, next: {}, reveal: '' };
function pageList(list, slot, { dateOf = null, idOf = x => x.id } = {}) {
  const key = [U.view, U.drawer, U.kind, U.query.trim(), state.linkSort].join('\n');
  if (listPage.key !== key) Object.assign(listPage, { key, shown: {}, next: {} });
  let base = LIST_STEP;
  if (dateOf) { const from = Date.now() - 31 * DAY; base = Math.max(LIST_MIN, list.filter(x => dateOf(x) >= from).length); }
  let n = Math.max(base, listPage.shown[slot] || 0);
  const at = listPage.reveal ? list.findIndex(x => idOf(x) === listPage.reveal) : -1;
  if (at >= n) n = at + 1;
  listPage.shown[slot] = n;
  if (n >= list.length) { listPage.next[slot] = n; return { list, more: '' }; }
  let next = n + LIST_STEP;
  if (dateOf) { // 次に出る1件の月を、最後まで
    const d = new Date(dateOf(list[n])), first = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    next = Math.max(n + LIST_MIN, n + list.slice(n).filter(x => dateOf(x) >= first).length);
  }
  listPage.next[slot] = next;
  return { list: list.slice(0, n), more: `<div class="list-more"><button class="btn" type="button" data-list-more="${slot}">${dateOf ? '前の月を見る' : '続きを見る'}（残り${list.length - n}件）</button></div>` };
}
function libList() {
  const list = state.items.filter(item => !item.archived && passesUi(item));
  const by = {
    recent: (a, b) => timeValue(b.addedAt) - timeValue(a.addedAt),
    oldest: (a, b) => timeValue(a.addedAt) - timeValue(b.addedAt),
    unopened: (a, b) => (Number(a.clickCount || 0) > 0) - (Number(b.clickCount || 0) > 0) || timeValue(b.addedAt) - timeValue(a.addedAt),
    clicked: (a, b) => timeValue(b.lastClickedAt) - timeValue(a.lastClickedAt) || timeValue(b.addedAt) - timeValue(a.addedAt),
    clicks: (a, b) => Number(b.clickCount || 0) - Number(a.clickCount || 0) || timeValue(b.addedAt) - timeValue(a.addedAt),
    project: (a, b) => String(a.projectName || '').localeCompare(String(b.projectName || ''), 'ja') || view(a).title.localeCompare(view(b).title, 'ja'),
    title: (a, b) => view(a).title.localeCompare(view(b).title, 'ja')
  };
  return list.sort(by[state.linkSort] || by.recent);
}
function urlPreview(url) {
  try {
    const u = new URL(String(url || ''));
    const host = u.hostname.replace(/^www\./i, '');
    const parts = u.pathname.split('/').filter(Boolean);
    const shown = parts.slice(0, 2).map(seg => {
      let value = seg;
      try { value = decodeURIComponent(seg); } catch {}
      return value.length > 28 ? `${value.slice(0, 27)}…` : value;
    });
    return {
      host,
      path: [...shown, ...(parts.length > 2 ? ['…'] : [])].join(' › ')
    };
  } catch {
    const plain = String(url || '')
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split(/[?#]/)[0];
    const [host = '', ...rest] = plain.split('/').filter(Boolean);
    const shown = rest.slice(0, 2);
    return { host, path: [...shown, ...(rest.length > 2 ? ['…'] : [])].join(' › ') };
  }
}
function videoCardHtml(video,url,{thumb=true,chapters=false}={}) {
  const v=normalizeVideo(video,url);
  if(!youtubeVideoId(url))return '';
  if(!v || !hasVideoDetails(v,url))return '<span class="video-facts video-unknown">動画情報は未取得</span>';
  const facts=[v.channel,formatVideoDuration(v.durationSeconds),v.publishedAt?.slice(0,10)].filter(Boolean);
  const image=thumb&&v.thumbnailUrl ? '<img class="video-thumb" src="'+escapeHtml(v.thumbnailUrl)+'" alt="" loading="lazy" referrerpolicy="no-referrer" decoding="async">' : '';
  const chapterList=chapters&&v.chapters.length ? '<div class="video-chapters"><h3>投稿者のチャプター</h3>'+v.chapters.map(c=>'<a class="video-chapter" href="https://www.youtube.com/watch?v='+encodeURIComponent(v.id)+'&amp;t='+c.seconds+'s" target="_blank" rel="noopener"><span>'+escapeHtml(formatVideoDuration(c.seconds)||'0:00')+'</span>'+escapeHtml(c.title)+'</a>').join('')+'</div>' : '';
  return '<span class="video-card">'+image+'<span class="video-facts">'+facts.map(x=>'<span>'+escapeHtml(x)+'</span>').join('')+'</span></span>'+chapterList;
}
function applyXAccountMetadata(item,data) {
  const fetched = xAccountFromMetadata(data,item.url);
  if (!fetched) return false;
  const next = mergeXAccount(xAccountForItem(item),fetched,item.url);
  if (sameXAccount(normalizeXAccount(item.xAccount,item.url),next)) return false;
  item.xAccount = next;
  return true;
}
function applyVideoMetadata(item,data) {
  const video=mergeVideoMetadata(item.video,data?.video,item.url);
  if(!video || JSON.stringify(video)===JSON.stringify(item.video||null))return false;
  item.video=video;return true;
}
// 一覧の1件。左の丸は引き出しの色と一文字目。Xの投稿は本文をそのまま、ほかのページは白い紙に題名を載せる
function itemHtml(item, q = '', idx = null) {
  const v = view(item), c = Number(item.clickCount || 0), up = urlPreview(item.url), fav = isFavorite(item);
  const short = escapeHtml(v.title.slice(0, 20));
  return `<article class="item${idx !== null && idx === U.active ? ' is-active' : ''}" data-id="${escapeHtml(item.id)}" id="item-${escapeHtml(item.id)}">
    ${avatar(item.projectName)}
    <a class="item-main" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">
      <span class="item-meta"><span class="src">${escapeHtml(v.sourceLabel)}</span><span class="mood">${escapeHtml(item.projectName || '未分類')}</span><span>${escapeHtml(agoText(ageDays(item)))}</span>${c ? `<span>${c}回開いた</span>` : ''}</span>
      ${v.postText ? `
        ${v.customTitle ? `<span class="item-title clamp2">${highlight(v.customTitle,q)}</span>` : ''}
        <span class="x-body item-title">${highlight(v.postText,q)}</span>
        ${v.desc ? `<span class="item-desc clamp3">自分メモ　${highlight(v.desc,q)}</span>` : ''}` : `
      <span class="item-box">
      <span class="item-title clamp2">${highlight(v.title, q)}</span>
      ${videoCardHtml(item.video,item.url)}
      ${v.desc ? `<span class="item-desc clamp3">${highlight(v.desc, q)}</span>` : ''}
      <span class="item-url" aria-hidden="true"><span class="item-url-host">${escapeHtml(up.host)}</span>${up.path ? `<span class="item-url-path"> › ${escapeHtml(up.path)}</span>` : ''}</span>
      </span>
      `}
    </a>
    <div class="item-foot"><span class="by">${escapeHtml(v.by)}</span>${v.postText ? '<button class="x-read" type="button" data-x-read>全文を読む</button>' : ''}${recoveryGptLink(item,'btn quiet')}<button class="item-fav" type="button" data-fav aria-pressed="${fav}" aria-label="${short}をお気に入りに${fav ? '入れています。押すと外す' : '入れる'}">${ICON.star}</button><button class="item-more" type="button" aria-label="${short}の詳細と操作">${ICON.more}</button></div>
  </article>`;
}
function avatar(name) {
  return `<span class="av" style="--c:${escapeHtml(getProjectColor(name).text || '#475569')}" aria-hidden="true">${escapeHtml([...(name || '未分類')][0])}</span>`;
}
function toggleFav(id) {
  const item = find('link', id);
  if (!item) return;
  const on = !isFavorite(item);
  Object.assign(item, { isFavorite: on, favoriteType: on ? 'normal' : 'none', favoriteExpiry: null, updatedAt: new Date().toISOString() });
  save(); keepPlace(render);
  if ($('searchSheet').open) $$(`#mResults [data-id="${CSS.escape(id)}"] [data-fav]`).forEach(b => b.setAttribute('aria-pressed', String(on)));
  if (on) $$(`.item[data-id="${CSS.escape(id)}"] [data-fav]`).forEach(b => b.classList.add('is-popped'));
  document.querySelector(`#lib .item[data-id="${CSS.escape(id)}"] [data-fav]`)?.focus({ preventScroll: true });
  if (!on) toast('お気に入りから外しました', { action: { label: '元に戻す', fn: () => toggleFav(id) }, ms: 5000 });
}
function rowHtml(p, q = '', idx = null) {
  return `<div class="row${(idx !== null && idx === U.active) || (U.sel && U.sel.id === p.id && U.view === 'prompts') ? ' is-active' : ''}" data-kind="prompt" data-id="${escapeHtml(p.id)}" id="row-${escapeHtml(p.id)}"><button class="row-main" type="button">${dot(p.categoryName)}<span class="title">${highlight(p.title, q)}</span><span class="meta"><span>${escapeHtml(p.categoryName)}</span><span>${p.body.length.toLocaleString()}字</span><span>${Number(p.copyCount || 0)}回</span></span></button><button class="row-copy" type="button" aria-label="${escapeHtml(p.title)}をコピー">コピー</button></div>`;
}
function searchResultList() {
  const q = U.query.trim();
  const links = q ? searchLinks(q) : [];
  const prompts = q ? searchPrompts(q) : [];
  return { links, prompts, combined: [...links.map(item => ({ kind: 'link', item })), ...prompts.slice(0, 20).map(item => ({ kind: 'prompt', item }))] };
}
function urlIntentHtml(url, { compact = false } = {}) {
  const dup = findDuplicate(url);
  const up = urlPreview(url);
  const label = up.path ? `${up.host} › ${up.path}` : up.host;
  if (dup) {
    return `<div class="url-intent ${compact ? 'compact' : ''}" data-url-intent>
      <div class="url-intent-mark" aria-hidden="true">✓</div>
      <div class="url-intent-copy"><b>保存済みです</b><span>${escapeHtml(view(dup).title)}</span><small>${escapeHtml(label)}</small></div>
      <div class="url-intent-actions"><button class="btn primary" type="button" data-url-existing-open="${escapeHtml(dup.id)}">開く</button><button class="btn" type="button" data-url-existing-edit="${escapeHtml(dup.id)}">編集</button></div>
    </div>`;
  }
  return `<div class="url-intent ${compact ? 'compact' : ''}" data-url-intent>
    <div class="url-intent-mark" aria-hidden="true">＋</div>
    <div class="url-intent-copy"><b>このURLを保存</b><span>Enterで引き出しを選ぶ・続けて「 #名前」で分類を指定</span><small>${escapeHtml(label)}</small></div>
    <div class="url-intent-actions"><button class="btn primary" type="button" data-url-detail-save="${escapeHtml(url)}">引き出しを選ぶ</button></div>
  </div>`;
}

function clearUniversalInput() {
  U.query = '';
  U.active = -1;
  $('searchInput').value = '';
}

// スマホ:保存・掛け替えのあとも、一覧で見ていたカードを同じ高さに残す(上にカードが増えても押し下げない)。
// 束が見えているあいだは束が基準なので、何もしない
function keepPlace(fn) {
  const c = $('center'), top = c.getBoundingClientRect().top;
  const watching = hand() && U.view === 'links' && ($('deck').hidden || $('deck').getBoundingClientRect().bottom <= top);
  const anchor = watching ? [...c.querySelectorAll('#lib .item')].find(el => el.getBoundingClientRect().bottom > top) : null;
  const id = anchor?.id, y = anchor?.getBoundingClientRect().top;
  if (id?.startsWith('item-')) listPage.reveal = id.slice(5); // 見ていたカードは、描き直しても必ず残す
  fn();
  const now = id && document.getElementById(id);
  if (now) c.scrollTop += now.getBoundingClientRect().top - y;
}
function focusSavedItem(id) {
  // スマホでは、保存しても見ている引き出し・位置を動かさない。一覧に出ていれば光らせるだけ
  if (hand()) { keepPlace(render); $('item-' + id)?.classList.add('flash'); return; }
  U.view = 'links';
  U.drawer = 'ALL';
  U.kind = 'all';
  listPage.reveal = id;
  render();
  const el = $('item-' + id);
  if (el) {
    el.scrollIntoView({ block: 'center' });
    el.classList.add('flash');
  }
}

/* ============ 引き出しが生まれる(計画書4.4) ============ */
// まだない引き出しか。保存の前に確かめ、生まれたら知らせて光らせる
const isNewDrawer = name => !isCategoryBlank(name) && !isUncategorizedCategory(name) && !tagChoices('links').names.includes(name);
// 生まれた引き出しを、札のシート(スマホ)の先頭と左の引き出し(PC)で、ひと呼吸だけ光らせる
function markBorn(name) {
  U.born = name;
  clearTimeout(markBorn.t);
  markBorn.t = setTimeout(() => { U.born = ''; }, 2500);
}
// 「URL #引き出し」を一行で書いたら、その引き出しへ入れる(なければ作る)。URLの中の#は対象外(前に空白が要る)
function urlWithDrawer(value) {
  const m = String(value || '').trim().match(/^(\S+)\s+[#＃]\s*(\S.*)$/);
  const url = m && exactInputUrl(m[1]);
  if (!url) return null;
  const name=resolveTagName('links',m[2]), names=tagChoices('links').names;
  if(names.includes(name))return {url,name};
  const hits=names.filter(n=>tagRank('links',n,tagKey(name))===1);
  return {url,name:hits.length===1 ? hits[0] : name};
}
// The universal search field prepares a link; only the existing save sheet commits it.
function openUniversalUrl(url, { name = '', mobile = false } = {}) {
  if ($('linkSheet').open) return;
  const dup = findDuplicate(url);
  if (mobile) closeSheet($('searchSheet'));
  // On desktop leave the URL in the search field until save, so cancel preserves it.
  if (dup) openLinkSheet({ mode: 'edit', id: dup.id, initialCat: name || null });
  else openLinkSheet({ url, initialCat: name || null });
}
function universalUrlIntent(value) {
  const named = urlWithDrawer(value);
  if (named) return named;
  const url = exactInputUrl(value);
  return url ? { url, name: '' } : null;
}
function openPastedUniversalUrl(e, mobile = false) {
  if (e.defaultPrevented || $('linkSheet').open) return;
  const pasted = e.clipboardData?.getData('text/plain') || '';
  if (!pasted) return;
  const field = e.currentTarget;
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? start;
  const intent = universalUrlIntent(field.value.slice(0, start) + pasted + field.value.slice(end));
  if (!intent) return; // Normal words, mixed text and partial edits remain search.
  e.preventDefault();
  field.value = field.value.slice(0, start) + pasted + field.value.slice(end);
  if (!mobile) { U.query = field.value; U.active = -1; render(); }
  else renderMobileResults();
  openUniversalUrl(intent.url, { name: intent.name, mobile });
}

function quickSaveUrl(rawUrl, projectName = '未分類', { direct = false, page = null } = {}) {
  const url = exactInputUrl(rawUrl);
  if (!url) return null;
  const dup = findDuplicate(url);
  clearUniversalInput();
  if (dup) {
    focusSavedItem(dup.id);
    toast('すでに保存しています', { action: { label: '編集', fn: () => openLinkSheet({ mode: 'edit', id: dup.id }) }, ms: 4500 });
    return dup;
  }

  globalThis.SaveGuard?.begin(url, projectName);
  if (xPostIdentity(url) && !direct) {
    openLinkSheet({url,initialCat:projectName});
    void saveLink();
    return null;
  }
  const now = new Date().toISOString();
  const item = {
    id: uid('link'),
    title: hostOf(url) || url,
    url,
    projectName,
    description: '',
    descriptionSource: '',
    descriptionUpdatedAt: null,
    note: '',
    isFavorite: false,
    favoriteType: 'none',
    favoriteExpiry: null,
    addedAt: now,
    updatedAt: now,
    lastClickedAt: null,
    clickCount: 0,
    clickHistory: [],
    archived: false
  };
  const born = isNewDrawer(projectName);
  if (born) markBorn(projectName);
  state.items.unshift(item);
  state.projects = normalizeProjects(state.projects, state.items);
  save();
  focusSavedItem(item.id);
  void enrichSavedLink(item.id, page);
  const later = isUncategorizedCategory(projectName);
  toast(later ? 'いったん未分類に保存しました' : born ? `新しい引き出し「${projectName}」に入れました` : `「${projectName}」に入れました`, { action: { label: later ? '引き出しを選ぶ' : '変える', fn: () => openRefile(item.id) }, ms: 5000 });
  return item;
}
// スマホの「探す・貼る」にURLを貼ったとき。入力欄のすぐ上に引き出しを並べ、押した引き出しへそのまま入れる。
// 「URL #名前」と打ったときは、その名前を先頭に出し、Enterでそこへ入れる
function handIntentHtml(url, picked = '') {
  const up = urlPreview(url);
  const cur = !['ALL', 'UNOPENED', 'FAV'].includes(U.drawer) && !isUncategorizedCategory(U.drawer) ? [U.drawer] : [];
  const names = [...new Set([...(picked ? [picked] : []), ...cur, ...drawerShortlist()])];
  const u = escapeHtml(url);
  const hint = picked ? `「${escapeHtml(picked)}」${isNewDrawer(picked) ? '(新しい引き出し)' : ''}を押すと保存・Enterで確認` : '引き出しを押すと保存・「 #名前」で指定';
  peekPage(url);
  return `<div class="hand-intent" data-url-intent>
    <div class="hand-card"><b>このURLを保存</b><small>${escapeHtml(up.path ? `${up.host} › ${up.path}` : up.host)}</small><span>${hint}</span></div>
    <div class="hand-sug" role="group" aria-label="おすすめの引き出し">${handSugHtml()}</div>
    <div class="hand-drawers" role="group" aria-label="入れる引き出し">${names.map(n => `<button type="button" class="${n === picked ? `is-picked${isNewDrawer(n) ? ' is-new' : ''}` : ''}" data-url-save-to="${escapeHtml(n)}" data-url="${u}"${n === picked && isNewDrawer(n) ? ` style="--c:${escapeHtml(getProjectColor(n).border)}"` : ''}>${dot(n)}${escapeHtml(n)}</button>`).join('')}<button type="button" data-url-save-to="未分類" data-url="${u}">未分類</button><button type="button" data-url-detail-save="${u}">引き出しを選ぶ</button></div>
  </div>`;
}
// PCの万能入力に「URL #名前」と打ったときのカード
function drawerIntentHtml({ url, name }) {
  const up = urlPreview(url), dup = findDuplicate(url), born = !dup && isNewDrawer(name);
  return `<div class="url-intent" data-url-intent>
    <div class="url-intent-mark" aria-hidden="true">${dot(name)}</div>
    <div class="url-intent-copy"><b>${dup ? `保存済み・「${escapeHtml(name)}」へ掛け替える` : `「${escapeHtml(name)}」に入れる`}${born ? '<span class="born-badge">新しい引き出し</span>' : ''}</b><span>Enterで分類を確認</span><small>${escapeHtml(up.path ? `${up.host} › ${up.path}` : up.host)}</small></div>
    <div class="url-intent-actions"><button class="btn primary" type="button" data-url-save-drawer="${escapeHtml(name)}" data-url="${escapeHtml(url)}">分類を確認</button></div>
  </div>`;
}
// 貼ったURLのタイトルを先に確かめて、入力欄の上の「おすすめ」に出す。同じ取得を保存のあとでも使い、2回は取りに行かない
const Peek = { url: '', sug: [], done: false, page: null, promise: null, controller: null, timer: 0 };
function peekPage(url) {
  if (Peek.url === url) { refreshPeek(); return; }
  dropPeek();
  Object.assign(Peek, { url, sug: [], done: false, page: null, promise: null });
  refreshPeek();
  // 手で打っている途中のURLを、1文字ごとに取りに行かない
  Peek.timer = setTimeout(() => {
    Peek.controller = new AbortController();
    const promise = Peek.promise = fetchPageMetadata(url, { signal: Peek.controller.signal }).catch(() => null);
    promise.then(r => {
      if (Peek.promise !== promise) return;
      Peek.done = true; Peek.page = r?.ok ? r.data : null;
      refreshPeek();
      const box = $('mResults').querySelector('.hand-intent:not([data-busy]) .hand-sug');
      if (box && $('searchSheet').open) box.innerHTML = handSugHtml();
    });
  }, 350);
}
function refreshPeek() { Peek.sug = keepSuggestions(Peek.sug, suggestDrawers({ url: Peek.url, title: Peek.page?.title, description: Peek.page?.description })); }
function dropPeek() { clearTimeout(Peek.timer); Peek.controller?.abort(); Object.assign(Peek, { url: '', promise: null, controller: null }); }
// 保存のあとの取得へ引き継ぐ(引き継いだら、シートを閉じても止めない)
function takePeek(url) {
  const pending = Peek.url === url ? Peek.promise : null;
  if (pending) Peek.controller = null;
  dropPeek();
  return pending;
}
function handSugHtml() {
  return `<span class="sug-label">おすすめ</span>` + (Peek.sug.map(s => `<button type="button" data-url-save-to="${escapeHtml(s.name)}" data-url="${escapeHtml(Peek.url)}">${dot(s.name)}<span>${escapeHtml(s.name)}</span><small>${escapeHtml(s.why)}</small></button>`).join('') ||
    `<span class="sug-empty">${Peek.done ? 'タイトルや説明に合う引き出しはありません' : 'ページのタイトルを確かめています…'}</span>`);
}
$('searchSheet').addEventListener('close', () => { if (Peek.url) dropPeek(); });

// カードを押した引き出しへ吸い込ませる(0.28秒)。押した引き出しは小さく弾む。動きを減らす設定では動かさない
async function flyInto(card, target) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const a = card.getBoundingClientRect(), b = target.getBoundingClientRect();
  target.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.1)' }, { transform: 'scale(1)' }], { duration: 240, delay: 180 });
  const fly = card.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${b.left + b.width / 2 - (a.left + a.width / 2)}px, ${b.top + b.height / 2 - (a.top + a.height / 2)}px) scale(.15)`, opacity: 0 }], { duration: 280, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' });
  // 動きは飾り。中断されても、途中でアプリを切り替えられても、保存は必ず先へ進める
  await new Promise(done => {
    fly.finished.then(done, done);
    setTimeout(done, 450);
    document.addEventListener('visibilitychange', done, { once: true });
    window.addEventListener('pagehide', done, { once: true });
  });
}
// 引き出しを押したら、カードをその引き出しへ吸い込ませてから保存する
// (確かめてから入れたいときは「引き出しを選ぶ」。間違えても、知らせの「変える」で掛け替えられる)
async function dropIntoDrawer(btn) {
  const strip = btn.closest('.hand-intent'), { url, urlSaveTo: name } = btn.dataset;
  if (strip.dataset.busy) return; // 二度押しで二重に入れない
  strip.dataset.busy = '1';
  globalThis.SaveGuard?.begin(url, name);
  await flyInto(strip.querySelector('.hand-card'), btn);
  const page = takePeek(url); // 閉じると取得を止めるので、その前に引き継ぐ
  closeSheet($('searchSheet'));
  quickSaveUrl(url, name, { page });
}

/* ============ 名前を探して1つ選ぶ欄(まとめる先・移動先で共通) ============ */
// 件数の多い順に並べ、打つと絞り込む。選ぶと1行にたたみ、「変える」で選び直せる。newable なら、無い名前はその場で作れる
function makeFinder(root, { kind, names, counts, selected = '', newable = false, label, onChange }) {
  let value = '';
  const list = names.slice().sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b, 'ja'));
  root.classList.add('finder');
  root.innerHTML = `<div class="finder-find"><input class="inp" type="text" data-finder-input enterkeyhint="done" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="40" aria-label="${escapeHtml(label)}を名前・よみ・別名で探す" placeholder="${newable ? '名前・よみ・別名で探す・新しく作る' : '名前・よみ・別名で探す'}"><div class="finder-list" role="group" aria-label="${escapeHtml(label)}"></div></div><div class="finder-chosen" hidden></div>`;
  const input = root.querySelector('input'), box = root.querySelector('.finder-list'), chosen = root.querySelector('.finder-chosen'), find = root.querySelector('.finder-find');
  const row = (n, isNew) => `<button type="button" data-finder-name="${escapeHtml(n)}"${isNew ? ' class="is-new"' : ''}>${isNew ? '' : kind === 'links' ? dot(n) : ''}<span class="nm">${isNew ? `＋「${escapeHtml(n)}」を新しく作る` : escapeHtml(n)}</span>${isNew ? '' : `<span class="n">${counts.get(n) || 0}件</span>`}</button>`;
  function draw() {
    const raw = normalizeSpaces(input.value).slice(0, 40), key = tagKey(raw);
    const rank = n => tagRank(kind,n,key);
    const hits = key ? list.filter(n => rank(n)<4).sort((a, b) => rank(a) - rank(b)) : list;
    const make = newable && key && resolveTagName(kind, raw) === raw && !tagChoices(kind).names.includes(raw);
    box.innerHTML = hits.map(n => row(n)).join('') + (make ? row(raw, true) : '') || '<p>見つかりませんでした</p>';
    box.scrollTop = 0;
  }
  function set(name) {
    value = name;
    find.hidden = !!name;
    chosen.hidden = !name;
    chosen.innerHTML = name ? `${kind === 'links' ? dot(name) : ''}<b>${escapeHtml(name)}</b>${names.includes(name) ? '' : '<small>新しく作る</small>'}<button class="btn" type="button" data-finder-change>変える</button>` : '';
    onChange?.(name);
  }
  input.addEventListener('input', draw);
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; // 変換を確定するEnterでは決めない
    e.preventDefault();
    const first = input.value.trim() && box.querySelector('[data-finder-name]');
    if (first) { input.blur(); set(first.dataset.finderName); chosen.querySelector('button').focus({ preventScroll: true }); }
  });
  root.addEventListener('click', e => {
    const hit = e.target.closest('[data-finder-name]');
    if (hit) { input.blur(); set(hit.dataset.finderName); chosen.querySelector('button').focus({ preventScroll: true }); return; }
    if (e.target.closest('[data-finder-change]')) { input.value = ''; draw(); set(''); input.focus({ preventScroll: true }); }
  });
  draw();
  if (selected) set(selected);
  return { value: () => value, input };
}

/* ============ 検索結果の一括分類変更（リンクのみ） ============ */
function bulkEligible(item) {
  return item && !item.archived && sourceOf(item.url).src !== '復元待ち' && (item.projectName || '') !== '復元待ち';
}
function bulkSearchButton(links, mobile = false) {
  const n = links.filter(bulkEligible).length;
  return n ? '<div style="padding:8px 0"><button class="btn" type="button" data-bulk-search="'+(mobile?'mobile':'desktop')+'">検索結果を一括変更（'+n+'件）</button></div>' : '';
}
function openBulkSearch(mobile) {
  const q = (mobile ? $('mSearchInput').value : U.query).trim();
  if (!q || universalUrlIntent(q)) return;
  refreshLocalLibrary();
  const links = searchLinks(q).filter(bulkEligible);
  if (!links.length) { toast('変更できるリンクがありません'); return; }
  const old = $('bulkSearchSheet');
  if (old?.open) return;
  old?.remove();
  const d = document.createElement('dialog');
  d.id = 'bulkSearchSheet';
  d.className = 'bottom';
  d.setAttribute('aria-labelledby','bulkSearchTitle');
  const names = tagChoices('links').names;
  d.innerHTML = '<div class="sheet-head"><h2 id="bulkSearchTitle" tabindex="-1" autofocus>検索結果を一括変更</h2><button class="x" type="button" data-close aria-label="閉じる">'+ICON.close+'</button></div>'
    + '<div class="sheet-body"><div>「'+escapeHtml(q)+'」に一致するリンク '+links.length+'件。移動するリンクを選択してください。</div>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button type="button" class="btn" data-bulk-all>全選択</button><button type="button" class="btn" data-bulk-none>全解除</button><span data-bulk-count aria-live="polite"></span></div>'
    + '<div style="border:1px solid var(--line);border-radius:10px;overflow:hidden">'
    + links.map(item=>'<label style="display:flex;gap:10px;align-items:center;padding:11px;border-bottom:1px solid var(--line);cursor:pointer"><input type="checkbox" data-bulk-id="'+escapeHtml(item.id)+'" checked style="flex:none;width:20px;height:20px;accent-color:var(--accent)"><span style="min-width:0;overflow-wrap:anywhere"><strong>'+escapeHtml(view(item).title)+'</strong><span style="display:block;font-size:12px;opacity:.7">'+escapeHtml(item.projectName||'未分類')+' · '+escapeHtml(hostOf(item.url))+'</span></span></label>').join('')
    + '</div></div><div style="padding:12px 16px 0;border-top:1px solid var(--line);display:grid;gap:8px"><b style="font-size:13px">移動先の引き出し</b><div id="bulkTarget"></div><div data-bulk-status role="status" style="font-size:12px"></div></div>'
    + '<div class="sheet-foot"><button class="btn" type="button" data-close>キャンセル</button><button class="btn primary" type="button" data-bulk-apply>移動する</button></div>';
  document.body.append(d);
  const boxes = [...d.querySelectorAll('[data-bulk-id]')];
  const from = new Map(links.map(x=>[x.id,x.projectName||'未分類']));
  const apply = d.querySelector('[data-bulk-apply]'), status = d.querySelector('[data-bulk-status]');
  const chosen = () => boxes.filter(b=>b.checked).map(b=>b.dataset.bulkId);
  let to = '';
  const target = () => to;
  function update() {
    const ids = chosen(), name = target();
    const n = name ? ids.filter(id=>from.get(id)!==name).length : 0;
    d.querySelector('[data-bulk-count]').textContent = ids.length+' / '+boxes.length+'件選択';
    apply.disabled = !name || !n;
    apply.textContent = name ? n+'件を移動する' : '移動する';
    status.textContent = name && ids.length>n ? (ids.length-n)+'件はすでに移動先にあります。' : '';
  }
  d.querySelector('[data-bulk-all]').onclick = ()=>{boxes.forEach(b=>b.checked=true);update();};
  d.querySelector('[data-bulk-none]').onclick = ()=>{boxes.forEach(b=>b.checked=false);update();};
  d.addEventListener('change',update);
  makeFinder(d.querySelector('#bulkTarget'), { kind: 'links', names, counts: new Map(names.map(n => [n, organizerConfig.links.count(n)])), newable: true, label: '移動先の引き出し', onChange: name => { to = name; update(); } });
  apply.onclick = () => {
    const ids = chosen(), name = target();
    if (!name || !ids.length) return;
    refreshLocalLibrary();
    const matches = new Set(searchLinks(q).filter(bulkEligible).map(x=>x.id));
    const stamp = new Date().toISOString();
    const changes = [];
    for (const id of ids) {
      const item = find('link',id);
      if (!matches.has(id) || !bulkEligible(item) || (item.projectName||'未分類')!==from.get(id) || from.get(id)===name) continue;
      changes.push({id,from:item.projectName||'未分類',previousUpdatedAt:item.updatedAt});
    }
    if (!changes.length) { status.textContent='変更対象がなくなりました。閉じて検索し直してください。';apply.disabled=true;return; }
    const oldProjects = state.projects.slice();
    for(const change of changes) {const item=find('link',change.id);item.projectName=name;item.updatedAt=stamp;}
    state.projects=normalizeProjects(state.projects,state.items);
    try { save(); } catch(err) {
      for(const change of changes) {const item=find('link',change.id);if(item){item.projectName=change.from;item.updatedAt=change.previousUpdatedAt;}}
      state.projects=normalizeProjects(oldProjects,state.items);
      status.textContent='保存できませんでした。変更を中止しました。';return;
    }
    closeSheet(d);
    if(mobile) closeSheet($('searchSheet'));
    render();
    const skipped=ids.filter(id=>from.get(id)!==name).length-changes.length;
    toast(changes.length+'件を「'+name+'」へ移動しました'+(skipped?'（'+skipped+'件は変更なし）':''),{ms:10000,action:{label:'元に戻す',fn:()=>{
      refreshLocalLibrary();
      const undoStamp=new Date().toISOString();
      const restored=[];
      for(const change of changes) {
        const item=find('link',change.id);
        if(!item||item.archived||item.projectName!==name||item.updatedAt!==stamp)continue;
        item.projectName=change.from;item.updatedAt=undoStamp;restored.push(change);
      }
      state.projects=normalizeProjects(state.projects,state.items);
      try {save();} catch(err) {
        for(const change of restored){const item=find('link',change.id);if(item){item.projectName=name;item.updatedAt=stamp;}}
        state.projects=normalizeProjects(state.projects,state.items);
        toast('元に戻せませんでした');return;
      }
      render();toast(restored.length+'件を元に戻しました'+(restored.length<changes.length?'（変更済みのリンクは除外）':''));
    }}});
  };
  update();
  d.showModal();
}

function renderLib() {
  const q = U.query.trim();
  const showLib = U.view === 'links' || q;
  $('lib').hidden = !showLib;
  $('libHead').hidden = !showLib;
  if (!showLib) return;
  const sel = $('sortSelect');
  if (q) {
    const withDrawer = urlWithDrawer(q);
    const intentUrl = withDrawer ? '' : exactInputUrl(q);
    if (withDrawer || intentUrl) {
      $('libTitle').textContent = '保存';
      $('libCount').textContent = '';
      sel.hidden = true;
      $('lib').innerHTML = withDrawer ? drawerIntentHtml(withDrawer) : urlIntentHtml(intentUrl);
      $('lib').classList.add('list1');
      return;
    }
    const r = searchResultList();
    $('libTitle').textContent = `「${q}」`;
    $('libCount').textContent = `${r.links.length + r.prompts.length}件`;
    sel.hidden = true;
    const page = pageList(r.links, 'search');
    let i = 0, html = bulkSearchButton(r.links);
    if (r.links.length) {
      html += `<div class="group-head">リンク <span class="n">${r.links.length}件</span></div><div class="grid">${page.list.map(l => itemHtml(l, q, i++)).join('')}</div>${page.more}`;
    }
    i = r.links.length;
    if (r.prompts.length) html += `<div class="group-head">プロンプト <span class="n">${r.prompts.length}件</span></div><div role="list">${r.prompts.slice(0, 20).map(p => rowHtml(p, q, i++)).join('')}</div>`;
    $('lib').innerHTML = html || `<div class="empty"><b>見つかりませんでした</b>別の言葉か、ひらがなで打ってみてください。</div>`;
    $('lib').classList.add('list1');
    return;
  }
  $('lib').classList.remove('list1');
  sel.hidden = false;
  const name = drawerTitle();
  const list = libList();
  const recoveryBulk=U.drawer==='復元待ち（元URL未特定）'?'<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0"><button type="button" class="btn primary" data-recovery-batch>GPTで一括URL復元</button><span class="n">検索対象をまとめて出力・結果を一括入力</span></div>':'';
  $('libTitle').textContent = name + (U.kind === 'quick' ? '(さっと)' : U.kind === 'deep' ? '(じっくり)' : '');
  $('libCount').textContent = `${list.length}件 / 全${state.items.filter(x=>!x.archived).length}件`;
  sel.innerHTML = sortOptions();
  if (!list.length) { $('lib').innerHTML = recoveryBulk+`<div class="empty"><b>まだありません</b>「保存」から追加できます。</div>`; return; }
  if (state.linkSort === 'recent' || state.linkSort === 'oldest') {
    const monthOf = l => { const d = new Date(l.addedAt); return `${d.getFullYear()}年${d.getMonth() + 1}月`; };
    const page = pageList(list, 'lib', { dateOf: state.linkSort === 'recent' && U.drawer === 'ALL' && U.kind === 'all' ? l => timeValue(l.addedAt) : null });
    const total = new Map(), groups = new Map();
    list.forEach(l => { const k = monthOf(l); total.set(k, (total.get(k) || 0) + 1); });
    page.list.forEach(l => { const k = monthOf(l); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); });
    $('lib').innerHTML = [...groups].map(([k, arr]) => `<div class="month">${k}に保存 <span class="n">${total.get(k)}件</span></div><div class="grid">${arr.map(l => itemHtml(l)).join('')}</div>`).join('') + page.more;
  } else {
    const page = pageList(list, 'lib');
    $('lib').innerHTML = `<div class="grid" style="margin-top:12px">${page.list.map(l => itemHtml(l)).join('')}</div>${page.more}`;
  }
  if(recoveryBulk)$('lib').insertAdjacentHTML('afterbegin',recoveryBulk);
}

/* ============ プロンプト ============ */
function promptDetail(p) {
  return `<div class="d"><div class="d-top"><span class="d-cat">${dot(p.categoryName)}${escapeHtml(p.categoryName)}</span><h2>${escapeHtml(p.title)}</h2><div class="d-facts"><span>${p.body.length.toLocaleString()}字</span><span>${Number(p.copyCount || 0)}回コピー</span></div></div><div class="d-actions"><button class="btn primary" type="button" data-pcopy="${escapeHtml(p.id)}">コピー</button><button class="btn" type="button" data-pedit="${escapeHtml(p.id)}">編集</button></div><div class="d-sec"><h3>本文</h3><pre class="d-body">${escapeHtml(p.body)}</pre></div></div>`;
}
function renderPrompts() {
  const show = U.view === 'prompts' && !U.query.trim();
  $('pview').hidden = !show;
  if (!show) return;
  const recent = getRecentPrompts();
  const dormant = getDormantPrompt(recent);
  $('reuse').innerHTML = recent.length || dormant
    ? `<span class="lab">最近</span>${recent.map(p => `<button type="button" data-copy="${escapeHtml(p.id)}">${escapeHtml(p.title)}</button>`).join('')}${dormant ? `<span class="lab">久しぶり</span><button type="button" class="dormant" data-copy="${escapeHtml(dormant.memo.id)}">${escapeHtml(dormant.memo.title)}</button>` : ''}`
    : '';
  const list = state.promptMemos.slice().sort((a, b) => Number(b.copyCount || 0) - Number(a.copyCount || 0) || timeValue(b.updatedAt) - timeValue(a.updatedAt));
  $('promptList').innerHTML = list.map(p => rowHtml(p)).join('') || `<div class="empty"><b>まだありません</b>「＋ プロンプトを保存」から追加できます。</div>`;
  const sel = U.sel && U.sel.kind === 'prompt' ? find('prompt', U.sel.id) : null;
  $('promptPane').innerHTML = sel ? promptDetail(sel) : `<div class="hints"><h2>プロンプト</h2><div class="hint-row"><span class="kbd">クリック</span><span>本文を右に出す</span></div><div class="hint-row"><span class="kbd">コピー</span><span>そのままコピー</span></div></div>`;
}

/* ============ 管理 ============ */
function renderManage() {
  const el = $('manage');
  if (el.dataset.built !== '1') {
    el.dataset.built = '1';
    el.innerHTML = `<h2>管理</h2>
      <div class="m-sec" id="tidy"></div>
      <div class="m-sec" id="manageSync"></div>
      <div class="m-sec" id="care"></div>
      <div class="m-sec"><h3>データ</h3><p>JSONで書き出し・読み込みができます。形式はこれまでと同じです。</p>
        <div class="m-row"><button class="btn" type="button" id="exportBtn">JSONを書き出す</button><button class="btn" type="button" data-save-find>消えたリンクを探す</button></div>
        <div class="m-row"><textarea id="importText" class="textarea" placeholder="ここにJSONを貼り付け"></textarea></div>
        <div class="m-row"><label class="switch"><input type="radio" name="importMode" id="importModeMerge" value="merge" checked>統合</label><label class="switch"><input type="radio" name="importMode" id="importModeReplace" value="replace">置き換え</label><button class="btn primary" type="button" id="runImportBtn">取り込む</button></div>
      </div>
      <div class="m-sec"><h3>ブックマークレット</h3><p>「Quick Linksに追加」をブックマークバーへドラッグしておくと、見ているページをその場で保存・更新できます。</p>
        <div class="m-row"><a class="btn" id="bookmarkletLink" href="#">Quick Linksに追加</a></div>
      </div>
      <div class="m-sec"><h3>iPhoneの共有から保存</h3><p>ショートカットを作ると、Xのアプリなどで見ているページを共有シートからそのまま保存できます。</p>
        <ol style="margin:0;padding-left:18px;display:grid;gap:6px;font-size:13px;color:var(--ink2);line-height:1.7">
          <li>ショートカットAppで新規作成し、名前を「Quick Linksに保存」にする</li>
          <li>詳細で「共有シートに表示」をオンにし、受け付ける種類を「URL」にする</li>
          <li>アクション「URLエンコード」を足し、入力を「ショートカットの入力」にする</li>
          <li>アクション「テキスト」を足し、<code>https://silovar-uk.github.io/quicklinks/#save=</code> のすぐ後ろに、手順3の結果を差し込む</li>
          <li>アクション「URLを開く」を足し、手順4のテキストを渡す</li>
        </ol>
        <p class="diff-note">使い方:共有したいページで共有→「Quick Linksに保存」→Safariで保存シートが開く→引き出しを選んで保存。</p>
        <details class="diff-note"><summary>Safariではタイトル・説明も一緒に保存する</summary>
          <p>Safari専用のショートカットをもう1つ作ると、ページを開いている本人の操作でタイトルと説明を受け取れます。外部サービスの取得枠は使いません。</p>
          <ol style="margin:4px 0;padding-left:18px;line-height:1.7">
            <li>ショートカットの共有シート入力を「SafariのWebページ」にする</li>
            <li>「WebページでJavaScriptを実行」へ、下のボタンでコピーしたコードを貼る</li>
            <li>次に「URLを開く」を追加し、JavaScriptの結果を渡す</li>
          </ol>
          <button class="btn" type="button" id="copySafariShortcut">Safari用JavaScriptをコピー</button>
          <p>Safari以外のアプリからは、上のURL共有ショートカットを使ってください。</p>
        </details>
      </div>
      <div class="m-sec"><h3>重複の整理・リセット</h3><p>完全に同じ内容のリンク・プロンプトをまとめます。リセットはこの端末のデータを消します。</p>
        <div class="m-row"><button class="btn" type="button" id="dedupeBtn">完全重複を整理</button><button class="btn danger" type="button" id="resetAllBtn">この端末のデータをリセット</button></div>
      </div>`;
    $('exportBtn').addEventListener('click', () => { exportData(); toast('JSONを書き出しました'); });
    $('runImportBtn').addEventListener('click', () => {
      const mode = $('importModeReplace').checked ? 'replace' : 'merge';
      if(mode==='replace' && !confirm('置き換えで消える項目は連携端末にも削除が反映されます。続けますか？')) return;
      const text = $('importText').value.trim();
      if (!text) { toast('JSONを入力してください'); return; }
      try {
        const parsed=JSON.parse(text);
        if(parsed?.schemaVersion==='quick-links-recovery-v1'){window.QuickLinksSync?.importRecovery(parsed);$('importText').value='';return;}
        const r = importFromText(text, mode);
        if(Array.isArray(parsed?.recovery)&&parsed.recovery.length)window.QuickLinksSync?.importRecovery(parsed);
        if (r.empty) { toast('取り込めるデータが見つかりません'); return; }
        $('importText').value = '';
        render();
        toast(r.replaced ? `置き換えました：リンク${r.linkAdd}件 / プロンプト${r.promptAdd}件 / 思ったこと${r.thoughtAdd || 0}件` : `統合しました：リンク追加${r.linkAdd}件 / プロンプト追加${r.promptAdd}件 / 思ったこと取込${r.thoughtAdd || 0}件`);
      } catch (error) {
        toast('JSONの形式を確認してください');
      }
    });
    $('bookmarkletLink').setAttribute('href', createDirectBookmarkletCode());
    $('copySafariShortcut').addEventListener('click', async event => {
      const ok = await writeClip(createSafariShortcutCode());
      if (ok) { flashCopied(event.currentTarget); toast('Safari用のコードをコピーしました'); }
      else toast('コピーできませんでした。ブラウザのクリップボード設定をご確認ください');
    });
    $('dedupeBtn').addEventListener('click', () => {
      const r = dedupe();
      toast(r.removedLinks || r.removedPrompts ? '重複を整理しました' : '完全重複はありませんでした');
      if (r.removedLinks || r.removedPrompts) render();
    });
    $('resetAllBtn').addEventListener('click', () => {
      if (!confirm('同期連携を解除し、このブラウザ内のデータを削除しますか？ 共有側のデータは残ります。')) return;
      try {resetAll();} catch(e){toast(e.message);return;}
      render();
      toast('リセットしました');
    });
  }
  renderTidy();
  renderCare();
  window.dispatchEvent(new CustomEvent('quicklinks-sync-meta'));
}

/* ============ 分類の整理(管理の#tidy)。空のものを消す・似た名前と小さいものを1つにまとめる ============ */
const TIDY = { kind: 'links', sort: 'few', all: false, picked: new Set(), keep: new Set(), last: null };
const TIDY_FIRST = 8;
const tidyMovable = n => n !== '未分類' && !n.startsWith('復元待ち'); // この2つはアプリが使う名前なので、まとめる元にしない
// 中身を思い出せるように、いちばん新しい1件の題名を添える
function tidyPeeks(kind) {
  const m = new Map();
  const put = (name, title, at) => { const cur = m.get(name); if (!cur || at > cur.at) m.set(name, { title, at }); };
  if (kind === 'links') state.items.forEach(i => { if (!i.archived) put(i.projectName || '未分類', i.title, timeValue(i.addedAt)); });
  else state.promptMemos.forEach(p => put(p.categoryName || '未分類', p.title, timeValue(p.updatedAt)));
  return m;
}
function tidyData(kind = TIDY.kind) {
  const c = organizerConfig[kind];
  const names = c.names(), counts = new Map(names.map(n => [n, 0]));
  (kind === 'links' ? state.items.filter(i => !i.archived).map(i => i.projectName) : state.promptMemos.map(p => p.categoryName))
    .forEach(n => counts.set(n || '未分類', (counts.get(n || '未分類') || 0) + 1));
  const byName = (a, b) => a.localeCompare(b, 'ja');
  const empty = names.filter(n => n !== '未分類' && !counts.get(n)).sort(byName);
  const rows = names.filter(n => counts.get(n) && tidyMovable(n)).sort((a, b) =>
    (TIDY.sort === 'few' ? counts.get(a) - counts.get(b) : TIDY.sort === 'many' ? counts.get(b) - counts.get(a) : 0) || byName(a, b));
  const similar = similarPairs(kind).map(g => g.filter(n => counts.get(n) && tidyMovable(n))).filter(g => g.length > 1);
  return { c, names, counts, empty, rows, similar };
}
function renderTidy() {
  const el = $('tidy');
  if (!el || $('manage').hidden) return;
  const { c, counts, empty, rows, similar } = tidyData();
  // ほかの端末との同期などで消えた名前は、選択からも外す
  TIDY.picked.forEach(n => { if (!rows.includes(n)) TIDY.picked.delete(n); });
  TIDY.keep.forEach(n => { if (!empty.includes(n)) TIDY.keep.delete(n); });
  const peeks = tidyPeeks(TIDY.kind);
  const cut = !TIDY.all && rows.length > TIDY_FIRST + 2;
  const shown = cut ? rows.filter((n, i) => i < TIDY_FIRST || TIDY.picked.has(n)) : rows;
  const drop = empty.length - TIDY.keep.size;
  const kindBtn = (k, label) => `<button type="button" id="tidyKind-${k}" data-tidy-kind="${k}" aria-pressed="${TIDY.kind === k}">${label}<span class="n">${organizerConfig[k].names().length}</span></button>`;
  el.innerHTML = `<h3>分類の整理</h3>
    <div class="tidy-seg" role="group" aria-label="整理する分類">${kindBtn('links', 'リンクの引き出し')}${kindBtn('prompts', 'プロンプトのカテゴリ')}</div>
    ${TIDY.last ? `<div class="tidy-done"><span>${escapeHtml(TIDY.last.text)}</span><button class="btn" type="button" data-tidy-undo>元に戻す</button></div>` : ''}
    ${empty.length ? `<div class="tidy-box"><h4>空の${c.label} <span class="n">${empty.length}個</span></h4>
      <p>中身は0件です。残したいものは、押すと外れます。</p>
      <div class="tidy-chips">${empty.map((n, i) => `<button type="button" id="tidyEmpty-${i}" data-tidy-empty="${escapeHtml(n)}" aria-pressed="${!TIDY.keep.has(n)}">${escapeHtml(n)}</button>`).join('')}</div>
      <button class="btn danger tidy-main" type="button" data-tidy-delete ${drop ? '' : 'disabled'}>${drop ? `空の${drop}個を削除` : '削除するものがありません'}</button></div>` : ''}
    ${similar.length ? `<div class="tidy-box"><h4>名前がほぼ同じ</h4>${similar.map((g, i) => `<div class="tidy-pair"><span>${g.map(n => `<b>${escapeHtml(n)}</b> ${counts.get(n)}件`).join('<i>と</i>')}</span><button class="btn" type="button" data-tidy-pair="${i}">まとめる</button></div>`).join('')}</div>` : ''}
    <div class="tidy-box"><div class="tidy-head"><h4>まとめる</h4><select id="tidySort" aria-label="並び順">${[['few', '件数が少ない順'], ['many', '件数が多い順'], ['name', '名前順']].map(([v, x]) => `<option value="${v}" ${TIDY.sort === v ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      ${rows.length ? `<p>まとめたい${c.label}を選んでください。</p>
      <div class="tidy-list">${shown.map(n => `<div class="tidy-row"><label><input type="checkbox" data-tidy-pick="${escapeHtml(n)}" ${TIDY.picked.has(n) ? 'checked' : ''}>${TIDY.kind === 'links' ? dot(n) : ''}<span class="tidy-name"><b>${escapeHtml(n)}</b><small>${escapeHtml(peeks.get(n)?.title || '')}</small></span><span class="n">${counts.get(n).toLocaleString()}件</span></label><button class="org-more" type="button" data-org-more="${escapeHtml(n)}" data-org-kind="${TIDY.kind}" aria-label="${escapeHtml(n)}の操作">${ICON.more}</button></div>`).join('')}</div>
      ${cut ? `<button class="btn" type="button" data-tidy-all>残り${rows.length - shown.length}個も表示</button>` : ''}
      <div class="tidy-bar" id="tidyBar"></div>` : `<p>まとめられる${c.label}はまだありません。</p>`}
    </div>`;
  renderTidyBar();
}
function renderTidyBar() {
  const bar = $('tidyBar');
  if (!bar) return;
  const n = TIDY.picked.size;
  bar.hidden = !n;
  bar.innerHTML = n ? `<button class="btn" type="button" data-tidy-clear>選択を解除</button><button class="btn primary" type="button" data-tidy-merge>${n === 1 ? 'ほかへまとめる' : `${n}個を1つにまとめる`}</button>` : '';
}
function tidyFinish(done, text) {
  if (!done) return;
  TIDY.picked.clear();
  TIDY.last = { done, text };
  closeSheet($('drawerSheet')); // 開いたままだと「元に戻す」を押せない
  render();
  refreshSaveTags(); // 保存シートは書きかけがあるので閉じない(元に戻すのは「まとめて整理」から)
  toast(text, { action: { label: '元に戻す', fn: () => tidyUndo(done) }, ms: 8000 });
}
function tidyUndo(done) {
  if (!TIDY.last || TIDY.last.done !== done) return; // 画面の「元に戻す」と二重に戻さない
  TIDY.last = null;
  undoOrganize(done);
  render();
  toast('元に戻しました');
}
// 残す名前を選ぶ。選んだものの中から・ほかの既存の名前・新しい名前(1つだけのときは、ほかの既存の名前から)
function openTidyMerge(picked, { kind = TIDY.kind, preferred = '' } = {}) {
  const { c, names, counts } = tidyData(kind);
  const from = picked.filter(n => names.includes(n)).sort((a, b) => counts.get(b) - counts.get(a));
  if (!from.length) return;
  const others = names.filter(n => !from.includes(n));
  const many = from.length > 1;
  if (!many && !others.length) { toast(`まとめる先の${c.label}がありません`); return; }
  $('actionTitle').textContent = many ? 'どの名前にまとめる？' : `「${from[0]}」をどこへまとめる？`;
  const radio = (value, body, on) => `<label class="tidy-to"><input type="radio" name="tidyTo" value="${value}" ${on ? 'checked' : ''}>${body}</label>`;
  $('actionMenu').innerHTML = `<div class="tidy-sheet">
    ${many ? from.map((n, i) => radio(i, `<b>${escapeHtml(n)}</b><span class="n">${counts.get(n).toLocaleString()}件</span>`, i === 0)).join('') + radio('other', `<span>ほかの${c.label}・新しい名前</span>`, false) : ''}
    <div id="tidyOther"></div>
    <div id="tidyPreview" class="tidy-preview" aria-live="polite"></div>
    <button class="btn primary" type="button" id="tidyGo"></button></div>`;
  const box = $('actionMenu'), go = $('tidyGo'), other = $('tidyOther');
  let found = '';
  const mode = () => many ? box.querySelector('[name="tidyTo"]:checked')?.value : 'other';
  const target = () => mode() === 'other' ? found : from[Number(mode())];
  const update = () => {
    const to = target();
    other.hidden = mode() !== 'other';
    const gone = from.filter(n => n !== to), moved = gone.reduce((s, n) => s + counts.get(n), 0);
    go.disabled = !to;
    go.textContent = to ? `「${to}」にまとめる` : 'まとめる先を選んでください';
    $('tidyPreview').innerHTML = to ? `<b>${escapeHtml(to)}</b> が ${((counts.get(to) || 0) + moved).toLocaleString()}件になります。<br>${gone.map(n => `「${escapeHtml(n)}」`).join('')}は名前だけなくなり、中身は残ります。` : '';
  };
  makeFinder(other, { kind, names: others, counts, selected: others.includes(preferred) ? preferred : '', newable: many, label: `まとめる先の${c.label}`, onChange: name => { found = name; update(); } });
  box.querySelectorAll('[name="tidyTo"]').forEach(r => r.addEventListener('change', update));
  go.addEventListener('click', () => {
    const to = target();
    if (!to) return;
    closeSheet($('actionSheet'));
    const done = mergeCategories(kind, from, to);
    if (done) from.filter(n => n !== to).forEach(n => followDrawer(kind, n, to));
    if (done) tidyFinish(done, many ? `${done.merges.length}個を「${to}」にまとめました（${done.moved.toLocaleString()}件を移動）` : `「${from[0]}」を「${to}」にまとめました（${done.moved.toLocaleString()}件を移動）`);
  });
  update();
  showSheet($('actionSheet'));
}
function openTidy(kind) {
  if (TIDY.kind !== kind) { TIDY.picked.clear(); TIDY.keep.clear(); }
  TIDY.kind = kind;
  U.organize = false; U.query = ''; U.active = -1;
  closeSheet($('catSheet'));
  if (U.view === 'manage') render(); else switchView('manage');
  $('tidy').scrollIntoView({ block: 'start' });
}
document.addEventListener('change', e => {
  if (e.target.id === 'tidySort') { TIDY.sort = e.target.value; renderTidy(); $('tidySort').focus({ preventScroll: true }); return; }
  const pick = e.target.closest?.('[data-tidy-pick]');
  if (!pick) return;
  if (pick.checked) TIDY.picked.add(pick.dataset.tidyPick); else TIDY.picked.delete(pick.dataset.tidyPick);
  renderTidyBar();
});
document.addEventListener('click', e => {
  const open = e.target.closest('[data-tidy-open]');
  if (open) { openTidy(open.dataset.tidyOpen); return; }
  const b = e.target.closest('#tidy button');
  if (!b) return;
  const d = b.dataset;
  if (d.tidyKind) { if (d.tidyKind !== TIDY.kind) { Object.assign(TIDY, { kind: d.tidyKind, all: false }); TIDY.picked.clear(); TIDY.keep.clear(); renderTidy(); $('tidyKind-' + TIDY.kind).focus({ preventScroll: true }); } }
  else if ('tidyEmpty' in d) { if (!TIDY.keep.delete(d.tidyEmpty)) TIDY.keep.add(d.tidyEmpty); const id = b.id; renderTidy(); $(id)?.focus({ preventScroll: true }); }
  else if ('tidyDelete' in d) { const done = deleteEmptyCategories(TIDY.kind, tidyData().empty.filter(n => !TIDY.keep.has(n))); if (done) tidyFinish(done, `空の${organizerConfig[TIDY.kind].label}を${done.removed.length}個削除しました`); }
  else if ('tidyPair' in d) openTidyMerge(tidyData().similar[Number(d.tidyPair)] || []);
  else if ('tidyAll' in d) { TIDY.all = true; renderTidy(); }
  else if ('tidyClear' in d) { TIDY.picked.clear(); renderTidy(); }
  else if ('tidyMerge' in d) openTidyMerge([...TIDY.picked]);
  else if ('tidyUndo' in d && TIDY.last) tidyUndo(TIDY.last.done);
});

/* ============ 情報の手入れ(管理の#care。計画書7章) ============ */
const CARE = { running: false, pauseRequested: false, log: [] };
function fetchFailureText(reason) {
  if (reason === 'login') return 'ログインが必要なページのようです。外からは中身を読めないため、取得しません。そのページを開いてブックマークレットを押すと、表示中のタイトルと説明で保存・更新できます。';
  if (reason === 'rate') return '今回はタイトルや説明を自動取得できませんでした。リンク自体は保存できます。PCでは対象ページを開き、ブックマークレット「Quick Linksに追加」で情報を取り込めます。';
  if (reason === 'suspicious') return 'ログイン画面やエラー画面のようです。URLだけでも保存できます。';
  if (reason === 'network') return 'ページ情報を取得できませんでした（通信エラー）。リンクはそのまま保存できます。';
  return 'ページ情報を取得できませんでした（時間切れ）。リンクはそのまま保存できます。';
}
function renderCare() {
  const el = $('care');
  if (!el || $('manage').hidden) return;
  const c = careCandidates();
  const queued = RF.queue.length > 0;
  const paused = !CARE.running && queued && RF.pos < RF.queue.length;
  const finishedJustNow = !CARE.running && !paused && CARE.log.length > 0;
  const total = queued ? RF.queue.length : finishedJustNow ? CARE.log.length : c.fetchable.length;
  const done = queued ? RF.pos : finishedJustNow ? CARE.log.length : 0;
  const label = CARE.running ? '取り直しています…' : paused ? '続きから取り直す' : `取り直す（${c.fetchable.length}件）`;
  const canRun = !CARE.running && (paused || c.fetchable.length > 0);
  el.innerHTML = `<h3>情報の手入れ</h3>
    <div class="care-stats"><div class="care-stat"><b>${c.noDescription}</b><span>ページ説明がないリンク</span></div><div class="care-stat"><b>${c.placeholder}</b><span>タイトルがURLのまま</span></div><div class="care-stat"><b>${c.login.length}</b><span>外から読めないページ</span></div></div>
    <p>タイトルとページの説明だけを補います。自分メモには触れません。外部サービスの無料枠が尽きても、別の取得方法で最後まで確認します。途中で一時停止・再開できます。</p>
    <div class="m-row"><button class="btn primary" type="button" id="careRun" ${canRun ? '' : 'disabled'}>${label}</button>${CARE.running ? `<button class="btn" type="button" id="carePause" ${CARE.pauseRequested ? 'disabled' : ''}>${CARE.pauseRequested ? '停止しています…' : '一時停止'}</button>` : ''}${RF.batch && RF.batch.length ? `<button class="btn" type="button" id="careUndo" ${CARE.running ? 'disabled' : ''}>${ICON.undo}いまの手入れを元に戻す</button>` : ''}</div>
    ${CARE.running || paused || finishedJustNow ? `<div class="progress" aria-hidden="true"><i style="width:${total ? Math.round(done / total * 100) : 0}%"></i></div><p aria-live="polite">${CARE.running ? `確認中… ${done} / ${total}件` : paused ? `一時停止中：${done} / ${total}件。いつでも続きを実行できます。` : `確認完了。情報を補った${CARE.log.filter(x => x.ok).length}件・今回補えなかった${CARE.log.filter(x => !x.ok).length}件`}</p><ul class="care-log">${CARE.log.slice(-30).reverse().map(x => `<li><span class="st ${x.ok ? 'ok' : 'ng'}">${x.ok ? '✓' : '×'}</span><span>${escapeHtml(x.name)}${x.msg ? `・${escapeHtml(x.msg)}` : ''}</span></li>`).join('')}</ul>` : ''}
    <p class="diff-note">ページ情報を自動取得できない場合は、PCで対象ページを開き、管理画面にあるブックマークレット「Quick Linksに追加」を押すと、そのページから直接取り込めます。iPhoneは共有ショートカットからURLを保存できます。</p>`;
}
async function startCareRun() {
  if (CARE.running) return;
  if (!RF.queue.length || RF.pos >= RF.queue.length) {
    const c = careCandidates();
    if (!c.fetchable.length) return;
    RF.queue = c.fetchable.map(item => item.id);
    RF.pos = 0;
    RF.batch = [];
    CARE.log = [];
    saveRF();
  }
  CARE.running = true;
  CARE.pauseRequested = false;
  renderCare();
  let changed = false;
  while (RF.pos < RF.queue.length && !CARE.pauseRequested) {
    const id = RF.queue[RF.pos];
    const item = find('link', id);
    if (!item) { RF.pos += 1; saveRF(); continue; }
    let r;
    try { r = await fetchPageMetadata(item.url, { bulk: true }); }
    catch { r = { ok: false, reason: 'network' }; }
    if (!r.ok) {
      // 外部サービスの枠切れはページ固有の失敗ではない。翌日以降も補完対象に残す。
      if (r.reason !== 'rate') markFetchFailed(id);
      CARE.log.push({ ok: false, name: view(item).title.slice(0, 30), msg: r.reason === 'rate' ? '別経路で取得不可・外部補完は利用不可' : '今回は取得できませんでした' });
      RF.pos += 1;
      saveRF();
      renderCare();
      continue;
    }
    const before = { id: item.id, title: item.title, description: item.description, descriptionSource: item.descriptionSource, descriptionUpdatedAt: item.descriptionUpdatedAt, video: item.video || null, xAccount:item.xAccount || null };
    let changedTitle = false, changedDescription = false;
    const changedAccount=applyXAccountMetadata(item,r.data);
    if (looksPlaceholder(item.title, item.url) && r.data.title) { item.title = r.data.title; changedTitle = true; }
    if ((needsLinkDescriptionRepair(item) || (r.data.source === 'article-catalog' && item.descriptionSource !== 'article-catalog')) && r.data.description) {
      item.description = r.data.description;
      item.descriptionSource = String(r.data.descriptionSource || r.data.source || r.data.provider || '');
      item.descriptionUpdatedAt = new Date().toISOString();
      changedDescription = true;
    }
    const changedVideo=applyVideoMetadata(item,r.data);
    if (changedTitle || changedDescription || changedVideo || changedAccount) {
      RF.batch.push(before);
      item.updatedAt = new Date().toISOString();
      changed = true;
      save(); // 一括処理の途中でタブが閉じても、完了分を失わない
    }
    CARE.log.push({ ok: changedTitle || changedDescription || changedVideo || changedAccount, name: view(item).title.slice(0, 30), msg: changedTitle || changedDescription || changedVideo || changedAccount ? [changedTitle && 'タイトル', changedDescription && '説明',changedVideo&&'動画情報',changedAccount&&'アカウント名'].filter(Boolean).join('と') + 'を入れました' : '変更なし' });
    RF.pos += 1;
    saveRF();
    renderCare();
  }
  CARE.running = false;
  CARE.pauseRequested = false;
  if (RF.pos >= RF.queue.length) { RF.queue = []; RF.pos = 0; saveRF(); }
  if (changed) { save(); render(); } else renderCare();
}
function undoCare() {
  if (!RF.batch || !RF.batch.length) return;
  RF.batch.forEach(b => { const item = find('link', b.id); if (item) { item.title = b.title; item.description = b.description || ''; item.descriptionSource = b.descriptionSource || ''; item.descriptionUpdatedAt = b.descriptionUpdatedAt || null; item.video=b.video||null; item.xAccount=b.xAccount||null; item.updatedAt = new Date().toISOString(); } });
  RF.batch = [];
  saveRF();
  CARE.log = [];
  save(); render();
  toast('手入れの前に戻しました');
}

/* ============ ブックマークレット(#add=) ============ */
const BOOKMARKLET_TARGET = 'https://silovar-uk.github.io/quicklinks/';
function createDirectBookmarkletCode() {
  const target = JSON.stringify(BOOKMARKLET_TARGET);
  return `javascript:(()=>{const c=(v,n)=>String(v||'').replace(/\\s+/g,' ').trim().slice(0,n);const m=s=>document.querySelector(s)?.content||'';const p0=()=>[...document.querySelectorAll('article p,main p')].map(e=>e.innerText||'').find(t=>t.trim().length>=60)||'';const u=location.href;if(!/^https?:/i.test(u)){alert('http / https のページだけ追加できます');return}const p={v:1,url:u,title:c(document.title,300),description:c(m('meta[name="description"]')||m('meta[property="og:description"]')||m('meta[name="twitter:description"]')||p0(),600)};location.href=${target}+'#add='+encodeURIComponent(JSON.stringify(p))})()`;
}
// iPhone Safariの「WebページでJavaScriptを実行」用。共有元のページで実行し、URLフラグメント経由で本人のQuick Linksに渡す。
function createSafariShortcutCode() {
  return `const meta = (selector) => document.querySelector(selector)?.getAttribute('content') || '';
const clean = (value, max) => String(value || '').replace(/\\s+/g, ' ').trim().slice(0, max);
const payload = {
  v: 1, url: location.href,
  title: clean(document.title, 300),
  description: clean(meta('meta[name="description"]') || meta('meta[property="og:description"]') || meta('meta[name="twitter:description"]') || [...document.querySelectorAll('article p,main p')].map(e=>e.innerText||'').find(t=>t.trim().length>=60), 1000)
};
completion('https://silovar-uk.github.io/quicklinks/#add=' + encodeURIComponent(JSON.stringify(payload)));`;
}

function decodeAddPayload() {
  if (!location.hash.startsWith('#add=')) return null;
  const raw = location.hash.slice('#add='.length);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(raw));
    const url = (() => { try { const u = new URL(String(parsed?.url || '')); return ['http:', 'https:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } })();
    if (!url) return null;
    return { url, title: String(parsed?.title || '').slice(0, 300), description: String(parsed?.description || '').slice(0, 1000) };
  } catch { return null; }
}
function clearAddHash() {
  if (!location.hash.startsWith('#add=')) return;
  history.replaceState(null, '', location.pathname + location.search);
}
function handleAddHash() {
  const payload = decodeAddPayload();
  if (!location.hash.startsWith('#add=')) return;
  clearAddHash();
  if (!payload) { toast('ブックマークレットのデータを読み取れませんでした'); return; }
  openLinkSheet({ bm: payload });
}

// iPhoneの共有シート(ショートカット)から #save=URL で開かれたとき。読み取ったらすぐハッシュを消し、
// 保存は本人が押すまでしない(外から細工したリンクで勝手に保存されないように)
function decodeSaveHash() {
  if (!location.hash.startsWith('#save=')) return null;
  const raw = location.hash.slice('#save='.length);
  if (!raw) return null;
  let url = '';
  try { url = decodeURIComponent(raw); } catch { return null; }
  return /^https?:\/\//i.test(url) ? url : null;
}
function handleSaveHash() {
  if (!location.hash.startsWith('#save=')) return;
  const url = decodeSaveHash();
  history.replaceState(null, '', location.pathname + location.search);
  if (!url) { toast('共有されたURLを読み取れませんでした'); return; }
  openLinkSheet({ url });
}

/* ============ 知らせ(トースト) ============ */
toast = function (message, opt = {}) {
  const el = $('toast');
  clearTimeout(toast.t);
  el.innerHTML = `<span class="msg">${escapeHtml(message)}${opt.hint ? `<span class="hint">${escapeHtml(opt.hint)}</span>` : ''}</span>${opt.action ? `<button type="button">${escapeHtml(opt.action.label)}</button>` : ''}`;
  el.hidden = false;
  $('syncResult')?.classList.add('is-compact'); // 同じ場所に出ている同期の結果は、小さな札にして譲る
  if (opt.action) el.querySelector('button').onclick = () => { el.hidden = true; opt.action.fn(); };
  toast.t = setTimeout(() => { el.hidden = true; }, opt.ms || 2200);
};

async function writeClip(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* 失敗はそのまま呼び出し側へ */ }
    ta.remove();
    return ok;
  }
}
function flashCopied(btn) {
  if (!btn) return;
  const old = btn.textContent;
  btn.classList.add('done');
  btn.textContent = '✓ コピー';
  setTimeout(() => { btn.classList.remove('done'); btn.textContent = old; }, 900);
}

/* ============ リンクを開く・削除 ============ */
function openLink(id) {
  const item = find('link', id);
  if (!item) return;
  const now = new Date().toISOString();
  item.clickCount = Number(item.clickCount || 0) + 1;
  item.lastClickedAt = now;
  item.clickHistory = [...(item.clickHistory || []), now].slice(-100);
  save();
  render();
}
// 束は組み直さず、その1枚だけを抜く(いま選んでいる引き出し・見る長さの束の位置を保つ)
function letGo(id) {
  const item = find('link', id);
  if (!item) return;
  const title = view(item).title.slice(0, 24);
  const deckKey = `${U.drawer}|${U.kind}`;
  const snapshot = letGoLink(id, deckKey);
  render();
  toast(`削除しました：${title}`, { action: { label: '元に戻す', fn: () => { restoreLetGo(snapshot); render(); toast('元に戻しました'); } }, ms: 5000 });
}

/* ============ 詳細シート ============ */
function currentDeckMem() { return deck(U.drawer, U.kind).mem || {}; }
function linkDetail(item) {
  if (item.phrase) return QLPhrases.detail(item);
  const v = view(item), r = reasonOf(item, currentDeckMem()), c = Number(item.clickCount || 0), pageDesc=visiblePageDescription(item);
  return `<div class="d"><div class="d-top"><div class="d-tagrow"><span class="d-cat">${escapeHtml(v.sourceLabel)}${isFavorite(item) ? '・★' : ''}</span>${tagBtnHtml(item)}</div>${v.postText && !v.customTitle ? '' : `<h2>${escapeHtml(v.title)}</h2>`}${v.by ? `<div class="d-facts"><span>${escapeHtml(v.by)}</span></div>` : ''}<div class="d-facts"><span>${escapeHtml(formatDate(item.addedAt))}に保存(${escapeHtml(r.text)})</span><span>${c ? `${c}回開いた` : 'まだ開いていない'}</span></div></div>
    ${v.postText ? `<p class="d-note x-full">${escapeHtml(v.postText)}</p>` : ''}
    <div class="d-actions"><a class="btn primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener" data-open>${v.src === '復元待ち' ? '復元詳細' : '開く'}</a>${recoveryGptLink(item)}<button class="btn" type="button" data-act="copyurl">URLをコピー</button><button class="btn" type="button" data-act="edit">編集</button><button class="btn" type="button" data-act="refetch">ページ情報を取り直す</button><button class="btn quiet" type="button" data-act="letgo">削除</button></div>
    <div class="d-sec"><h3>自分メモ</h3><p class="d-note ${item.note ? '' : 'none'}">${escapeHtml(item.note || '') || 'まだありません。編集から自分用のメモを残せます。'}</p></div>
    ${youtubeVideoId(item.url)?`<div class="d-sec"><h3>動画カルテ</h3>${videoCardHtml(item.video,item.url,{chapters:true})}</div>`:""}
    ${v.postText ? '' : `<div class="d-sec"><h3>${youtubeVideoId(item.url)?"投稿者の概要":xPostIdentity(item.url)?"投稿本文":"ページの説明"}</h3><p class="d-note ${pageDesc ? '' : 'none'}">${escapeHtml(pageDesc) || '有効な概要を取得できていません。「ページ情報を取り直す」で再取得できます。'}</p></div>`}
    <div class="d-sec"><h3>URL</h3><div class="d-url">${escapeHtml(item.url)}</div></div></div>`;
}
// 開くたびに中のスクロールを先頭へ戻す(前回の位置のまま開くと、開いた瞬間にずれて見える)
function showSheet(el) {
  if (!el.open) {
    if (el.id === 'linkSheet' || el.id === 'jsonLinkSheet') shellMetrics();
    el.showModal();
    el.querySelector('.sheet-body')?.scrollTo(0, 0);
    scheduleShell();
  }
}
function closeSheet(el) { if (el && el.open) { el.close(); scheduleShell(); } }
function openDetail(kind, id) {
  const it = find(kind, id);
  if (!it) return;
  U.sel = { kind, id };
  $('detailSheetTitle').textContent = kind === 'link' ? view(it).sourceLabel : 'プロンプト';
  $('detailSheetBody').innerHTML = kind === 'link' ? linkDetail(it) : promptDetail(it);
  showSheet($('detailSheet'));
}
// 束のカードの「説明がありません。ページ情報を取り直す」用。空いている所だけ静かに埋める(差分は出さない)
async function refetchQuiet(item) {
  let r;
  try { r = await fetchPageMetadata(item.url, {force:!!xPostIdentity(item.url)}); }
  catch { toast('取り直せませんでした'); return; }
  if (!r.ok) { if (r.reason !== 'login') markFetchFailed(item.id); toast(fetchFailureText(r.reason)); return; }
  let changed = applyXAccountMetadata(item,r.data);
  if ((needsLinkDescriptionRepair(item) || (r.data.source === 'article-catalog' && item.descriptionSource !== 'article-catalog')) && r.data.description) {
    item.description = r.data.description;
    item.descriptionSource = String(r.data.descriptionSource || r.data.source || r.data.provider || '');
    item.descriptionUpdatedAt = new Date().toISOString();
    changed = true;
  }
  if (looksPlaceholder(item.title, item.url) && r.data.title) { item.title = r.data.title; changed = true; }
  changed=applyVideoMetadata(item,r.data)||changed;
  if (changed) { item.updatedAt = new Date().toISOString(); save(); render(); toast('ページ情報を取り直しました'); }
  else toast('新しく入れる内容はありませんでした');
}
function detailAction(name, kind, id) {
  const it = find(kind, id);
  if (!it) return;
  if (name === 'copyurl') return writeClip(it.url).then(ok => toast(ok ? 'URLをコピーしました' : 'コピーできませんでした'));
  if (name === 'edit') return openLinkSheet({ mode: 'edit', id });
  if (name === 'refetch') { openLinkSheet({ mode: 'edit', id }); refetchInSheet(); return; }
  if (name === 'letgo') return letGo(id);
}

/* ============ 保存・編集シート ============ */
const F = { mode: 'add', id: null, cat: '', bm: null, controller: null, seq: 0, lastUrl: '', descriptionSource: '', descriptionUpdatedAt: null };
function recentCats(limit = 6) {
  const seen = [];
  state.items.slice().sort((a, b) => timeValue(b.addedAt) - timeValue(a.addedAt)).forEach(i => { const n = i.projectName || '未分類'; if (!seen.includes(n)) seen.push(n); });
  return seen.slice(0, limit);
}
function isCategoryBlank(name) {
  return !String(name || '').trim();
}
function isUncategorizedCategory(name) {
  return String(name || '').trim() === '未分類';
}

/* ============ 札の選び方(引き出し・カテゴリで共通。計画書4.2) ============ */
// 引き出し・カテゴリを札として並べ、上の欄に打つと絞り込み、なければその名前で新しく作れる(PC)。
// スマホも検索欄を表示し、札を3列で全部並べる。新しい名前は先頭の「＋」から名前のカードで書ける。
// 札は開くたびに一度だけ並べ、打つたびには表示・非表示と「新しく作る」の札の文字だけを変える。
// iPhoneの日本語入力は、変換中のタップで確定だけを行うことがある。そのあいだに札を作り直すと、押した札が消えるため
const tagKey = value => candidateKey(fold(value));
function tagChoices(kind) {
  const c = organizerConfig[kind];
  const names = [...new Set([...c.names(), ...(kind === 'links' ? moodCounts().map(([n]) => n) : [])])].filter(n => !isCategoryBlank(n));
  const limit = hand() ? Infinity : 6; // スマホは最近使った順に全部を並べる
  const recent = (kind === 'links' ? recentCats(limit) : recentPromptCats(limit)).filter(n => names.includes(n));
  return { names, recent, count: c.count };
}
// 札の色(名前から決まる引き出しの色)。スマホの札は、この色の地で見分けられるようにする
const tileStyle = name => { const c = getProjectColor(name); return escapeHtml(`--c:${c.border};--bg:${c.bg};--tx:${c.text}`); };
// 打った名前を、すでにある名前へ寄せる(かなとカナ・全角と半角・空白や「・」の違いは同じ札とみなす)
function resolveTagName(kind, raw) {
  const name = normalizeSpaces(raw).slice(0, 40);
  if (!name) return '';
  return tagChoices(kind).names.find(n => tagKey(n) === tagKey(name)) || name;
}
// 名前の一文字目を大きく見せるために分ける(絵文字や濁点を割らない)。文字としては、つなげば元の名前のまま
const firstLetter = name => (typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter('ja').segment(name)][0]?.segment : [...name][0]) || '';
const capHtml = name => { const cap = firstLetter(name); return `<span class="cap">${escapeHtml(cap)}</span><span class="rest">${escapeHtml(name.slice(cap.length))}</span>`; };
function makeTagPick({ input, list, all, kind, words, keep, canPick, onPick, onType }) {
  let selected = '', expanded = false, hasRest = false, i = 0;
  const count = organizerConfig[kind].count;
  const chips = () => [...list.querySelectorAll('.tag:not([data-add])')];
  const chip = (name, tier) => `<button type="button" class="tag" role="option" id="${list.id}-${i++}" data-name="${escapeHtml(name)}" data-tier="${tier}" aria-selected="${String(name === selected)}" aria-label="${escapeHtml(name)}${count(name) ? ` ${count(name)}件` : ''}" style="${tileStyle(name)}">${dot(name)}<span class="nm">${capHtml(name)}</span>${count(name) ? `<span class="n">${count(name)}</span>` : ''}</button>`;
  function setActive(el) {
    chips().forEach(c => c.classList.toggle('is-active', c === el));
    if (el) input.setAttribute('aria-activedescendant', el.id); else input.removeAttribute('aria-activedescendant');
  }
  function filter() {
    const raw = normalizeSpaces(input.value).slice(0, 40), key = tagKey(raw);
    let exact = null, first = null, best = 4;
    chips().forEach(el => {
      if (el.hasAttribute('data-new')) return;
      const rank = tagRank(kind,el.dataset.name,key);
      if (!key) { el.hidden = el.dataset.tier === 'rest' && !expanded; return; }
      el.hidden = rank===4;
      if (rank===0) exact ||= el;
      if (rank<best) { best=rank; first=el; }
    });
    const nw = list.querySelector('[data-new]');
    nw.hidden = !key || !!exact;
    if (!nw.hidden) {
      nw.dataset.name = raw;
      nw.querySelector('.nm').textContent = `「${raw}」`;
      nw.style.setProperty('--c', getProjectColor(raw).border);
      // 似た札があれば「新しく作る」は後ろへ回し、Enterは似た札を選ぶ(打ちかけで似た引き出しを増やさない)。なければ先頭
      nw.style.order = first ? '1' : '-1';
    }
    all.hidden = !!key || !hasRest;
    all.textContent = expanded ? 'たたむ' : `すべて ${chips().length - 1}`;
    all.setAttribute('aria-expanded', String(expanded));
    setActive(key ? (exact || first || nw) : null);
    onType?.();
  }
  function build(sel = selected) {
    selected = String(sel || '').trim();
    expanded = hand(); // スマホでは検索前から全部を並べる
    const { names, recent } = tagChoices(kind);
    const tail = kind === 'links' ? ['未分類'] : [];
    const pin = selected && !tail.includes(selected) ? [selected] : [];
    const near = recent.filter(n => !pin.includes(n) && !tail.includes(n));
    const rest = names.filter(n => !pin.includes(n) && !near.includes(n) && !tail.includes(n)).sort((a, b) => a.localeCompare(b, 'ja'));
    hasRest = rest.length > 0;
    i = 0;
    // 並び:スマホは「＋」・いま・最近使った順(全部)・残り・未分類。PCは いま・最近の6つ・未分類・残り(「すべて」で開く)
    const tiers = hand() ? [[pin, 'pin'], [near, 'near'], [rest, 'rest'], [tail, 'tail']] : [[pin, 'pin'], [near, 'near'], [tail, 'tail'], [rest, 'rest']];
    list.innerHTML = `<button type="button" class="tag is-new" role="option" id="${list.id}-new" data-new hidden><span class="dot" aria-hidden="true"></span><span class="nm"></span><small>新しく作る</small></button>` +
      `<button type="button" class="tag tag-add" data-add><span class="nm">＋ ${escapeHtml(words().title).replace('新しい', '新しい<wbr>')}</span></button>` +
      tiers.flatMap(([ns, tier]) => ns.map(n => chip(n, tier))).join('');
    filter();
  }
  // from:「おすすめ」の札から選んだとき、その札(飛び込む先にする)
  function pick(raw, from = null) {
    const name = resolveTagName(kind, raw);
    if (!name) return;
    const created = !tagChoices(kind).names.includes(name);
    // 先に欄を離れてから消す。iPhoneの日本語入力は、触れたまま値を消すと次から打てなくなる(WebKitの既知の不具合)
    if (document.activeElement === input) input.blur();
    input.value = '';
    // 押したらすぐ入れる場面(スマホの新規)では並べ直さない。押した札をその場に残して、飛び込む先にする(新しい名前は「＋」の次に生まれる)
    if (keep?.()) {
      let el = from || list.querySelector(`.tag[data-name="${CSS.escape(name)}"]:not([data-new])`);
      if (!el) { list.querySelector('[data-add]').insertAdjacentHTML('afterend', chip(name, 'pin')); el = list.querySelector('[data-add]').nextElementSibling; el.classList.add('is-born'); }
      onPick(name, { created, el });
      return;
    }
    build(name);
    if (created) list.querySelector(`[data-name="${CSS.escape(name)}"]`)?.classList.add('is-born');
    onPick(name, { created });
  }
  input.addEventListener('input', filter);
  input.addEventListener('compositionend', filter);
  input.addEventListener('keydown', e => {
    // 変換を確定するEnterでは決めない(Safariは確定のEnterを isComposing=false・keyCode 229 で送る)
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const a = list.querySelector('.tag.is-active');
      if (a) { if (canPick?.() !== false) pick(a.dataset.name); } else input.blur();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const vis = chips().filter(el => !el.hidden);
      if (!vis.length) return;
      const at = vis.findIndex(el => el.classList.contains('is-active')), down = e.key === 'ArrowDown';
      setActive(vis[at < 0 ? (down ? 0 : vis.length - 1) : (at + (down ? 1 : vis.length - 1)) % vis.length]);
    } else if (e.key === 'Escape' && input.value) {
      e.preventDefault(); e.stopPropagation();
      input.value = ''; filter();
    }
  });
  list.addEventListener('click', e => {
    const el = e.target.closest('.tag');
    if (!el || canPick?.() === false) return;
    // 「＋ 新しい引き出し」:PC・スマホともに名前のカードを開く
    if (el.hasAttribute('data-add')) { openNameSheet({ kind, words: words(), done: pick }); return; }
    pick(el.dataset.name);
  });
  all.addEventListener('click', () => { expanded = !expanded; filter(); });
  // 打ちかけの名前でEnterを押したら選ばれる札(保存ボタンの文言と、押さずに保存したときの保存先に使う)
  const pending = () => normalizeSpaces(input.value) ? (list.querySelector('.tag.is-active')?.dataset.name || resolveTagName(kind, input.value)) : '';
  return { build, pick, pending, get selected() { return selected; } };
}

/* ============ 名前のカード(スマホの「＋ 新しい引き出し」。計画書「揺らさずに、仕舞う」P2) ============ */
// iOSの「写真」の「新規アルバム」と同じ型で、名前を書く小さなカードを画面の上に出す。
// 欄が画面の上半分にあるので、キーボードが来ても押し上げられず、画面は動かない
const N = { kind: 'links', words: null, done: null };
function openNameSheet({ kind, words, done }) {
  Object.assign(N, { kind, words, done });
  $('nameTitle').textContent = words.title;
  $('nName').value = '';
  renderNameSheet();
  showSheet($('nameSheet'));
  $('nName').focus(); // タップの処理の中でフォーカスする(iOSはそうしないとキーボードを出さない)
}
// 書いている名前に似た、すでにある名前(含む・含まれる)。似た引き出しを増やさないように先に見せる
function likeNames(kind, raw) {
  const key = tagKey(raw);
  if (!key) return [];
  const { names, count } = tagChoices(kind);
  return names.filter(n => { const k = tagKey(n); return !isUncategorizedCategory(n) && k !== key && (tagRank(kind,n,key)<4 || (k.length > 1 && key.includes(k))); })
    .sort((a, b) => tagRank(kind,a,key) - tagRank(kind,b,key) || count(b) - count(a)).slice(0, 3);
}
function renderNameSheet() {
  const raw = normalizeSpaces($('nName').value).slice(0, 40);
  const name = raw ? resolveTagName(N.kind, raw) : '';
  const exists = !!name && tagChoices(N.kind).names.includes(name);
  const count = organizerConfig[N.kind].count;
  // 書いた名前が、その色の札になって先に見える(すでにあれば、その札)
  $('nPreview').innerHTML = name ? `<span class="tag${exists ? '' : ' is-new'}" style="${tileStyle(name)}">${dot(name)}<span class="nm">${escapeHtml(name)}</span><small>${exists ? `すでにあります・${count(name)}件` : '新しく作る'}</small></span>` : '';
  const like = likeNames(N.kind, raw);
  $('nLike').hidden = !like.length;
  $('nLikeTags').innerHTML = like.map(n => `<button type="button" class="tag" data-like="${escapeHtml(n)}" style="${tileStyle(n)}">${dot(n)}<span class="nm">${escapeHtml(n)}</span><span class="n">${count(n)}</span></button>`).join('');
  $('nOk').disabled = !name;
  $('nOk').textContent = name ? `「${name}」${exists ? N.words.use : N.words.make}` : '作る';
}
function finishName(name) {
  if (!name) return;
  $('nName').blur(); // 欄を離れてから閉じる(iOSの日本語入力は、触れたまま消すと次から打てなくなる)
  closeSheet($('nameSheet'));
  N.done?.(name);
}
const commitName = () => { const raw = normalizeSpaces($('nName').value); if (raw) finishName(resolveTagName(N.kind, raw)); };
$('nName').addEventListener('input', renderNameSheet);
$('nName').addEventListener('compositionend', renderNameSheet);
// 変換を確定するEnterでは決めない(Safariは確定のEnterを isComposing=false・keyCode 229 で送る)
$('nName').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); commitName(); } });
$('nOk').addEventListener('click', commitName);
$('nLikeTags').addEventListener('click', e => { const b = e.target.closest('[data-like]'); if (b) finishName(b.dataset.like); });

// 保存シートの引き出し。欄に打っただけで札を押していない名前も、保存ボタンの文言と保存先に反映する
const pressToSave = () => hand() && F.mode === 'add'; // スマホの新規は、引き出しを押せばそのまま入る(保存ボタンはない)
const linkPick = makeTagPick({
  input: $('fCat'), list: $('fTags'), all: $('fCatAll'), kind: 'links',
  words: () => (pressToSave() ? { title: '新しい引き出し', make: 'を作って入れる', use: 'に入れる' } : { title: '新しい引き出し', make: 'を作る', use: 'を選ぶ' }),
  keep: pressToSave,
  canPick: () => !pressToSave() || /^https?:\/\//.test($('fUrl').value.trim()) || askForUrl(),
  onPick: (name, { el } = {}) => {
    if (pressToSave()) { fileInto(name, el); return; }
    F.cat = name;
    updateSaveButton();
    renderLinkSuggestions();
    if (!hand() && $('linkSheet').open) $('fSave').focus();
  },
  onType: () => updateSaveButton()
});
/* ============ 引き出しのおすすめ ============ */
// 段の場所は先に空けておき、下の札を動かさない。何も合わなければ、その旨を同じ高さで出す
const sugTile = (s, on = false) => `<button type="button" class="tag" data-sug="${escapeHtml(s.name)}" aria-pressed="${String(on)}" style="${tileStyle(s.name)}">${dot(s.name)}<span class="nm">${escapeHtml(s.name)}</span><span class="why">${escapeHtml(s.why)}</span></button>`;
function sugHtml(list, { empty = '', selected = '' } = {}) {
  return `<span class="sug-label">おすすめ</span><div class="sug-row">${list.map(s => sugTile(s, s.name === selected)).join('') || `<span class="sug-empty">${empty}</span>`}</div>`;
}
function renderLinkSuggestions() {
  const url = $('fUrl').value.trim(), ok = /^https?:\/\//.test(url), box = $('fSug');
  const saved = F.id ? find('link', F.id) : null;
  if (F.sugUrl !== url) { F.sugUrl = url; F.sug = []; }
  F.sug = ok ? keepSuggestions(F.sug, suggestDrawers({
    url, title: $('fTitle').value || F.bm?.title || '', description: $('fDescription').value || F.bm?.description || '',
    excludeId: F.id, exclude: saved?.projectName || ''
  })) : [];
  box.hidden = !tagChoices('links').names.some(isSuggestableDrawer) || (F.mode === 'edit' && !F.sug.length);
  const waiting = F.mode === 'add' && !F.bm && F.sugDone !== url;
  const html = sugHtml(F.sug, { selected: F.cat, empty: !ok ? 'URLを貼ると、合いそうな引き出しが出ます' : waiting ? 'ページのタイトルを確かめています…' : 'タイトルや説明に合う引き出しはありません' });
  if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
}
$('fSug').addEventListener('click', e => {
  const el = e.target.closest('[data-sug]');
  if (!el || (pressToSave() && !/^https?:\/\//.test($('fUrl').value.trim()) && !askForUrl())) return;
  linkPick.pick(el.dataset.sug, el);
});
function catToSave() { return linkPick.pending() || F.cat; }
function saveLabel() {
  if (F.mode === 'edit') return '保存';
  const cat = catToSave();
  if (isCategoryBlank(cat)) return '引き出しを選ぶ';
  if (isUncategorizedCategory(cat)) return '未分類に入れる';
  return `「${cat}」に入れる`;
}
function updateSaveButton() { $('fSave').disabled = !!(F.saving || F.refetching); $('fSave').textContent = F.refetching ? 'ページ情報を取得中…' : F.saving ? '投稿本文を取得中…' : saveLabel(); }
function setCat(name) {
  F.cat = String(name || '').trim();
  linkPick.build(F.cat);
  updateSaveButton();
}
// スマホの新規:押した引き出しへページの札を飛び込ませて、そのまま保存する。数はひとつ増やして見せる。
// 保存済みのURLなら、新しく足さずに、その引き出しへ掛け替える
async function fileInto(name, tile) {
  if (F.filing || F.saving) return; // 二度押し・取得中・飛んでいるあいだでは入れ先を変えない
  F.filing = true;
  F.cat = name;
  globalThis.SaveGuard?.begin($('fUrl').value.trim(), name);
  const n = tile?.querySelector('.n');
  if (!tile?.closest('.sug') && !xPostIdentity($('fUrl').value.trim())) {
    if (n) n.textContent = Number(n.textContent) + 1; else tile?.insertAdjacentHTML('beforeend', '<span class="n">1</span>');
  }
  if (tile) await flyInto($('fPage'), tile);
  F.filing = false;
  const dup = findDuplicate($('fUrl').value.trim());
  if (!dup) saveLink();
  else { closeSheet($('linkSheet')); if ((dup.projectName || '未分類') === name) toast(`すでに「${name}」に入っています`); else refile(dup.id, name); }
  $('fPage').getAnimations().forEach(a => a.cancel()); // 次に開いたとき、札が消えたままにならないように
}
// URLがまだないのに引き出しを押したとき。保存はせず、貼る場所を示す(キーボードは出さない)
function askForUrl() {
  const s = $('fSlot');
  s.classList.remove('is-asking'); void s.offsetWidth; s.classList.add('is-asking');
  s.addEventListener('animationend', () => s.classList.remove('is-asking'), { once: true });
  toast('先にURLを貼ってください');
  return false;
}
// 引き出しを選ばずに保存を押したとき。保存はせず、選ぶ場所を示す(スマホではキーボードを出さない)
function askForCat() {
  const f = $('fCatField'), body = f.closest('.sheet-body');
  f.classList.remove('is-asking'); void f.offsetWidth; f.classList.add('is-asking');
  f.addEventListener('animationend', () => f.classList.remove('is-asking'), { once: true });
  const d = f.getBoundingClientRect().top - body.getBoundingClientRect().top;
  if (d < 0 || d + 120 > body.clientHeight) body.scrollTop += d - 8;
  if (!hand()) $('fCat').focus();
}

function setDetailsOpen(open) {
  const box = $('fDetails');
  const btn = $('fDetailsToggle');
  if (!box || !btn) return;
  const expanded = !hand() || !!open;
  box.hidden = !expanded;
  btn.setAttribute('aria-expanded', String(expanded));
  btn.querySelector('strong').textContent = expanded ? '詳細を閉じる' : '詳細を追加';
}

// URLが入ったら、ページの札(種類・ホスト・題名・URL)を出す。取得の知らせと重複の知らせは札の中に出す
function renderSaveTargetCard() {
  const url = $('fUrl').value.trim(), ok = /^https?:\/\//.test(url);
  // スマホの新規では、URLを打っているあいだは札を出さない(URL欄と同じ場所に、決まってから入れ替わる)
  $('fPage').hidden = !ok || (hand() && F.mode === 'add' && !$('fUrlField').hidden);
  $('linkSheet').classList.toggle('no-url', !ok);
  $('fPage').classList.toggle('is-add', F.mode === 'add');
  $('fUrlEdit').hidden = !$('fUrlField').hidden;
  if (!F.filing) renderLinkSuggestions(); // 飛び込んでいるあいだは、押した札を差し替えない
  if (!ok) return;
  const rawTitle = $('fTitle').value.trim() || (F.bm && F.bm.title) || hostOf(url) || url;
  const preview = view({url,title:rawTitle,description:$('fDescription').value,descriptionSource:F.descriptionSource,xAccount:F.xAccount});
  $('fPageKicker').textContent = preview.src === 'X' ? preview.sourceLabel : `${preview.src}・${hostOf(url) || url}`;
  $('fPageTitle').classList.toggle('x-preview',!!preview.postText);
  $('fPageTitle').textContent = preview.postText || (preview.src === 'X' ? preview.title : rawTitle);
  $('fPageUrl').textContent = url;
  $('fVideo').hidden=!youtubeVideoId(url);
  $('fVideo').innerHTML=videoCardHtml(F.video,url,{thumb:true});
}
function abortFetchController() { if (F.controller) { F.controller.abort(); F.controller = null; } F.pendingFetch = null; F.refetching = null; }
function setStatus(kind, html) {
  const s = $('fStatus');
  s.hidden = false; s.className = 'status ' + kind; s.innerHTML = html; s.setAttribute('aria-busy', String(kind === 'busy'));
}
function setDescriptionField(value, source = '', updatedAt) {
  const text = normalizeFetchedDescription($('fUrl').value, value);
  $('fDescription').value = text;
  $('fDescriptionField').hidden = !text;
  F.descriptionSource = text ? String(source || '') : '';
  F.descriptionUrl = text ? $('fUrl').value.trim() : '';
  F.descriptionUpdatedAt = text ? (updatedAt === undefined ? new Date().toISOString() : updatedAt) : null;
}
function checkDup() {
  const u = $('fUrl').value.trim();
  const dup = F.mode === 'add' ? findDuplicate(u) : null;
  const el = $('fDup');
  el.hidden = !dup;
  if (dup) el.innerHTML = `<span>保存済みです：${escapeHtml(view(dup).title.slice(0, 40))}（${escapeHtml(dup.projectName || '未分類')}）</span><div class="m-row"><button class="btn" type="button" data-dup-open="${escapeHtml(dup.id)}">そちらを開く</button><button class="btn" type="button" data-dup-edit="${escapeHtml(dup.id)}">そちらを編集</button></div>`;
  return dup;
}
async function startFetch(force = false) {
  const url = $('fUrl').value.trim();
  if (!/^https?:\/\//.test(url)) return;
  // テキスト欄からフォーカスが外れると、値が変わっていなくてもブラウザがchangeを再送ることがある。
  // 同じURLでの取り直しはここで止める(取得中に二重で始めない)
  if (!force && url === F.lastUrl) return F.pendingFetch?.promise;
  if (F.mode === 'add' && F.lastUrl && F.lastUrl !== url) {
    if (F.autoTitle && $('fTitle').value === F.autoTitle) $('fTitle').value = '';
    F.autoTitle = ''; setDescriptionField('');
  }
  F.lastUrl = url;
  abortFetchController();
  F.controller = new AbortController();
  const seq = ++F.seq;
  setStatus('busy', `<span class="spin" aria-hidden="true"></span><span class="grow">ページ情報を取得しています…（待たずに保存できます）</span>`);
  const task = {url, controller:F.controller, promise:fetchPageMetadata(url, {signal:F.controller.signal,force}).catch(() => null)};
  F.pendingFetch = task;
  const r = await task.promise;
  if (!r && seq === F.seq && !task.controller.signal.aborted) { F.sugDone = url; renderLinkSuggestions(); }
  if (!r || seq !== F.seq || !$('linkSheet').open || $('fUrl').value.trim() !== url) return r;

  F.sugDone = url;
  if (!r.ok) {
    if (!F.filing) renderLinkSuggestions();
    if (r.reason === 'login') { if (!$('fTitle').value) $('fTitle').value = hostOf(url); setStatus('warn', `<span class="grow">${fetchFailureText('login')}</span>`); return; }
    // 枠切れでも無料枠不要な経路の再試行は可能。明示的な再試行操作は残す。
    setStatus('warn', `<span class="grow">${fetchFailureText(r.reason)}</span><button class="btn" type="button" id="fRetry">再取得</button>`);
    return;
  }
  const articleSource = r.data.source === 'article-catalog';
  const bookmarkletTitle = F.bm && $('fTitle').value === F.bm.title;
  const bookmarkletDescription = F.bm && $('fDescription').value === F.bm.description;
  const filledTitle = (!$('fTitle').value || looksPlaceholder($('fTitle').value, url) || ((articleSource || isVerifiedXPostDescription(r.data)) && bookmarkletTitle)) && !!r.data.title;
  const filledDescription = (isVerifiedXPostDescription(r.data) || needsDescriptionRepair($('fDescription').value, $('fTitle').value) || (articleSource && bookmarkletDescription)) && !!r.data.description;
  F.video=mergeVideoMetadata(F.video,r.data.video,url);
  const fetchedAccount=xAccountFromMetadata(r.data,url);
  if (fetchedAccount) F.xAccount=mergeXAccount(F.xAccount,fetchedAccount,url);
  if (filledTitle) { $('fTitle').value = r.data.title; F.autoTitle = r.data.title; }
  if (filledDescription) setDescriptionField(r.data.description, r.data.descriptionSource || r.data.source || r.data.provider || '');
  renderSaveTargetCard();
  const fetched = [filledTitle && 'タイトル', filledDescription && 'ページの説明'].filter(Boolean).join('と');
  setStatus('ok', `<span class="grow">${fetched ? fetched + 'を取得しました。' : 'ページ情報を確認しました。'}自分メモは別に残せます。</span>`);
  return r;
}
// A deliberate refresh updates the draft immediately. Only Save writes the
// record; individual checkboxes can still restore the pre-refresh values.
async function refetchInSheet() {
  const url = $('fUrl').value.trim();
  if (!/^https?:\/\//.test(url)) return;
  abortFetchController();
  F.controller = new AbortController();
  const seq = ++F.seq;
  const lock = {};
  F.refetching = lock;
  F.refetchDiff = null;
  F.got = null;
  updateSaveButton();
  $('fDiff').hidden = true;
  setStatus('busy', `<span class="spin" aria-hidden="true"></span><span class="grow">ページ情報を取り直しています…</span>`);
  try {
    const r = await fetchPageMetadata(url, { signal: F.controller.signal, force: true });
    if (seq !== F.seq || !$('linkSheet').open || $('fUrl').value.trim() !== url) return;
    if (!r.ok) {
      if (r.reason === 'login') { setStatus('warn', `<span class="grow">${fetchFailureText('login')}いまの内容はそのまま残します。</span>`); return; }
      if (F.id && r.reason !== 'rate') markFetchFailed(F.id);
      setStatus('bad', `<span class="grow">${fetchFailureText(r.reason)}</span><button class="btn" type="button" id="fRetry">もう一度</button>`);
      return;
    }
    const cur = { title: $('fTitle').value, autoTitle:F.autoTitle, description: $('fDescription').value,
      descriptionSource:F.descriptionSource, descriptionUpdatedAt:F.descriptionUpdatedAt, video:F.video,
      xAccount:normalizeXAccount(F.xAccount,url) || xAccountForItem({url,title:$('fTitle').value}) };
    const got = { ...r.data, title: r.data.title && !looksSuspicious({title:r.data.title}) ? r.data.title : '',
      description:normalizeFetchedDescription(url,r.data.description),
      video:r.data.video ? mergeVideoMetadata(cur.video,r.data.video,url) : null,
      xAccount:xAccountFromMetadata(r.data,url) ? mergeXAccount(cur.xAccount,xAccountFromMetadata(r.data,url),url) : null };
    F.refetchDiff = {url,cur,got,fetchedAt:new Date().toISOString()};
    F.got = got;
    for (const field of ['title','description','video','xAccount']) applyRefetchChoice(field,true);
    $('fStatus').hidden = true;
    showDiff({ heading: '取り直したページ情報', cur, got, titleDefault:true, autoApplied:true });
  } catch (error) {
    if (seq === F.seq && $('linkSheet').open && $('fUrl').value.trim() === url && !F.controller?.signal.aborted)
      setStatus('bad', `<span class="grow">${fetchFailureText('network')}</span><button class="btn" type="button" id="fRetry">もう一度</button>`);
  } finally {
    if (F.refetching === lock) { F.refetching = null; updateSaveButton(); }
  }
}
function applyRefetchChoice(field, checked) {
  const draft = F.refetchDiff;
  if (!draft || draft.url !== $('fUrl').value.trim()) return;
  const {cur,got,fetchedAt} = draft;
  // A failed or partial fetch must not clear existing fields.
  if (field === 'title' && got.title && got.title !== cur.title) {
    $('fTitle').value = checked ? got.title : cur.title;
    F.autoTitle = checked ? got.title : cur.autoTitle;
  } else if (field === 'description' && got.description && got.description !== cur.description) {
    if (checked) setDescriptionField(got.description,got.descriptionSource || got.source || got.provider || '',fetchedAt);
    else setDescriptionField(cur.description,cur.descriptionSource,cur.descriptionUpdatedAt);
  } else if (field === 'xAccount' && got.xAccount) {
    F.xAccount = checked ? got.xAccount : cur.xAccount;
  } else if (field === 'video' && got.video && JSON.stringify(got.video) !== JSON.stringify(cur.video||null)) {
    F.video = checked ? got.video : cur.video;
  }
  renderSaveTargetCard();
}
function showDiff({ heading, cur, got, titleDefault, autoApplied = false }) {
  const d = $('fDiff');
  d.hidden = false;
  d.innerHTML = diffHtml(cur, got, { heading, titleDefault, autoApplied });
}
function diffHtml(cur, got, { heading, titleDefault, autoApplied = false }) {
  const t = got.title && got.title !== cur.title;
  const d = got.description && got.description !== cur.description;
  const video = got.video && JSON.stringify(got.video)!==JSON.stringify(cur.video||null);
  const account=got.xAccount && !sameXAccount(got.xAccount,cur.xAccount);
  if (!t && !d && !video && !account) return `<h3>${escapeHtml(heading)}</h3><p class="diff-note">いまの内容と同じでした。</p>`;
  return `<h3>${escapeHtml(heading)}</h3>` +
    (autoApplied ? '<p class="diff-note">フォームに反映済みです。保存で確定します。チェックを外すとその項目を元に戻せます。</p>' : '') +
    (t ? `<div class="diff-item"><label><input type="checkbox" id="dTitle" ${titleDefault ? 'checked' : ''}><span><b>タイトル</b>を「${escapeHtml(got.title)}」にする</span></label><span class="was">${autoApplied ? '変更前' : 'いま'}：<s>${escapeHtml(cur.title || '(空)')}</s></span></div>` : '') +
    (d ? `<div class="diff-item"><label><input type="checkbox" id="dDescription" checked><span><b>ページの説明</b>を更新する</span></label><span class="was">取得：${escapeHtml(got.description)}</span>${cur.description ? `<span class="was">${autoApplied ? '変更前' : 'いま'}：<s>${escapeHtml(cur.description)}</s></span>` : ''}</div>` : '') +
    (account ? `<div class="diff-item"><label><input type="checkbox" id="dXAccount" checked><span><b>アカウント名</b>を「${escapeHtml(xAccountLabel(got.xAccount))}」にする</span></label><span class="was">${autoApplied ? '変更前' : 'いま'}：<s>${escapeHtml(xAccountLabel(cur.xAccount) || '(未取得)')}</s></span></div>` : '') +
    (video?`<div class="diff-item"><label><input type="checkbox" id="dVideo" checked><span><b>動画情報</b>を更新する</span></label></div>`:"")+
    (autoApplied ? '<p class="diff-note">自分メモは変更しません。</p>' : `<div class="m-row"><button class="btn primary" type="button" id="dApply">フォームに反映</button><span class="diff-note">自分メモは変更しません。保存するまで確定しません</span></div>`);
}
function applyDiff() {
  const g = F.got;
  if (!g) return;
  if ($('dTitle')?.checked) $('fTitle').value = g.title;
  if ($('dDescription')?.checked) setDescriptionField(g.description, g.descriptionSource || g.source || g.provider || '');
  if ($('dVideo')?.checked) F.video=mergeVideoMetadata(F.video,g.video,$('fUrl').value);
  if ($('dXAccount')?.checked) F.xAccount=mergeXAccount(F.xAccount,g.xAccount,$('fUrl').value);
  renderSaveTargetCard();
  $('fDiff').hidden = true;
  toast('フォームに反映しました。自分メモはそのままです');
}
function handleBookmarklet(bm) {
  const dup = state.items.find(i => !i.phrase && canonicalUrl(i.url) === canonicalUrl(bm.url));
  if (!dup) {
    $('fTitle').value = bm.title; F.autoTitle = bm.title;
    setDescriptionField(normalizeFetchedDescription(bm.url, bm.description), 'bookmarklet');
    setStatus('ok', '<span class="grow">表示中のページからタイトルと説明を受け取りました。自分メモは別に残せます。</span>');
    return;
  }
  F.mode = 'edit'; F.id = dup.id; $('fFav').checked = isFavorite(dup); setCat(dup.projectName);
  $('fTitle').value = dup.title; $('fNote').value = dup.note;
  F.video=normalizeVideo(dup.video,dup.url);
  F.xAccount=xAccountForItem(dup);
  setDescriptionField(dup.description, dup.descriptionSource, dup.descriptionUpdatedAt);
  setStatus('warn', `<span class="grow">保存済みのリンクです（${escapeHtml(dup.projectName || '未分類')}）。表示中のページ情報だけ更新できます。自分メモは変更しません。</span>`);
  F.got = { title: bm.title, description: normalizeFetchedDescription(bm.url, bm.description), source: 'bookmarklet' };
  showDiff({ heading: 'このページの内容で更新', cur: { title: dup.title, description: dup.description || '' }, got: F.got, titleDefault: looksPlaceholder(dup.title, dup.url) });
}
function openLinkSheet({ mode = 'add', id = null, url = '', bm = null, initialCat = null } = {}) {
  Object.assign(F, { mode, id, bm, seq: F.seq + 1, lastUrl: '', saving:null, refetching:null, refetchDiff:null, got:null, autoTitle:'', filing:false, sug:[], sugUrl:'', sugDone:'' });
  abortFetchController();
  const it = id ? find('link', id) : null;
  F.video=normalizeVideo(it?.video,it?.url);
  F.xAccount=it ? xAccountForItem(it) : null;
  $('linkSheetTitle').textContent = mode === 'edit' ? 'リンクを編集' : bm ? 'このページを保存' : 'リンクを保存';
  $('fUrl').value = it ? it.url : (bm ? bm.url : url);
  $('fTitle').value = it ? xAccountTitleFallback(it.title,it.url) : '';
  $('fNote').value = it ? it.note : '';
  setDescriptionField(it ? it.description : '', it ? it.descriptionSource : '', it ? it.descriptionUpdatedAt : null);
  $('fFav').checked = it ? isFavorite(it) : false;
  $('fRefetch').hidden = mode !== 'edit';
  $('fDiff').hidden = true; $('fDup').hidden = true; $('fStatus').hidden = true; $('fUrlError').hidden = true;
  $('fPaste').hidden = mode === 'edit';
  $('fPaste').textContent = hand() ? 'コピーしたURLを貼る' : '貼る';
  $('linkSheet').classList.toggle('is-add', mode === 'add');
  // URLが入っていれば、URL欄はたたんでページの札だけを見せる(同じURLを2回見せない)
  $('fUrlField').hidden = /^https?:\/\//.test($('fUrl').value.trim());
  setDetailsOpen(mode === 'edit');
  $('fCat').value = '';
  setCat(initialCat ?? (it ? it.projectName : (!['ALL', 'UNOPENED', 'FAV'].includes(U.drawer) ? U.drawer : '')));
  showSheet($('linkSheet'));
  renderSaveTargetCard();
  if (bm) {
    handleBookmarklet(bm);
    // Older shortcuts may send generic site metadata. Resolve known articles by ID.
    if (xPostIdentity(bm.url) || myEssaysArticleRoute(bm.url) || needsDescriptionRepair(bm.description, bm.title)) {
      if (F.mode === 'edit') refetchInSheet();
      else startFetch();
    }
  }
  else if (url) { checkDup(); startFetch(); }
  // スマホではキーボードを呼ばない(貼るボタンと引き出しを押すだけで済む。打つ欄は、押したときだけキーボードを出す)
  if (!hand()) $(mode === 'add' && !url && !bm ? 'fUrl' : 'fCat').focus();
}
async function enrichSavedLink(id, pending = null, autoTitle = '') {
  const item = find('link', id);
  if (!item || item.archived) return;
  if (!needsVideoRepair(item) && !looksPlaceholder(item.title, item.url) && !needsLinkDescriptionRepair(item) && (!myEssaysArticleRoute(item.url) || item.descriptionSource === 'article-catalog')) return;

  const requestUrl = item.url;
  let r;
  try {
    r = pending ? await pending : null;
    if (!r?.ok) r = await fetchPageMetadata(requestUrl);
  } catch { return; }
  if (!r?.ok) return;

  const latest = find('link', id);
  if (!latest || latest.archived || latest.url !== requestUrl) return;

  let changed = applyXAccountMetadata(latest,r.data);
  if ((looksPlaceholder(latest.title, latest.url) || (isVerifiedXPostDescription(r.data) && autoTitle && latest.title === autoTitle)) && r.data.title && latest.title !== r.data.title && !looksSuspicious(r.data)) {
    latest.title = r.data.title;
    changed = true;
  }
  if ((needsLinkDescriptionRepair(latest) || (r.data.source === 'article-catalog' && latest.descriptionSource !== 'article-catalog')) && r.data.description) {
    latest.description = r.data.description;
    latest.descriptionSource = String(r.data.descriptionSource || r.data.source || r.data.provider || '');
    latest.descriptionUpdatedAt = new Date().toISOString();
    changed = true;
  }
  changed=applyVideoMetadata(latest,r.data)||changed;
  if (!changed) return;

  latest.updatedAt = new Date().toISOString();
  save();
  keepPlace(render); // あとから届いたタイトル・説明で新しいカードが伸びても、見ていたカードを押し下げない
  if (isVerifiedXPostDescription(r.data)) toast('投稿のタイトルと本文を取得しました');
}

// 手元の一行にURLを貼ったときに並べる引き出し(最近・件数の多い順。未分類は別の札で出す)
function drawerShortlist() {
  const ok = name => !isUncategorizedCategory(name) && !isCategoryBlank(name);
  return [...new Set([...recentCats().filter(ok), ...moodCounts().map(([name]) => name).filter(ok), ...(state.projects || []).filter(ok)])].slice(0, 12);
}
async function saveLink(options = {}) {
  if (F.saving || F.refetching) return;
  const inputUrl = $('fUrl').value.trim();
  const url = /^https?:\/\//.test(inputUrl) ? normalizeQuickUrl(inputUrl) : inputUrl;
  if (!/^https?:\/\//.test(url)) { $('fUrlField').hidden = false; $('fUrlError').hidden = false; renderSaveTargetCard(); $('fUrl').focus(); return; }
  // 欄に打っただけで札を押していない名前も、そのまま使う(なければ新しく作る)
  if (linkPick.pending()) linkPick.pick(linkPick.pending());
  if (isCategoryBlank(F.cat)) { askForCat(); return; }
  if (F.mode === 'add' && findDuplicate(url)) { checkDup(); toast('保存済みのURLです。既存のリンクを編集してください'); return; }
  if (F.mode === 'add') globalThis.SaveGuard?.begin(url, F.cat);
  const addX = F.mode === 'add' && !!xPostIdentity(url);
  if (addX && F.descriptionUrl && F.descriptionUrl !== inputUrl) {
    if (F.autoTitle && $('fTitle').value === F.autoTitle) $('fTitle').value = '';
    F.autoTitle = ''; setDescriptionField('');
  }
  const ready = () => F.descriptionUrl === inputUrl && isVerifiedXPostDescription({
    url, description:$('fDescription').value, descriptionSource:F.descriptionSource
  });
  const oldItem = F.mode === 'edit' && xPostIdentity(url) ? find('link',F.id) : null;
  const repairX = oldItem && (xPostIdentity(oldItem.url)?.id !== xPostIdentity(url).id ||
    !oldItem.description || looksBlockedDescription(oldItem.description));
  if ((addX || repairX) && !ready() && options.urlOnly !== inputUrl) {
    const lock = {};
    F.saving = lock;
    updateSaveButton();
    try {
      // Join the preview request. Its providers already have bounded timeouts.
      // A failed preview must never count as a completed save.
      for (const force of [false,true]) {
        const pending = startFetch(force);
        const seq = F.seq;
        await pending;
        if (F.saving !== lock || F.seq !== seq || !$('linkSheet').open || $('fUrl').value.trim() !== inputUrl) return;
        if (ready()) break;
      }
    } finally {
      if (F.saving === lock) { F.saving = null; updateSaveButton(); }
    }
    if (!ready()) {
      setCat(F.cat);
      setStatus('warn', '<div style="display:flex;flex-wrap:wrap;gap:6px"><span style="width:100%">Xの本文を取得できず、まだ保存していません。</span>' +
        '<button class="btn" type="button" id="xRetrySave">再取得して保存</button>' +
        '<button class="btn" type="button" id="xSaveUrlOnly">本文なしで保存</button></div>');
      $('xSaveUrlOnly').dataset.url = inputUrl;
      $('fStatus').scrollIntoView({block:'nearest'});
      return;
    }
    if (addX && findDuplicate(url)) { checkDup(); return; }
  }
  if ((addX || repairX) && !ready()) setDescriptionField('');
  const born = isNewDrawer(F.cat);
  if (born) markBorn(F.cat);
  const proposedTitle = $('fTitle').value.trim();
  const title = xAccountTitleFallback((proposedTitle && !looksSuspicious({ title: proposedTitle })) ? proposedTitle : hostOf(url),url);
  const projectName = F.cat;
  let item;
  if (F.mode === 'edit') {
    item = find('link', F.id);
    Object.assign(item, { url, title, projectName, description: $('fDescription').value, descriptionSource: F.descriptionSource, descriptionUpdatedAt: F.descriptionUpdatedAt, video:normalizeVideo(F.video,url), xAccount:normalizeXAccount(F.xAccount,url), note: $('fNote').value, isFavorite: $('fFav').checked, favoriteType: $('fFav').checked ? 'normal' : 'none', updatedAt: new Date().toISOString() });
  } else {
    item = { id: uid('link'), title, url, projectName, description: $('fDescription').value, descriptionSource: F.descriptionSource, descriptionUpdatedAt: F.descriptionUpdatedAt, video:normalizeVideo(F.video,url), xAccount:normalizeXAccount(F.xAccount,url), note: $('fNote').value, isFavorite: $('fFav').checked, favoriteType: $('fFav').checked ? 'normal' : 'none', favoriteExpiry: null, addedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), lastClickedAt: null, clickCount: 0, clickHistory: [], archived: false };
    state.items.unshift(item);
  }
  state.projects = normalizeProjects(state.projects, state.items);
  const pending = addX && F.pendingFetch && F.pendingFetch.url === inputUrl ? F.pendingFetch.promise : null;
  const autoTitle = F.autoTitle;
  if (pending) { F.controller = null; F.pendingFetch = null; } // keep the request alive after the sheet closes
  abortFetchController();
  closeSheet($('linkSheet'));
  U.query = ''; $('searchInput').value = '';
  // スマホでは見ている画面を動かさない(引き出しの切り替えも、一覧へのスクロールもしない)
  if (!hand()) {
    U.view = 'links';
    if (F.mode !== 'edit') { U.drawer = 'ALL'; U.kind = 'all'; }
    listPage.reveal = item.id;
  }
  save(); keepPlace(render);
  if (F.mode !== 'edit' && (needsVideoRepair(item) || looksPlaceholder(item.title, item.url) || needsLinkDescriptionRepair(item))) {
    void enrichSavedLink(item.id, pending, autoTitle);
  }
  const el = $('item-' + item.id);
  if (el) { if (!hand()) el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); }
  if (F.mode === 'edit') toast('保存しました');
  else if (addX && needsLinkDescriptionRepair(item)) toast('リンクを保存しました。投稿本文を取得しています', { action: {label:'取り直す',fn:()=>detailAction('refetch','link',item.id)}, ms:6000 });
  else toast(born ? `新しい引き出し「${projectName}」に入れました` : `「${projectName}」に入れました`, { action: { label: '変える', fn: () => openRefile(item.id) }, ms: 5000 });
}

/* ============ プロンプトの保存シート ============ */
const P = { mode: 'add', id: null, cat: '' };
function recentPromptCats(limit = 6) {
  const seen = [];
  state.promptMemos.slice().sort((a, b) => timeValue(b.updatedAt) - timeValue(a.updatedAt)).forEach(p => { const n = p.categoryName || '未分類'; if (!seen.includes(n)) seen.push(n); });
  return seen.slice(0, limit);
}
const promptPick = makeTagPick({ input: $('pCat'), list: $('pTags'), all: $('pCatAll'), kind: 'prompts', words: () => ({ title: '新しいカテゴリ', make: 'を作る', use: 'を選ぶ' }), onPick: name => { P.cat = name; } });
function openPromptSheet({ mode = 'add', id = null } = {}) {
  Object.assign(P, { mode, id });
  const p = id ? find('prompt', id) : null;
  $('promptSheetTitle').textContent = mode === 'edit' ? 'プロンプトを編集' : 'プロンプトを保存';
  $('pCat').value = '';
  P.cat = p ? p.categoryName : '';
  promptPick.build(P.cat);
  $('pTitle').value = p ? p.title : '';
  $('pBody').value = p ? p.body : '';
  $('pDelete').hidden = mode !== 'edit';
  showSheet($('promptSheet'));
  if (mode === 'add' || !hand()) $('pTitle').focus();
}
function savePrompt() {
  const title = $('pTitle').value.trim() || '無題のプロンプト';
  // 欄に打っただけの名前もそのまま使う。選ばなければ未分類
  const categoryName = promptPick.pending() || P.cat || '未分類';
  const body = $('pBody').value;
  if (P.mode === 'edit') {
    const p = find('prompt', P.id);
    Object.assign(p, { title, categoryName, body, updatedAt: new Date().toISOString() });
  } else {
    state.promptMemos.unshift({ id: uid('prompt'), title, categoryName, body, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), copyCount: 0, lastCopiedAt: null });
  }
  state.promptCategories = normalizePromptCategories(state.promptCategories, state.promptMemos);
  closeSheet($('promptSheet'));
  save(); render();
  toast('保存しました');
}
function deletePromptNow(id) {
  const p = find('prompt', id);
  if (!p || !confirm(`プロンプト「${p.title || '無題'}」を削除しますか？`)) return;
  window.QuickLinksSync?.recordDeletion('prompts',id);
  state.promptMemos = state.promptMemos.filter(m => m.id !== id);
  state.promptCategories = normalizePromptCategories(state.promptCategories, state.promptMemos);
  closeSheet($('promptSheet'));
  closeSheet($('detailSheet'));
  save(); render();
  toast('削除しました');
}
// コピーの次へ:4秒以内にもう一度Enterで、よく使うAIツールを開く(スマホでは案内しない)
const NEXT = { id: null, until: 0 };
async function copyPrompt(id, btn) {
  const p = find('prompt', id);
  if (!p) return;
  const ok = await writeClip(p.body);
  if (!ok) { toast('コピーできませんでした。本文を選んでコピーしてください'); return; }
  p.copyCount = Number(p.copyCount || 0) + 1;
  p.lastCopiedAt = new Date().toISOString();
  save(); render();
  flashCopied(btn);
  const ai = !hand() ? bestAiLink() : null;
  if (ai) {
    NEXT.id = ai.id; NEXT.until = Date.now() + 4000;
    const aiTitle = view(ai).title.slice(0, 20);
    toast(`コピーしました：${p.title}`, { hint: `もう一度 Enter で ${aiTitle} を開きます`, action: { label: `${aiTitle}を開く`, fn: () => openLink(ai.id) }, ms: 4000 });
  } else {
    toast(`コピーしました：${p.title}`);
  }
}

/* ============ 札の掛け替え(計画書4.3) ============ */
// 札を押すと、編集の画面を開かずに引き出しを選び直せる。選んだらすぐ掛け替えて閉じ、元に戻すを出す
const R = { id: null };
const refilePick = makeTagPick({ input: $('rCat'), list: $('rTags'), all: $('rCatAll'), kind: 'links', words: () => ({ title: '新しい引き出し', make: 'を作って掛け替える', use: 'へ掛け替える' }), onPick: (name, { created }) => refile(R.id, name, { created }) });
$('rSug').addEventListener('click', e => { const el = e.target.closest('[data-sug]'); if (el) refilePick.pick(el.dataset.sug); });
function openRefile(id) {
  const item = find('link', id);
  if (!item) return;
  R.id = id;
  $('refileWhat').textContent = view(item).title;
  $('rCat').value = '';
  refilePick.build(item.projectName || '未分類');
  const sug = suggestDrawers({ url: item.url, title: item.title, description: item.description, excludeId: id, exclude: item.projectName || '未分類' }).slice(0, 3);
  $('rSug').hidden = !sug.length;
  $('rSug').innerHTML = sug.length ? sugHtml(sug) : '';
  closeSheet($('detailSheet'));
  showSheet($('refileSheet'));
}
function refile(id, name, { created = false } = {}) {
  closeSheet($('refileSheet'));
  const item = find('link', id);
  const from = item?.projectName || '未分類';
  if (!item || from === name) return;
  const born = created || isNewDrawer(name);
  if (born) markBorn(name);
  item.projectName = name;
  item.updatedAt = new Date().toISOString();
  state.projects = normalizeProjects(state.projects, state.items);
  save(); keepPlace(render);
  $$(`[data-refile="${CSS.escape(id)}"]`).forEach(b => b.classList.add('is-refiled'));
  toast(born ? `新しい引き出し「${name}」へ掛け替えました` : `「${name}」へ掛け替えました`, { action: { label: '元に戻す', fn: () => {
    const it = find('link', id);
    if (!it) return;
    it.projectName = from;
    it.updatedAt = new Date().toISOString();
    state.projects = normalizeProjects(state.projects, state.items);
    if (born) deleteEmptyCategory('links', name); // このとき作った引き出しが空になれば、一緒に片づける
    save(); render(); toast('元に戻しました');
  } }, ms: 5000 });
}

/* ============ 引き出しの整理(画面) ============ */
const openMergeDialog = (kind, fromName, preferred) => openTidyMerge([fromName], { kind, preferred });
// 一括編集の入力値はダイアログ内だけで保持し、確定時に一度だけ保存する。
const aliasHints = new Map([
  ['調査','リサーチ research 調べもの'],['リサーチ','調査 research'],['仕事','業務 work ビジネス'],
  ['資料作成','スライド パワポ PPT プレゼン'],['資料','ドキュメント document'],
  ['浦和レッズ','レッズ 浦和 URAWA'],['サッカー','フットボール football soccer'],
  ['広東語','香港 Cantonese'],['語学','英語 広東語 外国語'],['英語','English 英会話'],
  ['旅行','旅 観光 travel'],['読書','本 書籍 book'],['料理','レシピ グルメ 自炊'],
  ['動画','映像 video YouTube'],['画像','写真 image'],['写真','フォト photo'],
  ['生成AI','AI 人工知能 LLM'],['AI','人工知能 生成AI'],['筋トレ','筋力トレーニング fitness'],
  ['ゴルフ','golf'],['スポーツ','sports 競技'],['分析','解析 analysis'],['戦略','strategy'],
  ['学習','勉強 study'],['勉強','学習 study'],['音楽','music'],['将棋','棋譜 shogi'],
  ['広報','PR publicity'],['マーケティング','マーケ marketing'],['広告','宣伝 ads'],
  ['企画','アイデア planning'],['開発','プログラミング coding'],['デザイン','design UI UX'],
  ['仕事術','効率化 生産性'],['プロンプト','指示文 prompt'],['メモ','備忘録 note'],
  ['議事録','会議 meeting'],['ニュース','news 報道'],['経済','economy'],['趣味','hobby']
]);
function bindAliasHints(hints,other,getName){
    function suggest(){
      const n=normalizeSpaces(getName()), used=new Set([n,...splitAliases(other.value)].map(tagKey));
      const choices=new Set();
      for(const [word,values] of aliasHints) if(tagKey(n).includes(tagKey(word)))
        for(const v of values.split(' ')) if(!used.has(tagKey(v))) choices.add(v);
      hints.hidden=!choices.size;
      hints.innerHTML=choices.size ? '候補 '+[...choices].map(v=>`<button type="button" data-hint="${escapeHtml(v)}">＋ ${escapeHtml(v)}</button>`).join('') : '';
    }
    hints.onclick=e=>{
      const btn=e.target.closest('[data-hint]');
      if(!btn)return;
      other.value=[...splitAliases(other.value),btn.dataset.hint].join('、');
      other.dispatchEvent(new Event('input',{bubbles:true}));
    };
    other.addEventListener('input',suggest);
    suggest();
    return suggest;
}
function openCategoryEditor(kind) {
  refreshLocalLibrary();
  const config=organizerConfig[kind], dialog=$('categoryEditor'), list=$('ceList');
  const h=escapeHtml, message=$('ceError'), order=$('ceOrder'), query=$('ceQuery');
  const namesKey=kind==='links'?'projects':'promptCategories';
  const itemsKey=kind==='links'?'items':'promptMemos';
  const field=kind==='links'?'projectName':'categoryName';
  const initialNames=config.names(), initialInfo={...state.readings};
  const rows=initialNames.map(name=>{
    const el=document.createElement('section'), count=config.count(name);
    const manual=initialInfo[readingId(kind,name)]?.value||'';
    const aliases=categoryAliases(kind,name);
    el.className='ce-row';
    el.innerHTML=`<label><span>名称 <small>${count}件</small></span><input class="inp" data-ce="name" value="${h(name)}" maxlength="40"></label>
      <label><span>読み仮名 <small data-mode></small></span><input class="inp" data-ce="reading" maxlength="120" value="${h(manual||guessReading(name))}"></label>
      <label><span>別名</span><textarea class="inp" data-ce="aliases" rows="1" placeholder="「、」で複数登録"></textarea></label>
      <div class="ce-hints"></div>`;
    const [title,reading,other]=el.querySelectorAll('input,textarea'), hints=el.querySelector('.ce-hints');
    other.value=aliases;
    const row={el,name,count,title,reading,other,manual,aliases};
    const resize=()=>{other.style.height='auto';other.style.height=Math.max(40,other.scrollHeight+2)+'px';};
    row.resize=resize;
    const suggest=bindAliasHints(hints,other,()=>title.value);
    function updateMode(){
      el.querySelector('[data-mode]').textContent=row.manual?'手動':'自動';
      reading.placeholder=guessReading(title.value)||'自動';
    }
    title.oninput=()=>{
      if(!row.manual)reading.value=guessReading(title.value);
      updateMode();suggest();
    };
    reading.oninput=()=>{row.manual=hira(normalizeSpaces(reading.value));updateMode();};
    other.oninput=resize;
    updateMode();
    return row;
  });
  function values(r){
    return {name:normalizeSpaces(r.title.value),manual:r.manual,aliases:splitAliases(r.other.value).join('、')};
  }
  function changed(r){
    const v=values(r);
    return v.name!==r.name || v.manual!==(initialInfo[readingId(kind,r.name)]?.value||'') || v.aliases!==r.aliases;
  }
  function status(){
    message.hidden=true;
    const n=rows.filter(changed).length;
    $('ceSave').disabled=!n;
    $('ceSave').textContent=n ? n+'件を保存' : 'まとめて保存';
  }
  const tiles=$('ceTiles'), expand=$('ceExpand');
  let selected=null;
  function display(){
    const key=tagKey(query.value);
    const missing=r=>Number(!r.manual)+Number(!splitAliases(r.other.value).length);
    const alpha=(a,b)=>(a.reading.value||a.reading.placeholder).localeCompare(b.reading.value||b.reading.placeholder,'ja');
    const shown=rows.filter(r=>!key || [r.title.value,r.reading.value,r.other.value].some(v=>tagKey(v).includes(key)) || tagKey(romanKana(r.reading.value)).startsWith(key) || (!changed(r)&&tagRank(kind,r.name,key)<4));
    shown.sort((a,b)=>(order.value==='count'?b.count-a.count:order.value==='missing'?missing(b)-missing(a):0)||alpha(a,b));
    const active=shown.includes(selected)?selected:shown.length===1?shown[0]:null;
    const scroll=tiles.scrollTop;
    tiles.innerHTML=shown.map((r,i)=>categoryTile(r.title.value||r.name,r.count,r.other.value,`data-jump="${i}" aria-pressed="${active===r}"`)).join('');
    tiles.scrollTop=scroll;
    [...tiles.children].forEach((tile,i)=>tile.boundRow=shown[i]);
    tiles.onclick=e=>{
      const tile=e.target.closest('[data-jump]');
      if(!tile)return;
      selected=shown[Number(tile.dataset.jump)];
      display();
      list.scrollTop=0;
    };
    expand.hidden=!selected;
    list.replaceChildren(...(active?[active]:shown).map(r=>r.el));
    if(!shown.length)list.textContent='該当する分類がありません';
    for(const r of active?[active]:shown)r.resize();
    list.scrollTop=0;
  }
  function warn(text,row){
    if(row){query.value='';selected=row;display();row.title.focus();row.el.scrollIntoView({block:'center'});}
    message.textContent=text;message.hidden=false;
  }
  function commit(){
    const edits=rows.filter(changed);
    if(!edits.length)return;
    const seen=new Map(), renames=new Map();
    for(const r of rows){
      const n=values(r).name,k=tagKey(n);
      if(n!==r.name){
        if(!k || n.length>40 || ['ALL','UNOPENED','FAV','__proto__','constructor','prototype'].includes(n))return warn('別の名称を入力してください（1〜40文字）。',r);
        renames.set(r.name,n);
      }
      if(seen.has(k) && (n!==r.name || seen.get(k).name!==values(seen.get(k)).name))return warn('「'+n+'」と同じ名称があります。統合は「まとめて整理」から行えます。',r);
      seen.set(k,r);
    }
    refreshLocalLibrary();
    if(!equalLocal(config.names(),initialNames) || rows.some(r=>[readingId,aliasId].some(fn=>!equalLocal(initialInfo[fn(kind,r.name)],state.readings[fn(kind,r.name)]))))
      return warn('ほかの画面で分類が更新されました。いったん閉じて開き直してください。');
    const before={...state}, rename=n=>renames.get(n)||n;
    try {
      moveCategoryInfo(kind,renames);
      for(const r of edits){
        const v=values(r);
        for(const [id,value] of [[readingId(kind,v.name),v.manual],[aliasId(kind,v.name),v.aliases]]){
          const prev=state.readings[id];
          if((prev?.value||'')!==value)state.readings[id]={value,time:Math.max(Date.now(),(prev?.time||0)+1)};
        }
      }
      if(renames.size){
        state[namesKey]=state[namesKey].map(rename);
        state[itemsKey]=state[itemsKey].map(item=>renames.has(item[field]||'未分類')?{...item,[field]:rename(item[field]||'未分類')}:item);
        if(kind==='links'){
          state.currentProject=rename(state.currentProject);
          state.projectColors=Object.fromEntries(Object.entries(state.projectColors).map(([n,color])=>[rename(n),color]));
        } else state.currentPromptCategory=rename(state.currentPromptCategory);
      }
      save();
    } catch(err){
      Object.assign(state,before);
      return warn('保存できませんでした。入力内容を残しています。再度保存してください。');
    }
    if(kind==='links'){U.drawer=rename(U.drawer);U.born=rename(U.born);}
    notifyContentChanged('category-batch');
    closeSheet(dialog);
    refreshOrganizer(kind);
    toast(edits.length+'件の分類を保存しました');
  }
  $('ceHeading').textContent=config.label+'を一括編集';
  query.value='';order.value='count';
  expand.onclick=()=>{selected=null;display();};
  query.oninput=order.onchange=()=>{selected=null;display();tiles.scrollTop=0;};
  list.oninput=e=>{
    status();
    const tile=[...tiles.children].find(t=>t.boundRow.el.contains(e.target));
    if(!tile)return;
    const r=tile.boundRow, n=r.title.value||r.name;
    tile.querySelector('.nm').innerHTML=capHtml(n);
    const color=getProjectColor(n);
    tile.style.cssText=`--c:${color.border};--bg:${color.bg};--tx:${color.text}`;
    tile.querySelector('.alias-line')?.remove();
    if(r.other.value)tile.insertAdjacentHTML('beforeend',`<small class="alias-line">${h(r.other.value)}</small>`);
    tile.setAttribute('aria-label',[n,r.count+'件',r.other.value].join(' '));
  };
  $('ceSave').onclick=commit;
  $('ceCancel').onclick=()=>closeSheet(dialog);
  dialog.onclose=()=>{
    tiles.replaceChildren();list.replaceChildren();
    tiles.onclick=expand.onclick=query.oninput=order.onchange=list.oninput=$('ceSave').onclick=$('ceCancel').onclick=dialog.onclose=null;
  };
  status();showSheet(dialog);display();
}

function openOrganizerActions(kind, name) {
  const label = kind === 'links' ? '引き出し' : 'カテゴリ';
  const count = organizerConfig[kind].count(name);
  const canMerge = organizerConfig[kind].names().some(n => n !== name);
  $('actionTitle').textContent = name;
  $('actionMenu').innerHTML = `
    <form id="kanaEdit" novalidate>
      <label for="orgName">名前</label>
      <input id="orgName" class="inp" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" value="${escapeHtml(name)}" aria-describedby="orgNameError">
      <div class="org-name-error" id="orgNameError" role="alert" hidden></div>
      <label for="kanaInput">読み仮名 <small id="kanaMode">${state.readings?.[readingId(kind,name)]?.value ? '手動' : '自動推定'}</small></label>
      <input id="kanaInput" class="inp" maxlength="120" autocomplete="off" value="${escapeHtml(categoryReading(kind,name))}">
      <small>カタカナでも検索できます。空欄で保存すると自動に戻ります。</small>
      <label for="orgAlias">別名</label>
      <textarea class="inp" id="orgAlias" rows="2" placeholder="「、」で複数登録">${escapeHtml(categoryAliases(kind,name))}</textarea>
      <div class="ce-hints" id="orgHints"></div>
      <button type="submit" class="btn primary">保存</button>
    </form>
    <button type="button" data-org-action="merge" ${canMerge ? '' : 'disabled'}>別の${label}に統合</button>
    ${count === 0 ? `<button type="button" class="danger" data-org-action="delete">この${label}を削除</button>` : ''}
    <button type="button" data-org-action="cancel">閉じる</button>`;
  showSheet($('actionSheet'));
  const title=$('orgName'), alias=$('orgAlias'), reading=$('kanaInput'), error=$('orgNameError');
  const auto=!state.readings?.[readingId(kind,name)]?.value;
  let shown=reading.value, touched=false; // shown:自分で直していない読み。このままなら手動の読みとして残さない
  const suggest=bindAliasHints($('orgHints'),alias,()=>title.value);
  title.oninput=()=>{
    error.hidden=true;
    if(auto&&!touched){shown=reading.value=guessReading(normalizeSpaces(title.value));}
    suggest();
  };
  reading.oninput=()=>{touched=true;$('kanaMode').textContent=normalizeSpaces(reading.value)?'手動':'自動推定';};
  const refuse=(text,to='')=>{
    error.innerHTML=`<span>${escapeHtml(text)}</span>${to?'<button type="button" class="btn">統合へ進む</button>':''}`;
    error.hidden=false;
    if(to)error.querySelector('button').onclick=()=>{closeSheet($('actionSheet'));openMergeDialog(kind,name,to);};
    title.focus();
  };
  $('kanaEdit').onsubmit = e => {
    e.preventDefault();
    const typed=normalizeSpaces(title.value), renamed=typed!==name;
    if(renamed){
      if(!tagKey(typed)||['ALL','UNOPENED','FAV','__proto__','constructor','prototype'].includes(typed))return refuse('別の名前を入力してください。');
      const same=organizerConfig[kind].names().find(n=>n!==name&&tagKey(n)===tagKey(typed));
      if(same)return refuse(`「${same}」はもうあります。`,same);
    }
    const before=state.readings;
    const next={...before};
    function update(id,value){
      if(value!==(before[id]?.value||''))next[id]={value,time:Math.max(Date.now(),(before[id]?.time||0)+1)};
    }
    if(touched&&reading.value!==shown)update(readingId(kind,name),hira(normalizeSpaces(reading.value)));
    update(aliasId(kind,name),splitAliases(alias.value).join('、'));
    state.readings=next;
    // 名前の変更は、いま入れた読みと別名も新しい名前へ移し、まとめて1回で保存する
    try { if(renamed)performRename(kind,name,typed); else save(); } catch {state.readings=before;return;}
    if(renamed)followDrawer(kind,name,typed);
    else notifyContentChanged('category-reading');
    closeSheet($('actionSheet'));
    refreshOrganizer(kind);
    toast(renamed?`「${name}」を「${typed}」へ変更しました`:'読み仮名と別名を保存しました');
  };
  $('actionMenu').querySelector('[data-org-action="merge"]').onclick = () => { closeSheet($('actionSheet')); openMergeDialog(kind, name, ''); };
  $('actionMenu').querySelector('[data-org-action="delete"]')?.addEventListener('click', () => { deleteEmptyCategory(kind, name); followDrawer(kind, name, ''); closeSheet($('actionSheet')); refreshOrganizer(kind); toast(`「${name}」を削除しました`); });
  $('actionMenu').querySelector('[data-org-action="cancel"]').onclick = () => closeSheet($('actionSheet'));
}
function bindOrganizerDrag(root, kind) {
  let dragging = null;
  const input=root.querySelector('.org-find');
  input.oninput=()=>filterOrganizer(root,kind);
  input.onkeydown=e=>{
    if(e.key!=='Enter'||e.isComposing||e.keyCode===229)return;
    const hits=root.querySelectorAll('[data-org]:not([hidden]) [data-org-more]');
    if(hits.length===1)hits[0].click();
  };
  root.querySelectorAll('[data-org-more][draggable]').forEach(handle => {
    handle.addEventListener('dragstart', e => {
      const row = handle.closest('[data-org]');
      dragging = row?.dataset.org || null;
      row?.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragging || '');
    });
    handle.addEventListener('dragend', () => { root.querySelectorAll('.is-dragging,.is-drop-target').forEach(n => n.classList.remove('is-dragging', 'is-drop-target')); dragging = null; });
  });
  root.querySelectorAll('[data-org]').forEach(row => {
    row.addEventListener('dragover', e => {
      if (!dragging || dragging === row.dataset.org) return;
      e.preventDefault();
      root.querySelectorAll('.is-drop-target').forEach(n => n.classList.remove('is-drop-target'));
      row.classList.add('is-drop-target');
    });
    row.addEventListener('drop', e => {
      if (!dragging) return;
      e.preventDefault();
      const toName = row.dataset.org;
      const fromName = dragging;
      row.classList.remove('is-drop-target');
      dragging = null;
      if (toName && fromName && toName !== fromName) openMergeDialog(kind, fromName, toName);
    });
  });
}

/* ============ 検索(スマホの探すシート) ============ */
function renderMobileResults() {
  const q = $('mSearchInput').value.trim();
  if (!q) {
    const mk = deck(U.drawer, U.kind);
    const ids = mk.order.slice(mk.pos, mk.pos + 5);
    $('mResults').innerHTML = ids.length ? `<div class="group-head">めくる束のつづき</div><div class="grid">${ids.map(id => itemHtml(find('link', id))).join('')}</div>` : '';
    return;
  }
  const withDrawer = urlWithDrawer(q);
  if (withDrawer) {
    $('mResults').innerHTML = findDuplicate(withDrawer.url) ? urlIntentHtml(withDrawer.url, { compact: true }) : handIntentHtml(withDrawer.url, withDrawer.name);
    return;
  }
  const intentUrl = exactInputUrl(q);
  if (intentUrl) {
    $('mResults').innerHTML = findDuplicate(intentUrl) ? urlIntentHtml(intentUrl, { compact: true }) : handIntentHtml(intentUrl);
    return;
  }
  const links = searchLinks(q), prompts = searchPrompts(q);
  $('mResults').innerHTML = bulkSearchButton(links, true) + ((links.length ? `<div class="group-head">リンク <span class="n">${links.length}件</span></div><div class="grid">${links.slice(0, 20).map(l => itemHtml(l, q)).join('')}</div>` : '') +
    (prompts.length ? `<div class="group-head">プロンプト <span class="n">${prompts.length}件</span></div>${prompts.slice(0, 20).map(p => rowHtml(p, q)).join('')}` : '') ||
    `<div class="empty"><b>見つかりませんでした</b>ひらがなでも探せます。</div>`);
  window.QLThoughts?.renderMobileSearch?.(q);
}

/* ============ 画面の切り替え(スクロール位置を保つ) ============ */
function switchView(next) {
  U.scroll[U.view] = $('center').scrollTop;
  U.view = next;
  render();
  $('center').scrollTop = U.scroll[next] || 0;
}

/* ============ 描画のとりまとめ ============ */
render = function () {
  if(!['ALL','UNOPENED','FAV'].includes(U.drawer) && !state.projects.includes(U.drawer)) U.drawer='ALL';
  const focused = focusLocator(document.activeElement);
  $('desk').dataset.view = U.view;
  renderRail();
  renderTop();
  if (U.born) $$(`#rail [data-rail="cat:${CSS.escape(U.born)}"]`).forEach(el => el.classList.add('is-born'));
  renderDeck();
  window.QLThoughts?.syncVisibility?.();
  renderLib();
  window.QLThoughts?.renderLibrary?.({ U, state, itemHtml, highlight });
  listPage.reveal = '';
  renderPrompts();
  $('manage').hidden = U.view !== 'manage' || !!U.query.trim();
  if (!$('manage').hidden) renderManage();
  $('searchClear').hidden = !U.query;
  $('searchKeys').hidden = !!U.query;
  if ($('searchInput').value !== U.query) $('searchInput').value = U.query;
  restoreFocus(focused);
};

/* ============ イベント ============ */
document.addEventListener('click', e => {
  const t = e.target;
  const more = t.closest('[data-list-more]');
  if (more) { const slot = more.dataset.listMore; listPage.shown[slot] = listPage.next[slot]; render(); return; }
  const bulk = t.closest('[data-bulk-search]');
  if (bulk) { openBulkSearch(bulk.dataset.bulkSearch === 'mobile'); return; }
  const closeBtn = t.closest('[data-close]');
  if (closeBtn) { closeSheet(closeBtn.closest('dialog')); return; }

  const saveDrawer = t.closest('[data-url-save-drawer]');
  if (saveDrawer) { openUniversalUrl(saveDrawer.dataset.url, { name: saveDrawer.dataset.urlSaveDrawer, mobile: !!saveDrawer.closest('#mResults') }); return; }
  const saveTo = t.closest('[data-url-save-to]');
  if (saveTo) { dropIntoDrawer(saveTo); return; }
  const detailUrl = t.closest('[data-url-detail-save]');
  if (detailUrl) {
    openUniversalUrl(detailUrl.dataset.urlDetailSave, { mobile: !!detailUrl.closest('#mResults') });
    return;
  }
  const existingUrl = t.closest('[data-url-existing-open]');
  if (existingUrl) {
    const id = existingUrl.dataset.urlExistingOpen;
    const item = find('link', id);
    if (item) window.open(item.url, '_blank', 'noopener');
    if (existingUrl.closest('#mResults')) closeSheet($('searchSheet'));
    clearUniversalInput();
    focusSavedItem(id);
    openLink(id);
    return;
  }
  const editExistingUrl = t.closest('[data-url-existing-edit]');
  if (editExistingUrl) {
    if (editExistingUrl.closest('#mResults')) closeSheet($('searchSheet'));
    clearUniversalInput();
    render();
    openLinkSheet({ mode: 'edit', id: editExistingUrl.dataset.urlExistingEdit });
    return;
  }

  const editAll=t.closest('[data-ce-open]');
  if(editAll){openCategoryEditor(editAll.dataset.ceOpen);return;}
  if (t.closest('[data-org-done]')) { U.organize = false; closeSheet($('catSheet')); render(); return; }
  const orgMore = t.closest('[data-org-more]');
  if (orgMore) { openOrganizerActions(orgMore.dataset.orgKind || 'links', orgMore.dataset.orgMore); return; }
  if (t.closest('[data-org-open]')) { closeSheet($('drawerSheet')); $('catSheetTitle').textContent = '引き出しを整理'; $('catMenu').innerHTML = orgHtml('links'); bindOrganizerDrag($('catMenu'), 'links'); showSheet($('catSheet')); return; }
  if (t.closest('#promptOrganizeButton')) { $('catSheetTitle').textContent = 'カテゴリを整理'; $('catMenu').innerHTML = orgHtml('prompts'); bindOrganizerDrag($('catMenu'), 'prompts'); showSheet($('catSheet')); return; }

  const rail = t.closest('[data-rail]');
  if (rail) {
    const k = rail.dataset.rail;
    if (k === 'organize') { U.organize = true; render(); return; }
    U.query = ''; U.active = -1;
    if (k === 'all') Object.assign(U, { view: 'links', drawer: 'ALL' });
    else if (k === 'unopened') Object.assign(U, { view: 'links', drawer: 'UNOPENED' });
    else if (k === 'fav') Object.assign(U, { view: 'links', drawer: 'FAV' });
    else if (k === 'prompts') U.view = 'prompts';
    else if (k === 'manage') U.view = 'manage';
    else Object.assign(U, { view: 'links', drawer: k.slice(4) });
    render();
    $('center').scrollTop = 0;
    if (U.view === 'links') slideOut();
    return;
  }

  const seg = t.closest('[data-seg]');
  if (seg) { switchView(seg.dataset.seg === 'prompts' ? 'prompts' : 'links'); return; }

  const chip = t.closest('[data-strip]');
  if (chip) { if (chip.dataset.strip !== U.drawer) showDrawer(chip.dataset.strip); return; }
  if (t.closest('#drawerOpen, [data-strip-all]')) { openDrawerSheet(); return; }
  if (t.closest('#drawerClear')) { showDrawer('ALL'); $('drawerOpen').focus({ preventScroll: true }); return; }
  const tile = t.closest('#drawerSheet [data-drawer]');
  if (tile) { showDrawer(tile.dataset.drawer); return; }
  const kindBtn = t.closest('.kinds [data-kind]');
  if (kindBtn) { U.kind = kindBtn.dataset.kind; render(); return; }

  const rf = t.closest('[data-refile]');
  if (rf) { openRefile(rf.dataset.refile); return; }

  const card = t.closest('#deckTrack .card');
  if (card) {
    if (window.QLThoughts?.handleDeckCard?.(e, card, setPos)) return;
    const id = card.dataset.id, idx = Number(card.dataset.index);
    if (t.closest('[data-open]')) { setPos(idx); return; }
    if (card.classList.contains('phrase-card') && QLPhrases.act(card,t)) return;
    if (t.closest('[data-letgo]')) { letGo(id); return; }
    if (t.closest('[data-refetch]')) { detailAction('refetch','link',id); return; }
    if (t.closest('[data-more]')) { openDetail('link', id); return; }
    const mk = deck(U.drawer, U.kind);
    if ((window.QLThoughts?.isMixed?.(U) ? window.QLThoughts.currentPos() : mk.pos) !== idx) setPos(idx);
    return;
  }

  const item = t.closest('.item');
  if (item) {
    const id = item.dataset.id;
    if (t.closest('[data-fav]')) { toggleFav(id); return; }
    if (t.closest('.item-more, [data-x-read]')) { openDetail('link', id); return; }
    if (t.closest('.item-main')) { if (item.closest('#mResults')) closeSheet($('searchSheet')); openLink(id); return; }
  }

  const row = t.closest('.row[data-kind="prompt"]');
  if (row) {
    const id = row.dataset.id;
    if (t.closest('.row-copy')) { copyPrompt(id, t.closest('.row-copy')); return; }
    if (t.closest('.row-main')) {
      if (row.closest('#mResults')) closeSheet($('searchSheet'));
      U.sel = { kind: 'prompt', id };
      if (hand() || U.query.trim()) openDetail('prompt', id); else renderPrompts();
      return;
    }
  }
  const cp = t.closest('[data-copy]'); if (cp) { copyPrompt(cp.dataset.copy, cp); return; }
  const pc = t.closest('[data-pcopy]'); if (pc) { copyPrompt(pc.dataset.pcopy, pc); return; }
  const pe = t.closest('[data-pedit]'); if (pe) { closeSheet($('detailSheet')); openPromptSheet({ mode: 'edit', id: pe.dataset.pedit }); return; }

  const openA = t.closest('#detailSheet [data-open]');
  if (openA && U.sel) { closeSheet($('detailSheet')); openLink(U.sel.id); return; }
  const actBtn = t.closest('[data-act]');
  if (actBtn && U.sel) { closeSheet(actBtn.closest('dialog')); detailAction(actBtn.dataset.act, U.sel.kind, U.sel.id); return; }

  if (t.closest('#xRetrySave')) { saveLink(); return; }
  if (t.closest('#xSaveUrlOnly')) { saveLink({urlOnly:t.closest('#xSaveUrlOnly').dataset.url}); return; }
  if (t.closest('#fRetry')) { F.lastUrl = ''; F.mode === 'edit' ? refetchInSheet() : startFetch(); return; }
  if (t.closest('#fRefetch')) { refetchInSheet(); return; }
  if (t.closest('#dApply')) { applyDiff(); return; }
  const dupOpen = t.closest('[data-dup-open]'); if (dupOpen) { closeSheet($('linkSheet')); openLink(dupOpen.dataset.dupOpen); return; }
  const dupEdit = t.closest('[data-dup-edit]'); if (dupEdit) { closeSheet($('linkSheet')); openLinkSheet({ mode: 'edit', id: dupEdit.dataset.dupEdit }); return; }
  if (t.closest('#carePause')) { CARE.pauseRequested = true; renderCare(); return; }
  if (t.closest('#careRun')) { startCareRun(); return; }
  if (t.closest('#careUndo')) { undoCare(); return; }

  if (t.closest('#pDelete')) { if (P.id) deletePromptNow(P.id); return; }
  if (t.closest('#promptAddButton')) { openPromptSheet({ mode: 'add' }); return; }
});

document.addEventListener('auxclick', e => {
  const a = e.target.closest('#deckTrack [data-open], .item-main');
  if (a && e.button === 1) { const row = a.closest('[data-id]'); if (row) openLink(row.dataset.id); }
});

let deckScrollTimer = null;
$('deckTrack').addEventListener('scroll', () => {
  clearTimeout(deckScrollTimer);
  deckScrollTimer = setTimeout(() => {
    const track = $('deckTrack'), cards = $$('#deckTrack .card');
    if (!cards.length) return;
    let best = 0, dist = Infinity;
    cards.forEach((c, i) => { const d = Math.abs(c.offsetLeft - 16 - track.scrollLeft); if (d < dist) { dist = d; best = i; } });
    const mk = deck(U.drawer, U.kind);
    if ((window.QLThoughts?.isMixed?.(U) ? window.QLThoughts.currentPos() : mk.pos) !== best) markCurrent(best);
  }, 120);
});
$('dFind').addEventListener('input', filterDrawerSheet);
$('dFind').addEventListener('compositionend', filterDrawerSheet);
// 変換を確定するEnterでは決めない(Safariは確定のEnterを isComposing=false・keyCode 229 で送る)
$('dFind').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  const hits = [...$('dTags').children].filter(el => !el.hidden);
  if (hits.length === 1) showDrawer(hits[0].dataset.drawer); else $('dFind').blur();
});
// 引き出しの札(「絞る」・一覧の上・保存シート)の長押しで、その引き出しの編集を上に重ねて開く。マウスは右クリック。
// iPhoneは長押しで contextmenu を出さないので、時間で数える。指が動いたら(スクロール)やめる
const HOLD_MS = 450, HOLD_SLIP = 10;
const HOLD_TAGS = '#dTags [data-drawer], #drawerStrip [data-strip], #fTags .tag[data-name]:not([data-new]), #fSug [data-sug]';
const hold = { timer: 0, id: 0, el: null, x: 0, y: 0, fired: false, until: 0 };
function heldTag(target) {
  const el = target.closest?.(HOLD_TAGS), name = el && (el.dataset.drawer || el.dataset.strip || el.dataset.name || el.dataset.sug);
  if (!name || (el.dataset.strip && MOODS[name])) return null; // 「ぜんぶ」などは引き出しではない
  if (el.closest('#linkSheet') && (F.filing || F.saving)) return null;
  return { el, name };
}
function endHold() {
  clearTimeout(hold.timer);
  hold.el?.classList.remove('is-holding');
  hold.el = null;
}
function openHeldDrawer(name) {
  endHold();
  document.activeElement?.blur?.(); // 閉じたときに、打つ欄へ戻ってキーボードが出ないようにする
  openOrganizerActions('links', name);
}
document.addEventListener('pointerdown', e => {
  endHold();
  Object.assign(hold, { fired: false, id: e.pointerId }); // 押している指だけを追う(画面が変わると、置いてあるマウスの動きも届く)
  const tag = e.isPrimary && e.button === 0 && e.pointerType !== 'mouse' && heldTag(e.target);
  if (!tag) return;
  Object.assign(hold, { el: tag.el, x: e.clientX, y: e.clientY });
  tag.el.classList.add('is-holding');
  hold.timer = setTimeout(() => { hold.fired = true; openHeldDrawer(tag.name); }, HOLD_MS);
});
document.addEventListener('pointermove', e => { if (hold.el && e.pointerId === hold.id && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_SLIP) endHold(); });
// 長押しの指を離したときのクリックで、札や、上に開いた編集のボタンを押さない
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, e => {
  if (e.pointerId !== hold.id) return;
  endHold();
  if (hold.fired) { hold.fired = false; hold.until = performance.now() + 350; }
}, true);
document.addEventListener('touchend', e => { if (e.cancelable && performance.now() < hold.until) e.preventDefault(); }, { passive: false });
document.addEventListener('click', e => {
  if (performance.now() >= hold.until) return;
  hold.until = 0;
  e.preventDefault(); e.stopImmediatePropagation();
}, true);
document.addEventListener('contextmenu', e => {
  const tag = heldTag(e.target);
  if (!tag) return;
  e.preventDefault();
  if ($('actionSheet').open) return;
  if (hold.el) hold.fired = true; // Androidは、数え終わる前に contextmenu が来ることがある
  openHeldDrawer(tag.name);
});
$('dSort').addEventListener('change', e => { state.linkSort = e.target.value; save(); closeSheet($('drawerSheet')); render(); $('center').scrollTop = 0; });
$('deckPrev').addEventListener('click', () => { const mk = deck(U.drawer, U.kind); setPos((window.QLThoughts?.isMixed?.(U) ? window.QLThoughts.currentPos() : mk.pos) - 1); });
$('deckNext').addEventListener('click', () => { const mk = deck(U.drawer, U.kind); setPos((window.QLThoughts?.isMixed?.(U) ? window.QLThoughts.currentPos() : mk.pos) + 1); });
$('sortSelect').addEventListener('change', e => { state.linkSort = e.target.value; save(); render(); });
$('searchInput').addEventListener('input', e => {
  U.query = e.target.value;
  U.active = U.query.trim() && !exactInputUrl(U.query) ? 0 : -1;
  render();
});
$('searchInput').addEventListener('paste', e => openPastedUniversalUrl(e));
$('searchInput').addEventListener('keydown', e => {
  // 変換を確定するEnterは除外(Safariは確定のEnterを isComposing=false・keyCode 229 で送る)
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') { e.preventDefault(); if (U.query) { U.query = ''; e.target.value = ''; U.active = -1; render(); } else e.target.blur(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const { combined } = searchResultList();
    if (!combined.length) return;
    U.active = Math.max(0, Math.min(combined.length - 1, U.active + (e.key === 'ArrowDown' ? 1 : -1)));
    const r = combined[U.active];
    listPage.reveal = r.kind === 'link' ? r.item.id : '';
    renderLib();
    listPage.reveal = '';
    $(`${r.kind === 'link' ? 'item' : 'row'}-${r.item.id}`)?.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const intent = universalUrlIntent(e.target.value);
    if (intent) { openUniversalUrl(intent.url, { name: intent.name }); return; }
    const { combined } = searchResultList();
    const r = combined[Math.max(0, U.active)];
    if (!r) return;
    if (r.kind === 'link') { if (e.shiftKey) writeClip(r.item.url).then(ok => toast(ok ? 'URLをコピーしました' : 'コピーできませんでした')); else openLink(r.item.id); }
    else copyPrompt(r.item.id);
  }
});
$('searchClear').addEventListener('click', () => { U.query = ''; $('searchInput').value = ''; U.active = -1; render(); $('searchInput').focus(); });
// スマホの＋:押したその場でクリップボードを読みにいく。iOSは指のそばに「ペースト」を出し、押せばURLが入る(キーボードは出さない)。
// 読めなかったとき(「ペースト」を押さなかった・URLがない)は、「コピーしたURLを貼る」から始める
function addFromHand() {
  const read = navigator.clipboard?.readText?.(); // タップの処理の中で呼ぶ(あとからでは読めない)
  openLinkSheet();
  if (!read) return;
  $('linkSheet').classList.add('is-waiting');
  read.then(text => {
    if (!$('linkSheet').open || F.mode !== 'add' || $('fUrl').value.trim()) return; // 待つあいだに閉じた・自分で打ち始めた
    if (window.QuickLinksJson?.receive(text)) return;
    const url = extractFirstUrl(text);
    if (url) { $('fUrl').value = url; acceptUrl(); }
    else if (String(text).trim()) toast('コピーした中にURLがありませんでした');
  }, () => {}).finally(() => $('linkSheet').classList.remove('is-waiting'));
}
$('addButton').addEventListener('click', () => openLinkSheet());
$('bottomAdd').addEventListener('click', () => (hand() ? addFromHand() : openLinkSheet()));
$('manageButton').addEventListener('click', () => switchView(U.view === 'manage' ? 'links' : 'manage'));
$('searchOpen').addEventListener('click', () => { showSheet($('searchSheet')); const i = $('mSearchInput'); i.value = ''; i.focus(); renderMobileResults(); });
$('mSearchInput').addEventListener('input', renderMobileResults);
$('mSearchInput').addEventListener('paste', e => openPastedUniversalUrl(e, true));
// 引き出しを押してもキーボードを下げない(吸い込みの動きの途中で画面が動かないように)
$('mResults').addEventListener('mousedown', e => { if (e.target.closest('.hand-drawers button, .hand-sug button')) e.preventDefault(); });
$('mSearchInput').addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229 || e.key !== 'Enter') return;
  const intent = universalUrlIntent(e.target.value);
  if (!intent) return;
  e.preventDefault();
  openUniversalUrl(intent.url, { name: intent.name, mobile: true });
});

// URLが決まったら(貼る・Enter・欄を離れる)、重複の確認と取得を始める。
// スマホの新規では、URL欄をたたんでページの札を同じ場所に出す(打つ欄が消えるので、キーボードも閉じる)
function acceptUrl() {
  if (hand() && F.mode === 'add' && /^https?:\/\//.test($('fUrl').value.trim())) {
    if (document.activeElement === $('fUrl')) $('fUrl').blur();
    $('fUrlField').hidden = true;
  }
  checkDup(); renderSaveTargetCard(); if (F.mode === 'add') startFetch();
}
$('fUrl').addEventListener('input', () => { $('fUrlError').hidden = true; if (F.xAccount && !normalizeXAccount(F.xAccount,$('fUrl').value.trim())) F.xAccount=null; if (F.refetchDiff && F.refetchDiff.url !== $('fUrl').value.trim()) { F.refetchDiff = null; $('fDiff').hidden = true; } renderSaveTargetCard(); });
$('fUrl').addEventListener('change', acceptUrl);
$('fUrl').addEventListener('paste', () => setTimeout(acceptUrl, 0));
$('fPaste').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (window.QuickLinksJson?.receive(text)) return;
    const m = extractFirstUrl(text);
    if (m) { $('fUrl').value = m; acceptUrl(); } else toast('クリップボードにURLがありませんでした');
  } catch { toast('ここでは読み取れません。URL欄に貼り付けてください'); }
});
// スマホのURL欄は「完了」キー。押したらキーボードを閉じて引き出しを見せる(閉じるとchangeが走り、重複の確認と取得が始まる)
$('fUrl').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && hand()) { e.preventDefault(); e.target.blur(); } });
$('fDiff').addEventListener('change', e => {
  const fields = {dTitle:'title',dDescription:'description',dVideo:'video',dXAccount:'xAccount'};
  if (F.refetchDiff && fields[e.target.id]) applyRefetchChoice(fields[e.target.id],e.target.checked);
});
$('fSave').addEventListener('click', saveLink);
$('fDetailsToggle').addEventListener('click', () => setDetailsOpen($('fDetailsToggle').getAttribute('aria-expanded') !== 'true'));
$('fUrlEdit').addEventListener('click', () => { $('fUrlField').hidden = false; renderSaveTargetCard(); $('fUrl').focus(); });
$('fTitle').addEventListener('input', () => { F.autoTitle = ''; renderSaveTargetCard(); });
$('linkForm').addEventListener('submit', e => e.preventDefault());
// closeイベントは非同期に届く。開き直した後に前の回のcloseが届いても、新しい回の取得は止めない
$('linkSheet').addEventListener('close', () => { if (!$('linkSheet').open) abortFetchController(); });

$('pSave').addEventListener('click', savePrompt);
$('promptForm').addEventListener('submit', e => e.preventDefault());

$$('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d && d.id!=='categoryEditor') closeSheet(d); }));

/* ============ キー操作(PC。計画書4.9) ============ */
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || $$('dialog[open]').length) return;
  if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  if (hand()) return; // スマホでは効かせない
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'k' || k === '/') { e.preventDefault(); $('searchInput').focus(); $('searchInput').select(); return; }
  if (k === 'Enter' && NEXT.id && Date.now() < NEXT.until && !e.target.closest('a, button')) { e.preventDefault(); const id = NEXT.id; NEXT.id = null; $('toast').hidden = true; openLink(id); return; }
  if (U.view === 'links' && !U.query.trim() && (k === 'ArrowRight' || k === 'ArrowLeft')) {
    e.preventDefault();
    const mk = deck(U.drawer, U.kind);
    setPos(mk.pos + (k === 'ArrowRight' ? 1 : -1));
    return;
  }
  if (U.view === 'links' && !U.query.trim() && k === 'Enter' && !e.target.closest('a, button')) {
    e.preventDefault();
    if (window.QLThoughts?.readCurrentThought?.()) return;
    const mk = deck(U.drawer, U.kind);
    const id = mk.order[mk.pos];
    if (id) openLink(id);
    return;
  }
  if (U.view === 'prompts' && k === 'Enter' && e.target.closest('.row-main')) {
    e.preventDefault();
    const row = e.target.closest('.row');
    copyPrompt(row.dataset.id, row.querySelector('.row-copy'));
    return;
  }
  // 文字キー(入力欄の外)で検索に入る。preventDefaultはしない(この文字を検索欄へ入れるため)
  if (!e.ctrlKey && !e.metaKey && !e.altKey && (k.length === 1 || k === 'Process')) $('searchInput').focus();
});

/* ============ どこでも貼り付け・落とす(計画書4.9) ============ */
document.addEventListener('paste', e => {
  if (e.target.closest('input, textarea') || $$('dialog[open]').length) return;
  const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
  const url = extractFirstUrl(text);
  if (url) { e.preventDefault(); openLinkSheet({ url }); }
  else if (text.trim().length >= 20) { e.preventDefault(); openPromptSheet({ mode: 'add' }); $('pBody').value = text.trim(); }
});
let dragDepth = 0;
const dragOk = e => [...(e.dataTransfer?.types || [])].some(x => x === 'text/uri-list' || x === 'text/plain');
function ensureDropZone() {
  let el = $('dropZone');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'dropZone';
  el.hidden = true;
  el.textContent = hand() ? 'ここに落とすとリンクを保存します' : 'ここに落とすと保存・左の引き出しに落とすとそこへ入れます';
  document.body.appendChild(el);
  return el;
}
window.addEventListener('dragenter', e => { if (!dragOk(e)) return; dragDepth++; ensureDropZone().hidden = false; });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; const el = $('dropZone'); if (el) el.hidden = true; } });
window.addEventListener('dragover', e => { if (dragOk(e)) e.preventDefault(); });
const droppedUrl = e => extractFirstUrl((e.dataTransfer.getData('text/uri-list') || '').split(/\r?\n/).find(x => x && !x.startsWith('#')) || e.dataTransfer.getData('text/plain'));
window.addEventListener('drop', e => {
  dragDepth = 0;
  const el = $('dropZone'); if (el) el.hidden = true;
  if (!dragOk(e)) return;
  e.preventDefault();
  const url = droppedUrl(e);
  if (url) openLinkSheet({ url });
});
// PC:リンクを左の引き出しへ落とすと、そこへ入れる(保存済みなら掛け替え、まだなら保存。計画書4.3)
const railDrop = e => !U.organize && dragOk(e) && e.target.closest?.('#rail [data-rail^="cat:"]');
$('rail').addEventListener('dragover', e => {
  const r = railDrop(e);
  $$('#rail .is-drop-target').forEach(n => n !== r && n.classList.remove('is-drop-target'));
  if (!r) return;
  e.preventDefault();
  r.classList.add('is-drop-target');
});
$('rail').addEventListener('dragleave', e => e.target.closest?.('[data-rail]')?.classList.remove('is-drop-target'));
$('rail').addEventListener('drop', e => {
  const r = railDrop(e);
  if (!r) return;
  e.preventDefault(); e.stopPropagation();
  dragDepth = 0;
  const z = $('dropZone'); if (z) z.hidden = true;
  r.classList.remove('is-drop-target');
  const url = droppedUrl(e), name = r.dataset.rail.slice(4);
  if (!url) return;
  const dup = findDuplicate(url);
  if (dup) refile(dup.id, name); else quickSaveUrl(url, name);
});

/* ============ スマホの外枠(mobile-app-shell.js の考え方をここへ) ============ */
const rootEl = document.documentElement;
function shellMetrics() {
  const vv = window.visualViewport;
  // 登録画面は推定したキーボード状態に依存させず、実際の可視領域を使う。
  // ユーザーがピンチ拡大している間はレイアウト自体を縮めない。
  const unzoomed = vv && Math.abs(vv.scale - 1) < 0.02;
  const saveTop = unzoomed ? Math.max(0, Math.min(Math.round(vv.offsetTop), innerHeight - 1)) : 0;
  const saveHeight = Math.max(1, Math.min(innerHeight - saveTop, Math.round(unzoomed ? vv.height : innerHeight)));
  if (rootEl.style.getPropertyValue('--save-top') !== saveTop + 'px') rootEl.style.setProperty('--save-top', saveTop + 'px');
  if (rootEl.style.getPropertyValue('--save-h') !== saveHeight + 'px') rootEl.style.setProperty('--save-h', saveHeight + 'px');
  // 拡大中(ピンチ・入力時の自動拡大)は visualViewport.height が倍率ぶん小さくなる。倍率を掛け戻し、外枠にはキーボードの分だけを反映する
  // WebKitで見える高さの報告が遅れても、縮んだ内側の高さを超えないようにする。
  const reportedH = vv ? vv.height * vv.scale : innerHeight;
  const h = Math.round(Math.min(reportedH, innerHeight));
  if (rootEl.style.getPropertyValue('--shell-h') !== h + 'px') rootEl.style.setProperty('--shell-h', h + 'px');
  const vvTop = Math.round(vv ? vv.offsetTop : 0) + 'px';
  if (rootEl.style.getPropertyValue('--vv-top') !== vvTop) rootEl.style.setProperty('--vv-top', vvTop);
  const bar = $('bottomBar');
  if (bar && bar.offsetParent) {
    const barHeight = Math.ceil(bar.getBoundingClientRect().height) + 'px';
    if (rootEl.style.getPropertyValue('--bar-h') !== barHeight) rootEl.style.setProperty('--bar-h', barHeight);
  }
  const editing = !!document.activeElement?.matches?.('input, textarea, select');
  // WebKitでは画面サイズ変更時に入力欄のフォーカスが外れることがある。シートが開いていれば短い画面に対応する。
  const sheetActive = hand() && !!document.querySelector('dialog[open]');
  if (!editing && !sheetActive) shellMetrics.base = Math.max(shellMetrics.base || 0, h);
  // 端末横向きなど、CSSの表示域自体が小さい場合もキーボード相当の余白を確保する。
  const crampedViewport = hand() && matchMedia('(max-height: 420px)').matches;
  rootEl.classList.toggle('keyboard-open', crampedViewport || ((editing || sheetActive) && h < (shellMetrics.base || h) * 0.78));
}
let shellFrame = 0;
function scheduleShell() { if (!shellFrame) shellFrame = requestAnimationFrame(() => { shellFrame = 0; shellMetrics(); }); }
window.visualViewport?.addEventListener('resize', scheduleShell);
window.visualViewport?.addEventListener('scroll', scheduleShell);
addEventListener('resize', scheduleShell);
// WebKitではキーボードやviewport変更がresizeイベントを発火しない場合がある。
// シート表示中だけ高さを照合し、イベントの取りこぼしを補正する。
setInterval(() => {
  if (!hand() || !document.querySelector('dialog[open]')) return;
  const v = window.visualViewport;
  const actual = Math.round(Math.min(v ? v.height * v.scale : innerHeight, innerHeight));
  const last = parseFloat(rootEl.style.getPropertyValue('--shell-h')) || 0;
  // 背景タブやWebKitの自動テストではrequestAnimationFrameが遅れるため、ここでは同期更新。
  const saveActive = document.querySelector('#linkSheet[open], #jsonLinkSheet[open]');
  const topChanged = Math.abs((v?.offsetTop || 0) - (parseFloat(rootEl.style.getPropertyValue('--vv-top')) || 0)) > 1;
  if (Math.abs(actual - last) > 1 || topChanged || saveActive) shellMetrics();
}, 120);
addEventListener('orientationchange', () => { shellMetrics.base = 0; scheduleShell(); });
document.addEventListener('focusin', scheduleShell);
document.addEventListener('focusout', () => setTimeout(scheduleShell, 0));
// iOS 26は、キーボードを閉じたあとも文書のずれ(スクロール位置)を戻さないことがある。
// スマホでは文書そのものはスクロールしない作りなので、入力を離れたら0へ戻す
function settleViewport() {
  if (!hand() || document.activeElement?.matches?.('input, textarea, select, [contenteditable="true"]')) return;
  if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) window.scrollTo(0, 0);
}
document.addEventListener('focusout', () => setTimeout(settleViewport, 150));
window.visualViewport?.addEventListener('resize', () => setTimeout(settleViewport, 150));

// 実機の「寄り」を数字で見る窓。?vv を付けて開いたときだけ出す(原因が分かったら消してよい)
if (/[?&]vv\b/.test(location.search) && window.visualViewport) {
  const probe = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'vvProbe' }));
  let maxScale = 1;
  const show = () => {
    const v = window.visualViewport;
    maxScale = Math.max(maxScale, v.scale);
    probe.textContent = `倍率 ${v.scale.toFixed(2)}(最大 ${maxScale.toFixed(2)})\n上 ${Math.round(v.offsetTop)}・見える高さ ${Math.round(v.height)}/${innerHeight}・文書 ${Math.round(window.scrollY)}`;
  };
  ['resize', 'scroll'].forEach(t => window.visualViewport.addEventListener(t, show));
  document.addEventListener('focusin', show);
  document.addEventListener('focusout', () => setTimeout(show, 300));
  show();
}

/* ============ 初期化 ============ */
render();
shellMetrics();
handleAddHash();
handleSaveHash();
addEventListener('hashchange', () => { handleAddHash(); handleSaveHash(); });
