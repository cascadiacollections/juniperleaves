// Google tag config for every page. An external file so the Content Security
// Policy does not need 'unsafe-inline'. The library tag is also `defer`, so
// this file runs first and the commands are queued before gtag.js starts.
window.dataLayer = window.dataLayer || [];
window.gtag = window.gtag || function gtag() {
  window.dataLayer.push(arguments);
};
window.gtag('js', new Date());
window.gtag('config', 'G-HJHJE98STM');
