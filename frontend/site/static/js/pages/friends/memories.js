(function(){
  'use strict';
  var VERSION = '2.7.0';
  function parseData(root){
    var node = root.querySelector('#memory-room-data');
    try{return node ? JSON.parse(node.textContent || '[]') : [];}catch(e){return [];}
  }
  function init(root){
    root = root || document;
    var room = root.querySelector && root.querySelector('[data-memory-room]');
    if(!room || room.dataset.memoryReady === VERSION) return;
    // 过场替换 main 后，旧时间线的 document/window 监听必须先释放。
    if(typeof window.__songlineMemoryRoomCleanup === 'function') window.__songlineMemoryRoomCleanup();
    room.dataset.memoryReady = VERSION;
    // Hugo 模板已用补零后的 sort_key 排好时间线，并以同一顺序输出卡片与 JSON。
    var data = parseData(room);
    var viewport = room.querySelector('[data-memory-viewport]');
    var track = room.querySelector('[data-memory-track]');
    var cards = Array.prototype.slice.call(room.querySelectorAll('[data-memory-card]'));
    var lightbox = document.querySelector('[data-memory-lightbox]');
    if(!cards.length || !viewport || !track){ delete room.dataset.memoryReady; return; }
    var monthCount = Math.max(1, Number(track.dataset.memoryCount) || data.length);
    var step = 0, position = 0, target = 0, minimum = 0, drag = null, frame = 0, dragFrame = 0, dragNext = 0;
    var suppressUntil = 0, scrollLimit = 0;
    var disposed = false, resizeFrame = 0;
    var lightboxOpener = null;
    // Stagger dates, not individual cards: every card on a date shares a base.
    cards.forEach(function(card){ card.dataset.memoryLane = String((Number(card.dataset.memoryMonthIndex) || 0) % 3); });
    function reduced(){ return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    function measure(){
      // Resize already changed clientHeight. Keep the date line pinned if it was
      // at the bottom, accounting for scrollTop being clamped on expansion.
      var visibleLimit = Math.min(scrollLimit, viewport.scrollHeight - viewport.clientHeight);
      var bottom = Math.max(0, visibleLimit - viewport.scrollTop);
      step = Math.round(Math.min(390, Math.max(218, window.innerWidth * .27)));
      track.style.setProperty('--memory-step', step + 'px');
      // Measure actual card/title bounds at this breakpoint. Tall stacks must
      // remain reachable on desktops too, including short or zoomed viewports.
      var viewportHeight = viewport.clientHeight;
      var requiredHeight = 0;
      cards.forEach(function(card){
        var button = card.querySelector('[data-memory-open]');
        var caption = card.querySelector('.memory-room__caption');
        if(!button) return;
        var imageTop = parseFloat(getComputedStyle(button).bottom) + button.offsetHeight;
        var titleTop = caption ? parseFloat(getComputedStyle(caption).bottom) + caption.offsetHeight : 0;
        requiredHeight = Math.max(requiredHeight, imageTop + 120, titleTop + 120);
      });
      // Keep empty sky outside the moving layer without clipping cards or glows.
      var trackHeight = Math.ceil(requiredHeight) || viewportHeight;
      track.style.height = trackHeight + 'px';
      track.style.marginTop = Math.max(0, viewportHeight - trackHeight) + 'px';
      scrollLimit = viewport.scrollHeight - viewport.clientHeight;
      viewport.scrollTop = Math.max(0, scrollLimit - bottom);
      minimum = -Math.max(0, (monthCount - 1) * step);
    }
    function clamp(value){ return Math.max(minimum, Math.min(0, value)); }
    function paint(){ track.style.transform = 'translate3d(' + position + 'px,0,0)'; }
    function glide(){
      if(disposed || document.hidden || !room.isConnected){ frame = 0; return; }
      position += (target - position) * .16;
      if(Math.abs(target - position) < .25){ position = target; paint(); frame = 0; return; }
      paint(); frame = window.requestAnimationFrame(glide);
    }
    function moveTo(value, immediate){
      target = clamp(value);
      if(immediate || reduced()){
        if(frame) window.cancelAnimationFrame(frame);
        frame = 0; position = target; paint(); return;
      }
      if(!frame) frame = window.requestAnimationFrame(glide);
    }
    function focusMemory(index){
      moveTo(-Math.max(0, Math.min(monthCount - 1, index)) * step, true);
    }
    function open(item, opener){
      if(!item || !lightbox) return;
      lightboxOpener = opener || document.activeElement;
      lightbox.hidden = false; lightbox.setAttribute('aria-hidden','false');
      lightbox.querySelector('[data-memory-lightbox-image]').src = item.image || '';
      if(window.SonglineResources) window.SonglineResources.image(lightbox.querySelector('[data-memory-lightbox-image]'));
      lightbox.querySelector('[data-memory-lightbox-image]').alt = item.title || item.date || '';
      lightbox.querySelector('[data-memory-lightbox-date]').textContent = item.date || '';
      lightbox.querySelector('[data-memory-lightbox-title]').textContent = item.title || item.date || '';
      lightbox.querySelector('[data-memory-lightbox-description]').textContent = item.description || '';
      document.documentElement.classList.add('is-memory-lightbox-open');
      if(!lightbox.open) lightbox.showModal();
      var closeButton = lightbox.querySelector('[data-memory-close]'); if(closeButton) closeButton.focus();
    }
    function close(restoreFocus){
      if(!lightbox || lightbox.hidden) return;
      if(lightbox.open) lightbox.close();
      lightbox.hidden = true; lightbox.setAttribute('aria-hidden','true');
      document.documentElement.classList.remove('is-memory-lightbox-open');
      if(restoreFocus !== false && lightboxOpener && lightboxOpener.isConnected) lightboxOpener.focus({preventScroll:true});
      lightboxOpener = null;
    }
    function itemFromCard(card){
      return {
        date:card.dataset.memoryDate || '',
        title:card.dataset.memoryTitle || '',
        image:card.dataset.memoryImage || '',
        description:card.dataset.memoryDescription || ''
      };
    }
    function onCardClick(event){
      if(Date.now() < suppressUntil){ event.preventDefault(); return; }
      var card = event.currentTarget.closest('[data-memory-card]');
      if(card) open(itemFromCard(card), event.currentTarget);
    }
    cards.forEach(function(card){
      var button = card.querySelector('[data-memory-open]');
      if(button) button.addEventListener('click', onCardClick);
      card.querySelectorAll('img').forEach(function(image){ image.draggable = false; });
    });
    function onPointerDown(event){
      if(event.button !== undefined && event.button !== 0) return;
      if(drag || event.isPrimary === false) return;
      if(frame){ window.cancelAnimationFrame(frame); frame = 0; }
      target = position;
      drag = { id:event.pointerId, x:event.clientX, y:event.clientY, position:position, moved:false };
    }
    function onPointerMove(event){
      if(!drag || event.pointerId !== drag.id) return;
      var delta = event.clientX - drag.x;
      if(!drag.moved){
        if(Math.abs(delta) < 8) return;
        // Let the browser handle vertical scrolling and pinch zoom without cancellation.
        if(event.pointerType === 'touch' && Math.abs(event.clientY - drag.y) > Math.abs(delta)) return;
        drag.moved = true;
        viewport.setPointerCapture && viewport.setPointerCapture(event.pointerId);
        viewport.classList.add('is-dragging'); track.classList.add('is-dragging');
      }
      dragNext = drag.position + delta;
      // 高频 pointermove 合并至每个动画帧，避免图片很多时反复重排造成卡顿。
      if(!dragFrame) dragFrame = window.requestAnimationFrame(function(){
        dragFrame = 0;
        if(drag) moveTo(dragNext, true);
      });
    }
    function stopDrag(event){
      if(!drag || event && event.pointerId !== drag.id) return;
      if(dragFrame){ window.cancelAnimationFrame(dragFrame); dragFrame = 0; moveTo(dragNext, true); }
      if(drag.moved) suppressUntil = Date.now() + 400;
      var pointerId = drag.id;
      drag = null;
      if(viewport.hasPointerCapture && viewport.hasPointerCapture(pointerId)) viewport.releasePointerCapture(pointerId);
      viewport.classList.remove('is-dragging'); track.classList.remove('is-dragging');
    }
    function onWheel(event){
      if(viewport.scrollHeight > viewport.clientHeight + 1 && !event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) return;
      var delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if(!delta) return;
      event.preventDefault(); moveTo(target - delta * .62, false);
    }
    function onLostPointerCapture(event){
      // Ignore the photo's implicit-capture loss when the viewport takes over.
      if(event.target === viewport) stopDrag(event);
    }
    function onLightboxClick(event){ if(event.target === lightbox) close(); }
    function onLightboxCancel(event){ event.preventDefault();close(); }
    function onLightboxClose(){ if(!lightbox.open) close(); }
    function onResize(){
      if(disposed || resizeFrame) return;
      resizeFrame = window.requestAnimationFrame(function(){ resizeFrame = 0;if(disposed) return;measure();moveTo(target,true); });
    }
    function suspend(){
      stopDrag();
      if(frame) window.cancelAnimationFrame(frame);
      frame = 0;target = position;
    }
    function onVisibility(){ if(document.hidden) suspend();else onResize(); }
    function onPageHide(event){ if(event.persisted) suspend();else cleanup(); }
    function onPageShow(event){ if(event.persisted) onResize(); }
    function cleanup(){
      if(disposed) return;
      disposed = true;delete room.dataset.memoryReady;
      window.cancelAnimationFrame(resizeFrame);
      if(frame) window.cancelAnimationFrame(frame);
      if(dragFrame) window.cancelAnimationFrame(dragFrame);
      frame = 0; dragFrame = 0; drag = null;
      viewport.classList.remove('is-dragging'); track.classList.remove('is-dragging');
      cards.forEach(function(card){
        var button = card.querySelector('[data-memory-open]');
        if(button) button.removeEventListener('click', onCardClick);
      });
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
      viewport.removeEventListener('lostpointercapture', onLostPointerCapture);
      viewport.removeEventListener('wheel', onWheel);
      if(lightbox){
        lightbox.removeEventListener('click', onLightboxClick);
        lightbox.removeEventListener('cancel', onLightboxCancel);
        lightbox.removeEventListener('close', onLightboxClose);
        var closeButton = lightbox.querySelector('[data-memory-close]');
        if(closeButton) closeButton.removeEventListener('click', close);
      }
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', suspend);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('songline:page-transition-start', onTransitionStart);
      close(false);
      if(window.__songlineMemoryRoomCleanup === cleanup) window.__songlineMemoryRoomCleanup = null;
    }
    function onTransitionStart(event){
      var from = event.detail && event.detail.from || '';
      if(from.indexOf('/friends/memories/') === 0) cleanup();
    }
    viewport.addEventListener('pointerdown', onPointerDown);
    viewport.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDrag); window.addEventListener('pointercancel', stopDrag);
    viewport.addEventListener('lostpointercapture', onLostPointerCapture);
    viewport.addEventListener('wheel', onWheel, {passive:false});
    if(lightbox){
      lightbox.addEventListener('click', onLightboxClick);
      lightbox.addEventListener('cancel', onLightboxCancel);
      lightbox.addEventListener('close', onLightboxClose);
      var closeButton = lightbox.querySelector('[data-memory-close]'); if(closeButton) closeButton.addEventListener('click', close);
    }
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', suspend);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('songline:page-transition-start', onTransitionStart);
    window.__songlineMemoryRoomCleanup = cleanup;
    measure(); focusMemory(Number(cards[cards.length - 1].dataset.memoryMonthIndex) || 0);
  }
  window.SonglineInitMemoryRoom = init;
})();
