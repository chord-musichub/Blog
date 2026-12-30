(function () {
  'use strict';

  function responseError(result, status) {
    const error = new Error(result?.error || (status === 413 ? '文件超过服务器允许的大小' : '上传请求失败，请重试'));
    error.status = status;
    return error;
  }

  function transfer(url, body, {progress, signal, staged = false}) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const abort = () => xhr.abort();
      xhr.open('POST', url);
      xhr.responseType = 'json';
      if (staged) xhr.setRequestHeader('X-Songline-Upload', '1');
      xhr.upload.onprogress = event => {
        if (event.lengthComputable && event.total > 0) progress(Math.min(100, Math.floor(event.loaded * 100 / event.total)));
      };
      xhr.upload.onload = () => progress(100);
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.ok) resolve(xhr.response);
        else reject(responseError(xhr.response, xhr.status));
      };
      xhr.onerror = () => reject(responseError(null, xhr.status));
      xhr.onabort = () => reject(new DOMException('Upload canceled', 'AbortError'));
      xhr.onloadend = () => signal?.removeEventListener('abort', abort);
      if (signal?.aborted) {
        reject(new DOMException('Upload canceled', 'AbortError'));
        return;
      }
      signal?.addEventListener('abort', abort, {once:true});
      xhr.send(body);
    });
  }

  window.SonglineMediaTransfer = transfer;

  const form = document.querySelector('.media-upload-form');
  if (!form || !window.AbortController || !window.fetch || !window.XMLHttpRequest) return;
  const input = form.elements.media;
  const panel = form.querySelector('[data-upload-status]');
  const bar = panel.querySelector('progress');
  const percent = panel.querySelector('[data-upload-percent]');
  const message = panel.querySelector('[data-upload-message]');
  const submit = form.querySelector('[type="submit"]');
  const cancel = panel.querySelector('[data-upload-cancel]');
  let current = null;

  function status(text, isError = false) {
    panel.hidden = false;
    message.classList.toggle('error', isError);
    if (window.SonglineI18n) window.SonglineI18n.setText(message, text);
    else message.textContent = text;
  }

  function progress(value) {
    bar.value = value;
    percent.textContent = value + '%';
  }

  function actionURL(action, id) {
    const url = new URL(form.action, location.href);
    url.searchParams.set('action', action);
    if (id) url.searchParams.set('id', id);
    return url;
  }

  async function post(action, id, body, keepalive = false) {
    const response = await fetch(actionURL(action, id), {
      method:'POST', headers:{'X-Songline-Upload':'1'}, body, keepalive
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw responseError(result, response.status);
    return result;
  }

  function discard(job) {
    job.controller.abort();
    if (job.id) return post('upload-cancel', job.id, undefined, true).catch(() => {});
  }

  function reset(hide) {
    if (current?.committing) return;
    const previous = current;
    current = null;
    input.value = '';
    submit.disabled = false;
    panel.hidden = hide;
    cancel.hidden = true;
    if (previous) discard(previous);
  }

  async function confirm(job) {
    if (current !== job || job.committing || !job.ready) return;
    job.committing = true;
    status('正在保存素材…');
    input.disabled = cancel.disabled = submit.disabled = true;
    try {
      const result = await post('upload-confirm', job.id, job.fields);
      const target = new URL(result.location, location.href);
      if (target.origin !== location.origin || !result.location) throw responseError(null);
      current = null;
      if(form.isConnected !== false && !window.SonglineDocumentTransition?.visit?.(target)) location.assign(target.href);
    } catch (error) {
      job.fields = null;
      job.committing = false;
      if (error.status === 410) job.failed = true;
      input.disabled = cancel.disabled = submit.disabled = false;
      status(error.message, true);
    }
  }

  async function start(file, fields = null) {
    const previous = current;
    const job = {id:'', file, fields, controller:new AbortController()};
    current = job;
    submit.disabled = !!fields;
    cancel.hidden = false;
    progress(0);
    status(fields ? '正在上传，完成后自动保存…' : '正在预上传…');
    try {
      if (previous) await discard(previous);
      if (current !== job) return;
      const started = await post('upload-start', '', new URLSearchParams({name:file.name}));
      job.id = started.id;
      if (current !== job) {
        discard(job);
        return;
      }
      await transfer(actionURL('upload-content', job.id), file, {
        staged:true, signal:job.controller.signal,
        progress(value) {
          if (current !== job) return;
          progress(value);
          if (value === 100) status('传输完成，正在确认文件…');
        }
      });
      if (current !== job) return;
      // A tiny transfer can finish before the first upload progress event.
      progress(100);
      job.ready = true;
      if (job.fields) await confirm(job);
      else status('预上传完成，等待确认');
    } catch (error) {
      if (current !== job) return;
      discard(job);
      job.failed = true;
      job.fields = null;
      submit.disabled = false;
      status(error.message, true);
    }
  }

  input.addEventListener('change', () => {
    const file = input.files[0];
    if (file) start(file);
    else reset(true);
  });
  form.addEventListener('submit', event => {
    const file = input.files[0];
    if (!file) return;
    event.preventDefault();
    const fields = new URLSearchParams({category:form.elements.category.value});
    if (!current || current.file !== file || current.failed) {
      start(file, fields);
      return;
    }
    current.fields = fields;
    submit.disabled = true;
    if (current.ready) confirm(current);
    else status('正在上传，完成后自动保存…');
  });
  cancel.addEventListener('click', () => {
    reset(false);
    progress(0);
    status('已取消上传');
  });
  const signal = window.SonglineDocumentTransition?.signal;
  signal?.addEventListener('abort', () => reset(true), {once:true});
  window.addEventListener('pagehide', () => reset(true), {signal});
})();
