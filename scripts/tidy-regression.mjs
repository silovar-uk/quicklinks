// 管理の「分類の整理」:空の削除・まとめる・新しい名前・元に戻す・再読み込み後の保持
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE_URL = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';
const SHOTS = process.env.VISUAL_QA_DIR || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const now = Date.now();
const counts = { '未分類': 3, 'デザイン': 9, 'デザイン参考': 2, 'AI': 12, 'Ａ Ｉ': 1, 'スタジアムのイベント演出と来場者体験': 2, '読みもの': 5, 'レシピ': 1, '旅行': 2, '音楽': 4, 'ゲーム': 3, '開発': 7, 'マーケ': 1 };
let n = 0;
const items = Object.entries(counts).flatMap(([name, c]) => Array.from({ length: c }, () => {
  const at = new Date(now - ++n * 3600e3).toISOString();
  return { id: 'l' + n, title: `${name}について書かれた少し長めの記事タイトル ${n}`, url: 'https://example.com/' + n, projectName: name, description: '説明', addedAt: at, updatedAt: at, clickCount: 0, clickHistory: [] };
}));
const projects = ['空A', ...Object.keys(counts), '空B', '空"C<b>'];
const fixture = { items, projects, projectColors: { 空A: { bg: '#fff', text: '#111', border: '#aaa' } }, promptMemos: [{ id: 'p1', title: 'P', body: 'b', categoryName: 'X' }], promptCategories: ['X', '使っていない'] };

const browser = await chromium.launch();
try {
  for (const [device, options] of [['mobile', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }], ['desktop', { viewport: { width: 1280, height: 900 } }]]) {
    const context = await browser.newContext(options), page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(BASE_URL);
    await page.evaluate(v => localStorage.setItem('quick-links-mobile-localstorage-v1', JSON.stringify(v)), fixture);
    await page.reload();
    await page.locator('#deckTrack .card').first().waitFor({ state: 'attached' });
    const data = () => page.evaluate(() => JSON.parse(JSON.stringify({ projects: state.projects, colors: state.projectColors, cats: state.promptCategories, of: Object.fromEntries(state.items.map(i => [i.id, i.projectName])) })));
    const shot = async name => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/tidy-${device}-${name}.png` }); };
    const pick = name => page.locator(`[data-tidy-pick="${name}"]`).check();
    // 赤い地のボタンは白い文字
    const white = async sel => assert.deepEqual(await page.locator(sel).evaluate(b => [getComputedStyle(b).backgroundColor, getComputedStyle(b).color]), ['rgb(180, 35, 44)', 'rgb(255, 255, 255)'], sel);
    const before = await data();

    if (device === 'mobile') { await page.locator('#drawerOpen').click(); await page.locator('#drawerSheet [data-org-open]').click(); await page.locator('#catMenu [data-tidy-open]').click(); }
    else await page.locator('[data-rail="manage"]').click();
    await page.locator('#tidy h3').waitFor();
    assert.ok(await page.evaluate(() => document.querySelector('#tidy').compareDocumentPosition(document.querySelector('#manageSync')) & 4), '管理のいちばん上にある');
    await shot('top');

    // 空の削除:外したものは残る。元に戻すと並びも色も戻る
    await page.locator('[data-tidy-empty="空B"]').click();
    await page.locator('[data-tidy-delete]').click();
    let d = await data();
    assert.ok(!d.projects.includes('空A') && !d.projects.includes('空"C<b>') && d.projects.includes('空B'));
    await page.locator('#tidy [data-tidy-undo]').click();
    assert.deepEqual(await data(), before, '削除を戻すと元どおり');

    // ほぼ同じ名前
    await page.locator('[data-tidy-pair="0"]').click();
    await page.waitForTimeout(400);
    await shot('pair');
    await page.locator('#tidyGo').click();
    d = await data();
    assert.equal(Object.values(d.of).filter(x => x === 'AI').length, 13);
    await page.locator('#toast button').click();
    assert.deepEqual(await data(), before, '知らせの「元に戻す」でも戻る');

    // 3つを新しい名前へ
    for (const name of ['レシピ', '旅行', 'デザイン参考']) await pick(name);
    await page.waitForTimeout(2500);
    await page.locator('[data-tidy-pick="レシピ"]').scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => { const b = document.querySelector('[data-tidy-merge]'), r = b.getBoundingClientRect(); return [0.1, 0.5, 0.95].every(x => b.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2))); }), 'まとめるボタンに何も重ならない');
    await shot('picked');
    await page.locator('[data-tidy-merge]').click();
    await page.locator('[name="tidyTo"][value="other"]').check();
    assert.ok(await page.locator('#tidyGo').isDisabled(), '名前が空なら押せない');
    await page.locator('#tidyOther input').fill('くらし');
    await page.locator('#tidyOther .is-new').click();
    await white('#tidyGo');
    await shot('sheet');
    await page.locator('#tidyGo').click();
    d = await data();
    assert.equal(Object.values(d.of).filter(x => x === 'くらし').length, 5);
    assert.ok(!d.projects.includes('旅行') && d.projects.includes('くらし'));
    await shot('done');
    await page.locator('#tidy [data-tidy-undo]').click();
    assert.deepEqual(await data(), before, '新しい名前も残らない');

    // 1つを既存の引き出しへ。読み直しても残る
    await pick('レシピ');
    await page.locator('[data-tidy-merge]').click();
    await shot('find');
    await page.locator('#tidyOther input').fill('げーむ');
    assert.deepEqual(await page.locator('#tidyOther [data-finder-name]').evaluateAll(b => b.map(x => x.dataset.finderName)), ['ゲーム'], 'ひらがなでもカタカナの名前が見つかる');
    await page.locator('#tidyOther input').fill('読み');
    await shot('found');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#tidyOther .finder-chosen b').innerText(), '読みもの');
    await white('#tidyGo');
    await page.locator('#tidyGo').click();
    await page.waitForTimeout(600);
    await page.reload();
    await page.locator('#deckTrack .card').first().waitFor({ state: 'attached' });
    d = await data();
    assert.equal(Object.values(d.of).filter(x => x === '読みもの').length, 6);
    assert.ok(!d.projects.includes('レシピ'));

    // 検索結果の一括移動も、同じ欄で探して選ぶ
    await page.evaluate(() => { U.query = 'マーケ'; openBulkSearch(false); });
    await page.locator('#bulkTarget input').fill('開');
    await shot('bulk');
    await page.locator('#bulkTarget [data-finder-name="開発"]').click();
    await white('[data-bulk-apply]');
    await page.locator('[data-bulk-apply]').click();
    assert.equal(Object.values((await data()).of).filter(x => x === '開発').length, 8);
    await page.evaluate(() => { U.query = ''; render(); });

    // プロンプト側
    await page.locator(device === 'mobile' ? '#manageButton' : '[data-rail="manage"]').click();
    await page.locator('[data-tidy-kind="prompts"]').click();
    await page.locator('[data-tidy-delete]').click();
    assert.deepEqual((await data()).cats, ['X']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#center').scrollWidth <= document.querySelector('#center').clientWidth), '横にはみ出さない');
    assert.deepEqual(errors, []);
    await context.close();
    console.log(device, 'PASS');
  }
} finally { await browser.close(); }
