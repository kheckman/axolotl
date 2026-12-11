/* =========================================================================
 * DesktopBridge — desktop-app-only UI (v32). Loaded last by index.html.
 *
 * On the web this file does NOTHING: it exits unless the Electron preload
 * exposed window.axoDesktop. All desktop-only UI lives here so it can never
 * leak onto the website.
 *   - In-game update banner: UPDATE NOW / LATER (content update), or
 *     DOWNLOAD / LATER when the shell is too old (opens the installer page).
 *   - "CHECK FOR UPDATES" button injected into the ESC pause menu
 *     (UIManager builds that menu lazily, so we watch for it).
 * Update checks on launch + every 30 min are driven by the main process.
 * ======================================================================= */
(function () {
  'use strict';
  var D = window.axoDesktop;
  if (!D || D.isDesktop !== true) return;

  var css = document.createElement('style');
  css.textContent =
    '#axoDesk{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483646;display:none;' +
    'align-items:center;gap:12px;max-width:min(92vw,640px);padding:12px 14px;border-radius:14px;' +
    'background:#0b2a44f2;border:1px solid #3fd8ff88;box-shadow:0 6px 28px rgba(0,0,0,.55);' +
    'font:600 14px/1.3 "Segoe UI",Arial,sans-serif;color:#eaffff}' +
    '#axoDesk.show{display:flex}#axoDesk .msg{flex:1}' +
    '#axoDesk button{border:none;border-radius:18px;padding:9px 16px;font:800 13px "Segoe UI",Arial,sans-serif;letter-spacing:1px;cursor:pointer}' +
    '#axoDeskGo{background:linear-gradient(90deg,#7dff9b,#3fd8ff);color:#04140a}' +
    '#axoDeskLater{background:#ffffff22;color:#eaffff}#axoDesk button:disabled{opacity:.55;cursor:default}' +
    '#pmUpdate{background:linear-gradient(90deg,#3fd8ff,#8a7dff);color:#04140a}';
  document.head.appendChild(css);

  var bar = document.createElement('div'); bar.id = 'axoDesk';
  var msg = document.createElement('span'); msg.className = 'msg';
  var go = document.createElement('button'); go.id = 'axoDeskGo'; go.type = 'button';
  var later = document.createElement('button'); later.id = 'axoDeskLater'; later.type = 'button'; later.textContent = 'LATER';
  bar.appendChild(msg); bar.appendChild(go); bar.appendChild(later);
  (document.body || document.documentElement).appendChild(bar);

  var pending = null, busy = false;

  function show(info) {
    if (!info || (info.status !== 'content' && info.status !== 'shell') || busy) return;
    pending = info;
    var notes = info.notes ? ' ' + info.notes : '';
    if (info.status === 'shell') {
      msg.textContent = 'Axolotl Adventure ' + info.version + ' needs a new installer.' + notes;
      go.textContent = 'DOWNLOAD';
    } else {
      msg.textContent = 'Update ' + info.version + ' is ready!' + notes;
      go.textContent = 'UPDATE NOW';
    }
    go.disabled = false; later.disabled = false;
    bar.classList.add('show');
    try { if (document.pointerLockElement) document.exitPointerLock(); } catch (e) {}
  }

  later.addEventListener('click', function () { if (!busy) bar.classList.remove('show'); });

  go.addEventListener('click', function () {
    if (!pending || busy) return;
    if (pending.status === 'shell') { D.openInstaller(); bar.classList.remove('show'); return; }
    busy = true; go.disabled = true; later.disabled = true;
    msg.textContent = 'Updating… 0%';
    D.apply().then(function (r) {
      if (r && r.ok) { msg.textContent = 'Updated! Restarting the reef…'; return; } // main reloads the window
      busy = false; go.disabled = false; later.disabled = false;
      msg.textContent = 'Update failed (' + ((r && r.message) || 'unknown error') + '). Try again later.';
    }, function (e) {
      busy = false; go.disabled = false; later.disabled = false;
      msg.textContent = 'Update failed (' + (e && e.message || e) + '). Try again later.';
    });
  });

  D.onUpdate(show);
  D.onProgress(function (p) {
    if (busy && p && p.total) msg.textContent = 'Updating… ' + Math.round(100 * p.done / p.total) + '%';
  });

  // ---- pause-menu button ------------------------------------------------
  function addPauseButton(menu) {
    if (!menu || document.getElementById('pmUpdate')) return;
    var b = document.createElement('button');
    b.id = 'pmUpdate'; b.type = 'button'; b.textContent = 'CHECK FOR UPDATES';
    var reset = document.getElementById('pmReset');
    if (reset && reset.parentNode === menu) menu.insertBefore(b, reset); else menu.appendChild(b);
    b.addEventListener('click', function () {
      if (b.disabled) return;
      b.disabled = true; b.textContent = 'CHECKING…';
      D.check().then(function (r) {
        if (r && (r.status === 'content' || r.status === 'shell')) { b.textContent = 'UPDATE AVAILABLE!'; show(r); }
        else if (r && r.status === 'none') b.textContent = 'UP TO DATE (' + r.version + ')';
        else b.textContent = "CAN'T REACH SERVER";
      }, function () { b.textContent = "CAN'T REACH SERVER"; }).then(function () {
        setTimeout(function () { b.disabled = false; b.textContent = 'CHECK FOR UPDATES'; }, 4000);
      });
    });
  }
  var existing = document.getElementById('pauseMenu');
  if (existing) addPauseButton(existing);
  else if (window.MutationObserver) {
    var mo = new MutationObserver(function () {
      var m = document.getElementById('pauseMenu');
      if (m) { addPauseButton(m); mo.disconnect(); }
    });
    mo.observe(document.body, { childList: true });
  }
})();
