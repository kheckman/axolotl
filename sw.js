/* =========================================================================
 * Axolotl Adventure — service worker (installable PWA + offline play).
 *
 * DESIGN CONTRACT (do not break; see context.md v29):
 *   - This SW must NEVER fight the GAME_VERSION cache-busting scheme.
 *     It has no version of its own: index.html registers it as
 *     "sw.js?v=<GAME_VERSION>", and the ?v= from the registration URL names
 *     the cache. Bumping GAME_VERSION therefore rolls the SW + cache too.
 *   - index.html is served NETWORK-FIRST, so an online player always gets
 *     the freshest entry point (same guarantee as before the SW existed).
 *     The cached copy is only used when the network fails (offline play).
 *   - version.json and api/* are NEVER intercepted or cached. The stale-tab
 *     update banner and the high-score API behave exactly as before.
 *   - mp3s are NEVER intercepted: media Range requests don't mix well with
 *     the Cache API. Offline = no music, but all 13 synthesized Web Audio
 *     SFX still work (they have no files). Deliberate trade-off.
 *   - js/*.js?v= files are cache-first: their ?v= key makes them immutable
 *     per release, same reasoning as the .htaccess 30-day rule.
 *
 * NOTE: the MODULES list below mirrors the MODULES array in index.html.
 * If they drift, nothing breaks — a module missing here is still runtime-
 * cached on first fetch — but keep them in sync when adding modules.
 * ======================================================================= */
'use strict';

var VERSION = (function () {
  try {
    var m = /[?&]v=([^&]+)/.exec(self.location.search);
    return m ? decodeURIComponent(m[1]) : 'v0';
  } catch (e) { return 'v0'; }
})();

var CACHE = 'axo-' + VERSION;
var THREE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';

// Mirrors the MODULES array in index.html (see note in header).
var MODULES = [
  'GameData', 'GameManager', 'RenderEngine', 'PlayerAndPack',
  'UIManager', 'CombatAndEnemies', 'TouchControls', 'AudioManager', 'main'
];

var PRECACHE = [
  '.',                       // the app shell (index.html)
  'manifest.json',
  'icons/axolotl.svg',
  'icons/favicon-32.png',
  'icons/favicon-16.png',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  THREE_URL
].concat(MODULES.map(function (name) {
  return 'js/' + name + '.js?v=' + encodeURIComponent(VERSION);
}));

self.addEventListener('install', function (e) {
  // addAll is all-or-nothing on purpose: a half-cached shell is worse than
  // none. If it fails (e.g. CDN briefly unreachable), install just retries
  // on a later page load and the game keeps working exactly as it did
  // before the SW existed.
  e.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll(PRECACHE); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.map(function (key) {
          if (key.indexOf('axo-') === 0 && key !== CACHE) return caches.delete(key);
        }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;                      // POST scores.php etc.

  var url;
  try { url = new URL(req.url); } catch (err) { return; }

  // Never intercepted: score API, version manifest (update banner relies on
  // it hitting the network), media files, and any cross-origin URL except
  // the pinned three.js build.
  if (url.pathname.indexOf('/api/') !== -1) return;
  if (/version\.json$/.test(url.pathname)) return;
  if (/\.(mp3|ogg)$/.test(url.pathname)) return;
  if (url.origin !== self.location.origin && req.url !== THREE_URL) return;

  if (req.mode === 'navigate') {
    e.respondWith(networkFirstShell(req));
    return;
  }

  e.respondWith(cacheFirst(req));
});

// Navigations: always try the network (fresh GAME_VERSION), refresh the
// cached shell on success, fall back to the cached shell offline. The
// fallback ignores query strings so hosting-added params (e.g. ?i=1)
// still resolve to the shell.
function networkFirstShell(req) {
  return fetch(req)
    .then(function (resp) {
      if (resp && resp.ok) {
        var copy = resp.clone();
        caches.open(CACHE).then(function (cache) { cache.put('.', copy); });
      }
      return resp;
    })
    .catch(function () {
      return caches.match('.').then(function (hit) {
        return hit || Response.error();
      });
    });
}

// Versioned/static assets: cache hit wins, misses are fetched and
// backfilled so later releases' runtime additions also work offline.
function cacheFirst(req) {
  return caches.match(req).then(function (hit) {
    if (hit) return hit;
    return fetch(req).then(function (resp) {
      if (resp && resp.ok && (resp.type === 'basic' || resp.type === 'cors')) {
        var copy = resp.clone();
        caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
      }
      return resp;
    });
  });
}
