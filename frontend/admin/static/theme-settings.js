(function(){
  'use strict';
  const form = document.querySelector('[data-appearance]');
  if (!form) return;
  const sample = form.querySelector('.reading-sample');
  const paper = sample.querySelector('.reading-paper');
  const night = sample.querySelector('[data-preview-night]');
  const devices = sample.querySelectorAll('[data-device]');
  const tones = [...form.querySelectorAll('[name="reader_tone"]')];
  const reset = form.querySelector('[data-reading-reset]');
  const value = name => form.elements.namedItem(name).value;
  let device = matchMedia('(max-width:980px)').matches ? 'mobile_font_size' : 'body_font_size';
  let dark = document.documentElement.dataset.adminTheme === 'dark';

  for (const radio of tones) {
    radio.parentNode.style.setProperty('--day', radio.dataset.light);
    radio.parentNode.style.setProperty('--night', radio.dataset.dark);
  }

  function preview(){
    const tone = tones.find(radio => radio.checked) || tones[0];
    sample.toggleAttribute('data-night', dark);
    night.setAttribute('aria-pressed', String(dark));
    night.querySelector('[data-night-label]').hidden = dark;
    night.querySelector('[data-day-label]').hidden = !dark;
    devices.forEach(button => button.setAttribute('aria-pressed',String(button.dataset.device === device)));
    paper.style.setProperty('--sample-accent', dark ? tone.dataset.dark : tone.dataset.light);
    const measure = device === 'mobile_font_size' ? 82 : parseInt(value('reader_width'),10) / 1120 * 100;
    paper.style.setProperty('--measure', measure + '%');
    paper.style.fontSize = value(device);
    paper.style.lineHeight = value('line_height');
  }

  night.addEventListener('click', () => { dark = !dark; preview(); });
  devices.forEach(button => button.addEventListener('click', () => {
    device = button.dataset.device;
    preview();
  }));
  form.querySelector('.appearance-reading').addEventListener('change', event => {
    const name = event.target.name;
    if (name === 'reader_width') device = 'body_font_size';
    if (name === 'body_font_size' || name === 'mobile_font_size') device = name;
    preview();
  });
  reset.addEventListener('click', () => {
    tones[0].checked = true;
    form.querySelectorAll('select[data-default]').forEach(select => select.value = select.dataset.default);
    preview();
  });
  reset.hidden = false;
  preview();
  sample.hidden = false;

  // A closed section must not fetch full-size backgrounds on editor entry.
  form.querySelectorAll('.theme-picture').forEach(container => {
    const section = container.closest('details');
    const input = container.querySelector('input[name]');
    const img = container.querySelector('img');
    const error = container.querySelector('.theme-picture-actions small');
    const clear = container.querySelector('[data-clear-image]');
    let timer;
    function render(){
      clearTimeout(timer);
      clear.hidden = !input.value.trim();
      if (!section.open) return;
      const path = input.value.trim() || container.dataset.default;
      let url;
      try {
        url = new URL(path, location.origin);
        if (!/^https?:$/.test(url.protocol) || url.username || url.password || /^[/\\]{2}/.test(path)) throw new Error();
      } catch {
        img.removeAttribute('src');
        img.hidden = true;
        error.hidden = false;
        return;
      }
      if (url.origin === location.origin && !url.search && !url.hash && /^\/uploads\/.+\.(jpe?g|png)$/i.test(url.pathname)) {
        url.searchParams.set('preview','640');
      }
      if (img.src === url.href) return;
      error.hidden = true;
      img.hidden = false;
      img.src = url.href;
    }
    img.addEventListener('error', () => {img.hidden = true; error.hidden = false;});
    img.addEventListener('load', () => {img.hidden = false; error.hidden = true;});
    section.addEventListener('toggle', render);
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 300); });
    clear.addEventListener('click', () => {
      input.value = '';
      container.querySelector('[role="status"]').textContent = '';
      render();
      input.focus();
    });
    render();
  });
})();
