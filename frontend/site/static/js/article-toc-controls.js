// 记住文章目录的展开状态，并支持鼠标和键盘切换。
(function(){
  if(window.SonglineInitArticleToc) return;
  function init(root){
  const shell = (root || document).querySelector('.article-shell');
  const toc = shell && shell.querySelector('.article-toc');
  if(!shell || !toc || shell.dataset.songlineTocBound === '1') return;
  shell.dataset.songlineTocBound = '1';

  const storageKey = 'songline-toc-state';
  try{
    const saved = localStorage.getItem(storageKey);
    if(saved === 'expanded' || saved === 'collapsed') shell.dataset.tocState = saved;
  }catch(error){}

  const mobile = window.matchMedia('(max-width:980px)');
  const list = toc.querySelector('.toc-body');
  let tracker;
  function stop(){
    if(tracker) tracker.stop();
    tracker = null;
  }
  function refresh(){
    stop();
    if(mobile.matches || shell.hidden || shell.dataset.tocState !== 'expanded' || !list || !window.SonglineReading) return;
    tracker = window.SonglineReading.watchToc(list, list.querySelectorAll('a[href^="#"]'));
  }
  function dispose(){
    stop();
    mobile.removeEventListener('change', refresh);
    window.removeEventListener('songline:article-toc-ready', refresh);
    window.removeEventListener('songline:reading-ready', refresh);
    window.removeEventListener('songline:page-transition-start', dispose);
  }
  mobile.addEventListener('change', refresh);
  window.addEventListener('songline:article-toc-ready', refresh);
  window.addEventListener('songline:reading-ready', refresh);
  window.addEventListener('songline:page-transition-start', dispose);
  toc.addEventListener('transitionend', function(event){
    if(event.target === toc && event.propertyName === 'width' && tracker) tracker.reveal();
  });

  function syncAria(){
    refresh();
    toc.setAttribute('aria-expanded', shell.dataset.tocState === 'expanded' ? 'true' : 'false');
  }

  function toggle(){
    const next = shell.dataset.tocState === 'expanded' ? 'collapsed' : 'expanded';
    shell.dataset.tocState = next;
    try{ localStorage.setItem(storageKey, next); }catch(error){}
    syncAria();
  }

  toc.addEventListener('click', function(event){
    if(!(event.target && event.target.closest('a'))) toggle();
  });
  toc.addEventListener('keydown', function(event){
    if((event.key !== 'Enter' && event.key !== ' ') || event.target !== toc) return;
    event.preventDefault();
    toggle();
  });
  syncAria();
  }
  window.SonglineInitArticleToc = init;
  init(document);
})();
