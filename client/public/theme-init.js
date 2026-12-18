/* global location, localStorage, document */
/* Applies the saved theme before first paint. A separate file because the Content Security Policy
   blocks inline scripts. The storefront is light unless the visitor chose dark with the header button. */
if (!location.pathname.startsWith('/admin')) {
  var theme;
  try { theme = localStorage.getItem('celibery-theme'); } catch { /* storage may be blocked */ }
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
}
