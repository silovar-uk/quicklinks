// 受け入れ確認「引き出しのおすすめ」(タイトル・説明に名前が含まれる引き出しと、同じサイトをいつも入れている引き出し)
// 使い方: LOCAL_URL=http://127.0.0.1:4173/ node scripts/suggest-qa.mjs(架空データだけを使い、外への通信は止める)
// SHOT_DIR を指定すると、画面の写しを残す
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const BASE_URL = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';
const KEY = 'quick-links-mobile-localstorage-v1';
const SHOTS = process.env.SHOT_DIR;
const DRAWERS = ['しごと', '映画・ドラマ', 'AI', '本', '音楽', 'AIツール', 'ごはん', '旅行', 'その他', '未分類'];
const now = Date.now(), iso = d => new Date(now - d * 864e5).toISOString();
const link = (id, url, projectName, title = '架空の記事', description = '') => ({ id, url, projectName, title, description, descriptionSource: '', note: '', addedAt: iso(Number(id.slice(1))), updatedAt: iso(1), lastClickedAt: null, clickCount: 0, clickHistory: [], archived: false, isFavorite: false, favoriteType: 'none', favoriteExpiry: null });
const items = [
  link('i1', 'https://work.test/1', 'しごと'), link('i2', 'https://work.test/2', 'しごと'),
  link('i3', 'https://recipe.test/1', 'ごはん'), link('i4', 'https://recipe.test/2', 'ごはん'), link('i5', 'https://recipe.test/3', '旅行'),
  link('i6', 'https://mixed.test/1', 'ごはん'), link('i7', 'https://mixed.test/2', '旅行'), link('i8', 'https://mixed.test/3', '音楽'),
  link('i9', 'https://x.com/alice/status/1', '音楽'), link('i10', 'https://x.com/alice/status/2', '音楽'),
  link('i11', 'https://x.com/bob/status/3', '旅行'), link('i12', 'https://x.com/bob/status/4', '旅行'),
  link('i13', 'https://other.test/1', 'しごと', '年末に見たい映画10選')
];
const fixture = { activeTab: 'links', query: '', currentProject: 'ALL', linkSort: 'recent', items, projects: DRAWERS, projectColors: {}, promptMemos: [], promptCategories: ['未分類'] };
// 架空のページ。取得には少し時間がかかる
const PAGES = {
  '/movie': ['今週の映画と音楽の話題', 'AIツールで作った予告編も紹介します。'], '/none': ['架空のページ', '架空の説明です。'],
  '/3': ['パスタの作り方', '旅行先で覚えた味です。'], '/9': ['音楽の話', '']
};

const browser = await chromium.launch();
let requests = [];
async function open(viewport, phone) {
  const context = await browser.newContext({ viewport, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: phone, hasTouch: phone });
  const origin = new URL(BASE_URL).origin;
  requests = [];
  await context.route(u => u.origin !== origin, route => {
    const u = new URL(route.request().url());
    if (!u.pathname.includes('/v1/metadata')) return route.abort();
    const target = u.searchParams.get('url'); requests.push(target);
    const [title, description] = PAGES[new URL(target).pathname] || PAGES['/none'];
    return setTimeout(() => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ status: 'success', data: { url: target, title, description } }) }).catch(() => {}), 500);
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const ready = () => page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync);
  await page.goto(BASE_URL); await ready();
  await page.evaluate(({ k, v }) => { localStorage.clear(); localStorage.setItem(k, JSON.stringify(v)); }, { k: KEY, v: fixture });
  await page.goto(BASE_URL); await ready();
  await page.locator('#deckTrack .card').first().waitFor({ state: 'attached' });
  return { context, page, errors };
}
const PHONE = [{ width: 375, height: 667 }, true], PC = [{ width: 1366, height: 768 }, false];
const names = (page, box) => page.locator(`${box} button`).evaluateAll(els => els.map(e => e.dataset.sug || e.dataset.urlSaveTo));
const stored = (page, url) => page.evaluate(u => LibraryStore.read().items.filter(x => x.url === u), url);
const settled = page => page.locator('#fStatus.ok').waitFor({ state: 'attached' });
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const openSheet = (page, url) => page.evaluate(u => openLinkSheet({ url: u }), url);

let passed = 0, failed = 0;
async function check(name, view, fn) {
  const ctx = await open(...view);
  try { await fn(ctx.page); assert.deepEqual(ctx.errors, []); passed++; console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n    ', e.message); }
  await ctx.context.close();
}

await check('一致の決まり', PC, async page => {
  const got = await page.evaluate(() => {
    const t = (title, description = '', url = 'https://zzz.test/') => suggestDrawers({ title, description, url }).map(x => x.name);
    return {
      part: t('今年の映画ランキング'), whole: t('映画ドラマ特集'), kana: t('ゴハンの記録'), width: t('ＡＩ ツールまとめ'),
      latin: t('Gmailの設定'), latinOk: t('生成AIの入門'), kanji: t('日本の本当の話'), kanjiOk: t('おすすめの本を紹介'), vague: t('その他のお知らせ'),
      order: t('映画の話', '音楽も少し'), usual: t('', '', 'https://recipe.test/9'), mixed: t('', '', 'https://mixed.test/9'),
      alice: t('', '', 'https://x.com/alice/status/9'), bob: t('', '', 'https://twitter.com/bob/status/9')
    };
  });
  assert.deepEqual(got, {
    part: ['映画・ドラマ'], whole: ['映画・ドラマ'], kana: ['ごはん'], width: ['AIツール', 'AI'],
    latin: [], latinOk: ['AI'], kanji: [], kanjiOk: ['本'], vague: [], order: ['映画・ドラマ', '音楽'],
    usual: ['ごはん'], mixed: [], alice: ['音楽'], bob: ['旅行']
  });
});
await check('スマホ:取得が終わっても、下の札は動かない。おすすめを押すとそこへ保存する', PHONE, async page => {
  await openSheet(page, 'https://new.test/movie');
  await page.locator('#fSug .sug-empty').waitFor();
  const top = () => page.locator('#fTags').evaluate(e => e.offsetTop - document.querySelector('#fCatField').offsetTop);
  const before = await top(); await shot(page, 'phone-waiting');
  await settled(page);
  assert.deepEqual(await names(page, '#fSug'), ['音楽', '映画・ドラマ', 'AIツール']);
  assert.equal(await top(), before); await shot(page, 'phone-sheet');
  await page.locator('#fSug [data-sug="映画・ドラマ"]').click();
  await page.locator('#linkSheet').waitFor({ state: 'hidden' });
  const [saved] = await stored(page, 'https://new.test/movie');
  assert.equal(saved.projectName, '映画・ドラマ'); assert.equal(saved.title, '今週の映画と音楽の話題');
});
await check('先に出た「同じサイト」の札は、取得のあとも同じ場所に残る', PHONE, async page => {
  await openSheet(page, 'https://recipe.test/3x'); await page.evaluate(() => document.querySelector('#linkSheet').close());
  await openSheet(page, 'https://work.test/movie');
  assert.deepEqual(await names(page, '#fSug'), ['しごと']);
  await settled(page);
  assert.deepEqual(await names(page, '#fSug'), ['しごと', '音楽', '映画・ドラマ']);
});
await check('合うものがなければ、同じ高さでそう出す。URLがなければ押しても保存しない', PHONE, async page => {
  await page.locator('#bottomAdd').click(); await page.locator('#linkSheet[open]').waitFor();
  assert.match(await page.locator('#fSug').innerText(), /URLを貼ると/);
  const h0 = (await page.locator('#fSug').boundingBox()).height;
  await page.evaluate(() => document.querySelector('#linkSheet').close());
  await openSheet(page, 'https://new.test/none'); await settled(page);
  assert.match(await page.locator('#fSug').innerText(), /合う引き出しはありません/);
  assert.equal((await page.locator('#fSug').boundingBox()).height, h0);
});
await check('PC:おすすめを押すと選ばれるだけで、保存は「入れる」を押してから', PC, async page => {
  await openSheet(page, 'https://new.test/movie'); await settled(page);
  await page.locator('#fSug [data-sug="音楽"]').click(); await shot(page, 'pc-sheet');
  assert.equal(await page.locator('#fSave').innerText(), '「音楽」に入れる');
  assert.equal(await page.locator('#fSug [aria-pressed="true"]').getAttribute('data-sug'), '音楽');
  assert.equal((await stored(page, 'https://new.test/movie')).length, 0);
  await page.locator('#fSave').click();
  await page.waitForFunction(() => LibraryStore.read().items[0].url === 'https://new.test/movie');
});
await check('掛け替え:いまの引き出しは出さず、押すとすぐ掛け替わる。合うものがなければ段ごと出さない', PHONE, async page => {
  await page.evaluate(() => openRefile('i13'));
  assert.deepEqual(await names(page, '#rSug'), ['映画・ドラマ']); await shot(page, 'phone-refile');
  await page.locator('#rSug button').click();
  assert.equal((await stored(page, 'https://other.test/1'))[0].projectName, '映画・ドラマ');
  await page.evaluate(() => openRefile('i6'));
  assert.equal(await page.locator('#rSug').isVisible(), false);
});
await check('探す欄:貼るとおすすめが出て、押せば保存。取得は1回だけで、タイトルも付く', PHONE, async page => {
  await page.locator('#searchOpen, #bottomSearch').filter({ visible: true }).first().click();
  await page.locator('#mSearchInput').fill('https://new.test/movie');
  assert.match(await page.locator('.hand-sug').innerText(), /確かめています/);
  const y0 = await page.locator('.hand-drawers').evaluate(e => e.offsetTop);
  await page.locator('.hand-sug button').first().waitFor(); await shot(page, 'phone-search');
  assert.equal(await page.locator('.hand-drawers').evaluate(e => e.offsetTop), y0);
  assert.deepEqual(await names(page, '.hand-sug'), ['音楽', '映画・ドラマ', 'AIツール']);
  await page.locator('.hand-sug button').nth(1).click();
  await page.waitForFunction(() => LibraryStore.read().items[0].title === '今週の映画と音楽の話題');
  assert.equal((await stored(page, 'https://new.test/movie'))[0].projectName, '映画・ドラマ');
  assert.equal(requests.length, 1);
});
await check('探す欄:取得の途中で引き出しを押しても、取得を引き継いでタイトルが付く', PHONE, async page => {
  await page.locator('#searchOpen, #bottomSearch').filter({ visible: true }).first().click();
  await page.locator('#mSearchInput').fill('https://new.test/movie');
  await page.waitForTimeout(400);
  await page.locator('.hand-drawers [data-url-save-to="しごと"]').click();
  await page.waitForFunction(() => LibraryStore.read().items[0].title === '今週の映画と音楽の話題');
  assert.equal(requests.length, 1);
});
await browser.close();
console.log(`\n${passed} / ${passed + failed} 合格`);
process.exit(failed ? 1 : 0);
