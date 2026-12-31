// スマホの「思ったこと」のボタンが、スクロールやお知らせで形を行き来しないこと。同期の知らせ・お知らせ・ボタンが重ならないこと
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
const URL_ = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';
const SHOTS = process.env.VISUAL_QA_DIR || '';
const engines = (process.env.QA_ENGINES || 'chromium,webkit').split(',').map(n => [n, { chromium, webkit }[n]]);
const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const [name, engine] of engines) {
  const browser = await engine.launch();
  for (const width of [320, 390, 1280]) {
    const page = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    // 共有側の代わり。暗号文を預かって返すだけ
    let stored = null, version = 0;
    await page.route(u => !u.href.startsWith(URL_), async route => {
      const q = route.request();
      if (!/workers\.dev/.test(q.url())) return route.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*', etag: `"${version}"` };
      if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (q.method() === 'GET') return stored ? route.fulfill({ json: stored, headers }) : route.fulfill({ status: 404, json: {}, headers });
      stored = q.postDataJSON(); version++;
      return route.fulfill({ json: { ok: true }, headers: { ...headers, etag: `"${version}"` } });
    });
    await page.goto(URL_);
    await page.evaluate(() => {
      const t = new Date().toISOString();
      const items = Array.from({ length: 40 }, (_, i) => ({ id: 'l' + i, title: 'リンク ' + i, url: 'https://example.com/' + i, projectName: 'A', note: '', addedAt: t, updatedAt: t, clickCount: 0, clickHistory: [] }));
      localStorage.setItem('quick-links-mobile-localstorage-v1', JSON.stringify({ items, projects: ['A'], promptMemos: [], promptCategories: ['未分類'] }));
    });
    await page.reload();
    await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync && !document.querySelector('#ql-thought-fab').hidden);
    const label = name + ' ' + width, mobile = width < 900;
    const box = s => page.locator(s).boundingBox();

    if (mobile) {
      const seen = () => page.evaluate(() => document.body.classList.contains('is-quick-seen'));
      const scrollTo = async y => { await page.locator('#center').evaluate((n, v) => { n.scrollTop = v; }, y); await page.waitForTimeout(200); };
      await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(500); // 並びが落ち着いてから測る
      // 書く欄の下端が画面の下端にそろう位置と、上端が画面の下端にそろう位置
      const { full, gone } = await page.evaluate(() => {
        const c = document.querySelector('#center'), q = document.querySelector('.ql-quick').getBoundingClientRect(), b = c.getBoundingClientRect();
        return { full: q.bottom - b.bottom + c.scrollTop, gone: q.top - b.bottom + c.scrollTop };
      });
      await scrollTo(full + 30);
      const geo = await page.evaluate(() => { const r = e => { const b = document.querySelector(e).getBoundingClientRect(); return [b.top, b.bottom]; }; return { center: r('#center'), quick: r('.ql-quick'), scroll: document.querySelector('#center').scrollTop }; });
      assert.equal(await seen(), true, label + ' 書く欄が見えている ' + JSON.stringify({ full, gone, ...geo }));
      await page.waitForTimeout(250); assert.ok((await box('#ql-thought-fab')).width <= 57, label + ' 丸い');
      // 欄の下端のあたりで指が揺れる
      for (const d of [-6, 2, -8, 1, -5]) { await scrollTo(full + d); assert.equal(await seen(), true, label + ' 境目で形が変わらない'); }
      if (gone > 20) { await scrollTo(gone - 20); assert.equal(await seen(), false, label + ' 隠れたら戻る'); await scrollTo(gone + 40); assert.equal(await seen(), false, label + ' 半分見えただけでは変わらない'); }
      const edge = full + 700;
      await scrollTo(edge + 600);
    }
    await page.waitForTimeout(300);
    const fab = mobile ? await box('#ql-thought-fab') : null;
    if (mobile) assert.ok(fab.width > 100, label + ' 文字つき');

    // お知らせ(元に戻す)と自動の同期が同時に出る
    await page.evaluate(() => { toast('とても長い名前の引き出し「はじめての棚」に入れました', { action: { label: '元に戻す', fn() {} }, ms: 60000 }); });
    if (mobile) { await page.waitForTimeout(250); assert.deepEqual(await box('#ql-thought-fab'), fab, label + ' お知らせでボタンが変わらない'); assert.ok(!hit(await box('#toast'), fab), label + ' お知らせとボタン'); }
    await page.evaluate(() => { document.querySelector('#manageButton').click(); });
    await page.locator('#syncStartBtn').evaluate(b => b.click());
    await page.waitForFunction(() => window.QuickLinksSync.getMeta().enabled && document.querySelector('#syncResult.show'));
    await page.waitForFunction(() => !document.querySelector('#syncResult.show'), null, { timeout: 8000 });
    // 設定のあとの変更は、自動で同期する
    await page.evaluate(() => { state.items[0].note = '変更'; state.items[0].updatedAt = new Date().toISOString(); save(); toast('「A」に入れました', { action: { label: '元に戻す', fn() {} }, ms: 60000 }); });
    await page.locator('#syncResult.show.is-compact').waitFor({ timeout: 8000 });
    await page.waitForTimeout(250);
    const chip = await box('#syncResult'), note = await box('#toast');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/steady-${name}-${width}.png` });
    assert.ok(!hit(chip, note), label + ' 同期の札とお知らせ');
    if (mobile) { const f = await box('#ql-thought-fab'); assert.ok(!hit(chip, f) && !hit(note, f), label + ' ボタンに重ならない ' + JSON.stringify({ chip, f, note })); assert.ok(!hit(chip, await box('#bottomBar')), label + ' 下のバー'); }
    // 自分で同期したときは、くわしい結果を出す
    await page.evaluate(() => { document.querySelector('#toast').hidden = true; document.querySelector('#syncButton').click(); });
    await page.locator('#syncResult.show:not(.is-compact)').waitFor({ timeout: 8000 });
    await page.waitForTimeout(250);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/steady-manual-${name}-${width}.png` });
    assert.match(await page.locator('#syncResult').innerText(), /この端末 → 共有/);
    if (mobile) assert.ok(!hit(await box('#syncResult'), await box('#ql-thought-fab')), label + ' くわしい結果とボタン');
    assert.deepEqual(errors, []);
    await page.close(); console.log('ok', label);
  }
  await browser.close();
}
