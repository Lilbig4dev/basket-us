(function () {
  'use strict';
  // Re-check the server preference if Back restores an old document.
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) location.reload();
  });
  var opening = false;
  function open(input) {
    if (!input || input.value !== '0000' || opening) return false;
    opening = true;
    try { sessionStorage.removeItem('kiwi-home-loader-seen'); } catch (_) {}
    location.assign('/?s=0000');
    return true;
  }
  document.addEventListener('input', function (event) {
    if (!event.isComposing && event.target && event.target.matches('#basket-search input[name="s"]')) {
      open(event.target);
    }
  }, true);
  document.addEventListener('compositionend', function (event) {
    if (event.target && event.target.matches('#basket-search input[name="s"]')) {
      open(event.target);
    }
  }, true);
  document.addEventListener('submit', function (event) {
    if (event.target && event.target.matches('#basket-search') &&
        open(event.target.querySelector('input[name="s"]'))) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
})();
