/* =========================================================================
 * DesktopBridge — desktop-app-only UI (v32). Loaded last by index.html.
 *
 * WEB: the only thing this file does is add a "Download for Windows" link to
 * the start screen for Windows visitors (v33). Everything else exits unless
 * the Electron preload exposed window.axoDesktop, so desktop-only UI can
 * never leak onto the website — and the download link never shows in the app.
 *   - In-game update banner: UPDATE NOW / LATER (content update), or
 *     DOWNLOAD / LATER when the shell is too old (opens the installer page).
 *   - "CHECK FOR UPDATES" button injected into the ESC pause menu
 *     (UIManager builds that menu lazily, so we watch for it).
 * Update checks on launch + every 30 min are driven by the main process.
 * ======================================================================= */
(function () {
  'use strict';
  var D = window.axoDesktop;
  var INSTALLER = 'https://github.com/kheckman/axolotl/releases/latest/download/AxolotlAdventure-Setup.exe';

  // Run fn(el) once the element with this id exists (UIManager builds screens lazily).
  function whenEl(id, fn) {
    var e = document.getElementById(id);
    if (e) { fn(e); return; }
    if (!window.MutationObserver || !document.body) return;
    var mo = new MutationObserver(function () {
      var x = document.getElementById(id);
      if (x) { mo.disconnect(); fn(x); }
    });
    mo.observe(document.body, { childList: true });
  }

  if (!D || D.isDesktop !== true) {
    // ---- web: Windows-only download link on the start screen -------------
    var uad = navigator.userAgentData;
    var isWindows = (uad && uad.platform) ? uad.platform === 'Windows' : /Windows NT/.test(navigator.userAgent || '');
    if (!isWindows) return;
    var st = document.createElement('style');
    st.textContent = '#dlWin{display:inline-block;margin-top:12px;padding:8px 18px;border-radius:18px;' +
      'border:1.5px solid #3fd8ff88;background:#0b2a44cc;color:#bfefff;font:700 13px "Segoe UI",Arial,sans-serif;' +
      'letter-spacing:1px;text-decoration:none}#dlWin:hover{background:#12406a;color:#fff}' +
      '#dlWinNote{font:11px "Segoe UI",Arial,sans-serif;color:#8fb8cc;margin-top:4px}';
    document.head.appendChild(st);
    whenEl('startScreen', function (screen) {
      if (document.getElementById('dlWin')) return;
      var wrap = document.createElement('div'); wrap.style.textAlign = 'center';
      var a = document.createElement('a');
      a.id = 'dlWin'; a.href = INSTALLER; a.textContent = '\u2B07 Download for Windows';
      a.rel = 'noopener';
      var note = document.createElement('div'); note.id = 'dlWinNote';
      note.textContent = 'Plays offline \u00B7 updates itself. If Windows warns you: More info \u2192 Run anyway.';
      wrap.appendChild(a); wrap.appendChild(note);
      var btn = document.getElementById('startBtn');
      if (btn && btn.parentNode === screen) screen.insertBefore(wrap, btn.nextSibling); else screen.appendChild(wrap);
    });
    return;
  }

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
  whenEl('pauseMenu', addPauseButton);
})();
