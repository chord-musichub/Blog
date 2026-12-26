(function(){
  'use strict';

  var VERSION = '20.20.6';
  var frame = 0;
  var settleTimer = 0;
  var finalTimer = 0;
  var desktop = window.matchMedia && window.matchMedia('(min-width: 821px)');
  var activeHeader = null;
  var clearance = '';
  var observer = window.ResizeObserver && new window.ResizeObserver(schedule);
  var headerSelector = [
    '.modern-site-header',
    '.site-header',
    '.topbar',
    'header[role="banner"]',
    'body > header'
  ].join(',');

  function findHeader(){
    var nodes = Array.prototype.slice.call(document.querySelectorAll(headerSelector));
    if(!nodes.length) return null;

    // 优先使用可见的顶层站点页眉。
    for(var i = 0; i < nodes.length; i++){
      var node = nodes[i];
      if(!node || node.closest('.mobile-toc-drawer, .modal, .drawer')) continue;
      var style = window.getComputedStyle(node);
      if(style.display === 'none' || style.visibility === 'hidden') continue;
      var rect = node.getBoundingClientRect();
      if(rect.width > 240 && rect.height > 30) return node;
    }
    return nodes[0];
  }

  function measure(){
    var enabled = (!desktop || desktop.matches) && document.body.dataset.pageScene !== 'audio';
    var header = enabled ? findHeader() : null;
    var root = document.documentElement;
    if(header !== activeHeader){
      if(observer) observer.disconnect();
      if(activeHeader) activeHeader.removeAttribute('data-desktop-fixed-nav');
      activeHeader = header;
      if(!header){
        root.classList.remove('has-desktop-fixed-nav');
        root.style.removeProperty('--desktop-fixed-nav-height');
        clearance = '';
        return;
      }
      header.setAttribute('data-desktop-fixed-nav', VERSION);
      root.classList.add('has-desktop-fixed-nav');
      if(observer) observer.observe(header, {box:'border-box'});
    }
    if(!header) return;

    // fixed 之后 rect.top 会是 0，因此高度只取 height。
    var rect = header.getBoundingClientRect();
    // The desktop HUD shell can legitimately have zero height: keep the
    // minimum clearance instead of treating zero as a missing measurement.
    var measuredHeight = Number.isFinite(rect.height) ? rect.height : header.offsetHeight;
    var height = Math.max(56, Math.ceil(Number.isFinite(measuredHeight) ? measuredHeight : 72));
    if(clearance !== height + 'px'){
      clearance = height + 'px';
      root.style.setProperty('--desktop-fixed-nav-height', clearance);
    }
  }

  function schedule(){
    if(!activeHeader && desktop && !desktop.matches) return;
    window.clearTimeout(settleTimer);
    window.clearTimeout(finalTimer);
    if(frame) return;
    frame = window.requestAnimationFrame(function(){
      frame = 0;
      measure();
      if(observer || !activeHeader) return;
      // Legacy browsers cannot observe late font / header size changes.
      settleTimer = window.setTimeout(measure, 80);
      finalTimer = window.setTimeout(measure, 240);
    });
  }

  window.SonglineDesktopFixedNav = {
    version: VERSION,
    refresh: schedule
  };

  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', schedule);
  }else{
    schedule();
  }

  window.addEventListener('load', schedule);
  window.addEventListener('pageshow', schedule);
  if(observer && desktop && desktop.addEventListener){
    desktop.addEventListener('change', schedule);
  }else{
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
  }
  window.addEventListener('songline:page-swap', schedule);
})();
