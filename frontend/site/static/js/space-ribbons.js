(function(){
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var mobileQuery = window.matchMedia && window.matchMedia('(max-width: 980px)');
  var isMobile = false;
  var layer = null;
  var svg = null;
  var trails = null;
  var canvasUnavailable = false;
  var started = false;
  var resizeTimer = 0;
  var lastW = 0;
  var lastH = 0;
  var startTimer = 0;
  var resumeTimer = 0;
  var revealFrame = 0;
  var phaseFrame = 0;
  var bootObserver = null;
  var bootInterval = 0;
  var idleTask = 0;
  var idlePending = false;
  var generation = 0;
  var transitioning = false;
  var motionQuery = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  function sceneEnabled(){
    if(!document.body || motionQuery && motionQuery.matches) return false;
    var page = document.body.dataset;
    return page.pageKind !== 'home' && page.pageSection !== 'posts' && page.pageSection !== 'tools' &&
      page.pageScene !== 'tools' && page.pageScene !== 'audio' && page.pageLayout !== 'tools' && page.pageLayout !== 'site-notice';
  }

  function releaseLayer(){
    cancelPending();
    if(trails){ trails.dispose(); trails=null; }
    if(layer){
      pauseTrails();
      layer.remove();
    }
    layer = null;
    svg = null;
    started = false;
  }
  function stopBootWait(){
    if(bootObserver) bootObserver.disconnect();
    bootObserver = null;
    window.clearInterval(bootInterval);bootInterval = 0;
  }
  function cancelPending(){
    generation++;
    stopBootWait();
    window.clearTimeout(startTimer);startTimer = 0;
    window.clearTimeout(resumeTimer);resumeTimer = 0;
    window.clearTimeout(resizeTimer);resizeTimer = 0;
    window.cancelAnimationFrame(revealFrame);revealFrame = 0;
    window.cancelAnimationFrame(phaseFrame);phaseFrame = 0;
    if(window.SonglineRuntime && window.SonglineRuntime.cancelIdle) window.SonglineRuntime.cancelIdle('space-ribbons-start');
    if(idleTask && window.cancelIdleCallback) window.cancelIdleCallback(idleTask);
    idleTask = 0;idlePending = false;
    if(layer){
      window.clearTimeout(layer.__starstreamPhaseFallbackTimer);
      window.clearTimeout(layer.__softResumeTimer);
      layer.classList.remove('is-starstream-soft-sync','is-soft-resume');
    }
  }

  function viewport(){
    return {
      w: Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0, 320),
      h: Math.max(document.documentElement.clientHeight || 0, window.innerHeight || 0, 520)
    };
  }

  function bootIsActive(){
    var html = document.documentElement;
    var overlay = document.querySelector('.site-boot-overlay');
    if(html && html.classList && html.classList.contains('is-boot-preparing')) return true;
    if(overlay){
      var rect = overlay.getBoundingClientRect();
      var visible = rect.width > 0 && rect.height > 0;
      var style = window.getComputedStyle ? window.getComputedStyle(overlay) : null;
      if(visible && (!style || (style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0.01))){
        return true;
      }
    }
    return false;
  }

  function waitUntilBootDone(cb){
    if(!bootIsActive()){
      cb();
      return;
    }

    var done = false;
    var finish = function(){
      if(done || bootIsActive()) return;
      done = true;
      stopBootWait();
      cb();
    };

    try{
      bootObserver = new MutationObserver(finish);
      bootObserver.observe(document.documentElement, {attributes:true, attributeFilter:['class']});
      var overlay = document.querySelector('.site-boot-overlay');
      if(overlay) bootObserver.observe(overlay, {attributes:true, attributeFilter:['class','style','hidden']});
    }catch(e){}

    var tries = 0;
    bootInterval = window.setInterval(function(){
      tries++;
      finish();
      if(done || tries > 90){
        stopBootWait();
        if(!done){
          done = true;
          cb();
        }
      }
    }, 140);
  }

  function ensureLayer(){
    if(layer && layer.isConnected) return;
    if(trails){ trails.dispose(); trails=null; }
    svg=null;
    layer = document.querySelector('[data-songline-space-ribbons], [data-songline-starstream]') || document.createElement('div');
    layer.classList.add('songline-starstream-layer','songline-starstream-morph-layer');
    layer.setAttribute('data-songline-starstream', '1');
    layer.setAttribute('data-songline-space-ribbons', '1');
    layer.setAttribute('aria-hidden', 'true');

    if(!layer.isConnected) document.body.insertBefore(layer, document.body.firstChild);
  }

  function createSvg(box){
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'songline-starstream-svg');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('viewBox', '0 0 ' + box.w + ' ' + box.h);
    pathDefs().forEach(function(def, index){ addPathGroup(def, index, box); });
    layer.appendChild(svg);
  }

  function cubicPath(w, h, pts){
    return 'M ' + (w * pts[0]).toFixed(1) + ' ' + (h * pts[1]).toFixed(1) +
      ' C ' + (w * pts[2]).toFixed(1) + ' ' + (h * pts[3]).toFixed(1) + ', ' +
               (w * pts[4]).toFixed(1) + ' ' + (h * pts[5]).toFixed(1) + ', ' +
               (w * pts[6]).toFixed(1) + ' ' + (h * pts[7]).toFixed(1);
  }

  function pathDefs(){
    // 移动端只绘制初始曲线，无需生成 SVG 变形关键帧。
    if(isMobile){
      return [
        {states:[[-.20,.24, .16,.05, .72,.42, 1.18,.22]], width:2.1, base:.070, flow:.48, dash:120, gap:740},
        {states:[[-.16,.62, .24,.82, .64,.42, 1.16,.68]], width:1.7, base:.060, flow:.40, dash:104, gap:680},
        {states:[[.78,-.16, .34,.20, .95,.58, .40,1.18]], width:5.2, base:.038, flow:.17, dash:150, gap:860}
      ];
    }

    return [
      {
        states:[
          [-.14,.20, .16,.03, .56,.40, 1.14,.18],
          [-.13,.25, .22,.00, .52,.46, 1.16,.22],
          [-.17,.16, .10,.08, .62,.33, 1.12,.14],
          [-.14,.20, .16,.03, .56,.40, 1.14,.18]
        ],
        width:2.0, base:.070, flow:.44, dash:155, gap:900, duration:16500, morph:39000, delay:-2000
      },
      {
        states:[
          [-.10,.58, .24,.82, .62,.34, 1.10,.66],
          [-.12,.63, .32,.77, .54,.28, 1.13,.60],
          [-.08,.53, .16,.88, .70,.42, 1.08,.71],
          [-.10,.58, .24,.82, .62,.34, 1.10,.66]
        ],
        width:1.6, base:.058, flow:.36, dash:132, gap:830, duration:18000, morph:42000, delay:-9800
      },
      {
        states:[
          [.20,-.12, .05,.26, .82,.45, .72,1.12],
          [.14,-.10, .12,.32, .74,.38, .80,1.14],
          [.26,-.14, -.02,.20, .90,.52, .64,1.10],
          [.20,-.12, .05,.26, .82,.45, .72,1.12]
        ],
        width:4.4, base:.038, flow:.17, dash:190, gap:1040, duration:23000, morph:50000, delay:-18300
      },
      {
        states:[
          [1.12,.36, .82,.18, .42,.78, -.12,.48],
          [1.14,.30, .76,.24, .48,.72, -.10,.54],
          [1.08,.42, .90,.12, .34,.84, -.14,.44],
          [1.12,.36, .82,.18, .42,.78, -.12,.48]
        ],
        width:1.25, base:.048, flow:.32, dash:98, gap:735, duration:17500, morph:40500, delay:-15100
      }
    ];
  }

  function appendAnimateD(path, values, dur, delay){
    var anim = document.createElementNS(SVG_NS, 'animate');
    anim.setAttribute('attributeName', 'd');
    anim.setAttribute('dur', dur + 'ms');
    anim.setAttribute('begin', (delay || 0) + 'ms');
    anim.setAttribute('repeatCount', 'indefinite');
    anim.setAttribute('calcMode', 'spline');
    anim.setAttribute('keyTimes', '0;0.36;0.72;1');
    anim.setAttribute('keySplines', '.42 0 .58 1;.42 0 .58 1;.42 0 .58 1');
    anim.setAttribute('values', values);
    path.appendChild(anim);
  }

  function addPathGroup(def, index, box){
    var group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'starstream-line-group starstream-morph-group starstream-line-' + index);
    var paths = def.states.map(function(points){ return cubicPath(box.w, box.h, points); });

    var base = document.createElementNS(SVG_NS, 'path');
    base.setAttribute('d', paths[0]);
    base.setAttribute('class', 'starstream-path starstream-base starstream-morph-base');
    base.style.strokeWidth = String(def.width);
    base.style.stroke = 'rgba(255,255,255,' + def.base + ')';

    var flow = document.createElementNS(SVG_NS, 'path');
    flow.setAttribute('d', paths[0]);
    flow.setAttribute('class', 'starstream-path starstream-flow starstream-morph-flow');
    flow.style.strokeWidth = String(Math.max(def.width * 1.22, def.width + .62));
    flow.style.stroke = 'rgba(255,255,255,' + def.flow + ')';
    flow.style.strokeDasharray = def.dash + ' ' + def.gap;
    flow.style.strokeDashoffset = '0';
    if(!isMobile){
      group.style.setProperty('--group-drift-duration', (def.morph + 12000 + index * 2600) + 'ms');
      group.style.setProperty('--group-drift-delay', (-index * 5200) + 'ms');
      flow.style.setProperty('--starstream-distance', '-' + (def.dash + def.gap));
      flow.style.setProperty('--starstream-duration', def.duration + 'ms');
      flow.style.animationDelay = def.delay + 'ms';
      var values = paths.join(';');
      appendAnimateD(base, values, def.morph, -index * 3100);
      appendAnimateD(flow, values, def.morph, -index * 3100);
    }

    group.appendChild(base);
    group.appendChild(flow);
    svg.appendChild(group);
  }

  // Invert the x coordinate of cubic-bezier(.42,0,.58,1), shared by SMIL and CSS.
  function ease(t){
    var u=t;
    for(var i=0;i<4;i++) u-=(((.52*u-.78)*u+1.26)*u-t)/((1.56*u-1.56)*u+1.26);
    return u*u*(3-2*u);
  }
  // Center of the actual cubic bounds, not the control polygon (SVG fill-box).
  function curveCenter(a,b,c,d){
    var lo=Math.min(a,d),hi=Math.max(a,d);
    var A=d-3*c+3*b-a, B=2*(c-2*b+a), C=b-a;
    function include(t){
      if(t>0 && t<1){
        var v=((A*t+1.5*B)*t+3*C)*t+a;
        lo=Math.min(lo,v);hi=Math.max(hi,v);
      }
    }
    var disc=B*B-4*A*C;
    if(Math.abs(A)<1e-8) include(-C/B);
    else if(disc>=0){
      var root=Math.sqrt(disc);
      include((-B-root)/(2*A));include((-B+root)/(2*A));
    }
    return (lo+hi)/2;
  }
  function mix(a,b,t){return a+(b-a)*t;}
  function drawTrail(ctx,def,index,time,sx,sy){
    // Same keyTimes and per-orbit negative start offsets as the SVG fallback.
    var phase=((time+index*3100)%def.morph)/def.morph;
    var step=phase<.36 ? 0 : phase<.72 ? 1 : 2;
    var t=ease((phase-step*.36)/(step===2?.28:.36));
    var p=def.points;
    for(var i=0;i<8;i++)p[i]=mix(def.states[step][i],def.states[step+1][i],t);
    var cx=curveCenter(p[0],p[2],p[4],p[6]),cy=curveCenter(p[1],p[3],p[5],p[7]);
    // starstreamGroupDrift runs alternately, with its middle pose at 48%.
    var progress=(time+index*5200)/((def.morph+12000+index*2600)*.78);
    var drift=1-Math.abs(progress%2-1);
    var end=drift>=.48;
    var f=ease(end ? (drift-.48)/.52 : drift/.48);
    var tx=end?mix(5,11,f):mix(-8,5,f);
    var ty=end?mix(4,7,f):mix(-5,4,f);
    var turn=(end?mix(.28,-.18,f):mix(-.35,.28,f))*Math.PI/180;
    var scale=end?mix(1.006,1.01,f):mix(1,1.006,f);
    var cos=Math.cos(turn)*scale,sin=Math.sin(turn)*scale;
    // Match vector-effect:non-scaling-stroke: transform the path, not its pen.
    ctx.beginPath();
    ctx.save();
    ctx.scale(sx,sy);
    ctx.translate(tx+cx,ty+cy);
    ctx.transform(cos,sin,-sin,cos,0,0);
    ctx.translate(-cx,-cy);
    ctx.moveTo(p[0],p[1]);ctx.bezierCurveTo(p[2],p[3],p[4],p[5],p[6],p[7]);
    ctx.restore();
    ctx.globalAlpha=def.base;
    ctx.lineWidth=def.width;
    ctx.setLineDash([]);
    ctx.stroke();
    ctx.globalAlpha=def.flow;
    ctx.lineWidth=Math.max(def.width*1.22,def.width+.62);
    ctx.setLineDash(def.pattern);
    ctx.lineDashOffset=-(def.dash+def.gap)*(time/(def.duration*.78)%1);
    ctx.stroke();
  }

  // The desktop SVG gives each morphing curve a viewport-sized raster surface.
  // Draw the same four curves on one device-resolution surface. Keep the original
  // SVG for static mobile trails, unavailable contexts and very large displays.
  function surfaceSize(){
    var w=window.innerWidth,h=window.innerHeight,ratio=window.devicePixelRatio || 1;
    var pw=Math.round(w*ratio),ph=Math.round(h*ratio);
    // Budget one RGBA backing store at 16 MiB. At 4K the multiple full-size
    // buffers cost more than the SVG tiles; never downsample to fit the budget.
    if(!pw || !ph || pw>8192 || ph>8192 || pw*ph>4194304) return null;
    return {width:w,height:h,pw:pw,ph:ph};
  }
  function createTrails(box,surface){
    var canvas=document.createElement('canvas');
    var ctx=canvas.getContext('2d');
    if(!ctx) return null;
    var defs=pathDefs();
    defs.forEach(function(def){
      def.states=def.states.map(function(state){
        return state.map(function(v,i){return Number((v*(i%2?box.h:box.w)).toFixed(1));});
      });
      def.points=new Float64Array(8);
      def.pattern=[def.dash,def.gap];
    });
    var width=0,height=0,frame=0,elapsed=0,last=null;
    function resize(size){
      var w=size.width,h=size.height,pw=size.pw,ph=size.ph;
      if(width===w && height===h && canvas.width===pw && canvas.height===ph) return;
      width=w; height=h;
      canvas.width=pw; canvas.height=ph;
      ctx.scale(pw/w,ph/h);
      // The SVG overhangs the viewport by 4% per side. Keep its projection,
      // but don't allocate backing pixels outside the visible viewport.
      ctx.translate(-w*.04,-h*.04);
      ctx.lineCap='round';
      ctx.strokeStyle='#fff';
      paint();
    }
    function paint(){
      ctx.clearRect(0,0,width*1.08,height*1.08);
      for(var i=0;i<defs.length;i++) drawTrail(ctx,defs[i],i,elapsed,width*1.08/box.w,height*1.08/box.h);
    }
    function tick(now){
      frame=0;
      if(document.hidden || !canvas.isConnected){ last=null; return; }
      if(last!==null) elapsed+=now-last;
      last=now;
      paint();
      frame=window.requestAnimationFrame(tick);
    }
    function resume(){
      if(!frame && !document.hidden) frame=window.requestAnimationFrame(tick);
    }
    function pause(){
      window.cancelAnimationFrame(frame);
      frame=0;
      last=null;
    }
    function dispose(){
      pause();
      canvas.removeEventListener('contextlost',fallback);
      canvas.remove();
      canvas.width=canvas.height=0;
    }
    function fallback(){
      if(!canvas.isConnected) return;
      canvasUnavailable=true;
      render(true);
    }
    resize(surface);
    canvas.addEventListener('contextlost',fallback);
    layer.appendChild(canvas);
    resume();
    return {resize:resize,resume:resume,pause:pause,dispose:dispose};
  }

  function revealLayer(){
    if(!layer || layer.classList.contains('is-visible') || revealFrame) return;
    var target = layer;
    // 下一帧再加 class，保证浏览器先拿到 opacity:0 的初始状态。
    revealFrame = window.requestAnimationFrame(function(){
      revealFrame = window.requestAnimationFrame(function(){
        revealFrame = 0;
        if(layer === target && sceneEnabled()) target.classList.add('is-visible');
      });
    });
  }

  function pauseTrails(){
    if(trails) trails.pause();
    if(svg && typeof svg.pauseAnimations === 'function'){
      try{ svg.pauseAnimations(); }catch(e){}
    }
  }

  function prepareSvgPhaseResume(){
    if(!layer) return;
    layer.classList.add('is-starstream-soft-sync');
    window.clearTimeout(layer.__starstreamPhaseFallbackTimer);
    layer.__starstreamPhaseFallbackTimer = window.setTimeout(function(){
      if(layer) layer.classList.remove('is-starstream-soft-sync');
    }, 280);
    window.cancelAnimationFrame(phaseFrame);
    phaseFrame = window.requestAnimationFrame(function(){
      phaseFrame = 0;
      if(layer) layer.classList.remove('is-starstream-soft-sync');
    });
  }

  function resumeTrails(){
    if(!sceneEnabled() || document.hidden || transitioning) return;
    prepareSvgPhaseResume();
    if(trails) trails.resume();
    if(svg && typeof svg.unpauseAnimations === 'function'){
      try{ svg.unpauseAnimations(); }catch(e){}
    }
    if(layer){
      layer.classList.add('is-soft-resume');
      window.clearTimeout(layer.__softResumeTimer);
      layer.__softResumeTimer = window.setTimeout(function(){
        if(layer) layer.classList.remove('is-soft-resume');
      }, 720);
    }
  }

  function render(force){
    if(!sceneEnabled()){ releaseLayer(); return; }
    var compact = !!(mobileQuery && mobileQuery.matches);
    if(compact !== isMobile){ isMobile = compact; force = true; }
    ensureLayer();
    layer.classList.toggle('is-static-starstream', isMobile);

    var box = viewport();
    var sizeChanged = Math.abs(box.w - lastW) > 120 || Math.abs(box.h - lastH) > 160;
    var surface=!isMobile && !canvasUnavailable ? surfaceSize() : null;
    if(!force && !sizeChanged && (surface ? trails : svg)){
      if(trails){ trails.resize(surface); trails.resume(); }
      revealLayer();
      return;
    }

    lastW = box.w;
    lastH = box.h;

    if(trails) trails.dispose();
    layer.replaceChildren();
    svg=null;
    trails=surface ? createTrails(box,surface) : null;
    if(surface && !trails) canvasUnavailable=true;
    layer.classList.toggle('has-trail-canvas',!!trails);
    if(!trails) createSvg(box);

    revealLayer();
    if(document.hidden) pauseTrails();
  }

  function scheduleResize(){
    if(!sceneEnabled()) return;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(function(){
      render(false);
    }, 260);
  }

  function startNow(){
    startTimer = 0;
    if(transitioning || document.hidden) return;
    if(!sceneEnabled()){ releaseLayer(); return; }
    render(!started);
    started = true;
  }

  function start(){
    if(!sceneEnabled()){ releaseLayer(); return; }
    if(transitioning || document.hidden) return;
    if(started && layer && layer.isConnected){ render(false); return; }
    if(startTimer || idlePending || bootObserver || bootInterval) return;
    var token = generation;
    waitUntilBootDone(function(){
      if(token !== generation || transitioning || !sceneEnabled()) return;
      idlePending = true;
      var run = function(){
        if(token !== generation) return;
        idleTask = 0;idlePending = false;
        if(token !== generation || transitioning || !sceneEnabled() || document.hidden) return;
        startTimer = window.setTimeout(startNow, 260);
      };
      if(window.SonglineRuntime && typeof window.SonglineRuntime.idle === 'function'){
        window.SonglineRuntime.idle('space-ribbons-start', run, 1200);
        return;
      }
      if('requestIdleCallback' in window){
        try{ idleTask = window.requestIdleCallback(run, {timeout:1200}); return; }catch(e){}
      }
      run();
    });
  }

  // 由页面模块按需初始化；全局监听只注册一次，返回可见场景可再次调用。
  window.SonglineInitSpaceRibbons = start;
  function scheduleResume(delay){
    window.clearTimeout(resumeTimer);
    resumeTimer = window.setTimeout(function(){ resumeTimer = 0; resumeTrails(); }, delay);
  }

  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);
  if(mobileQuery && mobileQuery.addEventListener) mobileQuery.addEventListener('change', function(){ render(true); });
  if(motionQuery && motionQuery.addEventListener) motionQuery.addEventListener('change', function(){ if(motionQuery.matches) releaseLayer();else start(); });
  window.addEventListener('pagehide', function(event){
    if(event.persisted){ cancelPending(); pauseTrails(); }else releaseLayer();
  });
  window.addEventListener('pageshow', function(event){
    start();
    if(event && event.persisted) scheduleResume(60);
  });

  document.addEventListener('visibilitychange', function(){
    if(document.hidden){ cancelPending(); pauseTrails(); }
    else { start(); scheduleResume(40); }
  });

  window.addEventListener('songline:animation-before-resume', function(){
    prepareSvgPhaseResume();
  });

  window.addEventListener('songline:animation-resume', function(){
    scheduleResume(40);
  });

  // 页面切换不重新生成曲线，只保证背景图层仍在。
  window.addEventListener('songline:page-transition-start', function(){ transitioning = true;cancelPending(); });
  window.addEventListener('songline:page-transition-end', function(){ transitioning = false;start();scheduleResume(40); });
  window.addEventListener('songline:page-swap', function(){
    transitioning = false;
    if(!sceneEnabled()){ releaseLayer(); return; }
    start();
    scheduleResume(180);
  });
})();
