// Shared directory tree and anchor navigation for articles and local previews.
(function(){
  if(window.SonglineReading) return;
  function slugify(text, used){
    let base = String(text || '')
      .replace(/<[^>]*>/g, '')
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s+/g, '-')
      .toLowerCase();
    if(!base) base = 'heading';
    let slug = base;
    let index = 2;
    while(used[slug]) slug = base + '-' + index++;
    used[slug] = true;
    return slug;
  }

  function buildToc(reader, tocBody){
    if(!tocBody) return;
    const headings = Array.from(reader.querySelectorAll('h1,h2,h3,h4,h5,h6'));
    if(!headings.length){
      tocBody.innerHTML = '<nav><ul><li><span class="meta"><!--ui-->暂无目录<!--/ui--></span></li></ul></nav>';
      return;
    }
    const used = Object.create(null);
    const levels = headings.map(function(heading){ return Number(heading.tagName.slice(1)); }).filter(Boolean);
    const baseLevel = levels.length ? Math.min.apply(null, levels) : 1;
    const root = {level:0, children:[]};
    const stack = [root];
    headings.forEach(function(heading){
      if(!heading.id || used[heading.id]) heading.id = slugify(heading.textContent, used);
      else used[heading.id] = true;
      const rawLevel = Number(heading.tagName.slice(1)) || baseLevel;
      const relativeLevel = Math.min(6, Math.max(1, rawLevel - baseLevel + 1));
      while(stack.length > 1 && relativeLevel <= stack[stack.length - 1].level) stack.pop();
      const node = {
        id:heading.id,
        label:heading.textContent || '',
        rawLevel:rawLevel,
        level:relativeLevel,
        children:[]
      };
      stack[stack.length - 1].children.push(node);
      stack.push(node);
    });
    function escapeHtml(value){
      return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function renderBranch(nodes){
      return '<ul>' + nodes.map(function(node){
        const children = node.children.length ? renderBranch(node.children) : '';
        return '<li class="toc-level-' + node.rawLevel + ' toc-depth-' + node.level + '" data-toc-level="' + node.rawLevel + '" data-toc-depth="' + node.level + '"><a href="#' + encodeURIComponent(node.id) + '">' + escapeHtml(node.label) + '</a>' + children + '</li>';
      }).join('') + '</ul>';
    }
    tocBody.innerHTML = '<nav class="toc-tree" aria-label="文章目录">' + renderBranch(root.children) + '</nav>';
  }

  function decodeHashId(raw){
    let value = String(raw || '').replace(/^#/, '');
    try{ value = decodeURIComponent(value); }catch(error){}
    return value;
  }

  function articleHeaderOffset(){
    const header = document.querySelector('.site-header, .modern-site-header');
    const height = header ? Math.ceil(header.getBoundingClientRect().height) : 0;
    return Math.max(72, height + 22);
  }

  function scrollToArticleHeading(raw, instant){
    const id = decodeHashId(raw);
    if(!id) return false;
    const target = document.getElementById(id);
    if(!target) return false;
    const top = Math.max(0, target.getBoundingClientRect().top + window.pageYOffset - articleHeaderOffset());
    // "auto" inherits html's smooth behavior on desktop. Entry positioning
    // must finish beneath the curtain, not continue moving after reveal.
    window.scrollTo({top:top, behavior:instant ? 'instant' : 'smooth'});
    target.classList.remove('toc-target-flash');
    window.requestAnimationFrame(function(){
      target.classList.add('toc-target-flash');
      window.setTimeout(function(){ target.classList.remove('toc-target-flash'); }, 1100);
    });
    return true;
  }

  window.SonglineScrollToArticleHeading = scrollToArticleHeading;
  if(!window.SonglineArticleTocLinkBound){
    window.SonglineArticleTocLinkBound = true;
    document.addEventListener('click', function(event){
      const link = event.target && event.target.closest ? event.target.closest('.article-toc .toc-body a[href^="#"]') : null;
      if(!link) return;
      const hash = link.getAttribute('href') || '';
      if(hash.length <= 1 || !window.SonglineScrollToArticleHeading(hash, false)) return;
      event.preventDefault();
      event.stopPropagation();
      // Directory jumps are positions within this article, not a new page.
      try{ history.replaceState(history.state, '', window.location.pathname + window.location.search + hash); }catch(error){}
    }, true);
  }

  // Only an open directory owns a tracker. A filtered drawer keeps the same
  // link objects, so hidden matches cannot become the current chapter.
  function watchToc(list, links){
    const items = [];
    for(const link of links){
      const heading = document.getElementById(decodeHashId(link.getAttribute('href')));
      if(heading) items.push({heading, link});
    }
    if(!items.length) return null;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    // Draw the guide, bright segment and soft highlight against one contour.
    // Layout changes rebuild the contour. Scrolling only moves the highlight.
    function svgNode(name, parent){
      const node = document.createElementNS('http://www.w3.org/2000/svg', name);
      if(parent) parent.appendChild(node);
      return node;
    }
    function layer(name){
      const svg = svgNode('svg');
      svg.setAttribute('class', name);
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      return svg;
    }
    const track = layer('toc-progress-track');
    const guide = svgNode('path', track);
    const marker = layer('toc-progress-marker');
    const stroke = svgNode('path', marker);
    const wash = document.createElement('span');
    wash.className = 'toc-progress-wash';
    wash.setAttribute('aria-hidden', 'true');
    const band = document.createElement('span');
    wash.appendChild(band);
    let active = -1, frame = 0, dirty = true, filtered = false;
    let height = 0, lastClip = '';

    // Work in scroll-content coordinates. Real line boxes account for wrapped
    // titles, different font sizes and the mobile drawer's padding-based indent.
    function traceRows(){
      const box = list.getBoundingClientRect();
      const origin = list.scrollTop - box.top;
      let path = '', previous = null, firstTop = 0;
      for(const item of items){
        const link = item.link;
        if(!list.contains(link)){
          item.row = null;
          continue;
        }
        const rect = link.getBoundingClientRect();
        const indent = parseFloat(getComputedStyle(link).paddingLeft) || 0;
        const x = Math.max(3, rect.left - box.left + indent - 10);
        const row = item.row = {x, top:origin + rect.top, bottom:origin + rect.bottom};
        if(!previous){
          firstTop = row.top;
          path = 'M' + x + ' ' + firstTop;
        }else if(previous.x !== x){
          const mid = (previous.bottom + row.top) / 2;
          // Keep bends inside the gap and the vertical padding of both rows.
          path += ' V' + (mid - 9) + ' C' + previous.x + ' ' + mid +
            ' ' + x + ' ' + mid + ' ' + x + ' ' + (mid + 9);
        }
        previous = row;
      }
      if(!previous){
        track.remove();
        return;
      }
      height = Math.ceil(previous.bottom);
      path += ' V' + previous.bottom;
      guide.setAttribute('d', path);
      stroke.setAttribute('d', path);
      wash.style.clipPath = 'path("' + path + ' H' + box.width + ' V' + firstTop + ' Z")';
      wash.style.height = height + 'px';
      track.setAttribute('height', height);
      marker.setAttribute('height', height);
      if(track.parentNode !== list) list.appendChild(track);
    }

    function revealRow(instant){
      const row = items[active].row;
      if(!row){
        wash.remove();
        marker.remove();
        return;
      }
      if(marker.parentNode !== list) list.append(wash, marker);
      if(filtered) return;
      const following = items[active + 1];
      const next = following ? following.row : row;
      const viewport = list.clientHeight;
      const bottom = next.bottom - row.top <= viewport ? next.bottom : row.bottom;
      if(row.top >= list.scrollTop && bottom <= list.scrollTop + viewport) return;
      const space = Math.max(0, (viewport - (bottom - row.top)) / 2);
      list.scrollTo({top:row.top - space,
        behavior:instant || reduced.matches ? 'instant' : 'smooth'});
    }

    function moveMarker(y){
      const item = items[active];
      if(!item.row) return;
      const next = !filtered && items[active + 1];
      const distance = next ? next.start - item.start : 0;
      const progress = distance > 0 ? Math.max(0, Math.min(1, (y - item.start) / distance)) : 0;
      const from = item.row, to = next ? next.row : from;
      const top = from.top + (to.top - from.top) * progress;
      const bottom = from.bottom + (to.bottom - from.bottom) * progress;
      const clip = 'inset(' + (top + 2) + 'px 0 ' + (height - bottom + 2) + 'px 0 round 4px)';
      if(clip === lastClip) return;
      lastClip = clip;
      marker.style.clipPath = clip;
      band.style.transform = 'translate3d(0,' + top + 'px,0) scaleY(' + ((bottom - top) / 32) + ')';
    }

    function update(){
      frame = 0;
      const y = window.scrollY;
      const resized = dirty;
      if(dirty){
        dirty = false;
        const offset = articleHeaderOffset();
        const end = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        for(const item of items){
          item.start = Math.round(item.heading.getBoundingClientRect().top + y - offset);
        }
        // Short final sections may never reach the header. Distribute their
        // remaining progress over the available scroll instead of jumping at EOF.
        const last = items[items.length - 1].start;
        if(last > end){
          let i = items.length - 1;
          while(i > 0 && items[i - 1].start >= end) i--;
          const start = i ? items[i - 1].start : 0;
          const scale = (end - start) / (last - start);
          for(; i < items.length; i++){
            items[i].start = start + (items[i].start - start) * scale;
          }
        }
      }
      if(resized) traceRows();
      // Upper bound of the heading positions, including large jumps in either direction.
      let lo = 0, hi = items.length;
      while(lo < hi){
        const mid = (lo + hi) >>> 1;
        if(items[mid].start <= y) lo = mid + 1;
        else hi = mid;
      }
      const index = y <= 0 ? 0 : Math.max(0, lo - 1);
      if(index !== active || resized){
        const first = active === -1;
        if(index !== active){
          if(!first) items[active].link.removeAttribute('aria-current');
          active = index;
          items[active].link.setAttribute('aria-current', 'location');
        }
        revealRow(first || resized);
      }
      // No layout reads or timers between headings.
      moveMarker(y);
    }
    function schedule(){
      if(!frame) frame = window.requestAnimationFrame(update);
    }
    // Invalidate once per frame for covers, lazy images, fonts and resizes.
    function invalidate(){
      dirty = true;
      schedule();
    }
    const observer = window.ResizeObserver && new ResizeObserver(invalidate);
    if(observer){
      observer.observe(document.body);
      const reader = items[0].heading.closest('.article-reader');
      if(reader) observer.observe(reader);
    }
    window.addEventListener('resize', invalidate);
    window.addEventListener('scroll', schedule, {passive:true});
    schedule();
    return {
      reveal: function(showAll = true){
        filtered = !showAll;
        if(active < 0) return;
        traceRows();
        revealRow(true);
        moveMarker(window.scrollY);
      },
      stop: function(){
        if(observer) observer.disconnect();
        window.removeEventListener('resize', invalidate);
        window.removeEventListener('scroll', schedule);
        if(frame) window.cancelAnimationFrame(frame);
        track.remove();
        wash.remove();
        marker.remove();
        if(active >= 0) items[active].link.removeAttribute('aria-current');
      }
    };
  }

  window.SonglineReading = {buildToc:buildToc, watchToc:watchToc, scrollToHeading:scrollToArticleHeading};
  window.dispatchEvent(new Event('songline:reading-ready'));
})();
