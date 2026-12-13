// Google tag for every page. An external file so the Content Security
// Policy does not need 'unsafe-inline'. The loader is inserted only on the
// production hosts, so localhost, 127.0.0.1, preview hosts, and Lighthouse
// never create dataLayer or request gtag.js. On a production host the
// commands are queued before the loader is inserted.
const measurementId = 'G-HJHJE98STM';

// Not assigned to window until the host check passes, so other hosts do not
// initialize the tag. gtag.js reads the arguments object, so this cannot be
// a rest parameter.
const queueHit = function gtag() {
  window.dataLayer.push(arguments);
};

const production =
  location.hostname === 'juniperleaves.com' ||
  location.hostname === 'www.juniperleaves.com';

if (production) {
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || queueHit;
  window.gtag('js', new Date());
  window.gtag('config', measurementId);

  const loader = document.createElement('script');
  loader.async = true;
  loader.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
  document.head.appendChild(loader);
}
