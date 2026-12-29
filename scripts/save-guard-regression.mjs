// 保存が黙って消えないことの確認。2026-12-27「引き出しに追加したあと消えた」の点検で見つけた場面を再現する
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const BASE_URL = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';
const KEY = 'quick-links-mobile-localstorage-v1', JOURNAL = 'quick-links-save-journal-v1';
const old = { id: 'old', title: '前からあるリンク', url: 'https://qa-guard.test/old', projectName: 'しごと', addedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
const browser = await chromium.launch();
async function open() {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });
  const origin = new URL(BASE_URL).origin;
  await context.route(u => u.origin !== origin, r => r.abort());
  const page = await context.newPage();
  await page.goto(BASE_URL); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 }); await page.evaluate(([k, v]) => { localStorage.clear(); localStorage.setItem(k, v); }, [KEY, JSON.stringify({ items: [old], promptMemos: [], projects: ['しごと'] })]);
  await page.reload(); await page.locator('#bottomAdd').waitFor();
  await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 }); // ボタンはHTMLに最初からあるので、動く準備まで待つ
  return { context, page };
}
const has = (page, url) => page.evaluate(([k, u]) => (LibraryStore.read()||{items:[]}).items.filter(x => x.url === u).length, [KEY, url]);
const strip = async (page, url) => { await page.locator('#searchOpen').click(); await page.locator('#mSearchInput').fill(url); await page.locator('.hand-drawers [data-url-save-to="しごと"]').click(); };
const sheet = async (page, url) => { await page.locator('#bottomAdd').click(); await page.locator('#fUrl').fill(url); await page.waitForTimeout(500); await page.locator('#fTags .tag[data-name="しごと"]').click(); };
const waitSaved = (page, url) => page.waitForFunction(([k, u]) => (LibraryStore.read()||{items:[]}).items.some(x => x.url === u), [KEY, url], { timeout: 4000 });
const waitReady = page => page.evaluate(() => { window.__free = () => Object.keys(localStorage).filter(k => k.startsWith('zz')).forEach(k => localStorage.removeItem(k)); let n = 1 << 20, i = 0; while (n) { try { localStorage.setItem('zz' + i++, 'x'.repeat(n)); } catch { n >>= 1; } } });
try {
  for (const [name, go] of [['列', strip], ['保存シート', sheet]]) {
    { const { context, page } = await open(), url = 'https://qa-guard.test/ok';
      await go(page, url); await waitSaved(page, url); await page.waitForTimeout(500);
      assert.equal(await page.evaluate(k => localStorage.getItem(k), JOURNAL), null, `${name}: 保存できたのに控えが残る`);
      await page.reload(); await page.waitForTimeout(700); assert.equal(await has(page, url), 1);
      assert.equal(await page.locator('#saveGuardBar:visible').count(), 0); await context.close(); }
    { const { context, page } = await open(), url = 'https://qa-guard.test/abort';
      await go(page, url); await page.evaluate(() => document.getAnimations().forEach(a => a.cancel()));
      await waitSaved(page, url); assert.equal(await has(page, url), 1, `${name}: 動きの中断で保存されない`); await context.close(); }
    { const { context, page } = await open(), url = 'https://qa-guard.test/full';
      await waitReady(page); await go(page, url);
      await page.locator('#saveGuardBar:visible').waitFor(); assert.match(await page.locator('#saveGuardBar').innerText(), /まだ端末に保存できていません/);
      assert.equal(await has(page, url), 0); await page.evaluate(() => window.__free());
      await page.locator('[data-save-retry]').click(); await waitSaved(page, url); assert.equal(await has(page, url), 1, `${name}: 書き直せない`);
      assert.equal(await page.locator('#saveGuardBar:visible').count(), 0); await context.close(); }
    console.log('PASS', name);
  }
  { // 押した直後にページが止まる
    const { context, page } = await open(), url = 'https://qa-guard.test/killed';
    await page.evaluate(() => { flyInto = () => new Promise(() => {}); });
    await strip(page, url); await page.waitForTimeout(200); assert.equal(await has(page, url), 0);
    await page.reload(); await page.locator('#saveGuardBar [data-save-find]').click();
    await page.locator('#saveFind [data-save-restore]').first().click(); await waitSaved(page, url);
    assert.equal(await page.evaluate(k => localStorage.getItem(k), JOURNAL), null);
    assert.equal(await page.evaluate(([k, u]) => (LibraryStore.read()||{items:[]}).items.find(x => x.url === u).projectName, [KEY, url]), 'しごと');
    await context.close(); console.log('PASS 押した直後に閉じる'); }
  { // 起動の途中で保存を始めても、その保存を「終わっていない」と誤って知らせない
    const { context, page } = await open();
    await page.route('**/slow.png', r => setTimeout(() => r.abort().catch(() => {}), 1500));
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const i = new Image(); i.src = '/slow.png'; document.body.append(i); }));
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.QLThoughts && globalThis.SaveGuard);
    await page.evaluate(() => SaveGuard.begin('https://qa-guard.test/inflight', 'しごと'));
    await page.waitForFunction(() => document.readyState === 'complete'); await page.waitForTimeout(700);
    assert.equal(await page.locator('#saveGuardBar:visible').count(), 0, '保存中のリンクを、終わっていないと知らせた');
    await context.close(); console.log('PASS 起動の途中の保存'); }
  { // Xの本文を待つあいだに閉じる
    const { context, page } = await open(), url = 'https://x.com/sample/status/1234567890';
    await strip(page, url); await page.waitForTimeout(700); assert.equal(await has(page, url), 0);
    await page.reload(); await page.locator('#saveGuardBar [data-save-find]').click();
    await page.locator('#saveFind [data-save-restore]').first().click(); await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => state.items.filter(x => /1234567890/.test(x.url)).length), 1);
    await page.reload(); await page.waitForTimeout(700); assert.equal(await page.locator('#saveGuardBar:visible').count(), 0);
    await context.close(); console.log('PASS Xの本文待ち'); }
  { // 控えやバックアップから探すだけでは、一覧を書き換えない
    const { context, page } = await open();
    await page.evaluate(() => localStorage.setItem('quick-links-sync-last-good-v1', JSON.stringify({ savedAt: '2026-12-20T00:00:00.000Z', data: { links: [{ id: 'lost', title: '消えたリンク', url: 'https://qa-guard.test/lost', projectName: 'しごと' }] } })));
    const before = await page.evaluate(() => JSON.stringify(LibraryStore.read()));
    await page.evaluate(() => { const b = document.createElement('button'); b.dataset.saveFind = ''; document.body.append(b); b.click(); b.remove(); });
    assert.match(await page.locator('#saveFind').innerText(), /消えたリンク/); assert.doesNotMatch(await page.locator('#saveFind').innerText(), /前からあるリンク/);
    assert.equal(await page.evaluate(() => JSON.stringify(LibraryStore.read())), before);
    await page.screenshot({ path: process.env.SHOT || '/tmp/save-find.png' });
    await page.locator('[data-save-restore]').click(); await waitSaved(page, 'https://qa-guard.test/lost'); assert.equal(await has(page, old.url), 1);
    await context.close(); console.log('PASS 控えから戻す'); }
} finally { await browser.close(); }
