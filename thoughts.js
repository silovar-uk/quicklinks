/* Quick Links — capture thoughts separately; browse links and thoughts together. */
(() => {
  'use strict';

  const NOTE_KEY = 'quicklinks-thoughts-v1';
  const SETTINGS_KEY = 'quicklinks-discovery-v1';
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  };
  const saveLocal = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  const byId = id => document.getElementById(id);
  const h = value => String(value ?? '').replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const stamp = value => {
    const ms = new Date(value || 0).getTime();
    return Number.isFinite(ms) ? ms : 0;
  };
  const dateLabel = value => value ? new Date(value).toLocaleDateString('ja-JP') : '日付不明';
  const age = value => Math.max(0, Math.floor((Date.now() - stamp(value)) / 86400000));
  const ago = value => {
    const n = age(value);
    return n === 0 ? '今日' : n === 1 ? '昨日' : n < 60 ? n + '日前' : n < 365 ? Math.floor(n / 30) + 'か月前' : Math.floor(n / 365) + '年前';
  };
  const validModes = ['mixed', 'links', 'thoughts'];
  const validPeriods = ['all', 'month', 'quarter', 'year'];
  const tagKey = v => String(v || '').normalize('NFKC').toLocaleLowerCase('ja').trim();
  // Match the existing Quick Links search: hiragana and katakana share a search key.
  const thoughtSearchKey = v => tagKey(v).replace(/[ぁ-ゖ]/g,c=>String.fromCharCode(c.charCodeAt(0)+0x60));
  const cleanTag = v => String(v || '').normalize('NFKC').trim().replace(/^#+/,'').trim().replace(/\s+/g, ' ').slice(0,24);
  const normalizeTags = values => {
    const out = [], seen = new Set();
    for (const v of Array.isArray(values) ? values : []) {
      const tag = cleanTag(v), key = tagKey(tag);
      if (key && !seen.has(key)) {out.push(tag);seen.add(key)}
      if (out.length >= 8) break;
    }
    return out;
  };
  const thoughtTags = n => normalizeTags(n?.tags);
  const hasTag = (n, tag) => thoughtTags(n).some(t=>tagKey(t)===tagKey(tag));
  const matchesThought = (n, query) => {
    const q=thoughtSearchKey(query), text=thoughtSearchKey([n.body,taskTitle(n),...(n.history||[]).map(x=>x.text),...thoughtTags(n)].join(' '));
    if (q.startsWith('#') && q.length>1) return thoughtTags(n).some(tag=>thoughtSearchKey(tag).includes(q.slice(1)));
    return text.includes(q);
  };
  const availableTags = () => {
    const count = new Map();
    for (const n of notes) for (const tag of thoughtTags(n)) {
      const k=tagKey(tag), old=count.get(k);
      count.set(k,{tag:old?.tag||tag,count:(old?.count||0)+1,lastUsed:Math.max(old?.lastUsed||0,stamp(n.updated||n.created))});
    }
    return [...count.values()].sort((a,b)=>b.lastUsed-a.lastUsed || b.count-a.count || a.tag.localeCompare(b.tag,'ja'));
  };
  const tagButtons = n => thoughtTags(n).length ?
    '<div class="ql-thought-tags" aria-label="タグ">' +
    thoughtTags(n).slice(0,2).map(t=>'<button class="ql-thought-tag" type="button" data-thought-action="filter-tag" data-tag="'+h(t)+'" aria-label="タグ '+h(t)+' で絞り込む">#'+h(t)+'</button>').join('') +
    (thoughtTags(n).length>2?'<span class="ql-tag-more">+'+(thoughtTags(n).length-2)+'</span>':'') + '</div>' : '';
  let notes = read(NOTE_KEY, []);
  if (!Array.isArray(notes)) notes = [];
  let settings = {mode:'mixed', ratio:30, period:'all', ...read(SETTINGS_KEY, {})};
  if (!validModes.includes(settings.mode)) settings.mode = 'mixed';
  if (!validPeriods.includes(settings.period)) settings.period = 'all';
  settings.ratio = Math.max(0, Math.min(100, Number(settings.ratio) || 0));
  let listMode = 'all', editId = null, appending = false, taskEditId = null;
  let editTags = [], showTagOptions = false, selectedTag = '';

  let nowSection = null, composer = null, justDone = '', menuSeq = 0;
  const svg = (d,extra='') => '<svg viewBox="0 0 24 24" aria-hidden="true">'+extra+(d?'<path d="'+d+'"/>':'')+'</svg>';
  const SVG = {
    pen:svg('M5 19h4l10-10-4-4L5 15v4ZM13.5 6.5l4 4'),
    reply:svg('M4 5h16v11h-9l-5 4v-4H4Z'),
    check:svg('','<rect x="4" y="4" width="16" height="16" rx="2"/><path class="tick" d="m8 12.2 3 3 5-6"/>'),
    clock:svg('M12 8v4.5l3 2','<circle cx="12" cy="12" r="8"/>'),
    more:svg('','<circle class="f" cx="5" cy="12" r="1.5"/><circle class="f" cx="12" cy="12" r="1.5"/><circle class="f" cx="19" cy="12" r="1.5"/>')
  };
  const calm = () => typeof matchMedia==='function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 押した所から次の画面へ広げる。使えない環境では、すぐ切り替えるだけ
  function morph(from, run, target) {
    if (!from || typeof document.startViewTransition !== 'function' || document.visibilityState !== 'visible' || calm()) {run();return}
    from.style.viewTransitionName='ql-morph';
    const t=document.startViewTransition(()=>{from.style.viewTransitionName='';run();const el=target();if(el)el.style.viewTransitionName='ql-morph'});
    t.ready.catch(()=>{});
    t.finished.catch(()=>{}).finally(()=>{const el=target();if(el)el.style.viewTransitionName=''});
  }
  let order = [], position = 0, orderKey = '', dirty = true;

  const persistNotes = () => {
    saveLocal(NOTE_KEY, notes);
    dirty = true;
    window.dispatchEvent(new CustomEvent('quicklinks:thoughts-updated'));
  };
  const update = (id, fn) => {
    notes = notes.map(n => n.id === id ? fn(n) : n);
    persistNotes();
    refresh();
  };
  const refresh = () => {
    if (typeof render === 'function') render();
    if(readerId&&byId('ql-reader')?.open){const current=findNote(readerId);if(current)renderReader(current);else byId('ql-reader').close()}
  };
  const findNote = id => notes.find(n => n.id === id);
  const day = date => {
    const d = date || new Date();
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  };
  const validDay = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const d = new Date(value + 'T12:00:00');
    return Number.isFinite(d.getTime()) && day(d) === value;
  };
  const task = n => n && n.task && typeof n.task === 'object' ? n.task : null;
  const taskTitle = n => (task(n)?.title || n.body.split('\n').find(Boolean) || 'やること').trim();
  const dueText = n => {
    const d = task(n)?.dueOn;
    if (!validDay(d)) return '';
    return d < day() ? '期限超過 ' + d.slice(5).replace('-','/') : d === day() ? '今日が締切' : '締切 ' + d.slice(5).replace('-','/');
  };
  const reminderDue = n => {
    const t = task(n);
    return t?.status !== 'done' && !!t?.remindAt && stamp(t.remindAt) > 0 && stamp(t.remindAt) <= Date.now();
  };
  const taskSort = (a,b) => {
    const ad = task(a)?.status === 'done', bd = task(b)?.status === 'done';
    if (ad !== bd) return ad ? 1 : -1;
    const ar = reminderDue(a), br = reminderDue(b);
    if (ar !== br) return ar ? -1 : 1;
    const aa = validDay(task(a)?.dueOn) ? task(a).dueOn : '9999-12-31';
    const bb = validDay(task(b)?.dueOn) ? task(b).dueOn : '9999-12-31';
    return aa.localeCompare(bb) || stamp(b.created)-stamp(a.created);
  };
  const taskify = id => update(id, n => n.task ? n : ({
    ...n, task:{title:taskTitle(n), status:'open', dueOn:null, remindAt:null, completedAt:null},
    updated:new Date().toISOString()
  }));
  const toggleTask = id => {
    const n = findNote(id); if (!task(n)) return;
    const previous = n.task.status === 'done';
    justDone = previous ? '' : id;
    update(id, old => ({...old, task:{...old.task,status:previous?'open':'done',
      completedAt:previous?null:new Date().toISOString()},updated:new Date().toISOString()}));
    justDone = '';
    if (!previous && typeof toast === 'function') toast('完了しました', {
      action:{label:'元に戻す',fn:()=>toggleTask(id)},ms:5000
    });
  };
  function renderNow() {
    if (!nowSection) return;
    const pending = notes.filter(n => task(n)?.status === 'open').sort(taskSort);
    nowSection.hidden = byId('deck')?.hidden || !pending.length;
    if (nowSection.hidden) { nowSection.replaceChildren(); return; }
    const top = pending.slice(0,3);
    nowSection.innerHTML = '<div class="ql-now-heading"><b>今、気にすること <span class="n">' + pending.length +
      '</span></b><button class="btn quiet" type="button" data-ql-show-tasks>全部見る</button></div>' +
      '<div class="ql-now-items">' + top.map(n => '<div class="ql-now-item" data-thought-id="' + h(n.id) +
      '"><button type="button" class="ql-task-check" data-thought-action="task-toggle" aria-label="完了にする">'+SVG.check+'</button>' +
      '<button type="button" class="ql-now-main" data-thought-action="task-edit"><span>' + h(taskTitle(n)) +
      '</span>' + (reminderDue(n) ? '<small class="ql-task-alert">思い出す時刻です</small>' : dueText(n) ?
      '<small class="ql-task-date">' + h(dueText(n)) + '</small>' : '') +
      '</button></div>').join('') + '</div>';
  }
  function openTaskEditor(id) {
    const n=findNote(id); if (!task(n)) return;
    taskEditId=id;
    byId('ql-task-title').value=taskTitle(n);
    byId('ql-task-due').value=validDay(n.task.dueOn)?n.task.dueOn:'';
    const dt=n.task.remindAt && stamp(n.task.remindAt) ? new Date(n.task.remindAt) : null;
    const local=dt ? day(dt)+'T'+String(dt.getHours()).padStart(2,'0')+':'+String(dt.getMinutes()).padStart(2,'0') : '';
    byId('ql-task-remind').value=local;
    byId('ql-task-dialog').showModal();
  }
  function removeTask() {
    const id=taskEditId, n=findNote(id);
    if(!task(n)) return;
    const saved={...n.task};
    update(id,old=>({...old,task:null,updated:new Date().toISOString()}));
    byId('ql-task-dialog').close();taskEditId=null;
    if(typeof toast==='function') toast('やることから外しました', {
      action:{label:'元に戻す',fn:()=>update(id,old=>({...old,task:saved,updated:new Date().toISOString()}))},ms:5000
    });
  }
  function saveTaskEditor() {
    const n=findNote(taskEditId); if(!task(n))return;
    const title=byId('ql-task-title').value.trim(), due=byId('ql-task-due').value;
    const input=byId('ql-task-remind').value;
    if(!title) {byId('ql-task-title').focus();return}
    if(due && !validDay(due)){byId('ql-task-due').focus();return}
    const reminder=input ? new Date(input) : null;
    if(input && (!reminder || !Number.isFinite(reminder.getTime()))) {byId('ql-task-remind').focus();return}
    update(taskEditId,old=>({...old,task:{...old.task,title,dueOn:due||null,
      remindAt:reminder?reminder.toISOString():null},updated:new Date().toISOString()}));
    byId('ql-task-dialog').close(); taskEditId=null;
  }
  function importNotes(imported,mode='merge') {
    if (!Array.isArray(imported)) return;
    if (mode==='replace') {
      const nextIds=new Set(imported.map(x=>x.id));
      notes.filter(x=>!nextIds.has(x.id)).forEach(x=>window.QuickLinksSync?.recordDeletion('thoughts',x.id));
      notes=imported.map(x=>({...x}));
    }
    else {
      const m=new Map(notes.map(n=>[n.id,n]));
      imported.forEach(n=>{
        if(!n || typeof n.id!=='string'||!n.id)return;
        const old=m.get(n.id);
        if (!old || stamp(n.updated||n.created)>stamp(old.updated||old.created)) m.set(n.id,{...n});
      });
      notes=[...m.values()];
    }
    persistNotes();refresh();
  }
  const activeNotes = () => notes.filter(n => !n.done && task(n)?.status !== 'done' && (!n.snooze || stamp(n.snooze) <= Date.now()));
  function withinPeriod(value) {
    if (settings.period === 'all') return true;
    if (!stamp(value)) return false;
    const d = age(value);
    return settings.period === 'month' ? d >= 23 && d <= 37
      : settings.period === 'quarter' ? d >= 76 && d <= 104
      : d >= 335 && d <= 395;
  }

  function seededRandom(seed) {
    let x = seed >>> 0;
    return () => {
      x += 0x6D2B79F5;
      let t = x;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hash(text) {
    let out = 2166136261;
    for (const c of text) { out ^= c.charCodeAt(0); out = Math.imul(out, 16777619); }
    return out >>> 0;
  }
  function shuffle(items, random) {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function mixedOrder(linkIds, thoughtIds, ratio, random) {
    const links = [...linkIds].map(id => ({kind:'link', id}));
    const thoughts = shuffle(thoughtIds, random).map(id => ({kind:'thought', id}));
    const result = [];
    while (links.length || thoughts.length) {
      const n = Math.min(10, links.length + thoughts.length);
      let thoughtCount = Math.min(thoughts.length, Math.round(n * ratio / 100));
      const linkCount = Math.min(links.length, n - thoughtCount);
      thoughtCount = Math.min(thoughts.length, n - linkCount);
      result.push(...shuffle([...links.splice(0, linkCount), ...thoughts.splice(0, thoughtCount)], random));
    }
    return result;
  }
  function isMixed(U) {
    return U?.view === 'links' && U?.drawer === 'ALL' && U?.kind === 'all'
      && (settings.mode === 'thoughts' || settings.period !== 'all'
        || (settings.mode === 'mixed' && activeNotes().some(n => withinPeriod(n.created))));
  }
  // View-only state: never included in synced thought records.
  const expandedThoughts = new Set();
  const READER_KEY = 'quicklinks-reader-ui-v1';
  let readerPrefs = {font:17, ...read(READER_KEY,{})};
  readerPrefs.font = Math.max(14, Math.min(24, Number(readerPrefs.font)||17));
  delete readerPrefs.density; // 以前の「表示:コンパクト/ゆったり」の設定は使わない
  let readerId=null, readerOrigin=null, readerObserver=null, previewFrame=0;
  const historyOf = n => Array.isArray(n?.history)?n.history:[];
  const countText = s => Array.from(String(s??'')).length;
  const noteLength = n => countText(n.body)+historyOf(n).reduce((sum,x)=>sum+countText(x.text),0);
  const noteMeta = n => '本文・追記 '+noteLength(n).toLocaleString('ja-JP')+'文字'+(historyOf(n).length?' · 追記'+historyOf(n).length+'件':'');
  const plainThought = n => [String(n.body??''),...historyOf(n).map(x=>'【追記 '+dateLabel(x.created)+'】\n'+String(x.text??''))].join('\n\n');
  function previewTools(n,deck=false) {
    const expanded=!deck&&expandedThoughts.has(n.id);
    return '<div class="ql-preview-tools"><span class="ql-preview-count">'+h(noteMeta(n))+'</span>'+
      (!deck?'<button type="button" class="ql-expand" data-thought-action="expand" aria-expanded="'+expanded+'"'+(expanded?'':' hidden')+'>'+(expanded?'折りたたむ ↑':'続きを読む ↓')+'</button>':'')+
      '<button type="button" class="ql-read" data-thought-action="read"><span class="ql-read-label">全文を読む</span> ↗</button></div>';
  }
  function saveReaderPrefs() {try {saveLocal(READER_KEY,readerPrefs)}catch{}}
  function measurePreviews() {
    previewFrame=0;
    const cards=document.querySelectorAll('.ql-thought-card,.ql-thought-item');
    const measurements=[];
    for(const card of cards){
      const body=card.querySelector('.ql-preview-body');
      if(!body||!body.clientHeight||!body.clientWidth)continue;
      const expanded=card.classList.contains('ql-is-expanded');
      const clipped=!expanded && body.scrollHeight>body.clientHeight+1;
      const append=card.querySelector('.ql-preview-append');
      const appendClipped=!!append&&append.scrollHeight>append.clientHeight+1;
      measurements.push({card,expanded,clipped,appendClipped});
    }
    for(const {card,expanded,clipped,appendClipped} of measurements){
      card.classList.toggle('ql-is-clipped',clipped);
      const toggle=card.querySelector('.ql-expand');
      if(toggle)toggle.hidden=!expanded&&!clipped&&!appendClipped;
      const label=card.querySelector('.ql-read-label');
      if(label)label.textContent=clipped||appendClipped||card.dataset.hasHistory==='true'?'全文を読む':'読む';
    }
  }
  function queuePreviewMeasure(){
    if(typeof requestAnimationFrame!=='function'||previewFrame)return;
    previewFrame=requestAnimationFrame(measurePreviews);
  }
  function observePreviews(){
    if(typeof ResizeObserver==='function'&&!readerObserver){
      readerObserver=new ResizeObserver(queuePreviewMeasure);
      for(const id of ['lib','deckTrack','mResults']){const el=byId(id);if(el)readerObserver.observe(el)}
    }
    queuePreviewMeasure();
  }
  function setExpanded(card,id){
    const expanded=!expandedThoughts.has(id);
    if(expanded)expandedThoughts.add(id);else expandedThoughts.delete(id);
    // Update matching cards in place: preserve scroll and focused controls.
    for(const item of document.querySelectorAll('.ql-thought-item')){
      if(item.dataset.thoughtId!==id)continue;
      item.classList.toggle('ql-is-expanded',expanded);
      const b=item.querySelector('.ql-expand');
      if(b){b.hidden=false;b.setAttribute('aria-expanded',String(expanded));b.textContent=expanded?'折りたたむ ↑':'続きを読む ↓'}
    }
    if(!expanded&&card.getBoundingClientRect().top<0)card.scrollIntoView({block:'start'});
    queuePreviewMeasure();
  }
  function readerDialog(){
    let d=byId('ql-reader');
    if(d)return d;
    d=document.createElement('dialog');d.id='ql-reader';d.className='ql-reader';
    d.setAttribute('aria-labelledby','ql-reader-title');
    d.innerHTML='<header class="ql-reader-header"><div><h2 id="ql-reader-title" tabindex="-1">思ったこと</h2><p id="ql-reader-meta"></p></div><button type="button" class="btn" data-reader="close" aria-label="読書モードを閉じる">閉じる ×</button></header>'+
      '<div class="ql-reader-toolbar"><button type="button" class="btn quiet" data-reader="smaller" aria-label="文字を小さく">A−</button><output id="ql-reader-size"></output><button type="button" class="btn quiet" data-reader="larger" aria-label="文字を大きく">A＋</button><span class="ql-reader-spacer"></span><button type="button" class="btn quiet" data-reader="copy">全文コピー</button><button type="button" class="btn quiet" data-reader="edit">編集</button><button type="button" class="btn quiet" data-reader="append">追記</button></div>'+
      '<progress id="ql-reader-progress" max="100" value="0" aria-label="読書の進捗"></progress>'+
      '<div class="ql-reader-scroll" id="ql-reader-scroll" tabindex="0" aria-label="本文"><article id="ql-reader-content" class="ql-reader-content"></article></div>'+
      '<footer class="ql-reader-footer"><span id="ql-reader-status" role="status"></span><button class="btn quiet" type="button" data-reader="close">一覧に戻る</button></footer>';
    document.body.append(d);
    d.addEventListener('click',async e=>{
      const b=e.target.closest('[data-reader]');if(!b)return;
      const a=b.dataset.reader,n=findNote(readerId);
      if(a==='close'){d.close();return}
      if(a==='smaller'||a==='larger'){
        readerPrefs.font=Math.max(14,Math.min(24,readerPrefs.font+(a==='larger'?1:-1)));
        saveReaderPrefs();applyReaderFont();return;
      }
      if(!n)return;
      if(a==='copy'){
        try{await navigator.clipboard.writeText(plainThought(n));byId('ql-reader-status').textContent='全文をコピーしました'}
        catch{byId('ql-reader-status').textContent='コピーできませんでした。本文を選択してコピーしてください。'}
      }
      if(a==='edit'||a==='append')openEditor(n.id,a==='append');
    });
    d.addEventListener('close',()=>{
      const origin=readerOrigin;readerOrigin=null;readerId=null;
      if(!origin)return;
      const candidate=origin.trigger?.isConnected?origin.trigger: Array.from(document.querySelectorAll('[data-thought-id],[data-id]')).find(el=>(el.dataset.thoughtId||el.dataset.id)===origin.id&&el.closest('#'+origin.root))?.querySelector('[data-thought-action="read"]');
      if(candidate?.isConnected)candidate.focus({preventScroll:true});
      for(const [el,top,left] of origin.scroll)if(el.isConnected){el.scrollTop=top;el.scrollLeft=left}
      window.scrollTo(origin.x,origin.y);
    });
    byId('ql-reader-scroll').addEventListener('scroll',updateReaderProgress,{passive:true});
    d.addEventListener('keydown',e=>{
      if(e.isComposing||e.keyCode===229||e.ctrlKey||e.metaKey||e.altKey)return;
      const sc=byId('ql-reader-scroll');
      if(!['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(e.key))return;
      if(e.target.closest('input,textarea,select'))return;
      e.preventDefault();
      const amount={ArrowDown:48,ArrowUp:-48,PageDown:sc.clientHeight*.85,PageUp:-sc.clientHeight*.85}[e.key];
      if(e.key==='Home')sc.scrollTop=0;else if(e.key==='End')sc.scrollTop=sc.scrollHeight;else sc.scrollTop+=amount;
    });
    return d;
  }
  function updateReaderProgress(){
    const sc=byId('ql-reader-scroll'),p=byId('ql-reader-progress');
    if(!sc||!p)return;
    const max=sc.scrollHeight-sc.clientHeight;
    p.value=max>0?Math.max(0,Math.min(100,100*sc.scrollTop/max)):100;
  }
  function applyReaderFont(){
    const content=byId('ql-reader-content');
    if(!content)return;
    content.style.setProperty('--ql-reader-font',readerPrefs.font+'px');
    byId('ql-reader-size').textContent=readerPrefs.font+'px';
    requestAnimationFrame(updateReaderProgress);
  }
  function renderReader(n){
    const content=byId('ql-reader-content');
    if(!content)return;
    byId('ql-reader-meta').textContent=dateLabel(n.created)+' · '+noteMeta(n);
    content.innerHTML='<section><h3>最初の記録</h3><div class="ql-reader-text">'+h(n.body)+'</div></section>'+
      historyOf(n).map((x,i)=>'<section class="ql-reader-history"><h3>追記 '+(i+1)+' · '+h(dateLabel(x.created))+'</h3><div class="ql-reader-text">'+h(x.text)+'</div></section>').join('')+
      (thoughtTags(n).length?'<p class="ql-reader-tags">'+thoughtTags(n).map(t=>'#'+h(t)).join('　')+'</p>':'');
    applyReaderFont();
  }
  function openThoughtReader(id,trigger){
    const n=findNote(id);if(!n)return false;
    const d=readerDialog();
    const root=trigger?.closest('#deckTrack,#lib,#mResults')?.id||'lib';
    const scroll=[];
    for(let el=trigger;el;el=el.parentElement){if(el.scrollHeight>el.clientHeight||el.scrollWidth>el.clientWidth)scroll.push([el,el.scrollTop,el.scrollLeft])}
    readerOrigin={id,trigger,root,scroll,x:window.scrollX,y:window.scrollY};
    readerId=id;renderReader(n);byId('ql-reader-status').textContent='';
    if(d.open)return true;
    morph(trigger?.closest?.('.ql-thought-item,.ql-thought-card'),()=>{
      if(!d.open)d.showModal();
      byId('ql-reader-scroll').scrollTop=0;
      byId('ql-reader-title').focus({preventScroll:true});updateReaderProgress();
    },()=>byId('ql-reader'));
    return true;
  }
  function readCurrentThought(){
    const current=order[position];
    if(!isMixed(U)||current?.kind!=='thought')return false;
    return openThoughtReader(current.id,byId('deckTrack')?.children[position]?.querySelector('[data-thought-action="read"]'));
  }
  // 短い言葉ほど大きく組む。長いものは、行数が入るよう字を小さくする
  function voiceSize(text) {
    const s=String(text||'').trim(), lines=s.split('\n').length, len=[...s].length;
    return len<=36&&lines<=3?'is-short':len<=76&&lines<=4?'is-mid':'is-long';
  }
  function thoughtDeckHtml(n, i, cur) {
    const latest = Array.isArray(n.history) ? n.history[n.history.length-1] : null;
    const t = task(n);
    // やることの名前が本文の書き出しと同じなら、くり返さない
    const sub = t ? [String(n.body).trim().startsWith(taskTitle(n))?'':taskTitle(n),dueText(n)].filter(Boolean).join(' · ') : '';
    return '<article class="card ql-thought-card '+voiceSize(n.body) + (i===cur?' is-current':'') +
      '" data-id="' + h(n.id) + '" data-has-history="'+(historyOf(n).length>0)+'" data-index="' + i + '" aria-label="' + (i+1) + '枚目、思ったこと">' +
      '<div class="card-meta">'+SVG.pen+'<span class="src">思ったこと</span><span class="card-reason">' + h(ago(n.created)) + 'に残した</span>' +
      (t?'<span class="mood">やること</span>':'')+'</div>' +
      '<div class="ql-deck-preview"><button type="button" class="ql-deck-read-body" data-thought-action="read" aria-label="思ったことを読む"><span class="card-title text clamp3 ql-preview-body">' + h(n.body) + '</span></button></div>' +
      previewTools(n,true) +
      (sub ? '<p class="ql-task-subtitle">' + h(sub)+'</p>':'') +
      '<div class="card-actions">' +
      (t?'<button class="btn primary" type="button" data-thought-action="task-toggle">' +
      (t.status==='done'?'再開':'タスク完了')+'</button><button class="btn" type="button" data-thought-action="task-edit">期限・通知</button>' :
      '<button class="btn primary" type="button" data-thought-action="taskify">＋ やることにする</button>') +
      '<button class="btn quiet" type="button" data-thought-action="later">あとで</button>' +
      '<button class="btn quiet" type="button" data-thought-action="append">追記</button></div></article>';
  }

function renderMixedDeck({U, mk, cardHtml, findLink, markShown}) {
    if (!isMixed(U)) return false;
    const links = settings.mode === 'thoughts' ? [] : mk.order.filter(id => {
      const item = findLink(id);
      return item && !item.archived && withinPeriod(item.addedAt);
    });
    const thoughts = settings.mode === 'links' ? [] :
      activeNotes().filter(n => withinPeriod(n.created)).map(n => n.id);
    const key = [settings.mode,settings.period,settings.ratio,
      mk.order.length,mk.order[0],mk.order[mk.order.length-1],
      thoughts.join(','),new Date().toDateString()].join('|');
    if (dirty || key !== orderKey) {
      const random = seededRandom(hash(key));
      order = settings.mode === 'links' ? links.map(id => ({kind:'link',id}))
        : settings.mode === 'thoughts' ? shuffle(thoughts,random).map(id => ({kind:'thought',id}))
        : mixedOrder(links,thoughts,settings.ratio,random);
      position = Math.min(position,Math.max(0,order.length - 1));
      orderKey = key; dirty = false;
    }
    const track = byId('deckTrack');
    byId('deckCount').textContent = order.length ? `今日の束 ${position+1} / ${order.length}` : '';
    const make = i => order[i].kind === 'thought'
      ? thoughtDeckHtml(findNote(order[i].id),i,position)
      : cardHtml(findLink(order[i].id),i,position,mk.mem);
    const body = typeof deckCards === 'function' ? deckCards(order.length,position,i=>order[i].id,make) : order.map((_,i)=>make(i)).join('');
    track.innerHTML = body + (order.length
      ? '<div class="card-end">今日の束はここまで。<br>また違う順番で出会えます。</div>'
      : '<div class="card-end">この条件の束はありません。</div>');
    const current = track.children[position];
    if (current) track.scrollLeft = current.offsetLeft - 16;
    if (order[position]?.kind === 'link') markShown(order[position].id);
    byId('deckPrev').disabled = position <= 0;
    byId('deckNext').disabled = !order.length || position >= order.length-1;
    document.querySelectorAll('.kinds [data-kind]').forEach(b =>
      b.setAttribute('aria-pressed',String(b.dataset.kind === U.kind)));
    return true;
  }
  function markCurrent(index) {
    position = Math.min(Math.max(0,index),Math.max(0,order.length - 1));
    if (typeof fillDeck === 'function' && fillDeck(position)) observePreviews();
    byId('deckTrack').querySelectorAll('.card').forEach((c,i) =>
      c.classList.toggle('is-current',i === position));
    byId('deckCount').textContent = order.length ? `今日の束 ${position+1} / ${order.length}` : '';
    byId('deckPrev').disabled = position <= 0;
    byId('deckNext').disabled = !order.length || position >= order.length-1;
    if (order[position]?.kind === 'link' && typeof markShown === 'function') markShown(order[position].id);
    return position;
  }
  function setPos(index,smooth=true) {
    const pos = markCurrent(index);
    const track = byId('deckTrack'), card = track.children[pos];
    if (card) track.scrollTo({left:card.offsetLeft-16,
      behavior:smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto'});
  }
  function handleDeckCard(event,card,setPosition) {
    if (!card.classList.contains('ql-thought-card')) return false;
    const id = card.dataset.id, action = event.target.closest('[data-thought-action]')?.dataset.thoughtAction;
    if (action) {
      event.preventDefault();
      if (action === 'read') {openThoughtReader(id,event.target.closest('[data-thought-action]'));return true}
      if (action === 'done') update(id, n => ({...n,done:true,updated:new Date().toISOString()}));
      if (action === 'taskify') taskify(id);
      if (action === 'task-toggle') toggleTask(id);
      if (action === 'task-edit') openTaskEditor(id);
      if (action === 'later') update(id, n => ({...n,snooze:new Date(Date.now()+14*86400000).toISOString()}));
      if (action === 'append') openEditor(id,true);
    } else setPosition(Number(card.dataset.index));
    return true;
  }

  function thoughtItemHtml(n) {
    const latest=Array.isArray(n.history)?n.history[n.history.length-1]:null;
    const t=task(n), done=t?.status==='done', adds=historyOf(n).length, menu='ql-menu-'+(++menuSeq);
    const act=(name,icon,label,extra='')=>'<button class="ta" type="button" data-thought-action="'+name+'"'+extra+'>'+icon+'<span>'+label+'</span></button>';
    return '<article class="item ql-thought-item'+(expandedThoughts.has(n.id)?' ql-is-expanded':'')+(justDone===n.id?' is-just-done':'')+'" data-has-history="'+(adds>0)+'" data-thought-id="' + h(n.id) + '">' +
      '<span class="av av-me" aria-hidden="true">'+SVG.pen+'</span>' +
      '<div class="item-main ql-thought-open">' +
      '<span class="item-meta"><span class="src">思ったこと</span><span title="'+h(dateLabel(n.created))+'">' + h(ago(n.created)) +
      '</span>' + (n.done?'<span>見返し終了</span>':'') + '</span>' +
      '<div class="item-title clamp6 ql-preview-body">' + h(n.body) + '</div>' +
      (latest?'<div class="item-desc clamp3 ql-preview-append"><b>追記</b>'+h(latest.text)+'</div>':'') +
      '</div>' + previewTools(n) + tagButtons(n) +
      (t?'<div class="ql-task-line"><button type="button" class="ql-task-check" aria-pressed="'+done+'" data-thought-action="task-toggle" aria-label="' +
      (done?'タスクを再開':'タスクを完了')+'">' + SVG.check +
      '</button><span class="' + (done?'ql-task-done':'') + '">' + h(taskTitle(n)) + '</span>' +
      (dueText(n)?'<span class="ql-task-date">'+h(dueText(n))+'</span>':'') +
      (reminderDue(n)?'<span class="ql-task-alert">リマインド</span>':'') + '</div>':'') +
      '<div class="item-foot ql-thought-foot">' +
      act('append',SVG.reply,'追記'+(adds?' '+adds:'')) +
      (t?act('task-edit',SVG.clock,'期限・通知'):act('taskify',SVG.check,'やること',' aria-label="やることにする"')) +
      act('edit',SVG.pen,'編集') +
      '<button class="ta ta-more" type="button" popovertarget="'+menu+'" style="anchor-name:--'+menu+'" aria-label="ほかの操作">'+SVG.more+'</button>' +
      '<div class="ta-menu" id="'+menu+'" popover style="position-anchor:--'+menu+'">' +
      (!t?'<button type="button" data-thought-action="toggle">'+(n.done?'また見返す':'見返し終了にする')+'</button>':'') +
      '<button type="button" class="danger" data-thought-action="delete">削除</button></div>' +
      '</div></article>';
  }

function renderLibrary({U,state,itemHtml}) {
    const root = byId('lib'), head = byId('libHead');
    renderNow();
    if (!root || !head) return;
    const normal = U.view === 'links' && U.drawer === 'ALL' && U.kind === 'all' && !U.query.trim();
    // PCで1列の流れにするのは「思ったこと」と「やること」だけ。リンクが混ざる一覧は、多く見渡せる複数列のまま
    root.classList?.toggle?.('is-feed', normal);
    root.classList?.toggle?.('is-notes', normal && (listMode === 'thoughts' || listMode === 'tasks'));
    if (composer) {
      composer.hidden = !normal || listMode === 'links';
      byId('ql-quick-input').placeholder = listMode === 'tasks' ? 'やることを書く' : 'いま、なに思った？';
      composer.classList.toggle('is-notes', listMode !== 'all');
      composer.classList.toggle('is-task-list', listMode === 'tasks');
      syncComposer();
    }
    const toolbar = byId('ql-list-toggle');
    if (toolbar) toolbar.hidden = !normal;
    if (U.query.trim()) selectedTag='';
    const tagBar = byId('ql-tag-filter');
    if (tagBar) {
      const available = availableTags();
      tagBar.hidden = !(normal && listMode === 'thoughts' && available.length);
      if (!tagBar.hidden) {
        tagBar.innerHTML = '<label for="ql-tag-filter-select">タグで絞る</label>' +
          '<select id="ql-tag-filter-select" aria-label="思ったことをタグで絞り込む">' +
          '<option value="">すべてのタグ</option>' +
          available.map(x=>'<option value="'+h(x.tag)+'"'+(tagKey(x.tag)===tagKey(selectedTag)?' selected':'')+'>'+h(x.tag)+' ('+x.count+')</option>').join('') +
          '</select>' + (selectedTag?'<button class="btn quiet" type="button" data-clear-tag>解除 ×</button>':'');
      }
    }
    if (U.query.trim()) {
      const query = U.query.trim().toLocaleLowerCase();
      if (/^https?:\/\//i.test(query)) return;
      const matches = notes.filter(n => matchesThought(n, query));
      if (!matches.length) return;
      root.querySelector('.empty')?.remove();
      const count = parseInt(byId('libCount').textContent,10) || 0;
      byId('libCount').textContent = (count + matches.length) + '件';
      const block = document.createElement('div');
      block.innerHTML = `<div class="group-head">思ったこと <span class="n">${matches.length}件</span></div>
        <div class="grid">${matches.map(thoughtItemHtml).join('')}</div>`;
      root.append(block);return;
    }
    if (!normal) return;
    const links = state.items.filter(x => !x.archived);
    const includeLinks = listMode === 'all' || listMode === 'links', includeThoughts = listMode === 'all' || listMode === 'thoughts';
    if (listMode === 'links') {
      byId('libTitle').textContent = 'リンク';
      byId('libCount').textContent = links.length + '件';
      return;
    }
    const visibleNotes = selectedTag && listMode === 'thoughts' ? notes.filter(n=>hasTag(n,selectedTag)) : notes;
    const records = [
      ...(includeLinks ? links.map(item => ({kind:'link',date:stamp(item.addedAt),item})) : []),
      ...(includeThoughts ? visibleNotes.map(item => ({kind:'thought',date:stamp(item.created),item})) : []),
      ...(listMode === 'tasks' ? notes.filter(task).map(item => ({kind:'thought',date:stamp(item.created),item})) : [])
    ];
    let sort = state.linkSort;
    if (!['recent','oldest','title'].includes(sort)) sort='recent';
    records.sort((a,b) => listMode === 'tasks' ? taskSort(a.item,b.item) : sort === 'title'
      ? String(a.kind==='link' ? a.item.title||'' : a.item.body||'').localeCompare(String(b.kind==='link' ? b.item.title||'' : b.item.body||''),'ja')
      : sort === 'oldest' ? a.date-b.date : b.date-a.date);
    byId('libTitle').textContent = listMode === 'tasks' ? 'やること' : listMode === 'thoughts' ? '思ったこと' : 'ぜんぶ';
    byId('libCount').textContent = records.length + '件';
    const select = byId('sortSelect');
    select.hidden = listMode === 'tasks';
    select.innerHTML = [['recent','新しい順'],['oldest','古い順'],['title','名前順']]
      .map(([v,t])=>`<option value="${v}"${v===sort?' selected':''}>${t}</option>`).join('');
    if (!records.length) {root.innerHTML=selectedTag ? '<div class="empty"><b>該当するメモがありません</b>タグの絞り込みを解除してください。</div>' : '<div class="empty"><b>まだありません</b>上の保存ボタンから追加できます。</div>';return}
    if (listMode === 'tasks') {
      root.innerHTML='<div class="grid ql-task-list">'+records.map(e=>thoughtItemHtml(e.item)).join('')+'</div>';
      return;
    }
    // 描くのは直近1か月分から(件数は全件)。絞り方は ui.js の一覧と同じ
    const page = typeof pageList === 'function'
      ? pageList(records,'mixed-'+listMode+'-'+selectedTag,{idOf:e=>e.item.id,dateOf:sort==='recent' ? e=>e.date||0 : null})
      : {list:records,more:''};
    if (sort === 'recent' || sort === 'oldest') {
      const groups = new Map(), total = new Map();
      const labelOf = e => {const d=e.date ? new Date(e.date) : null;return d ? `${d.getFullYear()}年${d.getMonth()+1}月` : '日付不明'};
      for (const e of records) {const k=labelOf(e);total.set(k,(total.get(k)||0)+1)}
      for (const e of page.list) {
        const label = labelOf(e);
        if (!groups.has(label)) groups.set(label,[]);
        groups.get(label).push(e);
      }
      root.innerHTML = [...groups.entries()].map(([date,items])=>
        `<div class="month">${h(date)}に保存 <span class="n">${total.get(date)}件</span></div>
        <div class="grid">${items.map(e=>e.kind==='link'?itemHtml(e.item):thoughtItemHtml(e.item)).join('')}</div>`).join('') + page.more;
    } else root.innerHTML = `<div class="grid" style="margin-top:12px">${page.list.map(e=>e.kind==='link'?itemHtml(e.item):thoughtItemHtml(e.item)).join('')}</div>${page.more}`;
  }

  function renderMobileSearch(query) {
    const root = byId('mResults');
    if (!root || !query || /^https?:/i.test(query)) return;
    const needle = query.trim().toLocaleLowerCase();
    const matches = notes.filter(n => matchesThought(n, needle));
    if (!matches.length) return;
    root.querySelector('.empty')?.remove();
    const group = document.createElement('div');
    group.innerHTML = `<div class="group-head">思ったこと <span class="n">${matches.length}件</span></div>
      <div class="grid">${matches.map(thoughtItemHtml).join('')}</div>`;
    root.append(group);
  }

  function renderTagEditor() {
    const selected=byId('ql-tag-selected'), options=byId('ql-tag-options'), input=byId('ql-tag-input');
    if (!selected || !options || !input) return;
    const picker=byId('ql-tag-picker'), toggle=byId('ql-tag-toggle');
    if (picker) picker.hidden=!showTagOptions;
    if (toggle) {toggle.disabled=editTags.length>=8;toggle.setAttribute('aria-expanded',String(showTagOptions));}
    selected.innerHTML=editTags.map(t=>'<button class="ql-tag-selected" type="button" data-remove-tag="'+h(t)+'" aria-label="'+h(t)+'を外す">#'+h(t)+' <span aria-hidden="true">×</span></button>').join('');
    const q=tagKey(input.value), all=availableTags();
    const choices=all.filter(x=>!editTags.some(t=>tagKey(t)===tagKey(x.tag)) && (!q || tagKey(x.tag).includes(q))).slice(0,8);
    const candidate=cleanTag(input.value);
    const canCreate=!!candidate && !editTags.some(t=>tagKey(t)===tagKey(candidate)) && !all.some(x=>tagKey(x.tag)===tagKey(candidate));
    options.innerHTML=choices.map(x=>'<button type="button" data-add-tag="'+h(x.tag)+'">#'+h(x.tag)+'</button>').join('')+
      (canCreate&&editTags.length<8?'<button type="button" data-add-new>＋「'+h(candidate)+'」を作成</button>':'')+
      (!choices.length&&!canCreate?'<span class="ql-tag-empty">候補がありません</span>':'');
    options.hidden=!showTagOptions || editTags.length>=8;
    input.disabled=editTags.length>=8;
    byId('ql-tag-count').textContent=editTags.length+'/8';
  }
  function addEditorTag(value) {
    const tag=cleanTag(value);
    if (!tag || editTags.length>=8 || editTags.some(t=>tagKey(t)===tagKey(tag))) return;
    const existing=availableTags().find(x=>tagKey(x.tag)===tagKey(tag));
    editTags=normalizeTags([...editTags,existing?.tag||tag]);
    byId('ql-tag-input').value='';
    showTagOptions=editTags.length<8;
    renderTagEditor();
    if (showTagOptions) byId('ql-tag-input').focus();
  }
  function applyTagFilter(value) {
    selectedTag=value||'';
    listMode='thoughts';
    if (typeof U !== 'undefined') {U.view='links';U.drawer='ALL';U.kind='all';U.query='';U.active=-1}
    const search=byId('searchInput');if(search) search.value='';
    const sheet=byId('searchSheet');if(sheet?.open) sheet.close();
    byId('ql-list-toggle')?.querySelectorAll('[data-ql-list]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.qlList==='thoughts')));
    refresh();
    byId('libHead')?.scrollIntoView({block:'start',behavior:'smooth'});
  }
  function openEditor(id=null,append=false) {
    editId=id;appending=append;
    const n=findNote(id);
    editTags=thoughtTags(n);showTagOptions=false;
    byId('ql-tag-input').value='';
    byId('ql-tag-edit').hidden=append;
    renderTagEditor();
    byId('ql-thought-title').textContent=append?'追記する':id?'思ったことを編集':'思ったことを残す';
    byId('ql-thought-input').value=append?'':n?.body||'';
    byId('ql-thought-input').placeholder=append?'その後、どう思った？':'未来の自分に残したいこと';
    byId('ql-thought-task-wrap').hidden=append||!!task(n);
    byId('ql-thought-task-flag').checked=false;
    byId('ql-thought-dialog').showModal();
    byId('ql-thought-input').focus();
  }
  function newNote(body,tags,makeTask) {
    return {id:'thought-'+Date.now()+'-'+Math.random().toString(36).slice(2),
      body,tags:normalizeTags(tags),created:new Date().toISOString(),history:[],done:false,
      ...(makeTask ? {task:{title:body.split('\n').find(Boolean).slice(0,100),status:'open',dueOn:null,remindAt:null,completedAt:null}} : {})};
  }

  /* ---------- 一覧の上の書く欄 ---------- */
  const DRAFT_KEY = 'quicklinks-thought-draft-v1';
  let quickTask = false, quickTagsOpen = false;
  // 末尾に並べた「#名前」だけをタグにする。文の途中の # は本文のまま残す
  function splitTags(text) {
    const m = String(text).match(/^([\s\S]*?\S)((?:\s+[#＃][^\s#＃]+)+)\s*$/);
    if (!m) return {body:String(text).trim(),tags:[]};
    return {body:m[1].trim(),tags:normalizeTags(m[2].trim().split(/\s+/).map(x=>x.replace(/^[#＃]/,'')))};
  }
  function syncComposer() {
    if (!composer) return;
    const input=byId('ql-quick-input'), parsed=splitTags(input.value);
    const asTask=quickTask||composer.classList.contains('is-task-list');
    composer.classList.toggle('has-text',!!input.value.trim());
    byId('ql-quick-save').disabled=!parsed.body;
    byId('ql-quick-task').setAttribute('aria-pressed',String(asTask));
    byId('ql-quick-tag').setAttribute('aria-expanded',String(quickTagsOpen));
    byId('ql-quick-picked').innerHTML=parsed.tags.map(t=>'<span class="ql-thought-tag">#'+h(t)+'</span>').join('');
    const list=byId('ql-quick-tags');
    list.hidden=!quickTagsOpen;
    if(quickTagsOpen){
      const left=availableTags().filter(x=>!parsed.tags.some(t=>tagKey(t)===tagKey(x.tag))).slice(0,8);
      list.innerHTML=left.length?left.map(x=>'<button type="button" class="ql-thought-tag" data-quick-tag="'+h(x.tag)+'">#'+h(x.tag)+'</button>').join(''):'<span class="ql-tag-empty">文の最後に「#名前」と書くとタグになります</span>';
    }
    if (!(typeof CSS!=='undefined'&&CSS.supports?.('field-sizing','content'))) {input.style.height='auto';input.style.height=Math.min(input.scrollHeight,280)+'px'}
  }
  function quickSave() {
    const input=byId('ql-quick-input'), {body,tags}=splitTags(input.value);
    if (!body) return;
    const note=newNote(body,tags,quickTask||composer.classList.contains('is-task-list'));
    const before=notes;
    notes=[...notes,note];
    try {persistNotes()} catch (error) {
      notes=before;
      if (typeof toast==='function') toast('保存できませんでした。書いた内容は欄に残しています',{ms:5000});
      return;
    }
    input.value='';quickTask=false;quickTagsOpen=false;
    try {localStorage.removeItem(DRAFT_KEY)} catch {}
    if (matchMedia('(max-width:899px)').matches) input.blur();
    refresh();syncComposer();
    const el=byId('lib').querySelector('[data-thought-id="'+note.id+'"]');
    if (el&&!calm()) {
      const height=el.offsetHeight;
      el.animate([{height:0,opacity:0,overflow:'clip'},{height:height+'px',opacity:1,overflow:'clip'}],{duration:260,easing:'cubic-bezier(.2,.8,.2,1)'});
      el.querySelector('.av')?.animate([{scale:.4},{scale:1}],{duration:320,easing:'cubic-bezier(.2,1.4,.4,1)'});
    }
    if (!calm()) composer.querySelector('.av svg')?.animate([{translate:'0 0',rotate:'0deg'},{translate:'5px -7px',rotate:'18deg',offset:.4},{translate:'0 0',rotate:'0deg'}],{duration:360,easing:'cubic-bezier(.2,.8,.2,1)'});
    if (typeof toast==='function') toast(note.task?'やることに入れました':'残しました',{action:{label:'取り消す',fn:()=>{
      window.QuickLinksSync?.recordDeletion('thoughts',note.id);
      notes=notes.filter(n=>n.id!==note.id);persistNotes();refresh();
      if(!input.value){input.value=body+tags.map(t=>' #'+t).join('');quickTask=!!note.task;syncComposer()}
    }},ms:5000});
  }
  function initComposer() {
    composer=document.createElement('form');composer.id='ql-quick';composer.className='ql-quick';
    composer.setAttribute('aria-label','思ったことを書く');
    composer.innerHTML='<span class="av av-me" aria-hidden="true">'+SVG.pen+'</span><div class="ql-quick-main">'+
      '<textarea id="ql-quick-input" rows="1" placeholder="いま、なに思った？" aria-label="思ったこと"></textarea>'+
      '<div class="ql-quick-picked" id="ql-quick-picked" aria-live="polite"></div>'+
      '<div class="ql-quick-tags" id="ql-quick-tags" role="group" aria-label="タグの候補" hidden></div>'+
      '<div class="ql-quick-tools"><button type="button" class="ta" id="ql-quick-tag" aria-controls="ql-quick-tags" aria-expanded="false"><b aria-hidden="true">#</b><span>タグ</span></button>'+
      '<button type="button" class="ta" id="ql-quick-task" aria-pressed="false">'+SVG.check+'<span>やること</span></button>'+
      '<button type="submit" class="btn primary" id="ql-quick-save" disabled>残す</button></div></div>';
    byId('ql-tag-filter').after(composer);
    const input=byId('ql-quick-input');
    if(!input){composer=null;return}
    try {input.value=localStorage.getItem(DRAFT_KEY)||''} catch {}
    input.addEventListener('input',()=>{
      try {input.value?localStorage.setItem(DRAFT_KEY,input.value):localStorage.removeItem(DRAFT_KEY)} catch {}
      syncComposer();
    });
    input.addEventListener('keydown',e=>{
      if(e.isComposing||e.keyCode===229)return;
      if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();quickSave()}
    });
    // スマホ:キーボードに隠れる前に、欄を画面の上へ寄せる
    input.addEventListener('focus',()=>{
      if(!matchMedia('(max-width:899px)').matches)return;
      const center=byId('center'),bar=byId('drawerBar');
      center.scrollTop+=composer.getBoundingClientRect().top-center.getBoundingClientRect().top-(bar?.offsetHeight||0)-8;
    });
    // 欄を縮めるのは、押した指が離れてから。先に縮めると下の行がずれて、押したものに当たらない
    let pressing=false;
    const settle=()=>{if(!pressing&&!composer.contains(document.activeElement))composer.classList.remove('is-open')};
    document.addEventListener('pointerdown',()=>{pressing=true},true);
    for(const type of ['pointerup','pointercancel'])document.addEventListener(type,()=>{pressing=false;setTimeout(settle,0)},true);
    composer.addEventListener('focusin',()=>composer.classList.add('is-open'));
    composer.addEventListener('focusout',()=>setTimeout(settle,0));
    // 道具を押しても、入力欄からフォーカスを外さない(キーボードが閉じない)
    composer.addEventListener('pointerdown',e=>{if(e.target.closest('.ql-quick-tools,.ql-quick-tags'))e.preventDefault()});
    composer.addEventListener('mousedown',e=>{if(e.target.closest('.ql-quick-tools,.ql-quick-tags'))e.preventDefault()});
    // 書く欄が全部見えたらボタンを丸く縮め、全部隠れたら戻す。境目を1か所にすると、そこで指を止めたときに行き来してちらつく。
    // Safariは見張り(IntersectionObserver)の知らせが届かないことがあるため、スクロールのたびに位置を直接測る
    const center=byId('center');
    let checking=false;
    const checkSeen=()=>{
      checking=false;
      const q=composer.getBoundingClientRect(),c=center.getBoundingClientRect();
      if(!q.height||q.bottom<=c.top||q.top>=c.bottom)document.body.classList.remove('is-quick-seen');
      else if(q.top>=c.top-2&&q.bottom<=c.bottom+2)document.body.classList.add('is-quick-seen');
    };
    const queueSeen=()=>{if(!checking){checking=true;requestAnimationFrame(checkSeen)}};
    center.addEventListener('scroll',queueSeen,{passive:true});
    window.addEventListener('resize',queueSeen);
    if(typeof IntersectionObserver==='function')new IntersectionObserver(queueSeen,{root:center,threshold:[0,.98]}).observe(composer);
    queueSeen();
    composer.addEventListener('submit',e=>{e.preventDefault();quickSave()});
    composer.addEventListener('click',e=>{
      const tag=e.target.closest('[data-quick-tag]');
      if(tag){input.value=input.value.trimEnd()+' #'+tag.dataset.quickTag;input.dispatchEvent(new Event('input'));input.focus();return}
      if(e.target.closest('#ql-quick-tag')){quickTagsOpen=!quickTagsOpen;syncComposer();return}
      if(e.target.closest('#ql-quick-task')){quickTask=!quickTask;syncComposer()}
    });
  }
  function saveEditor() {
    const value=byId('ql-thought-input').value.trim();
    if (!value) return;
    if (!appending && showTagOptions && byId('ql-tag-input').value.trim()) addEditorTag(byId('ql-tag-input').value);
    const makeTask=!appending && byId('ql-thought-task-flag').checked;
    if (editId && findNote(editId)) {
      notes=notes.map(n=>n.id!==editId?n:appending
        ? {...n,history:[...(n.history||[]),{text:value,created:new Date().toISOString()}],updated:new Date().toISOString()}
        : {...n,body:value,tags:normalizeTags(editTags),task:makeTask && !n.task ? {title:value.split('\n').find(Boolean).slice(0,100),status:'open',dueOn:null,remindAt:null,completedAt:null} : n.task,updated:new Date().toISOString()});
    } else notes.push(newNote(value,editTags,makeTask));
    persistNotes();byId('ql-thought-dialog').close();refresh();
  }
  function onListClick(e) {
    const target=e.target.closest('[data-thought-id]');
    if (!target)return;
    e.stopPropagation();
    const id=target.dataset.thoughtId;
    const trigger=e.target.closest('[data-thought-action]');
    const action=trigger?.dataset.thoughtAction;
    if(!action){
      if(e.target.closest('.ql-thought-open')&&!target.classList.contains('ql-is-expanded')&&!window.getSelection()?.toString()){
        openThoughtReader(id,target.querySelector('[data-thought-action="read"]'));
      }
      return;
    }
    if(action==='read'){openThoughtReader(id,trigger);return}
    if(action==='expand'){setExpanded(target,id);return}
    if(action==='filter-tag'){applyTagFilter(e.target.closest('[data-tag]')?.dataset.tag);return}
    if(action==='edit')openEditor(id);
    else if(action==='taskify')taskify(id);
    else if(action==='task-toggle')toggleTask(id);
    else if(action==='task-edit')openTaskEditor(id);
    else if(action==='append')openEditor(id,true);
    else if(action==='toggle')update(id,n=>({...n,done:!n.done,updated:new Date().toISOString()}));
    else if(action==='delete' && confirm('この記録を削除しますか？')){
      window.QuickLinksSync?.recordDeletion('thoughts',id);
      notes=notes.filter(n=>n.id!==id);persistNotes();refresh();
    }
  }

  function init() {
    const deck=byId('deck'),head=deck?.querySelector('.deck-head');
    if(!deck||!head)return;
    // Capture remains separate: neither editor offers a link/notes type switch.
    const entry=document.createElement('div');entry.className='ql-save-entry';
    entry.innerHTML='<button type="button" class="btn" id="ql-add-link">＋ リンクを保存</button><button type="button" class="btn primary" id="ql-add-thought">＋ 思ったことを残す</button>';
    // PCでは「めくる」の見出しと同じ行に置き、一覧を上へ詰める
    const deckNav=head.querySelector?.('.deck-nav');
    if(deckNav)deckNav.before(entry);else deck.parentNode.insertBefore(entry,deck);
    nowSection=document.createElement('section');nowSection.id='ql-now';nowSection.className='ql-now';
    nowSection.setAttribute('aria-label','今、気にすること');nowSection.hidden=true;deck.parentNode.insertBefore(nowSection,deck);
    nowSection.addEventListener('click',e=>{
      if(e.target.closest('[data-ql-show-tasks]')){listMode='tasks';renderListButtons();refresh();byId('libHead')?.scrollIntoView({block:'start',behavior:'smooth'});return}
      onListClick(e);
    });
    byId('ql-add-link').onclick=()=>byId('addButton')?.click();
    byId('ql-add-thought').onclick=()=>openEditor();

    // One original card carousel. Filters are tucked away in a small disclosure.
    const filter=document.createElement('details');filter.className='ql-filter-panel';
    filter.innerHTML=`<summary>表示：<span id="ql-filter-summary">リンク＋思ったこと</span> <span class="ql-filter-hint">調整</span></summary>
      <div class="ql-discovery-tools">
        <label>表示対象<select id="ql-discovery-mode"><option value="mixed">リンク＋思ったこと</option><option value="links">リンクだけ</option><option value="thoughts">思ったことだけ</option></select></label>
        <label>保存した時期<select id="ql-discovery-period"><option value="all">すべて</option><option value="month">1か月前</option><option value="quarter">3か月前</option><option value="year">1年前</option></select></label>
        <label id="ql-ratio-label">思ったことの割合 <output id="ql-ratio-value"></output><input type="range" min="0" max="100" step="10" id="ql-ratio"></label>
      </div><p class="ql-filter-caption">「さっと」「じっくり」や個別の引き出しでは、従来どおりリンクだけを表示します。</p>`;
    head.after(filter);
    const mode=byId('ql-discovery-mode'),period=byId('ql-discovery-period'),ratio=byId('ql-ratio');
    mode.value=settings.mode;period.value=settings.period;ratio.value=settings.ratio;
    const changed=()=>{
      settings={mode:mode.value,period:period.value,ratio:Number(ratio.value)};
      saveLocal(SETTINGS_KEY,settings);dirty=true;position=0;
      byId('ql-filter-summary').textContent=mode.options[mode.selectedIndex].textContent;
      byId('ql-ratio-value').textContent=settings.ratio+'%';
      byId('ql-ratio-label').hidden=mode.value!=='mixed';
      refresh();
    };
    mode.onchange=changed;period.onchange=changed;ratio.onchange=changed;
    byId('ql-filter-summary').textContent=mode.options[mode.selectedIndex].textContent;
    byId('ql-ratio-value').textContent=settings.ratio+'%';
    byId('ql-ratio-label').hidden=mode.value!=='mixed';

    const listToggle=document.createElement('div');
    listToggle.id='ql-list-toggle';listToggle.className='ql-list-toggle';
    listToggle.setAttribute('role','group');listToggle.setAttribute('aria-label','一覧の表示対象');
    listToggle.innerHTML='<button type="button" data-ql-list="all">すべて</button><button type="button" data-ql-list="links">リンク</button><button type="button" data-ql-list="thoughts">思ったこと</button><button type="button" data-ql-list="tasks">やること</button>';
    byId('sortSelect').before(listToggle);
    listToggle.addEventListener('click',e=>{
      const button=e.target.closest('[data-ql-list]');if(!button)return;
      listMode=button.dataset.qlList;selectedTag='';renderListButtons();refresh();
    });
    const tagFilter=document.createElement('div');
    tagFilter.id='ql-tag-filter';tagFilter.className='ql-tag-filter';tagFilter.hidden=true;
    byId('libHead').after(tagFilter);
    tagFilter.addEventListener('change',e=>{
      if(e.target.id==='ql-tag-filter-select')applyTagFilter(e.target.value);
    });
    tagFilter.addEventListener('click',e=>{
      if(e.target.closest('[data-clear-tag]'))applyTagFilter('');
    });
    initComposer();
    byId('lib').addEventListener('click',onListClick);
    byId('mResults').addEventListener('click',onListClick);
    function renderListButtons() {
      listToggle.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.qlList===listMode)));
    }
    renderListButtons();

    const dialog=document.createElement('dialog');
    dialog.id='ql-thought-dialog';dialog.className='ql-thought-dialog';
    dialog.innerHTML='<form method="dialog" class="ql-thought-form"><h2 id="ql-thought-title">思ったことを残す</h2><textarea id="ql-thought-input" rows="5" required placeholder="未来の自分に残したいこと"></textarea>' +
      '<div id="ql-tag-edit" class="ql-tag-edit"><div class="ql-tag-heading"><span>タグ <small>任意・引き出しとは別</small></span><span id="ql-tag-count">0/8</span></div>' +
      '<div id="ql-tag-selected" class="ql-tag-selected-list"></div>' +
      '<button type="button" class="btn quiet ql-tag-toggle" id="ql-tag-toggle" aria-controls="ql-tag-picker" aria-expanded="false">＋ タグを追加</button>' +
      '<div id="ql-tag-picker" class="ql-tag-picker" hidden><div class="ql-tag-search"><input id="ql-tag-input" type="text" maxlength="24" autocomplete="off" enterkeyhint="done" placeholder="タグを探す・新しく作る" aria-label="タグを探す・新しく作る" aria-describedby="ql-tag-hint"><button type="button" class="btn quiet" id="ql-tag-add">追加</button></div>' +
      '<div id="ql-tag-options" class="ql-tag-options" role="group" aria-label="既存のタグ候補" hidden></div><small id="ql-tag-hint">Enterまたは「追加」でタグを確定</small></div></div>' +
      '<label class="ql-task-capture" id="ql-thought-task-wrap"><input type="checkbox" id="ql-thought-task-flag"> やることにする <small>期限はあとから設定</small></label><div class="ql-form-actions"><button type="button" class="btn" id="ql-cancel">やめる</button><button type="button" class="btn primary" id="ql-save">保存</button></div></form>';
    document.body.append(dialog);
    const fab=byId('ql-thought-fab');
    if(fab){
      fab.addEventListener('click',()=>{if(!dialog.open)openEditor();});
      fab.hidden=false;
    }
    byId('ql-tag-toggle').onclick=()=>{
      showTagOptions=!showTagOptions;
      if(!showTagOptions)byId('ql-tag-input').value='';
      renderTagEditor();
      if(showTagOptions)byId('ql-tag-input').focus();
    };
    byId('ql-tag-input').addEventListener('focus',()=>{showTagOptions=true;renderTagEditor()});
    byId('ql-tag-input').addEventListener('input',()=>{showTagOptions=true;renderTagEditor()});
    byId('ql-tag-input').addEventListener('keydown',e=>{
      if(e.isComposing||e.keyCode===229) return;
      if(e.key==='Enter'||e.key===','){e.preventDefault();addEditorTag(e.target.value)}
      if(e.key==='Escape' && showTagOptions){
        e.preventDefault();e.stopPropagation();showTagOptions=false;byId('ql-tag-input').value='';renderTagEditor();byId('ql-tag-toggle').focus();
      }
    });
    byId('ql-tag-add').onclick=()=>addEditorTag(byId('ql-tag-input').value);
    byId('ql-tag-selected').addEventListener('click',e=>{
      const b=e.target.closest('[data-remove-tag]');if(!b)return;
      editTags=editTags.filter(t=>tagKey(t)!==tagKey(b.dataset.removeTag));renderTagEditor();
    });
    byId('ql-tag-options').addEventListener('click',e=>{
      const b=e.target.closest('[data-add-tag],[data-add-new]');if(!b)return;
      addEditorTag(b.hasAttribute('data-add-new')?byId('ql-tag-input').value:b.dataset.addTag);
    });
    byId('ql-cancel').onclick=()=>dialog.close();
    byId('ql-save').onclick=saveEditor;
    const taskDialog=document.createElement('dialog');
    taskDialog.id='ql-task-dialog';taskDialog.className='ql-thought-dialog ql-task-dialog';
    taskDialog.innerHTML='<form method="dialog" class="ql-thought-form">' +
      '<h2>やることを調整</h2><label>やることの名前<input class="ql-task-field" id="ql-task-title" required maxlength="250"></label>' +
      '<label>締切（任意）<input class="ql-task-field" id="ql-task-due" type="date"></label>' +
      '<label>アプリ内リマインド（任意）<input class="ql-task-field" id="ql-task-remind" type="datetime-local"></label>' +
      '<p class="ql-task-hint">指定日時を過ぎたら、アプリを開いたときに表示します。端末へのプッシュ通知ではありません。</p>' +
      '<div class="ql-form-actions"><button type="button" class="btn quiet" id="ql-task-remove">やることを外す</button><button type="button" class="btn" id="ql-task-cancel">やめる</button>' +
      '<button type="button" class="btn primary" id="ql-task-save">保存</button></div></form>';
    document.body.append(taskDialog);
    byId('ql-task-cancel').onclick=()=>taskDialog.close();
    byId('ql-task-remove').onclick=removeTask;
    byId('ql-task-save').onclick=saveTaskEditor;
    byId('ql-task-title').addEventListener('keydown',e=>{
      if(e.key==='Enter'){e.preventDefault();saveTaskEditor()}
    });
    byId('ql-thought-input').addEventListener('keydown',e=>{
      if (e.isComposing || e.keyCode===229) return;
      if ((e.ctrlKey||e.metaKey)&&e.key==='Enter') {e.preventDefault();saveEditor()}
    });
    // Keep visibility synchronous with renderDeck: an observer would shift mobile scroll after restoration.
    const syncVisibility=()=>{
      entry.hidden=deck.hidden;
      filter.hidden=deck.hidden;
      renderNow();
    };
    window.QLThoughts.syncVisibility=syncVisibility;
    syncVisibility();
    window.addEventListener('storage',e=>{
      if(e.key===NOTE_KEY){const updated=read(NOTE_KEY,[]);notes=Array.isArray(updated)?updated:[];dirty=true;refresh()}
    });
    window.addEventListener('quicklinks:thoughts-apply',e=>{
      if(!Array.isArray(e.detail?.notes))return;
      notes=e.detail.notes.map(n=>({...n}));saveLocal(NOTE_KEY,notes);dirty=true;refresh();
    });
    window.addEventListener('focus',renderNow);
    setInterval(()=>{if(!document.hidden)renderNow()},60000);
    refresh();
  }

  window.QLThoughts={isMixed,renderMixedDeck:(args)=>{const result=renderMixedDeck(args);observePreviews();return result},renderLibrary:(args)=>{renderLibrary(args);observePreviews()},markCurrent,setPos,
    currentPos:()=>position,handleDeckCard,readCurrentThought,renderMobileSearch:(q)=>{renderMobileSearch(q);observePreviews()},
    exportNotes:()=>notes.map(n=>({...n})),importNotes};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);
  else init();
})();
