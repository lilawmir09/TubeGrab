/* Headless driver for the renderer harness: reads location.hash to reach a state. */
window.addEventListener('load', () => {
  const mode = (location.hash || '').replace('#', '');
  setTimeout(() => {
    if (mode === 'result' || mode === 'error') {
      const input = document.getElementById('urlInput');
      input.value = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
      document.getElementById('fetchBtn').click();
      if (mode === 'error') {
        setTimeout(() => { document.getElementById('errorState').classList.remove('hidden'); document.getElementById('resultState').classList.add('hidden'); }, 400);
      }
    } else if (mode === 'queue' || mode === 'library' || mode === 'settings') {
      const btn = document.querySelector(`.nav__item[data-view="${mode}"]`);
      if (btn) btn.click();
    }
  }, 350);
});
