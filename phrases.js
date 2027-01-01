'use strict';
// One link record per language and expression. Each example keeps its own source.
const QLPhrases = (() => {
  const clean = x => typeof x === 'string' ? x.trim() : '';
  const norm = s => clean(s).normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
  const key = p => JSON.stringify([p.quiz ? "quiz" : p.lang.split('-')[0],norm(p.quiz?p.examples[0].sentence:p.expression)]);
  const exampleKey = e => JSON.stringify([e.url,norm(e.sentence)]);
  function example(x) {
    const e = {};
    for (const k of ['sentence','translation','meaning','focus','tip','extra','extraJa','url']) {
      e[k] = clean(x?.[k]);
      if (e[k].length > (k === 'url' ? 4096 : 600)) throw Error(k+' が長すぎます');
    }
    if (!e.sentence || !e.translation || !e.meaning) throw Error('例文・和訳・意味が必要です');
    if (e.focus && !e.sentence.includes(e.focus)) throw Error('focus に文中の表記を指定してください');
    if (!!e.extra !== !!e.extraJa) throw Error('応用例と和訳はセットで入力してください');
    let url;
    try { url = new URL(e.url); } catch {}
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw Error('出典URLを確認してください');
    e.url = url.href;
    return e;
  }
  function normalize(x) {
    const expression = clean(x?.expression);
    let lang;
    try { lang = Intl.getCanonicalLocales(clean(x.lang))[0]; } catch {}
    if (!lang || !expression || expression.length > 120 || !Array.isArray(x.examples) || !x.examples.length)
      throw Error('言語・表現・例文を確認してください');
    const rating = ['known','again'].includes(x.rating) ? x.rating : '';
    return {lang,expression,...(x.quiz===true?{quiz:true}:{}),examples:x.examples.map(example),rating,ratedAt:rating && Number.isFinite(x.ratedAt) ? x.ratedAt : 0};
  }
  function field(x) {
    try { return {phrase:normalize(x)}; } catch { return {}; }
  }
  function merge(...values) {
    const ps = values.filter(Boolean).map(field).map(x=>x.phrase).filter(Boolean);
    if (!ps.length) return;
    const latest = ps.reduce((a,b)=>b.ratedAt>a.ratedAt?b:a);
    const map = new Map();
    for (const p of ps) for (const e of p.examples) if (!map.has(exampleKey(e))) map.set(exampleKey(e),e);
    return {...latest,examples:[...map.values()]};
  }
  function sentence(e) {
    const i = e.focus ? e.sentence.indexOf(e.focus) : -1;
    return i < 0 ? escapeHtml(e.sentence) : escapeHtml(e.sentence.slice(0,i))+'<mark>'+escapeHtml(e.focus)+'</mark>'+escapeHtml(e.sentence.slice(i+e.focus.length));
  }
  function card(item,i,cur,n=0) {
    const p=item.phrase, e=p.examples[n], count=p.examples.length;
    const label=p.rating==='known'?'覚えた':p.rating==='again'?'復習中':p.quiz?'クイズ':'例文';
    const side = answer => `<div class="ph-side${answer?' ph-back':''}"${answer?' inert aria-hidden="true"':''}>
      <div class="ph-head"><b>${escapeHtml(p.expression)}</b>
      ${count>1?`<button type="button" data-ph="next" aria-label="次の例文">${n+1}/${count} ›</button>`:''}
      <small>${label}</small><button type="button" data-more aria-label="解説・出典">•••</button></div>
      <button class="ph-face" type="button" data-ph="flip" aria-expanded="${answer}">
        <span lang="${escapeHtml(p.lang)}">${sentence(e)}</span>
        ${answer?`<span class="ph-ja"><strong>${escapeHtml(e.meaning)}</strong>${escapeHtml(e.translation)}${p.quiz&&e.tip?`<span style="display:block;margin-top:5px;color:#125f4d">豆知識　${escapeHtml(e.tip)}</span>`:""}</span>`:''}
      </button>
      <div class="ph-foot"><button type="button" data-ph="play" aria-label="${p.quiz?'問題':'例文'}を読み上げる">▶ ${p.quiz?"問題":"全文"}</button>
      ${answer&&p.quiz?`<a style="font-size:13px;color:#125f4d;white-space:nowrap" href="${escapeHtml(e.url)}" target="_blank" rel="noopener">出典↗</a>`:""}
      ${answer?`<button type="button" data-ph="again">まだ</button><button type="button" data-ph="known">覚えた</button>`:
        `<button type="button" data-ph="flip">${p.quiz?"答えを見る":"意味を見る"}</button>`}
      </div></div>`;
    return `<article class="card phrase-card${i===cur?' is-current':''}" data-index="${i}" data-id="${escapeHtml(item.id)}" data-example="${n}" aria-label="${i+1}枚目">
      <div class="ph-turn">${side(false)}${side(true)}</div>
    </article>`;
  }
  function flip(node) {
    const answer=node.classList.toggle('ph-revealed');
    // Pull back while turning so perspective doesn't clip against the scroll track.
    if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      const turn=node.querySelector('.ph-turn');
      turn.animate?.([
        {translate:'0 0 0',easing:'ease-out'},
        {translate:'0 0 -220px',offset:0.4,easing:'ease-in'},
        {translate:'0 0 0'}
      ],400);
    }
    const sides=node.querySelectorAll('.ph-side');
    const keepFocus=node.contains(document.activeElement);
    const active=sides[Number(answer)], previous=sides[Number(!answer)];
    active.removeAttribute('inert');
    active.removeAttribute('aria-hidden');
    const face=active.querySelector('.ph-face');
    face.scrollTop=0;
    if(keepFocus) face.focus({preventScroll:true});
    previous.setAttribute('inert','');
    previous.setAttribute('aria-hidden','true');
  }
  function detail(item) {
    const p=item.phrase;
    return `<div class="d"><div class="d-top">${tagBtnHtml(item)}<h2>${escapeHtml(p.expression)}</h2></div>
      ${p.examples.map((e,i)=>`<section class="d-sec ph-example">
        <h3>${escapeHtml(e.meaning)}</h3><b lang="${escapeHtml(p.lang)}">${sentence(e)}</b>
        <p>${escapeHtml(e.translation)}</p>${e.tip?`<p>${escapeHtml(e.tip)}</p>`:''}
        <button class="btn" type="button" data-say="${i}">▶ ${p.quiz?"問題":"例文"}</button>
        <a class="btn" target="_blank" rel="noopener" href="${escapeHtml(e.url)}">出典を開く ↗</a>
        ${e.extra?`<h3>仕事で使うなら</h3><b lang="${escapeHtml(p.lang)}">${escapeHtml(e.extra)}</b><p>${escapeHtml(e.extraJa)}</p>
        <button class="btn" type="button" data-say="${i}" data-extra>▶ 応用例</button>`:''}</section>`).join('')}
      <button class="btn quiet" type="button" data-act="letgo">このカードを削除</button></div>`;
  }
  function speak(text,lang) {
    try {
      const synth=window.speechSynthesis;
      const u=new SpeechSynthesisUtterance(text);
      const yue=lang.startsWith('yue');
      const voices=synth.getVoices(), tag=v=>v.lang.toLowerCase().replaceAll('_','-');
      const voice=voices.find(v=>tag(v)===lang.toLowerCase()) || voices.find(v=>yue?/^(yue|zh-hk)/.test(tag(v)):tag(v).split('-')[0]===lang.split('-')[0]);
      if(voices.length && !voice) return toast('この言語の音声が端末にありません');
      u.lang=voice?.lang || lang;
      if(voice) u.voice=voice;
      u.rate=0.92;
      u.onerror=ev=>{if(!['canceled','interrupted'].includes(ev.error))toast('端末の音声設定を確認してください')};
      synth.cancel(); synth.speak(u);
    } catch { toast('この環境では読み上げが使えません'); }
  }
  document.addEventListener('click',ev=>{
    const btn=ev.target.closest('#detailSheet [data-say]');
    if (!btn) return;
    const p=find('link',U.sel.id)?.phrase, e=p?.examples[Number(btn.dataset.say)];
    if(e) speak(btn.hasAttribute('data-extra')?e.extra:e.sentence,p.lang);
  });
  function act(node,target) {
    const action=target.closest('[data-ph]')?.dataset.ph;
    if(!action) return false;
    const i=Number(node.dataset.index), n=Number(node.dataset.example);
    if(!node.classList.contains('is-current')) setPos(i,{smooth:false});
    if(action==='again'||action==='known') refreshLocalLibrary();
    const item=find('link',node.dataset.id), p=item?.phrase;
    if(!p?.examples[n]) {render();return true;}
    if(action==='flip') {flip(node);return true;}
    if(action==='play') {speak(p.examples[n].sentence,p.lang);return true;}
    if(action==='again'||action==='known') {
      const previous=item.updatedAt;
      item.phrase={...p,rating:action,ratedAt:Date.now()};
      item.updatedAt=new Date().toISOString();
      try {save();} catch {item.phrase=p;item.updatedAt=previous;toast('保存できませんでした');return true;}
      notifyContentChanged('phrase-review');
      toast(action==='known'?'明日から通常の束では7日後までお休み':'次の束で優先して出します');
    }
    node.outerHTML=card(item,i,i,action==='next'?(n+1)%p.examples.length:n);
    if(action==='again'||action==='known') setPos(i+1);
    return true;
  }
  return {key,normalize,field,merge,card,detail,act};
})();
