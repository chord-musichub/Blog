(function(){
  function uiText(node, value){
    if(window.SonglineI18n) window.SonglineI18n.setText(node, value);
    else if(node) node.textContent = value;
  }
(function(){
  'use strict';
  if(window.SonglineInitHomeMusic) return;

  var AUDIO_RE = /\.(mp3|flac|wav|m4a|aac|ogg|opus)$/i;
  var DB_NAME = 'songline-home-music';
  var DB_STORE = 'sources';
  var DB_KEY = 'default-directory';
  var LAST_INDEX_KEY = 'songline-home-music-last-index';

  function isAudio(file){
    return !!(file && (file.type && file.type.indexOf('audio/') === 0 || AUDIO_RE.test(file.name || '')));
  }

  function displayName(file){
    return String(file && file.name || '未命名曲目').replace(/\.[^.]+$/, '');
  }

  function readLastIndex(){
    try{ return Math.max(0, Number(localStorage.getItem(LAST_INDEX_KEY) || 0) || 0); }catch(e){ return 0; }
  }

  function saveLastIndex(index){
    try{ localStorage.setItem(LAST_INDEX_KEY, String(index)); }catch(e){}
  }

  function openDatabase(){
    return new Promise(function(resolve, reject){
      if(!window.indexedDB) return reject(new Error('IndexedDB unavailable'));
      var request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = function(){
        if(!request.result.objectStoreNames.contains(DB_STORE)) request.result.createObjectStore(DB_STORE);
      };
      request.onsuccess = function(){ resolve(request.result); };
      request.onerror = function(){ reject(request.error || new Error('IndexedDB unavailable')); };
    });
  }

  async function readDirectoryHandle(){
    try{
      var db = await openDatabase();
      var handle = await new Promise(function(resolve, reject){
        var request = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(DB_KEY);
        request.onsuccess = function(){ resolve(request.result || null); };
        request.onerror = function(){ reject(request.error); };
      });
      db.close();
      return handle;
    }catch(e){ return null; }
  }

  async function collectDirectoryFiles(handle, list){
    list = list || [];
    for await (var entry of handle.values()){
      if(entry.kind === 'directory') await collectDirectoryFiles(entry, list);
      else if(entry.kind === 'file'){
        var file = await entry.getFile();
        if(isAudio(file)) list.push(file);
      }
    }
    return list;
  }

  function init(root){
    root = root || document;
    var host = root.querySelector ? root.querySelector('[data-home-music]') : null;
    if(!host || host.dataset.homeMusicReady === '1') return;
    host.dataset.homeMusicReady = '1';

    if(window.__songlineHomeMusicPlayer && typeof window.__songlineHomeMusicPlayer.destroy === 'function'){
      window.__songlineHomeMusicPlayer.destroy();
    }

    var audio = host.querySelector('[data-home-music-audio]');
    var playGlyph = host.querySelector('[data-home-music-play-glyph]');
    var title = host.querySelector('[data-home-music-title]');
    var artist = host.querySelector('[data-home-music-artist]');
    var status = host.querySelector('[data-home-music-status]');
    var toggle = host.querySelector('[data-home-music-toggle]');
    var fileInput = host.querySelector('[data-home-music-file]');
    var folderInput = host.querySelector('[data-home-music-folder]');
    var listPanel = host.querySelector('[data-home-music-playlist]');
    var list = host.querySelector('[data-home-music-playlist-list]');
    var listToggle = host.querySelector('[data-home-music-list-toggle]');
    var sourceToggle = host.querySelector('[data-home-music-source-toggle]');
    var volumeButton = host.querySelector('[data-home-music-volume]');
    var volumeInput = host.querySelector('[data-home-music-volume-input]');
    var volumeControl = host.querySelector('.songline-home-music-volume-control');
    var spectrumBars = host.querySelector('[data-home-music-bars]');
    var homePanel = host.closest('[data-home-panel]');
    var spectrumObserver = null, spectrumInView = true;
    // 手机端由 audio 直接出声。频谱只能读取副本，不能接管播放通道。
    var nativePlayback = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
    if(nativePlayback && !audio.captureStream){
      var spectrum = host.querySelector('[data-home-music-spectrum]');
      if(spectrum) spectrum.hidden = true;
      spectrumBars = null;
    }
    var spectrumStream = null;
    var audioContext = null;
    var analyser = null;
    var sourceNode = null;
    var spectrumData = null;
    var spectrumFrame = 0;
    var bars = [];
    var barValues = [], barBands = [];
    var tracks = [];
    var listTracks = null, listRows = [], listCurrent = -1;
    var current = -1;
    var activeUrl = '';
    var metadataToken = 0;
    var volumeFadeTimer = 0;
    var volumeFadeResolve = null;
    var preferredVolume = .88;
    var isMuted = false;
    var disposed = false;
    var playbackId = 0;

    setVolume(preferredVolume);
    function setVolume(value){
      // 部分手机只允许系统音量键调节，不能因此中断选曲或播放。
      try{ audio.volume = value; }catch(e){}
    }

    function setStatus(message, failed){
      if(!status) return;
      status.classList.toggle('is-error', !!failed);
      uiText(status, message);
    }
    function setText(node,value){
      if(window.SonglineI18n) window.SonglineI18n.setContent(node,value || '');
      else if(node) node.textContent=value || '';
    }
    function revokeActiveUrl(){
      if(!activeUrl) return;
      try{ URL.revokeObjectURL(activeUrl); }catch(e){}
      activeUrl = '';
    }

    function updateControls(){
      var hasTrack = current >= 0 && current < tracks.length;
      host.classList.toggle('has-track', hasTrack);
      host.classList.toggle('is-playing', !audio.paused && hasTrack);
      if(toggle){
        toggle.setAttribute('aria-label', !audio.paused && hasTrack ? '暂停' : hasTrack ? '播放' : '选择音乐');
        toggle.setAttribute('aria-pressed', !audio.paused && hasTrack ? 'true' : 'false');
        toggle.title = !audio.paused && hasTrack ? '暂停' : hasTrack ? '播放' : '选择音乐';
      }
      if(playGlyph) playGlyph.textContent = !audio.paused && hasTrack ? 'Ⅱ' : '▶';
      if(listToggle) listToggle.setAttribute('aria-expanded', listPanel && !listPanel.hidden ? 'true' : 'false');
      if(volumeButton){
        var muted = isMuted || preferredVolume <= 0;
        volumeButton.setAttribute('aria-pressed', muted ? 'true' : 'false');
        volumeButton.setAttribute('aria-label', muted ? '取消静音' : '静音');
        volumeButton.title = muted ? '取消静音' : '静音';
      }
      if(volumeInput) volumeInput.value = String(Math.round(preferredVolume * 100));
      host.classList.toggle('is-muted', isMuted || preferredVolume <= 0);
    }

    function cancelVolumeFade(){
      if(volumeFadeTimer) clearTimeout(volumeFadeTimer);
      volumeFadeTimer = 0;
      if(volumeFadeResolve){
        var resolve = volumeFadeResolve;
        volumeFadeResolve = null;
        resolve();
      }
    }

    function fadeAudioVolume(target, duration){
      cancelVolumeFade();
      target = Math.max(0, Math.min(1, Number(target) || 0));
      duration = Math.max(0, Number(duration) || 0);
      var initial = audio.volume;
      if(document.hidden || !duration || Math.abs(initial - target) < .005){ audio.volume = target; return Promise.resolve(); }
      return new Promise(function(resolve){
        var started = Date.now();
        volumeFadeResolve = resolve;
        function finish(){
          volumeFadeTimer = 0;
          volumeFadeResolve = null;
          resolve();
        }
        function step(){
          if(document.hidden){ audio.volume = target; finish(); return; }
          var progress = Math.min(1, (Date.now() - started) / duration);
          var eased = 1 - Math.pow(1 - progress, 3);
          audio.volume = initial + (target - initial) * eased;
          if(progress < 1){ volumeFadeTimer = setTimeout(step, 16); return; }
          finish();
        }
        volumeFadeTimer = setTimeout(step, 0);
      });
    }

    function setPreferredVolume(value){
      preferredVolume = Math.max(0, Math.min(1, Number(value) || 0));
      isMuted = false;
      try{ audio.muted = false; }catch(e){}
      cancelVolumeFade();
      setVolume(preferredVolume);
      updateControls();
    }

    function renderList(){
      if(!list) return;
      if(listTracks !== tracks){
        var fragment = document.createDocumentFragment();
        listRows = tracks.map(function(track, index){
          var button = document.createElement('button');
          var name = document.createElement('span'), author = document.createElement('small');
          button.type = 'button';
          button.dataset.homeTrackIndex = String(index);
          name.textContent = track.title || displayName(track.file);
          if(track.artist) setText(author,track.artist);else uiText(author,'本地音频');
          button.appendChild(name);button.appendChild(author);fragment.appendChild(button);
          return {button:button,name:name,author:author};
        });
        list.replaceChildren(fragment);
        listTracks = tracks;listCurrent = -1;
      }
      if(listCurrent !== current){
        if(listRows[listCurrent]) listRows[listCurrent].button.classList.remove('is-current');
        if(listRows[current]) listRows[current].button.classList.add('is-current');
        listCurrent = current;
      }
      var row = listRows[current], track = tracks[current];
      if(row && track){
        var name = track.title || displayName(track.file), author = track.artist || '本地音频';
        if(row.name.textContent !== name) row.name.textContent = name;
        if(track.artist) setText(row.author,author);else uiText(row.author,'本地音频');
      }
    }

    function onPlaylistClick(event){
      var button = event.target.closest && event.target.closest('[data-home-track-index]');
      if(disposed || !button || !list.contains(button)) return;
      var index = Number(button.dataset.homeTrackIndex);
      if(Number.isInteger(index) && index >= 0 && index < tracks.length) loadTrack(index, true);
    }

    function setBarScale(index, value){
      if(barValues[index] === value) return;
      bars[index].style.setProperty('--bar-scale', value);
      barValues[index] = value;
    }

    function resetSpectrum(){
      bars.forEach(function(bar, index){
        var idle = .20 + ((index * 17 + 11) % 31) / 100;
        setBarScale(index, idle.toFixed(2));
      });
    }

    function createBars(){
      if(!spectrumBars || bars.length) return;
      var count = window.matchMedia && window.matchMedia('(max-width:760px)').matches ? 22 : 34;
      var fragment = document.createDocumentFragment();
      for(var index = 0; index < count; index++){
        var bar = document.createElement('i');
        bar.className = 'songline-home-music-bar';
        bar.style.setProperty('--bar-index', String(index));
        fragment.appendChild(bar);
        bars.push(bar);
      }
      spectrumBars.appendChild(fragment);
      resetSpectrum();
    }

    function releaseSpectrumSource(){
      try{ if(sourceNode) sourceNode.disconnect(); }catch(e){}
      sourceNode = null;
      if(spectrumStream){
        spectrumStream.getTracks().forEach(function(track){ track.stop(); });
        spectrumStream = null;
      }
    }

    function ensureAnalyser(){
      if(sourceNode) return true;
      if(nativePlayback && !audio.captureStream) return false;
      var Context = window.AudioContext || window.webkitAudioContext;
      if(!Context) return false;
      try{
        if(!audioContext){
          audioContext = new Context();
          if(nativePlayback) audioContext.onstatechange = syncSpectrum;
        }
        if(!analyser){
          analyser = audioContext.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = .78;
        }
        if(nativePlayback){
          spectrumStream = audio.captureStream();
          sourceNode = audioContext.createMediaStreamSource(spectrumStream);
        }else{
          sourceNode = audioContext.createMediaElementSource(audio);
          analyser.connect(audioContext.destination);
        }
        sourceNode.connect(analyser);
        spectrumData = new Uint8Array(analyser.frequencyBinCount);
        var usable = Math.max(12, Math.floor(spectrumData.length * .72));
        barBands = bars.map(function(bar, index){
          var from = Math.floor(index * usable / bars.length);
          var to = Math.max(from + 1, Math.floor((index + 1) * usable / bars.length));
          return {from:from,to:to,weight:.66 + ((index * 29 + 17) % 47) / 100};
        });
        return true;
      }catch(e){
        releaseSpectrumSource();
        return false;
      }
    }

    function cancelSpectrumFrame(){
      if(spectrumFrame) window.cancelAnimationFrame(spectrumFrame);
      spectrumFrame = 0;
    }

    function stopSpectrum(){
      window.removeEventListener('songline:home-panel-state', syncSpectrum);
      if(spectrumObserver) spectrumObserver.disconnect();
      spectrumObserver = null;
      cancelSpectrumFrame();
      resetSpectrum();
    }

    function renderSpectrum(){
      spectrumFrame = 0;
      if(disposed || document.hidden || audio.paused || !analyser || !spectrumData){ stopSpectrum(); return; }
      analyser.getByteFrequencyData(spectrumData);
      bars.forEach(function(bar, index){
        var band = barBands[index], from = band.from, to = band.to;
        var total = 0;
        var peak = 0;
        for(var bin = from; bin < to; bin++){
          var value = spectrumData[bin];
          total += value;
          peak = Math.max(peak, value);
        }
        // 均值保证稳定，局部峰值和固定频段权重保留每根柱的个性与节奏差。
        var average = total / Math.max(1, to - from) / 255;
        var localPeak = peak / 255;
        var amplitude = average * .42 + localPeak * .58;
        var scale = Math.max(.08, Math.min(1, .08 + Math.pow(amplitude, .56) * band.weight));
        setBarScale(index, scale.toFixed(3));
      });
      spectrumFrame = window.requestAnimationFrame(renderSpectrum);
    }

    function syncSpectrum(){
      // The desktop message board hides the player with opacity, which
      // IntersectionObserver alone cannot distinguish from a visible player.
      if(disposed || document.hidden || audio.paused || !spectrumInView ||
          (nativePlayback && (!sourceNode || audioContext.state !== 'running')) ||
          (homePanel && homePanel.dataset.homePanelState !== 'system')){
        cancelSpectrumFrame();
        return;
      }
      if(!spectrumFrame) spectrumFrame = window.requestAnimationFrame(renderSpectrum);
    }

    function startSpectrum(){
      if(disposed || document.hidden || audio.paused || !spectrumBars) return;
      createBars();
      if(!ensureAnalyser()) return;
      if(audioContext.state === 'suspended' || audioContext.state === 'interrupted'){
        audioContext.resume().catch(function(){});
      }
      window.addEventListener('songline:home-panel-state', syncSpectrum);
      if(!spectrumObserver && window.IntersectionObserver){
        spectrumInView = false;
        spectrumObserver = new window.IntersectionObserver(function(entries, observer){
          if(observer !== spectrumObserver) return;
          spectrumInView = entries[entries.length - 1].isIntersecting;
          syncSpectrum();
        });
        spectrumObserver.observe(spectrumBars);
      }
      syncSpectrum();
    }

    function destroySpectrum(){
      stopSpectrum();
      bars = [];
      barValues = [];barBands = [];
      if(spectrumBars) spectrumBars.innerHTML = '';
      releaseSpectrumSource();
      if(audioContext) audioContext.onstatechange = null;
      try{ if(analyser) analyser.disconnect(); }catch(e){}
      try{ if(audioContext && audioContext.state !== 'closed') audioContext.close().catch(function(){}); }catch(e){}
      analyser = null;
      audioContext = null;
      spectrumData = null;
    }

    async function playCurrent(){
      if(disposed) return;
      if(current < 0){ if(fileInput) fileInput.click(); return; }
      var id = ++playbackId;
      cancelVolumeFade();
      var fadeIn = !nativePlayback && !isMuted && !document.hidden;
      setVolume(isMuted ? 0 : fadeIn ? .02 : preferredVolume);
      try{
        // 在点击事件内请求原生播放，不等待频谱初始化或 resume()。
        if(!nativePlayback && ensureAnalyser() && audioContext.state === 'suspended'){
          audioContext.resume().catch(function(){});
        }
        await audio.play();
        if(disposed || id !== playbackId || audio.paused) return;
        if(fadeIn && !isMuted) await fadeAudioVolume(preferredVolume, 230);
        if(disposed || id !== playbackId || audio.paused) return;
        setStatus((tracks[current].source || '本地音乐') + ' · 正在播放');
      }catch(e){
        if(disposed || id !== playbackId || e.name === 'AbortError') return;
        setVolume(preferredVolume);
        setStatus(e.name === 'NotAllowedError' ? '浏览器需要再次点击播放' : '无法播放这个文件，请检查格式或选择另一首音乐。', true);
      }
      updateControls();
    }

    async function pauseCurrent(){
      if(audio.paused) return;
      var id = ++playbackId;
      if(!nativePlayback && !isMuted) await fadeAudioVolume(0, 170);
      if(disposed || id !== playbackId) return;
      audio.pause();
      setVolume(preferredVolume);
      updateControls();
    }

    function stopPlaybackImmediately(){
      playbackId++;
      if(nativePlayback) releaseSpectrumSource();
      cancelVolumeFade();
      try{ audio.pause(); }catch(e){}
      setVolume(preferredVolume);
      updateControls();
    }

    async function loadMetadata(track, index){
      var token = ++metadataToken;
      var result = null;
      try{
        var parser = window.SonglineAudioMetadata;
        if(!parser && window.SonglinePageModules) parser = await window.SonglinePageModules.loadAudioMetadata();
        if(disposed || token !== metadataToken || index !== current) return;
        if(parser && typeof parser.read === 'function') result = await parser.read(track.file, {cover:false});
      }catch(e){}
      if(disposed || token !== metadataToken || index !== current) return;
      result = result || {};
      track.title = result.title || track.title || displayName(track.file);
      track.artist = result.artist || track.artist || '本地音频';
      setText(title, track.title);
      setText(artist, track.artist);
      renderList();
    }

    function loadTrack(index, autoplay){
      if(disposed || !tracks.length) return;
      playbackId++;
      cancelVolumeFade();
      if(nativePlayback){
        stopSpectrum();
        releaseSpectrumSource();
      }
      current = (index + tracks.length) % tracks.length;
      saveLastIndex(current);
      revokeActiveUrl();
      activeUrl = URL.createObjectURL(tracks[current].file);
      audio.src = activeUrl;
      setVolume(preferredVolume);
      audio.load();
      var track = tracks[current];
      setText(title, track.title || displayName(track.file));
      if(track.artist) setText(artist,track.artist);else uiText(artist,'读取音频信息…');
      setStatus((track.source || '本地音乐') + ' · ' + (current + 1) + ' / ' + tracks.length);
      renderList();
      updateControls();
      loadMetadata(track, current);
      if(autoplay) playCurrent();
    }

    function setTracks(files, source, preferredIndex){
      if(disposed) return;
      stopPlaybackImmediately();
      revokeActiveUrl();
      tracks = Array.prototype.slice.call(files || []).filter(isAudio).sort(function(a, b){
        var an = a.webkitRelativePath || a.name || '';
        var bn = b.webkitRelativePath || b.name || '';
        return an.localeCompare(bn, 'zh-Hans-CN', {numeric:true});
      }).map(function(file){ return { file:file, source:source, title:displayName(file), artist:'本地音频' }; });
      current = -1;
      metadataToken++;
      renderList();
      if(!tracks.length){
        uiText(title,'没有找到音频');
        uiText(artist,'请重新选择音乐来源');
        setStatus('未发现可播放的音频文件');
        updateControls();
        return;
      }
      loadTrack(Math.min(Math.max(0, preferredIndex || 0), tracks.length - 1), false);
    }

    function togglePlaylist(force){
      if(!listPanel) return;
      listPanel.hidden = typeof force === 'boolean' ? !force : !listPanel.hidden;
      updateControls();
    }

    function closePlaylistOnOutside(event){
      if(!listPanel || listPanel.hidden || listPanel.contains(event.target) || listToggle.contains(event.target)) return;
      togglePlaylist(false);
    }

    function readDroppedEntry(entry){
      if(!entry) return Promise.resolve([]);
      if(entry.isFile) return new Promise(function(resolve){ entry.file(function(file){ resolve([file]); }, function(){ resolve([]); }); });
      if(!entry.isDirectory) return Promise.resolve([]);
      return new Promise(function(resolve){
        var reader = entry.createReader();
        var entries = [];
        function readBatch(){
          reader.readEntries(function(batch){
            if(!batch.length){
              Promise.all(entries.map(readDroppedEntry)).then(function(groups){ resolve([].concat.apply([], groups)); });
              return;
            }
            entries = entries.concat(Array.prototype.slice.call(batch));
            readBatch();
          }, function(){ resolve([]); });
        }
        readBatch();
      });
    }

    function collectDroppedFiles(dataTransfer){
      var items = Array.prototype.slice.call(dataTransfer && dataTransfer.items || []);
      var entries = items.map(function(item){ return item.webkitGetAsEntry ? item.webkitGetAsEntry() : null; }).filter(Boolean);
      if(!entries.length) return Promise.resolve(Array.prototype.slice.call(dataTransfer && dataTransfer.files || []));
      return Promise.all(entries.map(readDroppedEntry)).then(function(groups){ return [].concat.apply([], groups); });
    }

    function hasFilePayload(event){
      var types = event.dataTransfer && event.dataTransfer.types;
      return !!(types && Array.prototype.indexOf.call(types, 'Files') >= 0);
    }

    function toggleMute(){
      cancelVolumeFade();
      if(isMuted || preferredVolume <= 0){
        if(preferredVolume <= 0) preferredVolume = .88;
        isMuted = false;
      }else{
        isMuted = true;
      }
      updateControls();
      try{
        audio.muted = isMuted;
        setVolume(isMuted ? 0 : preferredVolume);
      }catch(e){}
    }

    function closeVolumeControl(){
      // 鼠标离开后释放 range 焦点，让 HUD 滑杆自然收起；键盘焦点不受影响。
      if(volumeInput && document.activeElement === volumeInput && !volumeInput.matches(':focus-visible')) volumeInput.blur();
    }

    async function restoreDirectory(){
      var handle = await readDirectoryHandle();
      if(!handle || disposed) return;
      try{
        var permission = handle.queryPermission ? await handle.queryPermission({mode:'read'}) : 'prompt';
        if(permission !== 'granted'){
          setStatus('已记住音乐文件夹 · 点击文件夹按钮恢复访问');
          return;
        }
        setStatus('正在恢复默认音乐文件夹…');
        var files = await collectDirectoryFiles(handle);
        setTracks(files, '已恢复文件夹', readLastIndex());
        setStatus('已恢复默认音乐文件夹 · 点击播放键开始');
      }catch(e){ setStatus('默认音乐文件夹暂不可访问'); }
    }

    toggle.addEventListener('click', function(){ audio.paused ? playCurrent() : pauseCurrent(); });
    host.querySelector('[data-home-music-previous]').addEventListener('click', function(){ if(tracks.length) loadTrack(current - 1, true); });
    host.querySelector('[data-home-music-next]').addEventListener('click', function(){ if(tracks.length) loadTrack(current + 1, true); });
    sourceToggle.addEventListener('click', function(){
      togglePlaylist(false);
      if(fileInput) fileInput.click();
    });
    listToggle.addEventListener('click', function(){ togglePlaylist(); });
    if(list) list.addEventListener('click', onPlaylistClick);
    host.querySelector('[data-home-music-list-close]').addEventListener('click', function(){ togglePlaylist(false); });
    fileInput.addEventListener('change', function(){ setTracks(fileInput.files, '已选择单曲', 0); fileInput.value = ''; });
    folderInput.addEventListener('change', function(){ setTracks(folderInput.files, '已选择文件夹', 0); setStatus('已加载文件夹（此浏览器不会保留目录授权）'); folderInput.value = ''; });
    volumeButton.addEventListener('click', toggleMute);
    volumeInput.addEventListener('input', function(){ setPreferredVolume(Number(volumeInput.value) / 100); });
    if(volumeControl) volumeControl.addEventListener('pointerleave', closeVolumeControl);
    audio.addEventListener('play', updateControls);
    // 到 playing 时，captureStream 才能取得新曲目的音轨。
    audio.addEventListener('playing', startSpectrum);
    audio.addEventListener('pause', function(){ updateControls(); stopSpectrum(); });
    audio.addEventListener('ended', function(){ if(tracks.length) loadTrack(current + 1, true); });
    audio.addEventListener('error', function(){
      if(disposed || current < 0) return;
      stopSpectrum();
      if(nativePlayback) releaseSpectrumSource();
      setStatus('无法播放这个文件，请检查格式或选择另一首音乐。', true);
      updateControls();
    });
    function onVisibilityChange(){
      if(disposed) return;
      if(!document.hidden){ if(!audio.paused) startSpectrum(); return; }
      stopSpectrum();
      cancelVolumeFade();
      if(audio.paused) setVolume(preferredVolume);
      else setVolume(isMuted ? 0 : preferredVolume);
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('pointerdown', closePlaylistOnOutside);
    host.addEventListener('dragenter', function(event){ if(hasFilePayload(event)){ event.preventDefault(); host.classList.add('is-drop-target'); } });
    host.addEventListener('dragover', function(event){ if(hasFilePayload(event)) event.preventDefault(); });
    host.addEventListener('dragleave', function(event){ if(!host.contains(event.relatedTarget)) host.classList.remove('is-drop-target'); });
    host.addEventListener('drop', function(event){
      if(!hasFilePayload(event)) return;
      event.preventDefault();
      host.classList.remove('is-drop-target');
      setStatus('正在读取拖入的音乐…');
      collectDroppedFiles(event.dataTransfer).then(function(files){
        setTracks(files, '拖入音乐', 0);
        if(files.length) setStatus('已加载拖入的音乐');
      }).catch(function(){ setStatus('无法读取拖入的文件夹'); });
    });

    createBars();
    updateControls();
    restoreDirectory();
    window.__songlineHomeMusicPlayer = {
      destroy:function(){
        if(disposed) return;
        disposed = true;
        destroySpectrum();
        cancelVolumeFade();
        document.removeEventListener('pointerdown', closePlaylistOnOutside);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        if(volumeControl) volumeControl.removeEventListener('pointerleave', closeVolumeControl);
        if(list){ list.removeEventListener('click', onPlaylistClick);list.replaceChildren(); }
        listTracks = null;listRows = [];listCurrent = -1;
        try{ audio.pause(); }catch(e){}
        revokeActiveUrl();
        audio.removeAttribute('src');
        audio.load();
        tracks = [];
        current = -1;
        metadataToken++;
        if(window.__songlineHomeMusicPlayer === this) window.__songlineHomeMusicPlayer = null;
      }
    };
  }

  window.SonglineInitHomeMusic = init;
  window.addEventListener('songline:page-transition-start', function(){
    if(window.__songlineHomeMusicPlayer) window.__songlineHomeMusicPlayer.destroy();
  });
})();

})();
