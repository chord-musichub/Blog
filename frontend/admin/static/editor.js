(function(){
  function uiText(node, value){
    if(window.SonglineI18n) window.SonglineI18n.setText(node, value);
    else if(node) node.textContent = value;
  }
const src = document.getElementById('md');
const out = document.getElementById('preview');

function copyText(text){
  if(navigator.clipboard && window.isSecureContext){
    return navigator.clipboard.writeText(text);
  }
  return new Promise(resolve => {
    const input = document.createElement('textarea');
    input.value = text || '';
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    document.body.appendChild(input);
    input.select();
    try{ document.execCommand('copy'); }catch(e){}
    document.body.removeChild(input);
    resolve();
  });
}

function languageOf(pre, code){
  const raw = [pre && pre.getAttribute('data-lang'), code && code.getAttribute('data-lang'), code && code.className, pre && pre.className].filter(Boolean).join(' ');
  const m = raw.match(/(?:language|lang)-([A-Za-z0-9_+#.-]+)/) || raw.match(/\b([A-Za-z0-9_+#.-]+)\b/);
  let lang = m ? m[1] : '';
  if(!lang || /^(code|pre|preview)$/i.test(lang)) return 'code';
  return lang;
}

function enhanceCodeBlocks(root){
  if(!root) return;
  root.querySelectorAll('pre').forEach(pre => {
    if(pre.closest('.md-code-block')) return;
    const code = pre.querySelector('code');
    const lang = languageOf(pre, code);
    const wrapper = document.createElement('div');
    wrapper.className = 'md-code-block';
    const bar = document.createElement('div');
    bar.className = 'md-code-toolbar';
    const label = document.createElement('span');
    label.className = 'md-code-lang';
    label.textContent = lang;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'md-code-copy';
    uiText(btn, '复制');
    bar.appendChild(label);
    bar.appendChild(btn);
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.appendChild(bar);
    wrapper.appendChild(pre);
    btn.addEventListener('click', () => {
      copyText((code || pre).innerText || '').then(() => {
        uiText(btn, '已复制');
        btn.classList.add('copied');
        clearTimeout(btn.__copyTimer);
        btn.__copyTimer = setTimeout(() => {
          uiText(btn, '复制');
          btn.classList.remove('copied');
        }, 1400);
      });
    });
  });
}

function update(){
  if(out && src){
    if(window.SonglineMarkdown) out.innerHTML = window.SonglineMarkdown.render(src.value);
    else out.textContent = src.value;
    enhanceCodeBlocks(out);
  }
}

function initArticleTags(form){
  const root = form.querySelector('.article-tags');
  if(!root) return;
  const field = root.querySelector('#articleTags');
  const chips = root.querySelector('.tag-selected');
  const panel = root.querySelector('.tag-suggestions');
  const suggestions = panel.querySelector('div');
  const title = form.elements.namedItem('title');
  const key = s => s.toLowerCase().replace(/\s+/gu,'');
  const split = s => s.split(/[,，、;；\r\n]/u).map(t=>t.trim().replace(/\s+/gu,' ')).filter(Boolean);
  const names = new Map(split(root.dataset.choices).map(t=>[key(t),t]));
  const stored = document.createElement('input');
  stored.type='hidden'; stored.name='tags'; stored.value=field.value;
  field.removeAttribute('name'); root.append(stored);
  const selected = new Map();
  let timer;
  function button(text, action){
    const node=document.createElement('button');
    node.type='button';node.textContent=text;
    node.addEventListener('click',action);
    return node;
  }
  function suggest(){
    clearTimeout(timer);
    if(!root.isConnected) return;
    const query=key(field.value);
    const titleText=key(title.value), bodyText=key(src.value.slice(0,8000));
    const ranked=[];
    for(const [id,name] of names){
      if(selected.has(id) || !id.includes(query)) continue;
      const score=query ? (id.startsWith(query)?2:1) :
        (titleText.includes(id)?3:id.length>1 && bodyText.includes(id)?2:0);
      ranked.push({name,score});
    }
    ranked.sort((a,b)=>b.score-a.score);
    const choices=ranked.slice(0,5);
    if(query && !selected.has(query) && !names.has(query)) choices.push({name:field.value.trim(),create:true});
    panel.hidden=!choices.length || selected.size>=10;
    uiText(panel.querySelector('span'),query?'添加标签':choices[0]?.score?'推荐标签':'常用标签');
    suggestions.replaceChildren(...choices.map(({name,create})=>button((create?'＋ ':'')+name,()=>{
      field.value=name;commit();field.focus();
    })));
  }
  function sync(){
    const copy=new Map(selected);
    for(const name of split(field.value)){
      const id=key(name);
      if(!copy.has(id)) copy.set(id,names.get(id)||name);
    }
    stored.value=[...copy.values()].join(', ');
    const issue = copy.size>10 ? '最多添加 10 个标签' :
      [...copy.values()].some(t=>[...t].length>32) ? '单个标签最多 32 个字' :
      (copy.has('site-notice')||copy.has('站点公告')) ? '站点公告由系统管理' : '';
    field.setCustomValidity(issue ? (window.SonglineI18n?.t(issue)||issue) : '');
    return copy;
  }
  function draw(){
    chips.hidden=!selected.size;
    chips.replaceChildren(...[...selected].map(([id,name])=>button(name+' ×',()=>{
      selected.delete(id);sync();draw();field.focus();
      stored.dispatchEvent(new Event('change',{bubbles:true}));
    })));
    suggest();
  }
  function commit(){
    const next=sync();
    if(!field.validity.valid){field.reportValidity();return;}
    next.forEach((name,id)=>selected.set(id,name));
    field.value='';draw();
    stored.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function load(){
    selected.clear();
    for(const name of split(stored.value)) selected.set(key(name),names.get(key(name))||name);
    field.value='';sync();draw();
  }
  field.addEventListener('input',event=>{
    if(event.isComposing) return;
    if(/[,，、;；]/u.test(field.value)) commit();
    else {sync();suggest();}
  });
  field.addEventListener('compositionend',()=>{sync();suggest();});
  field.addEventListener('keydown',event=>{
    if(event.isComposing || event.keyCode===229) return;
    if(event.key==='Enter'){event.preventDefault();commit();}
    if(event.key==='Backspace' && !field.value) chips.lastElementChild?.click();
  });
  field.addEventListener('invalid',()=>{
    if(root.closest('aside').hidden) form.querySelector('.editor-settings-toggle').click();
  });
  stored.addEventListener('input',load);
  for(const input of [title,src]) input.addEventListener('input',()=>{
    clearTimeout(timer);timer=setTimeout(suggest,300);
  });
  load();
}

const form = document.getElementById('article-form');
if(form && src && out){
  // The Markdown import can also replace the body while preview is visible.
  src.addEventListener('input', () => {
    if(!out.hidden) update();
  });
  form.querySelector('[data-writing-mode="preview"]').addEventListener('click', update);
  form.querySelector('.writing-toolbar').addEventListener('click', event => {
    if(event.target.closest('[data-writing-mode="edit"]')) src.scrollIntoView({block:'nearest'});
  });

  const toggle = form.querySelector('.editor-settings-toggle');
  const settings = document.getElementById('editorOptions');
  const compact = window.matchMedia('(max-width: 900px)');
  const lifetime = {signal:window.SonglineDocumentTransition?.signal};
  function showSettings(visible){
    settings.hidden = !visible;
    toggle.setAttribute('aria-expanded',String(visible));
  }
  const tagError = form.dataset.validationError === 'tags';
  showSettings(tagError || !compact.matches);
  initArticleTags(form);
  if(form.dataset.validationError){
    const invalid = tagError ? form.querySelector('#articleTags') : form.elements.namedItem(form.dataset.validationError);
    invalid?.setAttribute('aria-invalid','true');
    invalid?.addEventListener('input',()=>invalid.removeAttribute('aria-invalid'),{once:true});
  }
  toggle.hidden = false;
  toggle.addEventListener('click', () => {
    showSettings(settings.hidden);
    if(compact.matches) form.querySelector('.editor-columns').scrollIntoView({block:'start'});
  });
  compact.addEventListener('change', () => {
    if(!settings.contains(document.activeElement)) showSettings(!compact.matches);
  },lifetime);

  const save = form.querySelector('button[value="save"]');
  document.addEventListener('keydown', event => {
    if(event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey ||
       !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's' ||
       document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if(!event.repeat && form.hasUnsavedChanges?.()) save.click();
  },lifetime);

  const cover = document.getElementById('coverInput');
  const path = form.querySelector('[data-cover-path-editor]');
  const crop = document.getElementById('coverCropOpen');
  function syncCover(){
    crop.disabled = !cover.value.trim();
    if(path.value !== cover.value) path.value = cover.value;
  }
  cover.addEventListener('input',syncCover);
  syncCover();
  form.querySelector('.media-picker-disclosure').addEventListener('click',event => {
    if(event.target.closest('.cover-option')){
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary').focus({preventScroll:true});
    }
  });
  // If an upload is still running, expose the status next to the file controls.
  form.addEventListener('submit', () => {
    if(document.getElementById('coverUpload').disabled){
      showSettings(true);
      settings.scrollIntoView({block:'nearest'});
    }
  });
}

})();
