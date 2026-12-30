(function(){
  'use strict';
  function uiText(node, value){
    if(window.SonglineI18n) window.SonglineI18n.setText(node, value);
    else if(node) node.textContent = value;
  }
  function init(){
    document.querySelectorAll('img[data-image-fallback]').forEach(img=>{
      if(img.dataset.fallbackBound) return;
      img.dataset.fallbackBound='1';
      const fallback = ()=>{
        if(img.dataset.fallbackUsed) return;
        img.dataset.fallbackUsed = '1';
        img.src = img.dataset.imageFallback;
      };
      img.addEventListener('error',fallback);
      if(img.complete && !img.naturalWidth) fallback();
    });
    document.querySelectorAll('main label:has(input[type="file"][hidden])').forEach(label=>{
      label.tabIndex=0;label.setAttribute('role','button');
      label.addEventListener('keydown',event=>{
        if(event.key==='Enter'||event.key===' '){event.preventDefault();label.querySelector('input[type="file"]').click();}
      });
    });
    const creator = document.querySelector('[data-creator]')?.dataset.creator;
    const options = {signal:window.SonglineDocumentTransition?.signal};
    // Keep a list's place on browser Back. The editor's own return link opens a
    // fresh history entry, so carry that one return in tab-scoped storage too.
    function initList(list){
      const articles = list.hasAttribute('data-manuscripts');
      const search = list.querySelector('[data-manuscript-search]');
      const rows = [...list.querySelectorAll(articles?'[data-manuscript-status]':'[data-search-row]')];
      const key = 'creator-list:' + creator + ':' + location.pathname + ':' + (list.id || '');
      const groups = [...list.querySelectorAll('.admin-author-group')];
      const tabs = [...list.querySelectorAll('[data-status-filter]')];
      const size = list.id === 'reviews' ? 12 : 8;
      const counts = new Map([['all',rows.length]]);
      const labels = rows.map(row=>{
        if(articles){
          const status = row.dataset.manuscriptStatus;
          counts.set(status,(counts.get(status) || 0) + 1);
          return [row.dataset.title,row.closest('[data-author]')?.dataset.author].join(' ').toLowerCase();
        }
        const label = row.querySelector('td') || row.querySelector('summary') || row;
        return label.textContent.toLowerCase();
      });
      let saved = history.state?.[key];
      try{
        const pending = sessionStorage.getItem(key);
        sessionStorage.removeItem(key);
        if(!saved && pending && (location.hash === '#'+list.id || new URLSearchParams(location.search).has('msg'))){
          const last = JSON.parse(pending);
          if(Date.now()-last.at < 3600000) saved=last;
        }
      }catch(e){}
      let filter = tabs.some(tab=>tab.dataset.statusFilter===saved?.filter) ? saved.filter : 'all';
      let page = Number.isInteger(saved?.page) ? saved.page : 1;
      search.value = typeof saved?.term==='string' ? saved.term : '';
      const empty = list.querySelector('[data-manuscript-empty]') || document.createElement('p');
      if(!articles){
        empty.className='empty';empty.hidden=true;empty.setAttribute('role','status');
        uiText(empty,'没有匹配的结果');
        list.appendChild(empty);
        if(!rows.length) search.closest('label').hidden=true;
      }
      list.querySelectorAll('[data-stat]').forEach(el=>{el.textContent=counts.get(el.dataset.stat)||0;});
      function update(){
        const term = search.value.trim().toLowerCase();
        const matches = rows.filter((row,i)=>(filter==='all'||row.dataset.manuscriptStatus===filter) && labels[i].includes(term));
        const pages = Math.max(1,Math.ceil(matches.length/size));
        page = Math.max(1,Math.min(page,pages));
        const visible = new Set(articles?matches.slice((page-1)*size,page*size):matches);
        rows.forEach(row=>{row.hidden=!visible.has(row);});
        empty.hidden = matches.length>0 || rows.length===0;
        if(!articles) return;
        groups.forEach(group=>{
          const n = group.querySelectorAll('[data-manuscript-status]:not([hidden])').length;
          group.hidden = !n;
          group.querySelector('[data-group-size]').textContent = n;
          if(n && (term || filter!=='all')) group.open=true;
        });
        list.querySelector('.list-footer').hidden = pages===1 && !term;
        list.querySelector('[data-list-pagination]').hidden = pages===1;
        uiText(list.querySelector('[data-list-result]'), '共 ' + matches.length + ' 篇稿件');
        list.querySelector('[data-list-page]').textContent = page + ' / ' + pages;
        list.querySelector('[data-list-prev]').disabled = page<=1;
        list.querySelector('[data-list-next]').disabled = page>=pages;
        tabs.forEach(button=>{
          const active = button.dataset.statusFilter===filter;
          button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
        });
      }
      function remember(){
        const state = {filter,page,term:search.value,at:Date.now()};
        try{history.replaceState({...history.state,[key]:state},'');}catch(e){}
        try{sessionStorage.setItem(key,JSON.stringify(state));}catch(e){}
      }
      list.addEventListener('click',event=>{
        if(event.target.closest('a[href]') && !event.ctrlKey && !event.metaKey) remember();
      });
      list.addEventListener('submit',event=>{if(!event.defaultPrevented) remember();});
      search.addEventListener('input',()=>{page=1;update();});
      tabs.forEach(button=>button.addEventListener('click',()=>{
        filter=button.dataset.statusFilter;page=1;update();
      }));
      function step(delta){
        page+=delta;update();
        if(list.getBoundingClientRect().top<0) list.scrollIntoView({block:'start'});
      }
      list.querySelector('[data-list-prev]')?.addEventListener('click',()=>step(-1));
      list.querySelector('[data-list-next]')?.addEventListener('click',()=>step(1));
      update();
    }
    document.querySelectorAll('[data-manuscripts],[data-search-list]').forEach(initList);
    const searches = [...document.querySelectorAll('[data-manuscript-search],#mediaSearch')];
    if(searches.length){
      document.addEventListener('keydown',event=>{
        if(event.key!=='/' || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
          event.target.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open],.rail-open')) return;
        const search = searches.find(field=>field.getClientRects().length);
        if(search){event.preventDefault();search.focus();search.select();}
      },options);
    }

    const form = document.getElementById('article-form');
    const editor = document.getElementById('md');
    const preview = document.getElementById('preview');
    if(form && editor){
      let dirty = false, submitting = false;
      const navigation = window.SonglineDocumentTransition;
      const options = {signal:navigation?.signal};
      form.hasUnsavedChanges = () => dirty;
      form.resetSubmission = () => { submitting = false; };
      const count = document.querySelector('[data-word-count]');
      function changed(){ dirty=true; uiText(document.querySelector('[data-editor-dirty]'),'有未保存的修改'); }
      if(form.hasAttribute('data-validation-error')) changed();
      form.addEventListener('input',changed);
      form.addEventListener('change',changed);
      form.addEventListener('submit',event => { if(!event.defaultPrevented) submitting=true; });
      document.getElementById('article-delete-form')?.addEventListener('submit',event => { if(!event.defaultPrevented) submitting=true; });
      window.addEventListener('beforeunload',event => { if(dirty && !submitting){event.preventDefault();event.returnValue='';} },options);
      window.addEventListener('pageshow',form.resetSubmission,options);
      function countWords(){uiText(count, editor.value.replace(/\s/g,'').length + ' 字');}
      editor.addEventListener('input',countWords); countWords();
      function mode(value){
        editor.hidden=value==='preview'; preview.hidden=value!=='preview';
        document.querySelector('.formatting-toolbar').hidden=value==='preview';
        document.querySelectorAll('[data-writing-mode]').forEach(button => {
          const active=button.dataset.writingMode===value;
          button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
        });
      }
      document.querySelectorAll('[data-writing-mode]').forEach(button => button.addEventListener('click',()=>mode(button.dataset.writingMode)));
      editor.addEventListener('invalid',()=>mode('edit'));
      const formats={heading:['## ',''],bold:['**','**'],italic:['*','*'],quote:['> ',''],list:['- ',''],link:['[','](https://)'],code:['`','`']};
      document.querySelectorAll('[data-md-insert]').forEach(button => button.addEventListener('click',()=>{
        const [left,right]=formats[button.dataset.mdInsert];
        const start=editor.selectionStart,end=editor.selectionEnd;
        const selection=editor.value.slice(start,end)||'文字';
        editor.setRangeText(left+selection+right,start,end,'select');
        editor.focus();editor.dispatchEvent(new Event('input',{bubbles:true}));
      }));
      document.querySelectorAll('.cover-option[data-cover]').forEach(button => button.addEventListener('click',()=>{
        const input=document.getElementById('coverInput');
        input.value=button.dataset.cover;input.dispatchEvent(new Event('input',{bubbles:true}));
        document.querySelectorAll('.cover-option').forEach(option=>option.classList.toggle('active',option===button));
      }));
      document.querySelector('[data-cover-path-editor]')?.addEventListener('input',event=>{
        const input=document.getElementById('coverInput');input.value=event.target.value;input.dispatchEvent(new Event('input',{bubbles:true}));
      });
    }

    if(document.getElementById('profileMediaTarget')){
      document.querySelectorAll('.cover-option[data-cover]').forEach(function(btn){
        btn.addEventListener('click', function(){
          const input = document.getElementById(document.getElementById('profileMediaTarget').value);
          input.value = btn.getAttribute('data-cover') || '';
          input.dispatchEvent(new Event('input', {bubbles:true}));
          document.querySelectorAll('.cover-option').forEach(function(x){ x.classList.remove('active'); });
          btn.classList.add('active');
        });
      });
    }

    function connectPreview(input,container){
      function sync(){
        const value=input.value.trim();
        container.replaceChildren();
        const placeholder=document.createElement('span');uiText(placeholder, '选择一张图片');
        container.appendChild(placeholder);
        if(!value) return;
        let url;try{url=new URL(value,location.href);}catch(e){return;}
        if(!['http:','https:'].includes(url.protocol)) return;
        const image=document.createElement('img');image.alt='当前图片';
        image.onload=()=>{placeholder.hidden=true;};
        image.onerror=()=>{image.remove();uiText(placeholder, '图片暂时无法显示');};
        image.src=url.href;container.appendChild(image);
      }
      input.addEventListener('input',sync);input.addEventListener('change',sync);sync();
    }
    document.querySelectorAll('[data-cover-preview-for]').forEach(container=>{
      const input=document.querySelector(container.dataset.coverPreviewFor);
      if(input)connectPreview(input,container);
    });
    document.querySelectorAll('.creator-entry input[name="cover"],.creator-entry input[name="image"]').forEach(input=>{
      const details=input.closest('details');
      function mount(){
        if(details && !details.open) return;
        details?.removeEventListener('toggle',mount);
        const container=document.createElement('div');container.className='cover-preview creator-image-preview';
        input.closest('label').before(container);connectPreview(input,container);
      }
      if(details && !details.open) details.addEventListener('toggle',mount);
      else mount();
    });

    const manager = document.querySelector('.creator-manager');
    if(manager){
      const entry=manager.querySelector('.creator-entry:not(.creator-entry--saved)');
      const heading=manager.querySelector('.workspace-detail-header');
      if(entry && heading){
        const button=document.createElement('button');button.type='button';uiText(button, '＋ 新建');button.setAttribute('aria-expanded','false');
        entry.hidden=true;heading.appendChild(button);
        button.addEventListener('click',()=>{
          entry.hidden=!entry.hidden;uiText(button, entry.hidden?'＋ 新建':'取消新建');button.setAttribute('aria-expanded',String(!entry.hidden));
          if(!entry.hidden)entry.querySelector('input')?.focus();
        });
        // Only one existing record is expanded at a time, keeping long libraries scannable.
        manager.querySelectorAll('.creator-entry--saved').forEach(details => {
          details.addEventListener('toggle',()=>{
            if(details.open) manager.querySelectorAll('.creator-entry--saved').forEach(other=>{if(other!==details)other.open=false;});
          });
          const input=details.querySelector('input[name="cover"],input[name="image"]');
          if(input?.value){
            const image=document.createElement('img');image.className='creator-entry-thumb';image.alt='';image.loading='lazy';image.src=input.value;image.onerror=()=>image.remove();
            details.querySelector('summary').prepend(image);
          }
        });
      }
    }
  }
  window.addEventListener('songline:creator-workspace',init,{signal:window.SonglineDocumentTransition?.shellSignal});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
}());
