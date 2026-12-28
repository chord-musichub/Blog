(function () {
  'use strict';

  function setText(node, message) {
    if (window.SonglineI18n) window.SonglineI18n.setText(node, message);
    else node.textContent = message;
  }

  document.querySelectorAll('[data-cover-upload], #coverUpload').forEach(input => {
    const cover = document.querySelector(input.getAttribute('data-cover-target') || '#coverInput');
    const status = document.querySelector(input.getAttribute('data-cover-status') || '#coverCropStatus');
    const launch = input.closest('[data-media-url]') || document.querySelector('.cover-crop-launch[data-media-url]');
    const transfer = window.SonglineMediaTransfer;
    if (!cover || !launch || !transfer) return;

    const settings = input.closest('[data-site-settings],[data-appearance]');
    const crop = launch.querySelector('.site-image-croppable [data-crop-source]');
    function updateCrop() {
      if (crop) crop.disabled = input.disabled || !cover.value.trim();
    }
    updateCrop();
    let controller = null;
    window.SonglineDocumentTransition?.signal?.addEventListener('abort',()=>controller?.abort(),{once:true});
    // A typed URL or a reset takes precedence over any pending upload.
    if (settings) cover.addEventListener('input', () => {
      controller?.abort();
      controller = null;
      showStatus('');
      updateCrop();
    });
    const percent = document.createElement('output');
    percent.className = 'meta';
    percent.setAttribute('aria-live', 'off');
    percent.hidden = true;
    const cancel = document.createElement('button');
    cancel.className = 'btn small secondary';
    cancel.type = 'button';
    cancel.hidden = true;
    setText(cancel, '取消上传');
    (input.closest('label') || input).after(percent, cancel);
    cancel.addEventListener('click', () => controller?.abort());
    input.closest('form')?.addEventListener('submit', event => {
      if (!controller) return;
      event.preventDefault();
      showStatus('图片正在上传，请完成后再保存。', true);
    }, true);

    function showStatus(message, error = false) {
      if (!status) return;
      setText(status, message);
      status.classList.toggle('error', error);
    }

    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      if (!/^image\/(jpeg|png|webp|gif|svg\+xml)$/i.test(file.type) && !/\.(jpe?g|png|webp|gif|svg)$/i.test(file.name)) {
        showStatus('请选择 JPG、PNG、WebP、GIF 或 SVG 图片。', true);
        input.value = '';
        return;
      }
      if (file.size > 16 * 1024 * 1024) {
        showStatus('封面不能超过 16 MB。', true);
        input.value = '';
        return;
      }
      const data = new FormData();
      data.append('cover', file);
      const category = launch.getAttribute('data-media-category');
      if (category) data.append('category', category);
      const url = new URL(launch.getAttribute('data-media-url'), location.href);
      url.searchParams.set('action', 'cover-upload');

      controller = new AbortController();
      input.disabled = true;
      updateCrop();
      cancel.hidden = cancel.disabled = percent.hidden = false;
      percent.textContent = '0%';
      showStatus('正在上传图片…');
      try {
        const result = await transfer(url, data, {
          signal:controller.signal,
          progress(value) {
            percent.textContent = value + '%';
            if (value === 100) {
              cancel.disabled = true;
              showStatus('正在保存素材…');
            }
          }
        });
        if (!controller) return;
        if (!result.path) throw new Error('上传封面失败');
        controller = null;
        cover.value = result.path;
        cover.dispatchEvent(new Event('input', {bubbles:true}));
        document.querySelectorAll('.cover-option').forEach(option => {
          option.classList.toggle('active', option.getAttribute('data-cover') === result.path);
        });
        showStatus(settings ? '图片已上传，保存后生效。' : '已上传，可继续裁剪。');
      } catch (error) {
        if (!controller && error.name === 'AbortError') return;
        if (error.name === 'AbortError') showStatus('已取消上传');
        else showStatus(error.message || '上传封面失败', true);
      } finally {
        input.value = '';
        input.disabled = false;
        updateCrop();
        controller = null;
        cancel.hidden = percent.hidden = true;
      }
    });
  });
})();
