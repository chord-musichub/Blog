/* Home boot entry. Public navigation is owned by page-transition-system.js. */
(function(){
  'use strict';
  async function initialize(){
    var root = document.documentElement;
    var assets = window.__songlineHomeBootAssets;
    var ready = assets && await assets;
    var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(ready && root.classList.contains('is-boot-preparing') && !reduced && window.SonglineHomeBoot){
      window.SonglineHomeBoot.run({shouldBoot:true});
    }else{
      clearTimeout(window.__songlineBootPrepFallback);
      root.classList.remove('is-boot-preparing', 'is-booting');
      if((!window.__songlineDocumentArrival || reduced) && window.SonglineResources) window.SonglineResources.enter();
    }
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, {once:true});
  else initialize();
})();
