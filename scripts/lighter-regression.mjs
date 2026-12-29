// 控えの引っ越し(localStorage → IndexedDB)と、一覧を1か月分ずつ描くことの確認
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const BASE = process.env.LOCAL_URL || 'http://127.0.0.1:4173/', KEY = 'quick-links-mobile-localstorage-v1';
const LAST = 'quick-links-sync-last-good-v1', PREV = 'quick-links-sync-previous-good-v1', DAY = 864e5;
const browser = await chromium.launch();
const backup = (at, id) => JSON.stringify({ savedAt: at, data: { links: [{ id, title: id, url: `https://qa.test/${id}`, projectName: 'しごと' }], prompts: [], thoughts: [] } });
async function open({ n = 400, extra = {}, init, viewport = { width: 390, height: 844 }, mobile = true } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, timezoneId: 'Asia/Tokyo' });
  await context.route(u => u.origin !== new URL(BASE).origin, r => r.abort());
  const page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(BASE); await page.waitForTimeout(300);
  const items = Array.from({ length: n }, (_, i) => { const t = new Date(Date.now() - i * DAY / 2).toISOString(); return { id: 'l' + i, title: '記事' + i, url: 'https://qa.test/a/' + i, projectName: i % 2 ? 'しごと' : 'AI', addedAt: t, updatedAt: t }; });
  await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 }); await page.evaluate(([k, v, x]) => { localStorage.clear(); localStorage.setItem(k, v); Object.entries(x).forEach(e => localStorage.setItem(...e)); }, [KEY, JSON.stringify({ items, promptMemos: [], projects: ['しごと', 'AI'], linkSort: 'recent' }), extra]);
  if (init) await context.addInitScript(init);
  await page.reload(); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksBackups, null, { timeout: 20000 }); await page.waitForTimeout(900);
  return { context, page, errors };
}
const ls = (page, k) => page.evaluate(k => localStorage.getItem(k), k);
const shown = page => page.locator('#lib .item').count();
try {
  const extra = { [LAST]: backup('2026-12-20T00:00:00.000Z', 'b1'), [PREV]: backup('2026-12-10T00:00:00.000Z', 'b0') };
  { const { context, page, errors } = await open({ n: 5, extra });
    assert.equal(await page.evaluate(() => QuickLinksBackups.ready), true);
    assert.equal(await ls(page, LAST), null); assert.equal(await ls(page, PREV), null);
    const same = await page.evaluate(() => QuickLinksBackups.list().map(x => JSON.stringify(x)));
    assert.deepEqual(same, [extra[LAST], extra[PREV]], '引っ越しで控えの中身が変わった');
    await page.reload(); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksBackups, null, { timeout: 20000 }); await page.waitForTimeout(700);
    assert.deepEqual((await page.evaluate(() => QuickLinksSync.linkBackups().map(x => x.id))).sort(), ['b0', 'b1'], '開き直すと控えが見えない');
    for (let i = 1; i <= 4; i++) assert.equal(await page.evaluate(i => QuickLinksBackups.add({ savedAt: `2026-12-2${i}T00:00:00.000Z`, data: { links: [{ id: 'n' + i, url: 'https://qa.test/n' }] } }), i), true);
    assert.deepEqual(await page.evaluate(() => QuickLinksBackups.list().map(x => x.data.links[0].id)), ['n4', 'n3', 'n2']);
    assert.deepEqual(errors, []); await context.close(); console.log('PASS 控えの引っ越し'); }
  for (const [name, init] of [['使えない', () => { Object.defineProperty(window, 'indexedDB', { value: undefined }); }], ['応答しない', () => { IDBFactory.prototype.open = () => ({}); }], ['読み戻しが違う', () => { IDBObjectStore.prototype.getAll = function () { const r = {}; setTimeout(() => {}, 0); const q = this.count(); q.onsuccess = () => { r.result = []; r.onsuccess?.(); }; return r; }; }]]) {
    const { context, page } = await open({ n: 5, extra, init });
    assert.equal(await page.evaluate(() => QuickLinksBackups.ready), false, name);
    assert.equal(await ls(page, LAST), extra[LAST], `${name}: 控えが消えた`); assert.equal(await ls(page, PREV), extra[PREV]);
    assert.equal(await page.evaluate(() => QuickLinksBackups.add({ savedAt: 'x', data: { links: [] } })), false);
    assert.equal(await page.evaluate(() => QuickLinksSync.linkBackups().length), 2); await context.close(); console.log('PASS IndexedDBが' + name); }
  { const { context, page, errors } = await open();
    const first = await shown(page); assert.ok(first >= 55 && first <= 70, `最初に${first}件描いた`);
    assert.match(await page.locator('#libCount').innerText(), /400件/); assert.match(await page.locator('[data-list-more]').innerText(), new RegExp(`前の月を見る（残り${400 - first}件）`));
    await page.locator('#center').evaluate(el => { el.scrollTop = el.scrollHeight; }); const top = await page.locator('#center').evaluate(el => el.scrollTop);
    await page.locator('[data-list-more]').click(); const second = await shown(page); assert.ok(second > first && second < 200);
    assert.ok(Math.abs(await page.locator('#center').evaluate(el => el.scrollTop) - top) < 3, '続きを足すと画面が動く');
    assert.equal(await page.evaluate(() => new Set([...document.querySelectorAll('#lib .item')].map(x => x.id)).size), second);
    await page.evaluate(() => render()); assert.equal(await shown(page), second, '描き直すと縮む');
    while (await page.locator('[data-list-more]').count()) await page.locator('[data-list-more]').click();
    assert.equal(await shown(page), 400, '最後まで見られない');
    await page.locator('#drawerOpen').click(); await page.locator('#drawerSheet [data-drawer="しごと"]').click(); assert.equal(await shown(page), 60); assert.match(await page.locator('#libCount').innerText(), /^200件/);
    await page.locator('#searchOpen').click(); await page.locator('#mSearchInput').fill('記事399'); await page.locator('#mResults [data-id="l399"]').waitFor();
    assert.deepEqual(errors, []); await context.close(); console.log('PASS スマホの一覧'); }
  { const { context, page, errors } = await open();
    const deck = () => page.evaluate(() => { const c = [...document.querySelectorAll('#deckTrack .card')], i = c.findIndex(x => x.classList.contains('is-current')); return { n: c.length, i, blank: c.filter(x => x.classList.contains('is-blank')).length, near: c.slice(Math.max(0, i - 3), i + 4).every(x => x.querySelector('.card-title')), ids: c.map(x => x.dataset.id).join() }; });
    const a = await deck(); assert.equal(a.n, 400); assert.ok(a.blank > 350 && a.near, '近くのカードに中身がない');
    for (let k = 0; k < 20; k++) await page.evaluate(() => document.querySelector('#deckNext').click());
    await page.waitForTimeout(900); let b = await deck(); assert.equal(b.i, 20); assert.ok(b.near); assert.equal(b.ids, a.ids, '並びが変わった');
    await page.evaluate(() => { const t = document.querySelector('#deckTrack'); t.scrollTo({ left: t.children[200].offsetLeft - 16, behavior: 'auto' }); });
    await page.waitForTimeout(600); b = await deck(); assert.equal(b.i, 200); assert.ok(b.near, '一気に送ると空のまま');
    await page.evaluate(() => render()); b = await deck(); assert.equal(b.i, 200); assert.ok(b.near);
    assert.deepEqual(errors, []); await context.close(); console.log('PASS めくる束'); }
  { const { context, page, errors } = await open({ viewport: { width: 1366, height: 800 }, mobile: false });
    await page.locator('#searchInput').fill('記事'); assert.equal(await shown(page), 60); assert.match(await page.locator('#libCount').innerText(), /400件/);
    for (let i = 0; i < 62; i++) await page.locator('#searchInput').press('ArrowDown');
    assert.ok(await shown(page) > 60, '矢印で61件目より先へ進めない');
    await page.locator('#searchInput').fill(''); await page.evaluate(() => focusSavedItem('l350'));
    assert.equal(await page.locator('#item-l350').count(), 1, '古いリンクへ移動できない');
    assert.deepEqual(errors, []); await context.close(); console.log('PASS PCの検索と移動'); }
} finally { await browser.close(); }
