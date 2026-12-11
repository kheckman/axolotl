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
 *   - version.json, api/* and *.supabase.co (leaderboard) are NEVER
 *     intercepted or cached. The update banner and scores always hit the network.
 *   - mp3s (v30+) are CACHE-FIRST by full URL (incl. ?v=), fetched whole
 *     on a miss and then answered from cache. Range requests (iOS <audio>
 *     always sends them) get a hand-built 206 slice of the cached file,
 *     because the Cache API can't store/serve partial responses itself.
 *     Not precached (10 MB would make install fragile): cached on first play.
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
  if (req.method !== 'GET') return;                      // POST leaderboard RPCs etc.

  var url;
  try { url = new URL(req.url); } catch (err) { return; }

  // Never intercepted: score API, version manifest (update banner relies on
  // it hitting the network), media files, and any cross-origin URL except
  // the pinned three.js build.
  if (/\.supabase\.co$/.test(url.hostname)) return;     // leaderboard: never cache
  if (url.pathname.indexOf('/api/') !== -1) return;
  if (/version\.json$/.test(url.pathname)) return;
  if (url.origin !== self.location.origin && req.url !== THREE_URL) return;
  if (/\.(mp3|ogg)$/.test(url.pathname)) { e.respondWith(mediaCacheFirst(req)); return; }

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

// Big media: cache the WHOLE file once, then serve full or 206 slices.
function mediaCacheFirst(req) {
  var key = req.url;
  return caches.open(CACHE).then(function (cache) {
    return cache.match(key).then(function (hit) {
      if (hit) return sliceRange(hit, req);
      // no Range header here on purpose: we want the complete 200 to cache
      return fetch(key, { credentials: 'same-origin' }).then(function (resp) {
        if (resp && resp.status === 200 && resp.type === 'basic') {
          return cache.put(key, resp.clone()).catch(function () {})
            .then(function () { return sliceRange(resp, req); });
        }
        return resp;
      });
    });
  });
}

function sliceRange(resp, req) {
  var range = req.headers.get('range');
  if (!range) return resp;
  var m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  return resp.arrayBuffer().then(function (buf) {
    var size = buf.byteLength, start, end;
    if (m && m[1] === '' && m[2] !== '') {            // suffix: bytes=-N
      start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1;
    } else if (m && m[1] !== '') {
      start = parseInt(m[1], 10);
      end = m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
    }
    if (start == null || start >= size || end < start) {
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    }
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      headers: {
        'Content-Type': resp.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes'
      }
    });
  });
}
