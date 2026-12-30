// Loaded only for an active music session. The audio element stays connected to
// the same document while server-rendered creator pages change around it.
const adminScripts = new Set([
  'admin-theme', 'admin-nav', 'creator-center', 'media-admin', 'media-upload',
  'cover-cropper', 'cover-uploader', 'editor', 'editor-import', 'markdown-renderer',
  'site-settings', 'theme-settings'
].map(name=>'/static/'+name+'.js'));
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));

function copyAttributes(target, source){
  for(const attribute of Array.from(target.attributes)) target.removeAttribute(attribute.name);
  for(const attribute of source.attributes) target.setAttribute(attribute.name,attribute.value);
}

function loadAsset(node){
  return new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(new Error('Resource timed out')),10000);
    node.onload = ()=>{ clearTimeout(timer); resolve(); };
    node.onerror = ()=>{ clearTimeout(timer); reject(new Error('Resource unavailable')); };
    document.head.appendChild(node);
  });
}

export function createNavigation(transition){
  const root = document.documentElement;
  const player = window.__songlineHomeMusicPlayer;
  const audio = document.querySelector('body > audio[data-home-music-audio]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let shell, busy = false, queued, reverting = false, pendingRead;
  let current = new URL(location.href);
  let currentIndex = history.state?.creatorIndex || 0;
  let position = window.navigation?.currentEntry?.index;
  let currentState = history.state;

  // The public shell has long-lived navigation handlers. Keep its actual nodes
  // but release the outgoing scene, its listeners and its rendered content.
  function parkPublic(){
    document.querySelector('main.container')?.replaceChildren();
    shell = {
      root:root.cloneNode(false), body:document.body.cloneNode(false),
      head:document.createDocumentFragment(), content:document.createDocumentFragment()
    };
    shell.root.classList.remove('document-cover','is-document-covered');
  }

  function clearPage(keep,parking){
    for(const node of Array.from(document.head.childNodes)){
      if(node === transition.style || keep.has(node)) continue;
      if(parking) shell.head.appendChild(node);
      else node.remove();
    }
    for(const node of Array.from(document.body.childNodes)){
      if(node === audio) continue;
      if(parking) shell.content.appendChild(node);
      else node.remove();
    }
  }

  async function restorePublic(url,options){
    transition.switchPage(null);
    clearPage(new Set(),false);
    copyAttributes(root,shell.root);
    if(!reduced.matches) root.classList.add('document-cover','is-document-covered');
    copyAttributes(document.body,shell.body);
    document.head.appendChild(shell.head);
    document.body.appendChild(shell.content);
    shell = null;
    // The normal public router hydrates the destination and reattaches the
    // player to its header. It also owns public history and deep-link scrolling.
    await window.SonglinePageTransition.navigate(url,{
      pushState:!options.traversal, scrollY:options.state?.scrollY || 0, fromCreator:true
    });
  }

  async function openCreator(url,options){
    const controller = new AbortController();
    if(transition.backend && !options.body && !options.traversal) pendingRead = controller;
    const timer = setTimeout(()=>controller.abort(),options.body ? 120000 : 15000);
    let doc, target;
    try{
      const response = await fetch(url,{
        credentials:'same-origin',mode:'same-origin',cache:'no-store',signal:controller.signal,
        method:options.body ? 'POST' : 'GET',body:options.body
      });
      target = new URL(response.url);
      if(!response.redirected) target.hash = url.hash;
      if(!transition.isBackend(target) || !response.headers.get('content-type')?.includes('text/html')){
        throw new Error('Unexpected creator response');
      }
      doc = new DOMParser().parseFromString(await response.text(),'text/html');
    }finally{
      clearTimeout(timer);
      pendingRead = null;
    }
    const base = doc.head.querySelector('script[data-backend]')?.dataset.backendBase;
    if(!base || !doc.querySelector('[data-admin-client-nav],body.auth-page')) throw new Error('Missing creator layout');
    const sources = [];
    // Only load known local entry points. Never evaluate inline response text.
    for(const node of doc.querySelectorAll('script')){
      if(node.src){
        const src = new URL(node.getAttribute('src'),target);
        if(src.origin === location.origin && adminScripts.has(src.pathname)) sources.push(src.href);
      }
      node.remove();
    }
    const sheets = new Set();
    const pending = [];
    for(const link of doc.head.querySelectorAll('link[rel="stylesheet"]')){
      const src = new URL(link.getAttribute('href'),target);
      if(src.origin !== location.origin || !src.pathname.startsWith('/static/')) continue;
      let sheet = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).find(node=>node.href===src.href);
      if(!sheet){
        sheet = document.createElement('link');
        sheet.rel = 'stylesheet';
        sheet.href = src.href;
        sheet.media = 'not all';
        pending.push(loadAsset(sheet));
      }
      sheets.add(sheet);
    }
    await Promise.all(pending);
    if(queued?.options.traversal || (queued && transition.backend && !options.body && !options.traversal)) return;
    const parking = !transition.backend;
    window.dispatchEvent(new CustomEvent('songline:page-transition-start',{detail:{from:current.pathname,to:target.pathname}}));
    if(parking){
      parkPublic();
    }
    transition.switchPage(base);
    clearPage(sheets,parking);
    if(parking){
      root.className = reduced.matches ? '' : 'document-cover is-document-covered';
      for(const name of ['theme','pageKind','pageSection','pageLayout','pageScene']) delete root.dataset[name];
      root.removeAttribute('style');
      root.dataset.adminTheme = window.SonglineTheme.read();
    }
    copyAttributes(document.body,doc.body);
    for(const sheet of sheets) sheet.media = 'all';
    document.head.append(...doc.head.querySelectorAll('meta[charset],meta[name="viewport"],title,link[rel="icon"]'));
    document.body.append(...Array.from(doc.body.childNodes));
    if(!options.traversal || target.href !== location.href){
      const method = options.traversal || options.replace || location.href === target.href ? 'replaceState' : 'pushState';
      const creatorIndex = method === 'pushState' ? currentIndex + 1 : history.state?.creatorIndex ?? currentIndex;
      history[method]({songlineCreator:true,creatorIndex},'',target);
    }
    player.mount();
    window.SonglineI18n?.refresh();
    await Promise.all(sources.map(src=>{
      const script = document.createElement('script');
      script.async = false;
      script.src = src;
      return loadAsset(script);
    }));
    window.SonglineResources?.observe(document);
    window.scrollTo({top:options.state?.scrollY || 0,behavior:'instant'});
    if(target.hash) document.getElementById(target.hash.slice(1))?.scrollIntoView();
  }

  async function visit(url,options={}){
    if(busy){
      if(options.traversal || (!options.body && !queued?.options.traversal)){
        queued = {url,options};
        // Only supersede an in-flight read. Never abort or replay a write.
        pendingRead?.abort();
      }
      return;
    }
    const editor = document.getElementById('article-form');
    if((!options.body || options.form?.hasAttribute('data-account-action')) && editor?.hasUnsavedChanges?.() &&
       !confirm(window.SonglineI18n?.t('文章尚未保存，确定离开吗？') || '文章尚未保存，确定离开吗？')){
      if(options.traversal){
        const delta = Number.isInteger(position) ? position - window.navigation.currentEntry.index :
          currentIndex - options.state?.creatorIndex;
        if(delta){ reverting = true; history.go(delta); }
        else history.pushState(currentState,'',current);
      }
      return;
    }
    busy = true;
    const entering = !transition.backend && transition.isBackend(url);
    const returning = transition.backend && !transition.isBackend(url);
    const header = document.querySelector('[data-admin-client-nav]');
    header?.setAttribute('data-loading','');
    try{
      if(!options.traversal){
        if(entering) window.SonglinePageTransition.saveHistory();
        current = new URL(location.href);
        currentIndex = history.state?.creatorIndex || 0;
        history.replaceState({...history.state,creatorIndex:currentIndex,scrollY:window.scrollY},'',location.href);
      }
      if((entering || returning) && !reduced.matches){
        root.classList.add('document-cover');
        root.getBoundingClientRect();
        root.classList.add('is-document-covered');
        await wait(460);
      }
      if(returning) await restorePublic(url,options);
      else await openCreator(url,options);
      if((entering || returning) && !reduced.matches){
        root.classList.add('is-document-revealing');
        await wait(520);
      }
      current = new URL(location.href);
      currentState = history.state;
      currentIndex = currentState?.creatorIndex ?? 0;
      position = window.navigation?.currentEntry?.index;
    }catch(error){
      if(error.name==='AbortError' && queued && !options.body) return;
      console.warn('[music-navigation]',error);
      if(options.body && options.form?.isConnected){
        editor?.resetSubmission?.();
        window.alert('无法确认提交结果，请检查网络和保存状态。');
      }else location.assign(options.body ? location.href : url.href);
    }finally{
      header?.removeAttribute('data-loading');
      root.classList.remove('document-cover','is-document-covered','is-document-revealing');
      busy = false;
      if(queued){
        const next = queued;
        queued = null;
        visit(next.url,next.options);
      }
    }
  }

  return {
    visit,
    get hasPublicShell(){return !!shell;},
    traverse(url,state){
      if(reverting){ reverting=false; return true; }
      if(!transition.backend && !transition.isBackend(url)) return false;
      if(transition.backend && url.pathname===current.pathname && url.search===current.search){
        current=url;
        position=window.navigation?.currentEntry?.index;
        return false;
      }
      visit(url,{traversal:true,state});
      return true;
    }
  };
}
