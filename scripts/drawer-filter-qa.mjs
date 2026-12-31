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
      const over = await page.evaluate(() => { const a = document.querySelector('#drawerStrip').getBoundingClientRect(), b = document.querySelector('.topbar').getBoundingClientRect(); return [a.right <= b.left + 1, b.height, document.querySelector('#drawerBar').offsetHeight]; });
      assert.ok(over[0] && over[1] === over[2], `${at}: 同期・管理のボタンが札に重なる ${over}`);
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
      await page.locator('#drawerOpen').click(); await page.locator('#dMoods [data-drawer="UNOPENED"]').click();
      assert.equal(await page.locator('#drawerCount').innerText(), '38件'); assert.equal(await page.locator('#lib .item').count(), 38);
      await page.locator('#drawerOpen').click(); await page.locator('#dMoods [data-drawer="FAV"]').click(); assert.equal(await page.locator('#lib .item').count(), 1);
      await page.locator('#drawerOpen').click(); await page.locator('#dTags [data-drawer="しごと"]').click();
      await page.locator('#drawerOpen').click(); await page.locator('#dSort').selectOption('oldest');
      assert.equal(await page.locator('#lib .item').first().getAttribute('id'), 'item-l42', `${at}: 並び順が効かない`);
      await page.locator('#drawerOpen').click(); await page.locator('#drawerSheet [data-org-open]').click();
      assert.deepEqual(await page.evaluate(() => [document.querySelector('#drawerSheet').open, document.querySelector('#catSheet').open]), [false, true]);
      await page.locator('#catMenu [data-org-done]').click(); assert.equal(await name(), 'しごと');

      // 札の長押し:絞らずに編集が重なって開き、直して閉じると「絞る」に戻る
      const sheets = () => page.evaluate(() => ['drawerSheet', 'actionSheet'].map(id => document.getElementById(id).open));
      const touch = (sel, type, dx = 0, dy = 0) => page.locator(sel).evaluate((el, [type, dx, dy]) => {
        const b = el.getBoundingClientRect();
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 77, pointerType: 'touch', button: type === 'pointermove' ? -1 : 0, clientX: b.x + b.width / 2 + dx, clientY: b.y + b.height / 2 + dy }));
      }, [type, dx, dy]);
      const tile = n => `#dTags [data-drawer="${n}"]`;
      await page.locator('#drawerOpen').click();
      await touch(tile('まなび'), 'pointerdown'); await touch(tile('まなび'), 'pointermove', 0, 30); await page.waitForTimeout(600);
      assert.deepEqual(await sheets(), [true, false], `${at}: スクロールで編集が開く`);
      await page.locator('#dFind').fill('ai');
      await touch(tile('AI記事'), 'pointerdown'); await page.waitForTimeout(600);
      assert.deepEqual(await sheets(), [true, true], `${at}: 長押しで編集が開かない`);
      assert.equal(await page.locator('#actionTitle').innerText(), 'AI記事');
      await touch(tile('AI記事'), 'pointerup');
      await page.locator('#actionMenu [data-org-action="cancel"]').evaluate(el => el.click());
      assert.deepEqual(await sheets(), [true, true], `${at}: 指を離しただけで編集のボタンが押される`);
      await page.waitForTimeout(400);
      await page.locator('#orgAlias').fill('ニュース'); await page.locator('#kanaEdit [type="submit"]').click();
      assert.deepEqual(await sheets(), [true, false], `${at}: 保存のあと「絞る」に戻らない`);
      assert.equal(await page.locator('#dFind').inputValue(), 'ai', `${at}: 探していた言葉が消える`);
      await page.locator('#dFind').fill('ニュース'); assert.equal(await page.locator('#dTags .tag:visible').count(), 1, `${at}: 足した別名で探せない`);
      await page.locator('#dFind').fill('');
      // いま絞っている引き出しの名前を変えても、絞ったまま。右クリックでも開く
      await page.locator(tile('しごと')).click({ button: 'right' }); 
      await page.locator('#orgName').fill('旅行'); await page.locator('#kanaEdit [type="submit"]').click();
      assert.match(await page.locator('#orgNameError').innerText(), /もうあります/, `${at}: 同じ名前を止めない`);
      await page.locator('#orgName').fill('お仕事'); await page.locator('#orgAlias').fill('業務'); await page.locator('#kanaEdit [type="submit"]').click();
      assert.deepEqual(await page.evaluate(() => [state.projects.includes('しごと'), categoryAliases('links', 'お仕事'), state.readings[readingId('links', 'お仕事')]?.value || '']), [false, '業務', ''], `${at}: 名前と別名を一度に保存できない`);
      assert.equal(await page.locator(tile('お仕事')).getAttribute('aria-pressed'), 'true', `${at}: 名前の変更が札に出ない`);
      assert.equal(await name(), 'お仕事');
      await page.locator(tile('旅行')).click(); assert.equal(await name(), '旅行', `${at}: 長押しのあと、ふつうに押せない`);
      // 一覧の上の札も長押しで直せる。「ぜんぶ」は対象外
      await touch('#drawerStrip [data-strip="ALL"]', 'pointerdown'); await page.waitForTimeout(600);
      assert.deepEqual(await sheets(), [false, false]);
      await touch('#drawerStrip [data-strip="旅行"]', 'pointerdown'); await page.waitForTimeout(600); await touch('#drawerStrip [data-strip="旅行"]', 'pointerup'); await page.waitForTimeout(400);
      await page.locator('#orgName').fill('たび'); await page.locator('#kanaEdit [type="submit"]').click();
      assert.equal(await name(), 'たび', `${at}: 上の札から名前を変えると絞り込みが外れる`);
      // 保存シート:書きかけのまま札を直せる。長押しでは保存されない
      const count = await page.evaluate(() => state.items.length);
      await page.evaluate(() => openLinkSheet({ url: 'https://qa-drawer.test/new', initialCat: 'まなび' }));
      await page.locator('#fNote').evaluate(el => { el.value = '書きかけ'; });
      const saveTag = n => `#fTags .tag[data-name="${n}"]`;
      await touch(saveTag('まなび'), 'pointerdown'); await page.mouse.move(5, 5); await page.waitForTimeout(600); await touch(saveTag('まなび'), 'pointerup'); await page.waitForTimeout(400);
      assert.equal((await sheets())[1], true, `${at}: 保存シートの札の長押しで編集が開かない`);
      await page.locator('#orgName').fill('勉強'); await page.locator('#kanaEdit [type="submit"]').click();
      assert.deepEqual(await page.evaluate(() => [document.querySelector('#linkSheet').open, F.cat, document.querySelector('#fNote').value, document.querySelector('#fUrl').value, state.items.length]), [true, '勉強', '書きかけ', 'https://qa-drawer.test/new', count], `${at}: 書きかけが残らない`);
      assert.equal(await page.locator(saveTag('勉強')).getAttribute('aria-selected'), 'true');
      // 統合しても保存シートは閉じず、選んでいた札はまとめた先へ移る
      await page.locator(saveTag('勉強')).click({ button: 'right' }); await page.locator('[data-org-action="merge"]').click();
      await page.locator('#tidyOther [data-finder-name="たび"]').click(); await page.locator('#tidyGo').click();
      assert.deepEqual(await page.evaluate(() => [document.querySelector('#linkSheet').open, F.cat, state.items.length]), [true, 'たび', count]);
      assert.deepEqual(errors, []); await context.close(); console.log(`PASS ${at}`);
    }
    const { context, page, errors } = await open(browser, { viewport: { width: 1366, height: 768 } });
    await page.locator('[data-rail="cat:まなび"]').click();
    assert.equal(await page.locator('#drawerBar').isVisible(), false, 'PCにスマホのボタンが出る');
    assert.equal(await page.locator('#deck').isVisible(), true, 'PCでめくるが消えた');
    assert.deepEqual(errors, []); await context.close(); console.log(`PASS ${engine} PC`);
  } finally { await browser.close(); }
}
