/* The archive owns its search. Tools filter live, friend lists on submit. */
(function(){
  var utils = window.SonglineSearchUtils;
  if(!utils) return;

  function bindSearch(input, button, count, empty, items, tools, layers){
    if(!input || input.dataset.songlineSearchBound === '1') return;
    input.dataset.songlineSearchBound = '1';
    var unit = tools ? '个工具' : '位朋友';
    var searchText = items.map(function(item){
      var data = item.dataset;
      var labels = tools ? [data.toolKeywords] : [data.name, data.bio, data.posts];
      return utils.normalize(labels.concat(item.textContent).filter(Boolean).join(' '));
    });

    function run(feedback){
      var terms = utils.termsOf(input.value);
      var active = terms.length > 0;
      var visible = 0;
      items.forEach(function(item, index){
        var show = terms.every(function(term){ return searchText[index].includes(term); });
        if(show) visible++;
        utils.setVisible(item, show);
        item.classList.toggle('is-search-hit', active && show);
      });
      layers.forEach(function(layer){
        var hidden = active && !layer.items.some(function(item){ return !item.hidden; });
        if(layer.element.hidden !== hidden) layer.element.hidden = hidden;
      });
      utils.setEmpty(empty, visible, active);
      var label = (active ? '找到 ' + visible + ' / ' : '共 ') + items.length + ' ' + unit;
      if(count && count.textContent !== label){
        if(window.SonglineI18n) window.SonglineI18n.setText(count, label);
        else count.textContent = label;
      }
      input.classList.toggle('has-search-value', active);
      if(feedback){
        utils.showSearchRefresh(tools ? '搜索工具中' : '搜索朋友中');
        if(active && !visible) utils.flashEmpty(input.closest('.toolbar-panel') || input);
      }
    }
    function submit(event){
      event.preventDefault();
      event.stopPropagation();
      run(true);
    }
    if(button) button.addEventListener('click', submit, true);
    input.addEventListener('keydown', function(event){
      if(event.key === 'Enter') submit(event);
      else if(event.key === 'Escape'){
        event.preventDefault();
        event.stopPropagation();
        input.value = '';
        run(false);
        utils.showSearchRefresh('已重置');
      }
    }, true);
    input.addEventListener('search', function(){ if(!input.value) run(false); });
    if(tools){
      input.addEventListener('input', function(){ run(false); });
      var params = new URLSearchParams(window.location.search);
      if(!input.value) input.value = params.get('q') || params.get('search') || '';
    }
    run(false);
  }

  window.SonglineInitSearch = function(root){
    utils.installClearButtons(root || document);
    var input = document.querySelector('[data-tools-search]');
    if(input && input.dataset.songlineSearchBound !== '1'){
      var list = document.querySelector('.modern-tools-grid');
      if(!list) return;
      var selector = '.tool-app-card, .tool-card';
      var layers = Array.from(list.querySelectorAll('.tools-strata'), function(layer){
        return {element:layer, items:Array.from(layer.querySelectorAll(selector))};
      });
      bindSearch(input, document.querySelector('[data-tools-search-submit]'), document.querySelector('[data-tools-search-count]'),
        document.querySelector('[data-tools-empty]'), Array.from(list.querySelectorAll(selector)), true, layers);
    }
    var friends = document.querySelector('#friendSearch');
    if(friends) bindSearch(friends, document.querySelector('#friendSearchSubmit'), document.querySelector('#friendSearchCount'),
      document.querySelector('#friendEmpty'), Array.from(document.querySelectorAll('.friend-search-list .friend-search-item')), false, []);
  };
})();
