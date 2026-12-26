(function(){
  'use strict';

  var VERSION = '20.20.6';
  var pausedAnimations = [];
  var rateRamps = new Map();
  var rateFrame = 0;
  var wasHidden = false;
  var syncTimer = 0;
  var profileTimer = 0;
  var scanTimer = 0;
  var navTimer = 0;
  var resumeEventTimer = 0;
  var resumeTimer = 0;
  var lastResumeAt = 0;
  var visualClockMs = 0;
  var visualClockLastAt = performance.now();

  var perfProfile = null;

  var idleTasks = Object.create(null);
  var rafTasks = Object.create(null);

  // Optional persistence must never prevent a tool from starting or finishing.
  // Only failed writes are shadowed; normal reads still observe external edits.
  function createSafeStorage(){
    var fallback = new Map();
    return {
      getItem:function(key){
        key = String(key);
        if(fallback.has(key)) return fallback.get(key);
        try{ return window.localStorage.getItem(key); }catch(e){ return null; }
      },
      setItem:function(key,value){
        key = String(key); value = String(value);
        try{ window.localStorage.setItem(key,value); fallback.delete(key); }
        catch(e){ fallback.set(key,value); }
      },
      removeItem:function(key){
        key = String(key);
        try{ window.localStorage.removeItem(key); fallback.delete(key); }
        catch(e){ fallback.set(key,null); }
      }
    };
  }

  function cancelIdle(key){
    var task = idleTasks[key];
    if(!task) return;
    if(task.idle && window.cancelIdleCallback) window.cancelIdleCallback(task.id);
    else window.clearTimeout(task.id);
    delete idleTasks[key];
  }
  function cancelRaf(key){
    if(rafTasks[key]) window.cancelAnimationFrame(rafTasks[key]);
    delete rafTasks[key];
  }

  function scheduleIdle(key, fn, timeout){
    key = key || ('idle-' + Math.random());
    cancelIdle(key);
    var run = function(){
      delete idleTasks[key];
      try{ fn(); }catch(err){ setTimeout(function(){ throw err; }, 0); }
    };
    if(window.requestIdleCallback){
      try{
        var id = window.requestIdleCallback(run, {timeout: timeout || 260});
        idleTasks[key] = {id:id,idle:true};
        return id;
      }catch(e){}
    }
    var timer = window.setTimeout(run, Math.min(80, timeout || 48));
    idleTasks[key] = {id:timer,idle:false};
    return timer;
  }

  function scheduleRaf(key, fn){
    key = key || ('raf-' + Math.random());
    cancelRaf(key);
    rafTasks[key] = window.requestAnimationFrame(function(now){
      delete rafTasks[key];
      try{ fn(now); }catch(err){ setTimeout(function(){ throw err; }, 0); }
    });
    return rafTasks[key];
  }

  function initOnce(el, key, version, fn){
    if(!el) return null;
    var attr = 'songlineInit' + String(key || 'module').replace(/[^a-zA-Z0-9]+/g, '');
    if(el.dataset && el.dataset[attr] === String(version || VERSION)) return null;
    if(el.dataset) el.dataset[attr] = String(version || VERSION);
    return fn ? fn(el) : el;
  }

  function emitLifecycle(name, detail){
    try{ window.dispatchEvent(new CustomEvent(name, {detail: detail || {}})); }catch(e){}
  }


  function detectPerfProfile(){
    var reduced = false;
    var coarse = false;
    var smallScreen = false;
    try{ reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }catch(e){}
    try{ coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); }catch(e){}
    try{ smallScreen = Math.min(window.innerWidth || 9999, window.innerHeight || 9999) <= 760; }catch(e){}

    var cores = Number(navigator.hardwareConcurrency || 0);
    var memory = Number(navigator.deviceMemory || 0);
    var dpr = Number(window.devicePixelRatio || 1);
    var saveData = !!(navigator.connection && navigator.connection.saveData);
    var slowNet = false;
    try{
      var type = navigator.connection && navigator.connection.effectiveType;
      slowNet = type === 'slow-2g' || type === '2g';
    }catch(e){}

    var low = reduced || saveData || slowNet || smallScreen || (cores > 0 && cores <= 4) || (memory > 0 && memory <= 4) || (coarse && dpr >= 2.5);
    var mid = !low && ((cores > 0 && cores <= 6) || (memory > 0 && memory <= 6) || dpr >= 2.2);
    var profile = low ? 'low' : mid ? 'mid' : 'high';

    return {
      version: VERSION,
      profile: profile,
      low: profile === 'low',
      mid: profile === 'mid',
      high: profile === 'high',
      reduced: reduced,
      smallScreen: smallScreen,
      coarse: coarse,
      dpr: dpr,
      cores: cores,
      memory: memory,
      saveData: saveData
    };
  }

  function applyPerfProfile(){
    var previous = perfProfile;
    perfProfile = detectPerfProfile();
    window.SonglinePerf = perfProfile;
    if(previous && previous.profile === perfProfile.profile) return perfProfile;
    var html = document.documentElement;
    html.classList.toggle('songline-low-perf', perfProfile.low);
    html.classList.toggle('songline-mid-perf', perfProfile.mid);
    html.classList.toggle('songline-high-perf', perfProfile.high);
    html.setAttribute('data-songline-perf', perfProfile.profile);
    return perfProfile;
  }


  function updateVisualClock(){
    var now = performance.now();
    if(!document.hidden){
      visualClockMs += Math.max(0, Math.min(50, now - visualClockLastAt));
    }
    visualClockLastAt = now;
    return visualClockMs;
  }

  function resetVisualClockBaseline(){
    visualClockLastAt = performance.now();
  }

  function nowVisualSeconds(){
    return updateVisualClock() / 1000;
  }


  function canUseWaapi(){
    return typeof document.getAnimations === 'function';
  }

  function pauseWaapiAnimations(){
    if(!canUseWaapi()) return;
    // A rapid hide during the ramp must retain the original rate, not the
    // temporary .18x rate (which otherwise compounds on every tab switch).
    stopRateRamps();

    pausedAnimations = [];
    try{
      document.getAnimations({subtree:true}).forEach(function(animation){
        if(!animation) return;
        if(animation.playState !== 'running' && animation.playState !== 'pending') return;

        // 只记录被我们暂停的动画，恢复时不影响原本就暂停的动画。
        pausedAnimations.push({
          animation: animation,
          rate: Number(animation.playbackRate || 1) || 1
        });
        try{ animation.pause(); }catch(e){}
      });
    }catch(e){}
  }

  function setAnimationRate(animation, rate){
    try{
      if(typeof animation.updatePlaybackRate === 'function') animation.updatePlaybackRate(rate);
      else animation.playbackRate = rate;
    }catch(e){}
  }
  function stopRateRamps(){
    window.cancelAnimationFrame(rateFrame);rateFrame = 0;
    rateRamps.forEach(function(motion,animation){ setAnimationRate(animation,motion.target); });
    rateRamps.clear();
  }
  function stepRates(now){
    rateFrame = 0;
    rateRamps.forEach(function(motion,animation){
      var target = animation.effect && animation.effect.target;
      if(animation.playState !== 'running' || target && target.isConnected === false){
        setAnimationRate(animation,motion.target);rateRamps.delete(animation);return;
      }
      var t = Math.max(0, Math.min(1, (now - motion.at) / 520));
      var eased = 1 - Math.pow(1 - t, 3);
      setAnimationRate(animation,motion.target * (.18 + .82 * eased));
      if(t === 1) rateRamps.delete(animation);
    });
    if(rateRamps.size) rateFrame = window.requestAnimationFrame(stepRates);
  }
  function rampAnimationRate(animation, targetRate){
    if(!animation) return;
    setAnimationRate(animation,.18 * targetRate);
    rateRamps.set(animation,{target:targetRate,at:performance.now()});
    if(!rateFrame) rateFrame = window.requestAnimationFrame(stepRates);
  }

  function resumeWaapiAnimations(){
    if(!pausedAnimations.length) return;

    var list = pausedAnimations.slice();
    pausedAnimations = [];

    list.forEach(function(item){
      var animation = item && item.animation ? item.animation : item;
      var targetRate = item && item.rate ? item.rate : 1;
      if(!animation) return;
      try{
        if(animation.playState === 'paused'){
          rampAnimationRate(animation, targetRate);
          animation.play();
        }
      }catch(e){}
    });
  }


  function notifyAnimationBeforeResume(reason){
    var now = performance.now();
    try{
      window.dispatchEvent(new CustomEvent('songline:animation-before-resume', {
        detail: { reason: reason || 'visible', at: now }
      }));
    }catch(e){}
  }

  function notifyAnimationResume(reason){
    if(document.hidden) return;
    var now = performance.now();
    if(now - lastResumeAt < 180) return;
    lastResumeAt = now;

    var html = document.documentElement;
    html.classList.add('songline-animation-resuming');
    html.setAttribute('data-songline-resume-reason', reason || 'visible');

    window.clearTimeout(resumeTimer);
    resumeTimer = window.setTimeout(function(){
      html.classList.remove('songline-animation-resuming');
      html.removeAttribute('data-songline-resume-reason');
    }, 680);

    try{
      window.dispatchEvent(new CustomEvent('songline:animation-resume', {
        detail: { reason: reason || 'visible', at: now }
      }));
    }catch(e){}
  }

  function cancelRecovery(){
    window.clearTimeout(scanTimer);
    window.clearTimeout(navTimer);
    window.clearTimeout(resumeEventTimer);
    window.clearTimeout(resumeTimer);
    document.documentElement.classList.remove('songline-animation-resuming');
    document.documentElement.removeAttribute('data-songline-resume-reason');
  }

  function setHiddenClass(hidden){
    document.documentElement.classList.toggle('songline-page-hidden', !!hidden);
    document.documentElement.setAttribute('data-songline-page-visible', hidden ? 'hidden' : 'visible');
  }

  function sync(){
    var hidden = !!document.hidden;

    setHiddenClass(hidden);

    if(hidden && !wasHidden){
      cancelRecovery();
      pauseWaapiAnimations();
      wasHidden = true;
      return;
    }

    if(!hidden && wasHidden){
      wasHidden = false;
      notifyAnimationBeforeResume('visibility');
      resumeWaapiAnimations();
      notifyAnimationResume('visibility');

      // 页面恢复前先给轨道/漂流带这类动画同步到实时相位，避免先显示旧位置一帧再跳到实时位置。
      // 页面恢复后给页面模块一次轻量扫描，防止浏览器恢复时动画 DOM 已更新但模块没补初始化。
      if(window.SonglinePageModules && typeof window.SonglinePageModules.scan === 'function'){
        scanTimer = window.setTimeout(function(){
          try{ window.SonglinePageModules.scan(document); }catch(e){}
        }, 80);
      }

      if(window.SonglineDesktopFixedNav && typeof window.SonglineDesktopFixedNav.refresh === 'function'){
        navTimer = window.setTimeout(function(){
          try{ window.SonglineDesktopFixedNav.refresh(); }catch(e){}
        }, 120);
      }
    }
  }

  function scheduleSync(){
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(sync, 30);
  }

  applyPerfProfile();

  window.SonglinePerformanceGuard = {
    version: VERSION,
    profile: function(){ return perfProfile || applyPerfProfile(); },
    refreshProfile: applyPerfProfile,
    sync: sync,
    pauseWaapiAnimations: pauseWaapiAnimations,
    resumeWaapiAnimations: resumeWaapiAnimations,
    notifyAnimationResume: notifyAnimationResume,
    notifyAnimationBeforeResume: notifyAnimationBeforeResume,
    visualNow: nowVisualSeconds,
    updateVisualClock: updateVisualClock,
    resetVisualClockBaseline: resetVisualClockBaseline,
    scheduleIdle: scheduleIdle,
    scheduleRaf: scheduleRaf,
    cancelIdle: cancelIdle,
    cancelRaf: cancelRaf,
    initOnce: initOnce,
    emitLifecycle: emitLifecycle
  };

  window.SonglineRuntime = {
    version: VERSION,
    storage: createSafeStorage(),
    profile: function(){ return perfProfile || applyPerfProfile(); },
    idle: scheduleIdle,
    raf: scheduleRaf,
    cancelIdle: cancelIdle,
    cancelRaf: cancelRaf,
    initOnce: initOnce,
    visualNow: nowVisualSeconds,
    resetVisualClockBaseline: resetVisualClockBaseline,
    emit: emitLifecycle
  };

  window.SonglineVisualClock = {
    now: nowVisualSeconds,
    update: updateVisualClock,
    resetBaseline: resetVisualClockBaseline
  };

  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', sync);
  }else{
    sync();
  }

  document.addEventListener('visibilitychange', function(){
    resetVisualClockBaseline();
    sync();
  });
  window.addEventListener('pagehide', function(){
    resetVisualClockBaseline();
    cancelRecovery();
    sync();
  });
  window.addEventListener('pageshow', function(event){
    resetVisualClockBaseline();
    // A fresh document has no suspended animation phase to restore.
    if(wasHidden || document.hidden){ sync(); return; }
    if(event.persisted){
      notifyAnimationBeforeResume('pageshow');
      notifyAnimationResume('pageshow');
    }
  });
  window.addEventListener('focus', scheduleSync);
  window.addEventListener('blur', scheduleSync);
  window.addEventListener('resize', function(){ window.clearTimeout(profileTimer); profileTimer = window.setTimeout(applyPerfProfile, 220); });
  window.addEventListener('songline:page-transition-start', cancelRecovery);
  window.addEventListener('songline:page-swap', function(){
    // Do not retain old-page animations while new controllers are initialized.
    pausedAnimations = pausedAnimations.filter(function(item){
      var target = item.animation.effect && item.animation.effect.target;
      return !target || target.isConnected !== false;
    });
    // AJAX 切页后，新 DOM 在显示前先同步一次动画相位，避免轨道/漂流带显示上一帧位置。
    if(document.hidden) return;
    notifyAnimationBeforeResume('page-swap');
    window.clearTimeout(resumeEventTimer);
    resumeEventTimer = window.setTimeout(function(){ notifyAnimationResume('page-swap'); }, 120);
  });
})();
