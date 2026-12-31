'use strict';
(() => {
  const dialog = document.getElementById('jsonLinkSheet');
  if (!dialog) return;
  const input = document.getElementById('jsonLinkInput');
  const status = document.getElementById('jsonLinkStatus');
  const preview = document.getElementById('jsonLinkPreview');
  const commit = document.getElementById('jsonLinkCommit');
  let readyText = null;

  function parse(text) {
    let raw=String(text??'').trim();
    if(raw.length>250000)throw Error('JSONが大きすぎます（25万文字まで）');
    const fence=String.fromCharCode(96).repeat(3);
    if(raw.startsWith(fence)&&raw.endsWith(fence)){
      const end=raw.indexOf('\n');
      if(end<0)throw Error('JSONを読み取れません。');
      raw=raw.slice(end+1,-3).trim();
    }
    let value;
    try{value=JSON.parse(raw)}catch{throw Error('JSONの形式が正しくありません。')}
    const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
    if(object(value)&&value.schemaVersion!==undefined&&value.schemaVersion!=='quicklinks-link-v1')throw Error('対応していない形式です。バックアップは管理画面へ。');
    const list=Array.isArray(value)?value:object(value)&&Array.isArray(value.links)?value.links:[value];
    if(!list.length||list.length>100)throw Error('1〜100件のリンクを指定してください。');
    return list.map((x,i)=>{
      const fail=msg=>{throw Error((i+1)+'件目：'+msg)};
      if(!object(x))fail('リンクはオブジェクトで指定してください。');
      const read=(key,max,required=false,alias)=>{
        const v=x[key]??(alias?x[alias]:undefined);
        if(v===undefined||v===null){if(required)fail(key+'が必要です。');return ''}
        if(typeof v!=='string')fail(key+'は文字列で指定してください。');
        const s=v.trim();
        if(required&&!s)fail(key+'が必要です。');
        if(s.length>max)fail(key+'は'+max+'文字までです。');
        return s;
      };
      const rawUrl=read('url',4096,true);
      let url;
      try{url=new URL(rawUrl)}catch{fail('URLが正しくありません。')}
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password||/\s/.test(rawUrl))fail('認証情報を含まないHTTP(S) URLを指定してください。');
      const title=read('title',500,true);
      const projectName=read('projectName',80,false,'category')||'未分類';
      if(['ALL','UNOPENED','FAV'].includes(projectName))fail('引き出し名が予約語です。');
      const description=read('description',12000);
      const note=read('note',20000);
      const favorite=x.isFavorite??x.favorite??false;
      if(typeof favorite!=='boolean')fail('isFavoriteはtrueまたはfalseで指定してください。');
      return {url:url.href,title,projectName,description,note,isFavorite:favorite};
    });
  }
  function likely(text){
    const s=String(text||'').trim();
    return (s.startsWith('{')||s.startsWith('[')||s.startsWith(String.fromCharCode(96).repeat(3)))&&/"url"\s*:/.test(s);
  }
  function reset(){
    readyText=null;commit.disabled=true;commit.textContent='登録';preview.replaceChildren();status.textContent='';
  }
  function plan(items){
    const seen=new Set(state.items.filter(item=>!item.phrase).map(item=>canonicalUrl(item.url)).filter(Boolean));
    return items.map(item=>{
      const key=canonicalUrl(item.url);
      const duplicate=seen.has(key);seen.add(key);
      return {item:{...item,url:normalizeQuickUrl(item.url)},duplicate};
    });
  }
  function inspect(){
    reset();
    try{
      refreshLocalLibrary();
      const rows=plan(parse(input.value));
      const count=rows.filter(r=>!r.duplicate).length;
      rows.forEach(({item,duplicate})=>{
        const block=document.createElement('div');block.className='page-card';block.style.marginBottom='8px';
        const title=document.createElement('b');title.className='page-title';title.textContent=item.title;
        const url=document.createElement('span');url.className='page-url';url.style.overflowWrap='anywhere';url.textContent=item.url;
        const info=document.createElement('div');info.className='status';info.textContent=(duplicate?'登録済み・スキップ':'新規登録')+' / '+item.projectName+(item.isFavorite?' / ★':'');
        block.append(title,url,info);
        for(const [label,value] of [['説明',item.description],['自分メモ',item.note]]){
          if(!value)continue;
          const detail=document.createElement('p');detail.style.whiteSpace='pre-wrap';detail.style.overflowWrap='anywhere';detail.textContent=label+'：'+value;block.append(detail);
        }
        preview.append(block);
      });
      status.textContent='新規 '+count+'件 / 重複スキップ '+(rows.length-count)+'件。ページへのアクセスは行いません。';
      readyText=input.value;commit.disabled=count===0;commit.textContent=count+'件を登録';
    }catch(err){status.textContent=err.message||'読み取りに失敗しました。'}
  }
  function show(text=''){
    if($('linkSheet').open)closeSheet($('linkSheet'));
    if($('searchSheet').open)closeSheet($('searchSheet'));
    if(!dialog.open)showSheet(dialog);
    input.value=text;reset();
    if(text.trim())inspect();else input.focus();
  }
  function register(){
    if(readyText!==input.value||commit.disabled){inspect();return}
    commit.disabled=true;
    try{
      refreshLocalLibrary();
      const rows=plan(parse(input.value));
      const fresh=rows.filter(row=>!row.duplicate);
      if(!fresh.length){inspect();return}
      const now=new Date().toISOString();
      const added=normalizeLinkItems(fresh.map(({item})=>({...item,id:uid('link'),descriptionSource:item.description?'json-import':'',descriptionUpdatedAt:item.description?now:null,addedAt:now,updatedAt:now})));
      const beforeItems=state.items,beforeProjects=state.projects;
      try{
        state.items=[...added,...state.items];
        state.projects=normalizeProjects(state.projects,state.items);
        save();
      }catch(err){state.items=beforeItems;state.projects=beforeProjects;throw err}
      notifyContentChanged('json-link-import');
      closeSheet(dialog);
      U.view='links';U.drawer='ALL';U.kind='all';U.query='';
      $('searchInput').value='';render();
      toast(added.length+'件を登録しました'+(rows.length>added.length?'（重複はスキップ）':''));
    }catch(err){status.textContent='登録できませんでした：'+(err.message||'保存エラー');commit.disabled=false}
  }
  // Shared prompt for the normal save sheet and JSON intake sheet.
  function buildImportPrompt(includeCurrentUrl=false){
    const current=includeCurrentUrl?($('fUrl')?.value.trim()||''):'';
    let target='';
    try{
      const u=new URL(current);
      if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password)target=u.href;
    }catch{}
    const lines=[
      'この会話で扱ったページ・記事・HTML・資料を、QuickLinksに登録するためのJSONにしてください。',
      'URLは実在する正確なリンクを使用し、推測で作らないでください。認証が必要なページは、アクセスを試みず、この会話で確認できる情報を使ってください。',
      '以下の6項目を含め、コピペできる有効なJSONだけを、1つのjsonコードブロックで出力してください。',
      JSON.stringify({url:'https://example.com/',title:'内容がひと目でわかるタイトル',projectName:'適切な引き出し名',description:'何のページかを簡潔に説明',note:'自分用の補足（なければ空文字）',isFavorite:false},null,2),
      'projectNameは既存の分類がわかれば優先し、不明なら短い日本語の分類名にしてください。isFavoriteは特に指定がなければfalse。説明は2〜3文程度。予約番号・認証情報・個人情報は含めないでください。',
      '複数件の場合は同じ形式のオブジェクトの配列（最大100件）にしてください。URLが不明なら捏造せず、URLを確認してください。'
    ];
    if(target)lines.push('登録対象URL：'+target);
    return lines.join('\n\n');
  }
  const copyLabel='JSON生成プロンプトをコピー';
  const copyJobs=new WeakMap();
  function copyUi(btn){
    const isLink=btn.id==='linkCopyJsonPrompt';
    return {
      sheet:$(isLink?'linkSheet':'jsonLinkSheet'),
      feedback:$(isLink?'linkCopyFeedback':'jsonCopyFeedback'),
      fallback:$(isLink?'linkPromptFallback':'jsonPromptFallback')
    };
  }
  function resetCopy(btn){
    const job=copyJobs.get(btn);
    if(job)clearTimeout(job.timer);
    copyJobs.delete(btn);
    const {feedback,fallback}=copyUi(btn);
    btn.textContent=copyLabel;
    delete btn.dataset.copyState;
    btn.removeAttribute('aria-disabled');
    feedback.textContent='';
    fallback.hidden=true;
    fallback.value='';
  }
  async function copyImportPrompt(event){
    const btn=event.currentTarget;
    if(btn.dataset.copyState==='pending')return;
    resetCopy(btn);
    const {sheet,feedback,fallback}=copyUi(btn);
    const job={timer:0};
    copyJobs.set(btn,job);
    const prompt=buildImportPrompt(btn.id==='linkCopyJsonPrompt');
    btn.dataset.copyState='pending';
    btn.textContent='コピー中…';
    btn.setAttribute('aria-disabled','true');
    feedback.textContent='コピーしています…';
    let ok=false;
    try{
      if(navigator.clipboard?.writeText){
        await navigator.clipboard.writeText(prompt);
        ok=true;
      }
    }catch{/* 許可されない環境では同じシート内で手動コピーできる。 */}
    if(copyJobs.get(btn)!==job||!sheet.open)return;
    btn.removeAttribute('aria-disabled');
    if(ok){
      btn.dataset.copyState='success';
      btn.textContent='✓ コピーしました';
      feedback.textContent='ChatGPTに貼り付けてください。';
      job.timer=setTimeout(()=>{if(copyJobs.get(btn)===job)resetCopy(btn);},3500);
    }else{
      btn.dataset.copyState='error';
      btn.textContent='再試行：プロンプトをコピー';
      feedback.textContent='自動コピーできませんでした。下の文章を長押ししてコピーしてください。';
      fallback.value=prompt;
      fallback.hidden=false;
      // フォーカス強制によるキーボード表示やスクロールの飛びを避ける。
      fallback.scrollIntoView({block:'nearest'});
    }
  }
  for(const id of ['linkCopyJsonPrompt','jsonCopyJsonPrompt']){
    const btn=$(id);
    if(!btn)continue;
    btn.addEventListener('click',copyImportPrompt);
    const {sheet}=copyUi(btn);
    sheet.addEventListener('close',()=>{if(!sheet.open)resetCopy(btn);});
  }
  input.addEventListener('input',reset);
  $('jsonLinkOpen').addEventListener('click',()=>show());
  $('jsonLinkInspect').addEventListener('click',inspect);
  $('jsonLinkExample').addEventListener('click',async()=>{const example=JSON.stringify({url:'https://example.com/',title:'タイトル',projectName:'メモ',description:'ページの説明',note:'自分メモ',isFavorite:false},null,2);if(await writeClip(example))toast('JSONの形式をコピーしました');else status.textContent='コピーできませんでした。入力欄に表示しました。';if(!input.value.trim()){input.value=example;reset();}});
  commit.addEventListener('click',register);
  function receive(text){
    if(window.QLPhraseImport?.receive(text))return true;
    if(!likely(text))return false;
    show(text);return true;
  }
  window.QuickLinksJson={receive};
  document.addEventListener('paste',e=>{
    if(dialog.open)return;
    const target=e.target;
    const allowed=['fUrl','searchInput','mSearchInput'].includes(target?.id)||
      (!target?.closest?.('input,textarea,select,[contenteditable="true"]')&&!document.querySelector('dialog[open]'));
    if(!allowed)return;
    const text=e.clipboardData?.getData('text/plain')||'';
    if(!likely(text))return;
    e.preventDefault();e.stopImmediatePropagation();receive(text);
  },true);
})();
