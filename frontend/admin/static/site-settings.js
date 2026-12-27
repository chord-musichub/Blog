(function(){
  'use strict';
  const form = document.querySelector('[data-site-settings]');
  if (!form) return;
  const panel = form.querySelector('.site-previews');
  const icon = panel.querySelector('[data-preview-icon]');
  const image = panel.querySelector('[data-preview-image]');
  const value = name => form.elements.namedItem(name)?.value.trim() || '';
  const error = image.nextElementSibling;

  for (const img of [image, icon]) {
    img.addEventListener('load', () => {
      img.hidden = false;
      if (img === image) error.hidden = true;
    });
    img.addEventListener('error', () => {
      img.hidden = true;
      if (img === image) error.hidden = false;
    });
  }
  function previewImage(img, path) {
    let url;
    try {
      if (path && !/^[/\\]{2}/.test(path)) {
        const candidate = new URL(path, location.origin);
        if (/^https?:$/.test(candidate.protocol) && !candidate.username && !candidate.password) {
          // Keep the saved URL intact. The creator center only needs a small preview.
          if (img === image && candidate.origin === location.origin && !candidate.search && !candidate.hash &&
              /^\/uploads\/.+\.(jpe?g|png)$/i.test(candidate.pathname)) {
            candidate.searchParams.set('preview','640');
          }
          url = candidate.href;
        }
      }
    } catch {}
    if (url && img.src === url) return;
    img.hidden = true;
    if (img === image) error.hidden = !path || !!url;
    if (url) img.src = url;
    else img.removeAttribute('src');
  }
  function artwork() {
    previewImage(icon, value('favicon') || value('logo_icon'));
    const cover = value('article_default_cover');
    const fallback = cover === '/uploads/admin/article/article_default.png' ? '' : cover;
    const brand = value('logo_icon') || value('favicon');
    const src = value('share_image') || fallback || brand;
    image.classList.toggle('is-brand', src === brand);
    image.parentElement.hidden = !src;
    previewImage(image, src);
  }
  function text() {
    const name = value('site_title');
    const title = value('home_title') || name;
    const description = value('description').replace(/\s+/g,' ') || '记录学习、创作与生活的个人博客。';
    const origin = form.dataset.origin || value('public_origin');
    panel.querySelector('[data-preview-host]').textContent = origin.replace(/^https?:\/\//i, '').replace(/\/$/, '') || name;
    panel.querySelectorAll('[data-preview-title]').forEach(node => node.textContent = title);
    panel.querySelectorAll('[data-preview-description]').forEach(node => node.textContent = description);
    image.alt = value('share_image_alt') || name;
  }
  let pending;
  form.addEventListener('input', event => {
    if (['share_image','article_default_cover','logo_icon','favicon'].includes(event.target.name)) {
      clearTimeout(pending);
      pending = setTimeout(artwork, 350);
    }
    if (['site_title','home_title','description','share_image','share_image_alt','public_origin'].includes(event.target.name)) text();
  });
  form.addEventListener('invalid', event => {
    const section = event.target.closest('details');
    if (section) section.open = true;
  }, true);
  text();
  artwork();
  panel.hidden = false;
})();
