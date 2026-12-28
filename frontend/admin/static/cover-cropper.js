(function(){
  function uiText(node, value){
    if(window.SonglineI18n) window.SonglineI18n.setText(node, value);
    else if(node) node.textContent = value;
  }
// 统一媒体裁剪器：每个入口通过 data-crop-* 声明输入、输出与比例。
(function(){
  'use strict';
  var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-crop-source][data-crop-target]'));
  var dialog = document.getElementById('coverCropDialog');
  var canvas = document.getElementById('coverCropCanvas');
  var zoomInput = document.getElementById('coverCropZoom');
  var saveButton = document.getElementById('coverCropSave');
  var sizeLabel = document.getElementById('coverCropSize');
  var title = document.getElementById('coverCropTitle');
  if(!buttons.length || !dialog || !canvas || !zoomInput || !saveButton) return;

  var ratios = {'1x1':[1200,1200], '3x2':[1500,1000], '4x3':[1600,1200], '16x9':[1600,900], '40x21':[1200,630]};
  var ctx, pendingSave, iconCrop = false;
  var errorLabel = document.getElementById('coverCropError');
  var image = null, sourcePath = '', sourceInput = null, targetInput = null, activeButton = null;
  var variant = '16x9', baseScale = 1, currentZoom = 1, x = 0, y = 0, dragging = null;

  function activeStatus(){
    if(!activeButton) return null;
    var selector = activeButton.getAttribute('data-crop-status');
    return selector ? document.querySelector(selector) : document.getElementById('coverCropStatus');
  }
  function setStatus(message, isError){
    if(errorLabel){
      errorLabel.hidden = !isError;
      if(isError) uiText(errorLabel, message);
    }
    var status = activeStatus();
    if(!status) return;
    uiText(status, message);
    status.classList.toggle('error', !!isError);
  }
  function mediaActionURL(mediaURL, action){
    return mediaURL + (mediaURL.indexOf('?') === -1 ? '?' : '&') + 'action=' + encodeURIComponent(action);
  }
  function currentSize(){ return iconCrop ? [512,512] : ratios[variant]; }
  function configureCanvas(){
    var size = currentSize();
    canvas.width = size[0]; canvas.height = size[1];
    ctx = canvas.getContext('2d');
    canvas.classList.toggle('is-icon', iconCrop);
    // Keep the pointer area and drawn image aligned when height is constrained.
    canvas.style.maxWidth = (55 * size[0] / size[1]) + 'vh';
    canvas.style.aspectRatio = size[0] + ' / ' + size[1];
    if(sizeLabel) sizeLabel.textContent = size[0] + ' × ' + size[1];
  }
  function draw(){
    if(!image || !image.naturalWidth || !image.naturalHeight) return;
    var zoom = currentZoom;
    var width = image.naturalWidth * baseScale * zoom;
    var height = image.naturalHeight * baseScale * zoom;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if(!iconCrop){
      ctx.fillStyle = '#17243a'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(image, x, y, width, height);
  }
  function clampPosition(){
    if(!image) return;
    var zoom = currentZoom;
    var width = image.naturalWidth * baseScale * zoom;
    var height = image.naturalHeight * baseScale * zoom;
    x = Math.min(0, Math.max(canvas.width - width, x));
    y = Math.min(0, Math.max(canvas.height - height, y));
  }
  function resetCrop(){
    if(!image) return;
    baseScale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    currentZoom = 1; zoomInput.value = '1';
    x = (canvas.width - image.naturalWidth * baseScale) / 2;
    y = (canvas.height - image.naturalHeight * baseScale) / 2;
    clampPosition(); draw();
  }
  function setZoom(next){
    if(!image) return;
    // Range input events arrive after the control's value has changed.
    // Keep the last painted zoom separately to preserve the crop's center.
    var oldZoom = currentZoom;
    next = Math.max(Number(zoomInput.min) || 1, Math.min(Number(zoomInput.max) || 3, next));
    if(next === oldZoom) return;
    var oldWidth = image.naturalWidth * baseScale * oldZoom;
    var oldHeight = image.naturalHeight * baseScale * oldZoom;
    var focusX = (canvas.width / 2 - x) / oldWidth;
    var focusY = (canvas.height / 2 - y) / oldHeight;
    currentZoom = next; zoomInput.value = String(next);
    x = canvas.width / 2 - focusX * image.naturalWidth * baseScale * next;
    y = canvas.height / 2 - focusY * image.naturalHeight * baseScale * next;
    clampPosition(); draw();
  }
  function openCropper(button){
    image = null;
    activeButton = button;
    iconCrop = button.hasAttribute('data-crop-icon');
    sourceInput = document.querySelector(button.getAttribute('data-crop-source'));
    targetInput = document.querySelector(button.getAttribute('data-crop-target'));
    variant = ratios[button.getAttribute('data-crop-ratio')] ? button.getAttribute('data-crop-ratio') : '16x9';
    if(!sourceInput || !targetInput){ setStatus('裁剪入口配置错误，请刷新后重试。', true); return; }
    sourcePath = (sourceInput.value || '').trim();
    if(!sourcePath){ setStatus('请先上传或从媒体库选择一张图片。', true); return; }
    if(!button.closest('[data-site-settings]') && /^\/media\/(projects|memories)\//.test(sourcePath)){
      importLegacySource(button, sourcePath);
      return;
    }
    if(button.closest('[data-site-settings]')){
      try {
        var url = new URL(sourcePath, location.origin);
        if(url.origin !== location.origin || !/^\/uploads\/.+\.(jpe?g|png|webp)$/i.test(url.pathname)) throw new Error();
        sourcePath = decodeURIComponent(url.pathname);
      } catch {
        setStatus('只能裁剪自己媒体库中的 JPG、PNG 或 WebP 图片。', true);
        return;
      }
    }
    if(!/^\/uploads\//.test(sourcePath)){ setStatus('只能裁剪自己媒体库中的 JPG、PNG 或 WebP 图片。', true); return; }
    loadImage();
  }
  function importLegacySource(button, legacyPath){
    setStatus('正在把旧图片迁入媒体库…');
    var holder = button.closest('[data-media-url]');
    var mediaURL = button.getAttribute('data-media-url') || (holder && holder.getAttribute('data-media-url')) || '/admin/media';
    var form = new FormData(); form.append('source', legacyPath);
    fetch(mediaActionURL(mediaURL, 'media-import'), {method:'POST', credentials:'same-origin', body:form})
      .then(function(response){ return response.json().catch(function(){ return {ok:false,error:'迁移服务返回了无效响应'}; }); })
      .then(function(result){
        if(!result || !result.ok || !result.path) throw new Error((result && result.error) || '迁移旧图片失败');
        sourcePath = result.path; sourceInput.value = result.path; targetInput.value = result.path;
        setStatus('旧图片已迁入媒体库，正在读取…'); loadImage();
      })
      .catch(function(error){ setStatus(error && error.message ? error.message : '迁移旧图片失败', true); });
  }
  function loadImage(){
    configureCanvas();
    var label = activeButton.getAttribute('data-crop-label') || '图片';
    if(title) uiText(title, '裁剪' + label + '（' + variant.replace('x', ':') + '）');
    saveButton.disabled = false;
    uiText(saveButton, '保存裁剪图片');
    var initialValue = sourceInput.value;
    setStatus('正在读取原图…');
    var requestedImage = new Image(); requestedImage.decoding = 'async';
    image = requestedImage;
    requestedImage.onload = function(){
      if(image !== requestedImage) return;
      if(sourceInput.value !== initialValue || activeButton.disabled){ image = null; return; }
      resetCrop();
      dialog.returnValue = '';
      if(typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
      setStatus('拖动或缩放后保存，原图会保留。');
    };
    requestedImage.onerror = function(){
      if(image !== requestedImage || sourceInput.value !== initialValue) return;
      image = null; setStatus('图片无法读取。请确认它位于自己的媒体库，且是 JPG、PNG 或 WebP。', true);
    };
    requestedImage.src = sourcePath;
  }

  buttons.forEach(function(button){ button.addEventListener('click', function(){ openCropper(button); }); });
  zoomInput.addEventListener('input', function(){ setZoom(Number(zoomInput.value)); });
  canvas.addEventListener('wheel', function(event){ if(!image) return; event.preventDefault(); setZoom((Number(zoomInput.value) || 1) + (event.deltaY < 0 ? .08 : -.08)); }, {passive:false});
  canvas.addEventListener('pointerdown', function(event){ if(!image || dragging || event.button !== 0) return; dragging = {id:event.pointerId,x:event.clientX,y:event.clientY,imageX:x,imageY:y}; canvas.classList.add('is-dragging'); canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener('pointermove', function(event){
    if(!dragging || dragging.id !== event.pointerId || !image) return;
    var rect = canvas.getBoundingClientRect();
    x = dragging.imageX + (event.clientX - dragging.x) * canvas.width / rect.width;
    y = dragging.imageY + (event.clientY - dragging.y) * canvas.height / rect.height;
    clampPosition(); draw();
  });
  function stopDrag(event){ if(!dragging || (event && event.pointerId !== dragging.id)) return; dragging = null; canvas.classList.remove('is-dragging'); }
  canvas.addEventListener('pointerup', stopDrag); canvas.addEventListener('pointercancel', stopDrag);
  canvas.addEventListener('lostpointercapture', stopDrag);
  dialog.addEventListener('close', function(){
    if(dialog.open) return;
    stopDrag();
    if(pendingSave) pendingSave.abort();
    pendingSave = null;
    if(dialog.returnValue !== 'saved') setStatus('');
    image = null;
    canvas.width = canvas.height = 1;
  });

  saveButton.addEventListener('click', function(){
    if(!image || !sourcePath || !targetInput || !activeButton) return;
    var job = new AbortController();
    pendingSave = job;
    saveButton.disabled = true; setStatus('正在导出裁剪图片…');
    canvas.toBlob(function(blob){
      if(job !== pendingSave || !dialog.open) return;
      var png = blob && blob.type === 'image/png' && (iconCrop || variant === '40x21');
      if(!blob || (!png && blob.type !== 'image/webp')){ saveButton.disabled = false; setStatus('浏览器无法导出 WebP，请换用现代浏览器后重试。', true); return; }
      var form = new FormData();
      form.append('source', sourcePath); form.append('variant', variant); form.append('crop', blob, 'crop-'+variant+(png ? '.png' : '.webp'));
      var holder = activeButton.closest('[data-media-url]');
      var mediaURL = activeButton.getAttribute('data-media-url') || (holder && holder.getAttribute('data-media-url'));
      fetch(mediaActionURL(mediaURL || '/admin/media', 'media-crop'), {method:'POST', credentials:'same-origin', body:form, signal:job.signal})
        .then(function(response){ return response.json().catch(function(){ return {ok:false,error:'裁剪服务返回了无效响应'}; }); })
        .then(function(result){
          if(job !== pendingSave || !dialog.open) return;
          if(!result || !result.ok || !result.path) throw new Error((result && result.error) || '保存裁剪图片失败');
          targetInput.value = result.path;
          targetInput.dispatchEvent(new Event('input', {bubbles:true})); targetInput.dispatchEvent(new Event('change', {bubbles:true}));
          var modeSelector = activeButton.getAttribute('data-crop-mode');
          var mode = modeSelector && document.querySelector(modeSelector); if(mode) mode.value = 'cover';
          document.querySelectorAll('.cover-option').forEach(function(option){ option.classList.toggle('active', option.getAttribute('data-cover') === result.path); });
          if(typeof dialog.close === 'function') dialog.close('saved'); else dialog.removeAttribute('open');
          setStatus('已生成裁剪图片，保存当前内容后即可生效。');
          if(activeButton.hasAttribute('data-crop-refresh')){
            window.setTimeout(function(){
              if(dialog.isConnected && !window.SonglineDocumentTransition?.visit(new URL(location.href), {replace:true})) window.location.reload();
            }, 700);
          }
        })
        .catch(function(error){ if(job === pendingSave && dialog.open) setStatus(error && error.message ? error.message : '保存裁剪图片失败', true); })
        .finally(function(){ if(job === pendingSave){ pendingSave = null; saveButton.disabled = false; } });
    }, iconCrop ? 'image/png' : 'image/webp', .9);
  });
})();

})();
