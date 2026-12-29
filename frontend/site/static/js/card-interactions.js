/* Friend profile cards carry their link and keyboard semantics in the template. */
(function(){
  var interactive = 'a, button, input, textarea, select, label, summary, [role="button"], [data-no-card-link]';
  function activate(event){
    var card = event.target.closest && event.target.closest('[data-card-link]');
    if(!card || event.target.closest(interactive)) return;
    var href = card.getAttribute('data-card-link');
    if(!href) return;
    event.preventDefault();
    if(event.metaKey || event.ctrlKey) window.open(href, '_blank', 'noopener');
    else if(window.SonglinePageTransition?.navigateLink) window.SonglinePageTransition.navigateLink(href);
    else window.location.href = href;
  }
  document.addEventListener('click', activate);
  document.addEventListener('keydown', function(event){
    if(event.key === 'Enter' || event.key === ' ') activate(event);
  });
})();
