// 受け入れ確認:スマホの「引き出しで絞る」(上のボタン → 札のシート → その引き出しの一覧だけ)
// 使い方: LOCAL_URL=http://127.0.0.1:4173/ node scripts/drawer-filter-qa.mjs
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

const BASE = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';
const KEY = 'quick-links-mobile-localstorage-v1';
const NAMES = ['しごと', 'まなび', 'AIツール', 'AI記事', '旅行', '未分類'];
const now = Date.now();
const items = Array.from({ length: 48 }, (_, i) => ({
  id: 'l' + i, title: `架空の記事${String(i).padStart(2, '0')}`, url: `https://qa-drawer.test/${i}`, projectName: NAMES[i % NAMES.length],
  description: '', note: '', addedAt: new Date(now - i * 864e5).toISOString(), updatedAt: new Date(now - i * 864e5).toISOString(),
  lastClickedAt: null, clickCount: i < 10 ? 1 : 0, clickHistory: [], archived: false, isFavorite: i === 3, favoriteType: i === 3 ? 'permanent' : 'none', favoriteExpiry: null
}));
const data = { activeTab: 'links', linkSort: 'recent', items, projects: NAMES, projectColors: {}, promptMemos: [], promptCategories: [] };

async function open(browser, options) {
  const context = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...options });
  await context.route(u => u.origin !== new URL(BASE).origin, route => route.abort());
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(BASE); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync);
  await page.evaluate(([k, v]) => { localStorage.clear(); localStorage.setItem(k, JSON.stringify(v)); }, [KEY, data]);
  await page.goto(BASE); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync);
  await page.locator('#deckTrack .card').first().waitFor();
  return { context, page, errors };
}

for (const [engine, launcher] of [['chromium', chromium], ['webkit', webkit]]) {
  let browser;
  try { browser = await launcher.launch(); } catch (e) { if (engine === 'chromium') throw e; console.log(`SKIP ${engine}が入っていない`); continue; }
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
      const { context, page, errors } = await open(browser, { viewport, isMobile: true, hasTouch: true });
      const at = `${engine} ${viewport.width}`;
      const name = () => page.locator('#drawerName').innerText();
      const height = () => page.locator('#drawerSheet').evaluate(el => el.getBoundingClientRect().height);
      assert.equal(await page.locator('#ql-density').count(), 0, `${at}: 表示の切り替えが残っている`);
      assert.equal(await name(), 'ぜんぶ');

      // 上に並んだ札は、シートを開かずに1回で絞れる。選んだ札は見える所まで動く
      const chip = key => page.locator(`#drawerStrip [data-strip="${key}"]`);
      await chip('旅行').click(); assert.equal(await name(), '旅行');
      assert.equal(await page.locator('#lib .item').count(), 8, `${at}: 上の札で絞れない`);
      assert.equal(await page.locator('#drawerStrip [aria-pressed="true"]').count(), 1);
      await page.waitForFunction(() => { const s = document.querySelector('#drawerStrip').getBoundingClientRect(), c = document.querySelector('#drawerStrip [aria-pressed="true"]').getBoundingClientRect(); return c.left >= s.left - 1 && c.right <= s.right + 1; });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${at}: 札の列で画面が横に広がる`);
      await page.locator('#drawerClear').click(); assert.equal(await name(), 'ぜんぶ');

      await page.locator('#drawerOpen').click();
      assert.deepEqual((await page.locator('#dTags .tag').evaluateAll(els => els.map(e => e.dataset.drawer))).sort(), [...NAMES].sort(), `${at}: 引き出しが揃わない`);
      assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H2', `${at}: 開いただけでキーボードが出る`);
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('#drawerSheet .sheet-foot *')].every(e => e.getBoundingClientRect().right <= innerWidth)), true, `${at}: 下の段がはみ出す`);
      const h = await height(), tileH = await page.locator('#dTags .tag').first().evaluate(el => el.offsetHeight);
      await page.locator('#dFind').fill('ai');
      assert.equal(await page.locator('#dTags .tag:visible').count(), 2, `${at}: 名前で絞れない`);
      assert.equal(await height(), h, `${at}: 名前で絞るとシートが揺れる`);
      assert.equal(await page.locator('#dTags .tag:visible').first().evaluate(el => el.offsetHeight), tileH, `${at}: 札が伸びる`);
      await page.locator('#dFind').fill('ない名前'); assert.equal(await page.locator('#dNone').isVisible(), true);
      await page.locator('#dFind').fill('AIツ'); await page.locator('#dFind').press('Enter');

      assert.equal(await page.locator('#drawerSheet').evaluate(el => el.open), false);
      assert.equal(await name(), 'AIツール'); assert.equal(await page.locator('#drawerCount').innerText(), '8件');
      assert.equal(await page.locator('#lib .item').count(), 8, `${at}: 該当するリンクだけにならない`);
      assert.equal(await page.locator('#deck').isVisible(), false, `${at}: めくるが残る`);
      const y = await page.locator('#drawerBar').evaluate(el => el.getBoundingClientRect().top);
      await page.locator('#center').evaluate(el => { el.scrollTop = 500; });
      assert.ok(Math.abs(await page.locator('#drawerBar').evaluate(el => el.getBoundingClientRect().top) - y) < 1, `${at}: スクロールでボタンが動く`);

      await page.locator('#drawerClear').click();
      assert.equal(await name(), 'ぜんぶ'); assert.equal(await page.locator('#deck').isVisible(), true, `${at}: めくるが戻らない`);
      // 「さっと」で見ていても、絞ったときに見えない条件を残さない
      await page.locator('.kinds [data-kind="deep"]').click();
      await page.locator('#drawerOpen').click(); await page.locator('#dMoods [data-drawer="UNOPENED"]').click();
      assert.equal(await page.locator('#drawerCount').innerText(), '38件'); assert.equal(await page.locator('#lib .item').count(), 38);
      await page.locator('#drawerOpen').click(); await page.locator('#dMoods [data-drawer="FAV"]').click(); assert.equal(await page.locator('#lib .item').count(), 1);
      await page.locator('#drawerOpen').click(); await page.locator('#dTags [data-drawer="しごと"]').click();
      await page.locator('#drawerOpen').click(); await page.locator('#dSort').selectOption('oldest');
      assert.equal(await page.locator('#lib .item').first().getAttribute('id'), 'item-l42', `${at}: 並び順が効かない`);
      await page.locator('#drawerOpen').click(); await page.locator('#drawerSheet [data-org-open]').click();
      assert.deepEqual(await page.evaluate(() => [document.querySelector('#drawerSheet').open, document.querySelector('#catSheet').open]), [false, true]);
      await page.locator('#catMenu [data-org-done]').click(); assert.equal(await name(), 'しごと');
      assert.deepEqual(errors, []); await context.close(); console.log(`PASS ${at}`);
    }
    const { context, page, errors } = await open(browser, { viewport: { width: 1366, height: 768 } });
    await page.locator('[data-rail="cat:まなび"]').click();
    assert.equal(await page.locator('#drawerBar').isVisible(), false, 'PCにスマホのボタンが出る');
    assert.equal(await page.locator('#deck').isVisible(), true, 'PCでめくるが消えた');
    assert.deepEqual(errors, []); await context.close(); console.log(`PASS ${engine} PC`);
  } finally { await browser.close(); }
}
