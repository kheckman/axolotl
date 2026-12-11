/* =========================================================================
 * TouchControls.js — Mobile/tablet input layer, FPV-drone style
 * -------------------------------------------------------------------------
 * Twin fixed sticks:
 *   LEFT stick:  Y = swim forward (where you look) / straight back, X = strafe
 *   RIGHT stick: X = spin left / right, Y = tilt the view up / down (persists)
 * Drag the open screen between the sticks also fine-aims the view.
 * Buttons: ATTACK (tap swing / hold charge / release dash), SPRINT (toggle),
 * BAIT, bag, pause.
 * Public API:
 *   TouchControls.enabled / .active
 *   TouchControls.init(force)       - arms first-touch activation (force = now)
 *   TouchControls.update()          - show/hide with game state
 *   TouchControls.getMove()         - {yaw, throttle, fwd, strafe, sprint}
 * NOTE: touch-capable devices (incl. hybrid laptops) only switch to the touch
 * UI on the first actual touch — mouse users keep pointer-lock controls.
 * ========================================================================= */

var TouchControls = (function () {
  'use strict';
  var enabled = (typeof window !== 'undefined') &&
    (('ontouchstart' in window) || ((navigator.maxTouchPoints | 0) > 0));
  var active = false;
  var root = null;
  var sticks = { L: null, R: null }; // {base, knob, touchId, cx, cy, x, y}
  var lookTouchId = null;
  var lastLook = { x: 0, y: 0 };
  var sprintOn = false;
  var STICK_R = 52;

  var CSS = [
    '#touchUI{position:fixed;inset:0;pointer-events:none;z-index:15;display:none;font-family:"Segoe UI",Arial,sans-serif;-webkit-user-select:none;user-select:none}',
    '.stickBase{position:absolute;width:128px;height:128px;border-radius:50%;background:rgba(10,40,60,.38);border:2px solid rgba(63,216,255,.55);pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent}',
    '.stickBase::after{content:"";position:absolute;inset:26px;border-radius:50%;border:1px dashed rgba(63,216,255,.25)}',
    '.stickKnob{position:absolute;left:50%;top:50%;width:54px;height:54px;border-radius:50%;background:rgba(63,216,255,.55);border:2px solid #9fe8ff;transform:translate(-50%,-50%);box-shadow:0 2px 10px rgba(0,0,0,.4)}',
    '.stickTag{position:absolute;left:50%;transform:translateX(-50%);top:-20px;font-size:10px;letter-spacing:1px;color:#9fe8ffaa;white-space:nowrap}',
    '#stickL{left:22px;bottom:26px}',
    '#stickR{right:22px;bottom:26px}',
    '.tBtn{position:absolute;pointer-events:auto;display:flex;align-items:center;justify-content:center;flex-direction:column;border-radius:50%;background:rgba(10,40,60,.55);border:2px solid rgba(63,216,255,.6);color:#dff6ff;font-weight:700;letter-spacing:1px;touch-action:none;-webkit-tap-highlight-color:transparent}',
    '.tBtn.pressed,.tBtn.on{background:rgba(63,216,255,.45);border-color:#ffe14d}',
    '.tBtn span{font-size:11px}',
    '#tAttack{right:44px;bottom:172px;width:82px;height:82px;font-size:13px}',
    '#tBait{right:140px;bottom:188px;width:54px;height:54px}',
    '#tSprint{left:52px;bottom:172px;width:56px;height:56px}',
    '#tBag{right:22px;top:18px;width:52px;height:52px}',
    '#tPause{right:86px;top:18px;width:52px;height:52px}',
    '@media (max-width:520px){.stickBase{width:108px;height:108px}#tAttack{width:70px;height:70px;bottom:150px;right:36px}#tBait{bottom:162px;right:118px}#tSprint{bottom:150px}}'
  ].join('\n');

  function makeBtn(id, label, sub) {
    var b = document.createElement('div');
    b.id = id;
    b.className = 'tBtn';
    b.innerHTML = '<span>' + label + '</span>' + (sub ? '<span style="font-size:9px;opacity:.7">' + sub + '</span>' : '');
    root.appendChild(b);
    return b;
  }

  function makeStick(id, tag) {
    var base = document.createElement('div');
    base.id = id;
    base.className = 'stickBase';
    base.innerHTML = '<div class="stickTag">' + tag + '</div>';
    var knob = document.createElement('div');
    knob.className = 'stickKnob';
    base.appendChild(knob);
    root.appendChild(base);
    return { base: base, knob: knob, touchId: null, cx: 0, cy: 0, x: 0, y: 0 };
  }

  function stickCenter(s) {
    var r = s.base.getBoundingClientRect();
    s.cx = r.left + r.width / 2;
    s.cy = r.top + r.height / 2;
  }

  function setKnob(s, dx, dy) {
    var d = Math.sqrt(dx * dx + dy * dy);
    if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
    s.x = dx / STICK_R;   // -1..1
    s.y = dy / STICK_R;   // -1..1 (screen down = +)
    s.knob.style.transform = 'translate(-50%,-50%) translate(' + dx + 'px,' + dy + 'px)';
  }

  function releaseStick(s) {
    s.touchId = null;
    s.x = 0; s.y = 0;
    s.knob.style.transform = 'translate(-50%,-50%)';
  }

  function bindStick(s) {
    s.base.addEventListener('touchstart', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (s.touchId !== null) return;
      var t = e.changedTouches[0];
      s.touchId = t.identifier;
      stickCenter(s);
      setKnob(s, t.clientX - s.cx, t.clientY - s.cy);
    }, { passive: false });
    s.base.addEventListener('touchmove', function (e) {
      e.preventDefault(); e.stopPropagation();
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === s.touchId) setKnob(s, t.clientX - s.cx, t.clientY - s.cy);
      }
    }, { passive: false });
    var end = function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === s.touchId) releaseStick(s);
      }
    };
    s.base.addEventListener('touchend', end);
    s.base.addEventListener('touchcancel', end);
  }

  function press(btn, on) { btn.classList.toggle('pressed', on); }

  // Boot-time hook. Touch-CAPABLE is not touch-USED: Windows laptops with
  // touchscreens report maxTouchPoints > 0, and auto-activating there used to
  // lock mouse players out of pointer lock and combat. So we only arm a
  // listener here and take over on the first REAL touch.
  function init(force) {
    if (active) return;
    if (force) { activate(); return; }
    if (!enabled) return;
    var onFirstTouch = function () {
      window.removeEventListener('touchstart', onFirstTouch);
      activate();
    };
    window.addEventListener('touchstart', onFirstTouch, { passive: true });
  }

  function activate() {
    if (active) return;
    active = true;
    // first-ever session on a touch device: default to phone-friendly quality
    try {
      if (localStorage.getItem('axolotl_settings_v1') === null) {
        GameManager.settings.quality = 0.55;
        if (typeof RenderEngine !== 'undefined' && RenderEngine.applyQuality) RenderEngine.applyQuality();
      }
    } catch (e) {}
    document.body.classList.add('touch');

    var style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    root = document.createElement('div');
    root.id = 'touchUI';
    document.body.appendChild(root);

    sticks.L = makeStick('stickL', 'SWIM · STRAFE');
    sticks.R = makeStick('stickR', 'LOOK · SPIN');
    bindStick(sticks.L);
    bindStick(sticks.R);

    var bAttack = makeBtn('tAttack', 'ATTACK', 'hold = dash');
    var bSprint = makeBtn('tSprint', 'SPRINT');
    var bBait = makeBtn('tBait', 'BAIT');
    var bBag = makeBtn('tBag', '');
    bBag.innerHTML = GameData.shapeSVG('treasure', '#9fe8ff', 26);
    var bPause = makeBtn('tPause', 'II');

    bAttack.addEventListener('touchstart', function (e) {
      e.preventDefault(); e.stopPropagation();
      press(bAttack, true);
      if (!UIManager.isModalOpen()) PlayerAndPack.startCharge();
    }, { passive: false });
    bAttack.addEventListener('touchend', function (e) {
      e.preventDefault(); e.stopPropagation();
      press(bAttack, false);
      if (UIManager.isModalOpen()) { PlayerAndPack.cancelCharge(); return; }
      var r = PlayerAndPack.releaseCharge();
      if (r === 'attack') CombatAndEnemies.playerAttack();
    }, { passive: false });

    bSprint.addEventListener('touchstart', function (e) {
      e.preventDefault(); e.stopPropagation();
      sprintOn = !sprintOn;
      bSprint.classList.toggle('on', sprintOn);
    }, { passive: false });

    bBait.addEventListener('touchstart', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (!UIManager.isModalOpen()) CombatAndEnemies.throwBait();
    }, { passive: false });

    bBag.addEventListener('touchstart', function (e) {
      e.preventDefault(); e.stopPropagation();
      UIManager.toggleInventory();
    }, { passive: false });

    bPause.addEventListener('touchstart', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (UIManager.isInventoryOpen()) UIManager.toggleInventory();
      else UIManager.togglePauseMenu();
    }, { passive: false });

    // open-screen drag between the sticks = tilt/aim the view
    var surface = document.getElementById('game');
    if (surface) {
      surface.addEventListener('touchstart', function (e) {
        if (!GameManager.state.started || UIManager.isModalOpen()) return;
        e.preventDefault();
        if (lookTouchId === null) {
          var t = e.changedTouches[0];
          lookTouchId = t.identifier;
          lastLook.x = t.clientX; lastLook.y = t.clientY;
        }
      }, { passive: false });
      surface.addEventListener('touchmove', function (e) {
        e.preventDefault();
        for (var i = 0; i < e.changedTouches.length; i++) {
          var t = e.changedTouches[i];
          if (t.identifier === lookTouchId) {
            PlayerAndPack.addTouchLook((t.clientX - lastLook.x) * 0.0042, (t.clientY - lastLook.y) * 0.0042);
            lastLook.x = t.clientX; lastLook.y = t.clientY;
          }
        }
      }, { passive: false });
      var lookEnd = function (e) {
        for (var i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === lookTouchId) lookTouchId = null;
        }
      };
      surface.addEventListener('touchend', lookEnd);
      surface.addEventListener('touchcancel', lookEnd);
    }
  }

  function update() {
    if (!active || !root) return;
    var show = GameManager.state.started && !UIManager.isModalOpen();
    root.style.display = show ? 'block' : 'none';
  }

  // Mapping: LEFT stick moves — up = swim where you're looking, down =
  // straight backwards, sideways = strafe. RIGHT stick looks — sideways =
  // spin left/right, up/down = tilt the view (stick up looks up).
  function getMove() {
    return {
      fwd: sticks.L ? -sticks.L.y : 0,
      strafe: sticks.L ? sticks.L.x : 0,
      spin: sticks.R ? sticks.R.x : 0,
      tilt: sticks.R ? -sticks.R.y : 0,
      sprint: sprintOn
    };
  }

  return {
    get enabled() { return enabled; },
    get active() { return active; },
    init: init, update: update, getMove: getMove,
    _qa: {
      setSticks: function (lx, ly, rx, ry) {
        if (sticks.L) { sticks.L.x = lx; sticks.L.y = ly; }
        if (sticks.R) { sticks.R.x = rx; sticks.R.y = ry; }
      },
      setSprint: function (b) { sprintOn = b; }
    }
  };
})();
