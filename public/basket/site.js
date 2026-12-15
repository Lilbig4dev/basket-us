(() => {
  'use strict';
  const form = document.getElementById('basket-search');
  const input = document.getElementById('search-input');
  const status = document.getElementById('search-status');
  const empty = document.getElementById('search-empty');
  const cards = Array.from(document.querySelectorAll('.searchable'));
  const params = new URLSearchParams(window.location.search);
  const isReset = params.get('kiwi-start') === '1';

  // Search is local. Entry-code handling belongs exclusively to entry.js.
  if (isReset) {
    input.value = '';
    window.history.replaceState(null, '', '/');
  } else {
    input.value = params.get('s') || '';
  }

  function filter() {
    const words = input.value.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    let count = 0;
    cards.forEach(card => {
      const text = `${card.textContent} ${card.dataset.keywords || ''}`.toLocaleLowerCase();
      const visible = words.every(word => text.includes(word));
      card.hidden = !visible;
      if (visible) count += 1;
    });
    empty.hidden = count > 0;
    status.textContent = words.length ? `${count} ${count === 1 ? 'guide' : 'guides'} found for “${input.value}”. Open a guide to read more.` : '';
  }

  // Keep the last submitted results visible while the next query is typed.
  form.addEventListener('submit', event => {
    event.preventDefault();
    filter();
    // Keep the raw input intact; do not normalize or interpret entry codes.
    const query = new URLSearchParams();
    if (input.value) query.set('s', input.value);
    window.history.replaceState(null, '', query.size ? `/?${query}` : '/');
    if (!empty.hidden) empty.scrollIntoView({ block: 'nearest' });
  });
  document.getElementById('clear-search').addEventListener('click', () => {
    input.value = '';
    window.history.replaceState(null, '', '/');
    filter();
    input.focus();
  });
  document.querySelector('.nav-search').addEventListener('click', () => {
    input.focus({ preventScroll: true });
  });
  window.addEventListener('popstate', () => {
    input.value = new URLSearchParams(window.location.search).get('s') || '';
    filter();
  });
  filter();
})();
