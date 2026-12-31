// 保存の見張り。引き出しを押した瞬間に小さな控えを端末へ書き、一覧へ書けたことを確かめてから消す。
// 控えが残っていれば「保存が終わっていない」と分かるので、次に開いたときに戻せる。
globalThis.SaveGuard = (() => {
  const KEY = 'quick-links-save-journal-v1';
  const read = () => { try { const x = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(x) ? x.filter(e => e && /^https?:\/\//.test(e.url)) : []; } catch { return []; } };
  const write = list => { try { if (list.length) localStorage.setItem(KEY, JSON.stringify(list.slice(-50))); else localStorage.removeItem(KEY); return true; } catch { return false; } };
  const same = (a, b) => canonicalUrl(a) === canonicalUrl(b);
  const startedAt = new Date().toISOString(); // この画面を開いた時刻。これより後の控えは、いま保存している途中のもの
  let failed = false;

  function begin(url, name) {
    if (!/^https?:\/\//.test(url) || findDuplicate(url)) return;
    write([...read().filter(e => !same(e.url, url)), { url, name: name || '未分類', at: new Date().toISOString() }]);
  }
  function drop(url) { write(read().filter(e => !same(e.url, url))); }
  // 画面の中の一覧ではなく、端末に実際に書かれた一覧と突き合わせる
  function settle() {
    const list = read();
    if (!list.length) return;
    let stored = [];
    try { stored = readRawLibrary()?.items || []; } catch { return; }
    const known = new Set(stored.filter(x=>!x.phrase).map(x => canonicalUrl(x.url)));
    const rest = list.filter(e => !known.has(canonicalUrl(e.url)));
    if (rest.length !== list.length) write(rest);
  }
  function bar(html) {
    let el = document.getElementById('saveGuardBar');
    if (!el) { el = document.createElement('div'); el.id = 'saveGuardBar'; el.setAttribute('role', 'alert'); document.body.appendChild(el); }
    el.hidden = !html; el.innerHTML = html || '';
  }
  function showFailed() {
    bar(`<b>まだ端末に保存できていません。この画面を閉じないでください。</b><br>端末の保存容量がいっぱいの可能性があります。先に控えを書き出してください。
      <div class="m-row"><button class="btn primary" type="button" data-save-export>控えを書き出す</button><button class="btn" type="button" data-save-retry>もう一度保存</button></div>`);
  }
  function showUnfinished() {
    settle();
    const n = read().filter(e => !(e.at >= startedAt) && !findDuplicate(e.url)).length;
    if (n) bar(`<b>保存が終わっていないリンクが${n}件あります。</b>
      <div class="m-row"><button class="btn primary" type="button" data-save-find>確認する</button><button class="btn" type="button" data-save-later>あとで</button></div>`);
  }
  // 控え・同期前のバックアップ・ページ情報の記録から、いまの一覧にないURLを集める。ここでは何も書き換えない
  function candidates() {
    const out = new Map(), gone = window.QuickLinksSync?.getMeta?.().tombstones?.links || {};
    const add = (url, title, name, at, from) => {
      const key = canonicalUrl(url);
      if (!/^https?:\/\//.test(url || '') || pendingUrl(url) || findDuplicate(url) || out.has(key)) return;
      out.set(key, { url, title: title || url, name: name || '未分類', at: at || '', from });
    };
    read().forEach(e => add(e.url, '', e.name, e.at, '保存の途中'));
    (window.QuickLinksSync?.linkBackups?.() || []).forEach(x => { if (!gone[x.id]) add(x.url, x.title, x.projectName, x.addedAt, '同期の控え'); });
    Object.entries(pageMetadataCache).forEach(([url, e]) => add(url, e?.data?.title, '', e?.savedAt, 'ページ情報の記録'));
    return [...out.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  const pendingUrl = url => /#recovery=/.test(url);
  function usage() { let n = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } return n * 2 / 1048576; }
  let found = [];
  function openFind() {
    let d = document.getElementById('saveFind');
    if (!d) { d = document.createElement('dialog'); d.id = 'saveFind'; document.body.appendChild(d); }
    found = candidates();
    d.innerHTML = `<h2>消えたリンクを探す</h2>
      <p>いまの一覧は${state.items.length}件、この端末の使用量は約${usage().toFixed(1)}MB（上限 約5MB）です。一覧の置き場所：${globalThis.LibraryStore?.mode === 'idb' ? '新しい場所' : 'これまでの場所'}。${found.length ? `一覧にないURLが${found.length}件見つかりました。自分で削除したものや、見ただけで保存しなかったものも混ざります。` : 'この端末の控えには、一覧にないURLは見つかりませんでした。'}</p>
      ${found.map((x, i) => `<div class="found"><b>${escapeHtml(x.title)}</b><small>${escapeHtml(x.url)}</small><small>${escapeHtml(x.from)}${x.at ? '・' + escapeHtml(new Date(x.at).toLocaleString('ja-JP')) : ''}・「${escapeHtml(x.name)}」</small>
        <div class="m-row"><button class="btn primary" type="button" data-save-restore="${i}">一覧に戻す</button>${x.from === '保存の途中' ? `<button class="btn" type="button" data-save-drop="${i}">この控えを捨てる</button>` : ''}</div></div>`).join('')}
      <div class="m-row"><button class="btn" type="button" data-save-close>閉じる</button></div>`;
    if (!d.open) d.showModal();
  }
  window.addEventListener('quicklinks-save-failed', () => { failed = true; showFailed(); setTimeout(() => { try { render(); } catch { /* 知らせは出ている */ } }); });
  window.addEventListener('quicklinks-saved', () => { settle(); if (failed) { failed = false; bar(''); } });
  document.addEventListener('click', e => {
    const t = e.target.closest?.('[data-save-export],[data-save-retry],[data-save-find],[data-save-later],[data-save-restore],[data-save-drop],[data-save-close]');
    if (!t) return;
    const d = t.dataset;
    if ('saveExport' in d) exportData();
    else if ('saveRetry' in d) { try { save(); render(); toast('端末に保存しました'); } catch { /* 帯を出したままにする */ } }
    else if ('saveFind' in d) { if (!failed) bar(''); openFind(); }
    else if ('saveLater' in d) bar('');
    else if ('saveClose' in d) document.getElementById('saveFind').close();
    else if ('saveDrop' in d) { drop(found[d.saveDrop].url); openFind(); }
    else { const x = found[d.saveRestore]; try { quickSaveUrl(x.url, x.name, { direct: true }); } catch { /* 帯で知らせる */ } openFind(); }
  });
  if (document.readyState === 'complete') setTimeout(showUnfinished, 300); else window.addEventListener('load', () => setTimeout(showUnfinished, 300));
  return { begin, settle };
})();
