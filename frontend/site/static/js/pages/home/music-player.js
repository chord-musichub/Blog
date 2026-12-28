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
  var PLAYLIST_KEY = 'playlist-v1';
  var POSITION_KEY = 'songline-home-music-position';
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

  // Keep the large, structured-cloned Files in IndexedDB. Replacing a queue
  // is one transaction; ordinary playback only updates a small bookmark.
  var connection;
  function closeStore(){
    if(connection) connection.then(function(db){ db.close(); }, function(){});
    connection = null;
  }

  async function playlistStore(mode, operation){
    // Reuse the open connection: a "clear" followed immediately by navigation
    // must enqueue the delete before pagehide, not wait for another open task.
    if(!connection) connection = openDatabase().then(function(db){
      db.onversionchange = closeStore;
      db.onclose = function(){ connection = null; };
      return db;
    }, function(error){ connection = null; throw error; });
    var db = await connection;
    return new Promise(function(resolve, reject){
      var tx = db.transaction(DB_STORE, mode);
      var request = operation(tx.objectStore(DB_STORE));
      tx.oncomplete = function(){ resolve(request.result); };
      tx.onabort = function(){ reject(tx.error || new Error('Music storage unavailable')); };
      if(mode === 'readwrite' && tx.commit) tx.commit();
    });
  }

  function readBookmark(){
    try{ return JSON.parse(localStorage.getItem(POSITION_KEY)) || {}; }catch(e){ return {}; }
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
    if(window.__songlineHomeMusicPlayer) return;
    root = root || document;
    var panel = document.getElementById('headerMusic');
    // Only materialize a lazy header after the loader has checked pageGeneration.
    if(root === panel){
      var template = panel.querySelector('template');
      if(template) template.replaceWith(template.content);
      if(window.SonglineI18n) window.SonglineI18n.refresh(panel);
    }
    var host = root.querySelector ? root.querySelector('[data-home-music]') : null;
    if(!host || host.dataset.homeMusicReady === '1') return;
    host.dataset.homeMusicReady = '1';

    var musicButton = document.getElementById('headerMusicToggle');
    var audio = host.querySelector('[data-home-music-audio]');
    // Moving a playing media element out of <main> can pause it, including
    // during an innerHTML swap. Keep playback anchored and move only controls.
    document.body.appendChild(audio);
    var resumeAfterStudio = false;
    var inStudio = false;
    var pausing = false;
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
    var homeBars = spectrumBars;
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
    var playlistId = '', pendingSeek = 0, lastSaved = 0;
    var clearButton = host.querySelector('[data-home-music-clear]');
    var resumeHint = host.querySelector('[data-home-music-resume]');
    var savingHint = host.querySelector('[data-home-music-saving]');
    var storageHint = host.querySelector('[data-home-music-storage]');

    function rememberPosition(){
      if(disposed || !playlistId || current < 0) return;
      var saved = readBookmark();
      // A different tab may have replaced or cleared the queue.
      if(saved.id !== playlistId) return;
      writeBookmark();
    }

    function writeBookmark(){
      lastSaved = Date.now();
      try{
        localStorage.setItem(POSITION_KEY, JSON.stringify({
          id:playlistId, index:current, seconds:pendingSeek || audio.currentTime || 0,
          volume:preferredVolume, muted:isMuted
        }));
        return true;
      }catch(e){
        storageHint.hidden = false;
        return false;
      }
    }

    async function persistPlaylist(){
      var id = playlistId;
      var files = [];
      // Do not store inaccessible audio copies when bookmarks are blocked.
      savingHint.hidden = true;
      if(!writeBookmark()) return;
      try{
        if(!window.indexedDB){ storageHint.hidden = false; return; }
        savingHint.hidden = false;
        // IndexedDB can retain the OS path of a picker File, even through
        // slice() or new Blob([file]). Stream a snapshot one file at a time.
        for(var track of tracks){
          var file = track.file;
          var copy = file.stream ? await new Response(file.stream()).blob() : await file.arrayBuffer();
          if(disposed || playlistId !== id) return;
          files.push(new File([copy], file.name, {type:file.type, lastModified:file.lastModified}));
        }
        await playlistStore('readwrite', function(store){
          return store.put({id:id, files:files}, PLAYLIST_KEY);
        });
      }catch(e){
        if(!disposed && id === playlistId) storageHint.hidden = false;
      }finally{
        if(!disposed && id === playlistId) savingHint.hidden = true;
      }
    }

    function showResume(seconds){
      var available = seconds > 0;
      resumeHint.hidden = !available;
      if(available){
        var mins = Math.floor(seconds / 60);
        resumeHint.querySelector('time').textContent = mins + ':' + String(Math.floor(seconds % 60)).padStart(2,'0');
      }
      musicButton.classList.toggle('can-resume', available);
      var label = available ? '继续播放' : '本地音乐';
      musicButton.title = label;
      musicButton.setAttribute('aria-label', label);
      if(window.SonglineI18n) window.SonglineI18n.refresh(musicButton);
    }

    function restorePosition(){
      if(!pendingSeek || !audio.readyState) return;
      var target = pendingSeek;
      if(Number.isFinite(audio.duration) && target >= audio.duration) target = 0;
      try{
        audio.currentTime = target;
        pendingSeek = 0;
        if(!target) showResume(0);
      }catch(e){ /* Some mobile players allow seeking only once playback starts. */ }
    }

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
      musicButton.classList.toggle('is-playing', !audio.paused && hasTrack);
      host.classList.toggle('has-track', hasTrack);
      host.classList.toggle('is-playing', !audio.paused && hasTrack);
      if(toggle){
        toggle.setAttribute('aria-label', !audio.paused && hasTrack ? '暂停' : hasTrack ? '播放' : '选择音乐');
        toggle.setAttribute('aria-pressed', !audio.paused && hasTrack ? 'true' : 'false');
        toggle.title = !audio.paused && hasTrack ? '暂停' : hasTrack ? '播放' : '选择音乐';
      }
      if(playGlyph) playGlyph.textContent = !audio.paused && hasTrack ? 'Ⅱ' : '▶';
      clearButton.hidden = !hasTrack;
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
      rememberPosition();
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
      if(disposed || !spectrumBars || document.hidden || audio.paused || !spectrumInView ||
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
      if(disposed || inStudio) return;
      pausing = false;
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
      pausing = true;
      var id = ++playbackId;
      if(!nativePlayback && !isMuted) await fadeAudioVolume(0, 170);
      if(disposed || id !== playbackId) return;
      audio.pause();
      setVolume(preferredVolume);
      updateControls();
    }

    function stopPlaybackImmediately(){
      pausing = false;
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

    function loadTrack(index, autoplay, seconds){
      if(disposed || !tracks.length || (autoplay && inStudio)) return;
      pausing = false;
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
      pendingSeek = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
      showResume(pendingSeek);
      audio.preload = pendingSeek ? 'metadata' : 'none';
      audio.src = activeUrl;
      setVolume(preferredVolume);
      audio.load();
      if(!pendingSeek) rememberPosition();
      var track = tracks[current];
      setText(title, track.title || displayName(track.file));
      if(track.artist) setText(artist,track.artist);else uiText(artist,'读取音频信息…');
      setStatus((track.source || '本地音乐') + ' · ' + (current + 1) + ' / ' + tracks.length);
      renderList();
      updateControls();
      loadMetadata(track, current);
      if(autoplay) playCurrent();
    }

    function setTracks(files, source, preferredIndex, saved){
      if(disposed) return;
      var queue = Array.prototype.slice.call(files || []).filter(isAudio);
      if(!queue.length){
        setStatus('未发现可播放的音频文件', true);
        return;
      }
      // A restored queue is already sorted; directory paths may not survive cloning.
      if(!saved) queue.sort(function(a, b){
        return (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, 'zh-Hans-CN', {numeric:true});
      });
      stopPlaybackImmediately();
      storageHint.hidden = true;
      tracks = queue.map(function(file){ return {file:file, source:source, title:displayName(file), artist:'本地音频'}; });
      playlistId = saved ? saved.id : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
      if(saved){
        if(Number.isFinite(saved.volume)) preferredVolume = Math.max(0, Math.min(1, saved.volume));
        audio.muted = isMuted = saved.muted === true;
      }
      var index = Number.isInteger(preferredIndex) ? preferredIndex : 0;
      loadTrack(Math.min(Math.max(0, index), tracks.length - 1), false, saved && saved.seconds);
      if(!saved) persistPlaylist();
    }

    function clearPlaylist(){
      if(!tracks.length) return;
      playlistId = '';
      savingHint.hidden = true;
      current = -1;
      pendingSeek = 0;
      tracks = [];
      metadataToken++;
      stopPlaybackImmediately();
      audio.removeAttribute('src');
      audio.load();
      revokeActiveUrl();
      showResume(0);
      renderList();
      togglePlaylist(false);
      uiText(title, '选择一首歌');
      setText(artist, '');
      setStatus('');
      storageHint.hidden = true;
      try{
        localStorage.removeItem(POSITION_KEY);
        localStorage.removeItem(LAST_INDEX_KEY);
      }catch(e){}
      playlistStore('readwrite', function(store){
        store.delete(DB_KEY);
        return store.delete(PLAYLIST_KEY);
      }).catch(function(){ setStatus('无法清除本地缓存', true); });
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
        rememberPosition();
        setVolume(isMuted ? 0 : preferredVolume);
      }catch(e){}
    }

    function closeVolumeControl(){
      // 鼠标离开后释放 range 焦点，让 HUD 滑杆自然收起；键盘焦点不受影响。
      if(volumeInput && document.activeElement === volumeInput && !volumeInput.matches(':focus-visible')) volumeInput.blur();
    }

    async function restoreDirectory(){
      var handle = await playlistStore('readonly', function(store){ return store.get(DB_KEY); });
      if(!handle || disposed || tracks.length) return;
      try{
        var permission = handle.queryPermission ? await handle.queryPermission({mode:'read'}) : 'prompt';
        if(permission !== 'granted'){
          setStatus('已记住音乐文件夹 · 点击文件夹按钮恢复访问');
          return;
        }
        setStatus('正在恢复默认音乐文件夹…');
        var files = await collectDirectoryFiles(handle);
        if(disposed || tracks.length) return;
        setTracks(files, '已恢复文件夹', readLastIndex());
        setStatus('已恢复默认音乐文件夹 · 点击播放键开始');
      }catch(e){ setStatus('默认音乐文件夹暂不可访问'); }
    }

    async function restorePlaylist(){
      var saved = readBookmark();
      if(saved.id){
        toggle.disabled = true;
        musicButton.disabled = true;
      }
      try{
        if(!saved.id) return await restoreDirectory();
        var queue = await playlistStore('readonly', function(store){ return store.get(PLAYLIST_KEY); });
        if(disposed || tracks.length) return;
        if(!queue || saved.id !== queue.id){ storageHint.hidden = false; return; }
        setTracks(queue.files, '本地音乐', saved.index, saved);
      }catch(e){
        if(!tracks.length && saved.id) storageHint.hidden = false;
      }finally{
        toggle.disabled = false;
        musicButton.disabled = false;
      }
    }

    clearButton.addEventListener('click', clearPlaylist);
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
    audio.addEventListener('loadedmetadata', restorePosition);
    audio.addEventListener('playing', function(){
      restorePosition();
      if(!resumeHint.hidden) showResume(0);
    });
    audio.addEventListener('seeked', rememberPosition);
    audio.addEventListener('pause', rememberPosition);
    audio.addEventListener('timeupdate', function(){
      if(!audio.paused && Date.now() - lastSaved >= 4000) rememberPosition();
    });
    window.addEventListener('pagehide', rememberPosition);
    window.addEventListener('pagehide', closeStore);
    document.addEventListener('visibilitychange', rememberPosition);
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

    function closePanel(){
      if(!listPanel.hidden) togglePlaylist(false);
      if(panel.inert) return;
      panel.inert = true;
      musicButton.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outsidePanel);
      document.removeEventListener('focusin', outsidePanel);
      document.removeEventListener('keydown', escapePanel);
    }

    function outsidePanel(event){
      if(!panel.contains(event.target) && !musicButton.contains(event.target)) closePanel();
    }

    function escapePanel(event){
      if(event.key !== 'Escape') return;
      if(!listPanel.hidden){
        togglePlaylist(false);
        listToggle.focus();
      }else{
        closePanel();
        musicButton.focus();
      }
    }

    function togglePanel(){
      if(!panel.inert){ closePanel(); return; }
      if(inStudio || !panel.contains(host)) return;
      panel.inert = false;
      if(!resumeHint.hidden && audio.paused) playCurrent();
      musicButton.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outsidePanel);
      document.addEventListener('focusin', outsidePanel);
      document.addEventListener('keydown', escapePanel);
    }

    function mountPlayer(){
      var slot = document.querySelector('main [data-home-music]');
      if(slot){
        if(slot !== host) slot.replaceWith(host);
        homePanel = host.closest('[data-home-panel]');
        spectrumBars = homeBars;
        spectrumInView = true;
        if(!audio.paused) startSpectrum();
      }else{
        stopSpectrum();
        if(nativePlayback) releaseSpectrumSource();
        spectrumBars = null;
        homePanel = null;
        if(!panel.contains(host)) panel.replaceChildren(host);
      }
      var wasStudio = inStudio;
      inStudio = document.body.dataset.pageScene === 'audio';
      if(inStudio && !wasStudio){
        resumeAfterStudio = !audio.paused && !pausing;
        stopPlaybackImmediately();
      }else if(!inStudio && wasStudio && resumeAfterStudio){
        resumeAfterStudio = false;
        playCurrent();
      }
    }

    createBars();
    mountPlayer();
    updateControls();
    restorePlaylist();
    window.addEventListener('songline:page-transition-start', closePanel);
    window.addEventListener('songline:page-swap', mountPlayer);
    window.__songlineHomeMusicPlayer = {
      togglePanel:togglePanel,
      destroy:function(){
        if(disposed) return;
        rememberPosition();
        disposed = true;
        window.removeEventListener('pagehide', rememberPosition);
        window.removeEventListener('pagehide', closeStore);
        closeStore();
        document.removeEventListener('visibilitychange', rememberPosition);
        window.removeEventListener('songline:page-transition-start', closePanel);
        window.removeEventListener('songline:page-swap', mountPlayer);
        closePanel();
        musicButton.classList.remove('is-playing');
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
        audio.remove();
        tracks = [];
        current = -1;
        metadataToken++;
        if(window.__songlineHomeMusicPlayer === this) window.__songlineHomeMusicPlayer = null;
      }
    };
  }

  window.SonglineInitHomeMusic = init;
})();

})();
