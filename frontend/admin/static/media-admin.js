(function(){
  'use strict';
  const root = document.querySelector('.media-workspace');
  if (!root) return;
  const search = root.querySelector('#mediaSearch');
  const filter = root.querySelector('#mediaFilter');
  const empty = root.querySelector('#mediaSearchEmpty');
  const groups = Array.from(root.querySelectorAll('[data-media-group]'), group => ({
    group,
    label:group.querySelector('h2 [data-i18n-ui]'),
    count:group.querySelector('.soft-count'),
    items:Array.from(group.querySelectorAll('[data-media-item]'))
  }));

  function updateResults(){
    const query = search.value.trim().toLowerCase();
    let total = 0;
    for (const {group, label, count, items} of groups) {
      const included = !filter.value || group.dataset.mediaGroup === filter.value;
      let matches = 0;
      if (included) {
        // Search only saved metadata, including the translated group label.
        const groupMatch = !query || label.textContent.toLowerCase().includes(query);
        for (const item of items) {
          const match = groupMatch || item.dataset.mediaSearch.toLowerCase().includes(query);
          const hidden = !match;
          if (item.hidden !== hidden) item.hidden = hidden;
          if (match) matches++;
        }
      }
      if (count.textContent !== String(matches)) count.textContent = matches;
      group.hidden = matches === 0;
      total += matches;
    }
    empty.hidden = total > 0 || groups.length === 0;
  }
  search.addEventListener('input', updateResults);
  filter.addEventListener('change', updateResults);
  if (search.value || filter.value) updateResults();

  const upload = root.querySelector('#mediaUpload');
  const fileInput = upload.elements.media;
  const triggerLabel = root.querySelector('.media-upload-trigger span');
  function setText(node, text){
    if (window.SonglineI18n) window.SonglineI18n.setText(node, text);
    else node.textContent = text;
  }
  function syncUpload(){
    const file = fileInput.files[0];
    upload.hidden = !file;
    setText(triggerLabel, file ? '更换文件' : '上传素材');
    upload.querySelector('.media-name-field').textContent = file?.name || '';
    if (file) {
      const category = upload.elements.category;
      category.value = filter.value || 'general';
      if (category.selectedIndex === -1) category.selectedIndex = 0;
    }
  }
  fileInput.addEventListener('change', syncUpload);
  // Listen on the form so the uploader has reset the input first, even when
  // music navigation loads the two scripts in a different order.
  upload.addEventListener('click', event => {
    if (!event.target.closest('[data-upload-cancel]')) return;
    syncUpload();
    fileInput.focus({preventScroll:true});
  });
  syncUpload();
  window.addEventListener('pageshow', event => {
    if (event.persisted) { syncUpload(); updateResults(); }
  }, {signal:window.SonglineDocumentTransition?.signal});

  const dialog = root.querySelector('#mediaManage');
  const pathLine = dialog.querySelector('[data-media-path]');
  const feedback = root.querySelector('.media-copy-feedback');
  let feedbackTimer;
  function manage(item, path){
    const name = item.querySelector('.media-filename').textContent;
    dialog.querySelector('#mediaManageTitle').textContent = name;
    pathLine.textContent = path;
    for (const input of dialog.querySelectorAll('[name=old_path]')) input.value = path;
    dialog.querySelector('[name=new_name]').value = name.split('/').pop();
    dialog.querySelector('[name=category]').value = item.closest('[data-media-group]').dataset.mediaGroup;
    dialog.showModal();
  }
  dialog.querySelector('[data-media-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });

  async function copyPath(path){
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(path); return true; } catch {}
    }
    const field = document.createElement('textarea');
    field.value = path;
    field.readOnly = true;
    field.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(field);
    field.select();
    try { return document.execCommand('copy'); }
    catch { return false; }
    finally { field.remove(); }
  }
  root.addEventListener('click', async event => {
    const button = event.target.closest('.media-manage,.copy-media-path');
    if (!button) return;
    const item = button.closest('[data-media-item]');
    const path = item.querySelector('.copy-media-path').dataset.path;
    if (button.matches('.media-manage')) return manage(item, path);
    const copied = await copyPath(path);
    if (!item.isConnected) return;
    if (!copied && !dialog.open) {
      manage(item, path);
      window.getSelection()?.selectAllChildren(pathLine);
      return;
    }
    window.clearTimeout(feedbackTimer);
    setText(feedback, copied ? '已复制' : '复制失败');
    feedback.hidden = false;
    feedbackTimer = window.setTimeout(() => {feedback.hidden = true;}, 1500);
  });
})();
