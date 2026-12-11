/* =========================================================================
 * AudioManager — looping background music from /music.mp3 (v26 rewrite).
 *
 * v25's generative synth is gone; this plays Kyle's own track instead.
 * To swap the music later: replace music.mp3 in the site root and bump
 * GAME_VERSION (the file is fetched with ?v= so the 30-day mp3 cache rule
 * in .htaccess can't serve a stale track).
 *
 * Why Web Audio instead of an <audio loop> tag: decodeAudioData +
 * loopStart/loopEnd lets us trim the encoder's leading/trailing silence,
 * so the loop restarts without the tell-tale MP3 hiccup.
 *
 * Kept from v25:
 * - starts on the FIRST user gesture (browser autoplay policy)
 * - volume = GameManager.settings.musicVol (pause-menu slider, persisted)
 * - suspends while the tab is hidden, resumes on return
 * - environments without AudioContext/fetch (the QA harness) get safe no-ops
 * ======================================================================= */
var AudioManager = (function () {
  'use strict';

  var AC = window.AudioContext || window.webkitAudioContext;
  var TRACK = 'music.mp3';

  var ctx = null, master = null, sfxBus = null;
  var started = false, loading = false;
  var vol = 0.6;

  function currentSfxVol() {
    try {
      if (window.GameManager && typeof GameManager.settings.sfxVol === 'number')
        return GameManager.settings.sfxVol;
    } catch (e) {}
    return 0.8;
  }

  // Context + buses are created on the first gesture INDEPENDENTLY of the
  // music download, so sound effects work even if music.mp3 is missing.
  function ensureCtx() {
    if (ctx) return true;
    if (!AC) return false;
    try {
      ctx = new AC();
      master = ctx.createGain();          // music bus
      master.gain.value = 0;
      master.connect(ctx.destination);
      sfxBus = ctx.createGain();          // SFX bus
      sfxBus.gain.value = currentSfxVol();
      sfxBus.connect(ctx.destination);
      if (ctx.state === 'suspended') ctx.resume();
    } catch (e) { ctx = null; return false; }
    return true;
  }

  function currentVol() {
    try {
      if (window.GameManager && typeof GameManager.settings.musicVol === 'number')
        return GameManager.settings.musicVol;
    } catch (e) {}
    return vol;
  }

  // Find where the audio actually starts and ends (MP3 encoders pad both
  // ends with silence; looping across that pad is what causes the "hiccup").
  function trimBounds(buf) {
    var th = 0.003;
    var data = buf.getChannelData(0);
    var first = 0, last = data.length - 1;
    while (first < last && Math.abs(data[first]) < th) first++;
    while (last > first && Math.abs(data[last]) < th) last--;
    return {
      start: Math.max(0, first / buf.sampleRate - 0.02),
      end: Math.min(buf.duration, last / buf.sampleRate + 0.05)
    };
  }

  function playBuffer(buf) {
    var b = trimBounds(buf);
    var src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = b.start;
    src.loopEnd = b.end;
    src.connect(master);
    src.start(0, b.start);
    // gentle 1.5s fade-in so the reef doesn't slam into full volume
    var t = ctx.currentTime;
    master.gain.setValueAtTime(0.0001, t);
    master.gain.setTargetAtTime(currentVol(), t, 0.5);
  }

  function removeGestureListeners() {
    window.removeEventListener('pointerdown', onGesture);
    window.removeEventListener('keydown', onGesture);
    window.removeEventListener('touchstart', onGesture);
  }

  function start() {
    if (started || loading || !window.fetch || !ensureCtx()) return started;
    loading = true;
    try {
      var v = encodeURIComponent(window.GAME_VERSION || '0');
      fetch(TRACK + '?v=' + v)
        .then(function (r) {
          if (!r.ok) throw new Error('music http ' + r.status);
          return r.arrayBuffer();
        })
        .then(function (ab) {
          // promise form first, callback form for older Safari
          return new Promise(function (res, rej) {
            var p = ctx.decodeAudioData(ab, res, rej);
            if (p && p.then) p.then(res, rej);
          });
        })
        .then(function (buf) {
          playBuffer(buf);
          started = true;
          loading = false;
          removeGestureListeners();
        })
        .catch(function (e) {
          // missing/corrupt file: the game simply plays without music
          loading = false;
          if (window.console) console.warn('Music unavailable:', e && e.message);
        });
    } catch (e) { loading = false; }
    return started;
  }

  function setVolume(v) {
    vol = Math.min(1, Math.max(0, v));
    if (ctx && master && started)
      master.gain.setTargetAtTime(vol, ctx.currentTime, 0.15);
  }

  function setSfxVolume(v) {
    if (ctx && sfxBus)
      sfxBus.gain.setTargetAtTime(Math.min(1, Math.max(0, v)), ctx.currentTime, 0.1);
  }

  /* ---- Sound effects (synthesized one-shots, no files) ------------------
   * Tiny Web Audio blips: oscillator sweeps + filtered noise, all routed
   * through sfxBus. Every node chain frees itself via onended. If Kyle ever
   * wants recorded SFX instead, swap the play() internals — the event wiring
   * below stays the same.                                                  */
  var _noiseBuf = null;
  function noiseBuffer() {
    if (_noiseBuf) return _noiseBuf;
    var len = Math.floor(ctx.sampleRate * 0.5);
    _noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = _noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return _noiseBuf;
  }

  // oscillator sweep: type, f0 -> f1 over dur, peak vol, start delay
  function blip(type, f0, f1, dur, peak, delay) {
    var t0 = ctx.currentTime + (delay || 0);
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0), t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(sfxBus);
    o.start(t0); o.stop(t0 + dur + 0.05);
    o.onended = function () { try { o.disconnect(); g.disconnect(); } catch (e) {} };
  }

  // filtered noise burst: biquad type, freq f0 -> f1 over dur
  function whoosh(filterType, f0, f1, dur, peak, delay) {
    var t0 = ctx.currentTime + (delay || 0);
    var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuffer(); s.loop = true;
    f.type = filterType; f.Q.value = 1.1;
    f.frequency.setValueAtTime(Math.max(40, f0), t0);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(sfxBus);
    s.start(t0); s.stop(t0 + dur + 0.05);
    s.onended = function () { try { s.disconnect(); f.disconnect(); g.disconnect(); } catch (e) {} };
  }

  var SFX = {
    swing:   function () { whoosh('bandpass', 950, 260, 0.14, 0.35); },
    dash:    function () { whoosh('bandpass', 300, 1500, 0.34, 0.5); },
    hit:     function () { blip('square', 170, 60, 0.1, 0.3); whoosh('lowpass', 900, 200, 0.06, 0.22); },
    hurt:    function () { blip('sawtooth', 290, 110, 0.22, 0.28); },
    eat:     function () { blip('sine', 330, 140, 0.13, 0.35); blip('sine', 220, 480, 0.1, 0.2, 0.11); },
    pickup:  function () { blip('sine', 660, 660, 0.07, 0.3); blip('sine', 990, 990, 0.1, 0.3, 0.07); },
    chest:   function () { blip('sawtooth', 70, 140, 0.28, 0.22);
                           blip('sine', 880, 880, 0.09, 0.25, 0.22);
                           blip('sine', 1175, 1175, 0.09, 0.25, 0.31);
                           blip('sine', 1568, 1568, 0.13, 0.25, 0.4); },
    craft:   function () { blip('triangle', 520, 520, 0.12, 0.3); blip('triangle', 780, 780, 0.16, 0.3, 0.1);
                           blip('sine', 1560, 1560, 0.1, 0.18, 0.2); },
    rescue:  function () { var n = [523, 659, 784, 1047];
                           for (var i = 0; i < n.length; i++) blip('sine', n[i], n[i], 0.12, 0.28, i * 0.09); },
    baddieDown: function () { blip('square', 240, 80, 0.2, 0.25); },
    roar:    function () { blip('sawtooth', 62, 44, 0.9, 0.4); whoosh('lowpass', 400, 90, 0.9, 0.35); },
    fanfare: function () { var n = [392, 523, 659, 784];
                           for (var i = 0; i < n.length; i++) blip('triangle', n[i], n[i], 0.22, 0.3, i * 0.14);
                           blip('triangle', 1047, 1047, 0.5, 0.3, 0.56); },
    chime:   function () { var n = [880, 1175, 1568];
                           for (var i = 0; i < n.length; i++) blip('sine', n[i], n[i], 0.16, 0.25, i * 0.08); }
  };

  var _lastPlay = {};
  function play(name) {
    var fn = SFX[name];
    if (!fn || !ctx || !sfxBus || ctx.state !== 'running') return;
    var now = ctx.currentTime;
    if (_lastPlay[name] && now - _lastPlay[name] < 0.06) return; // burst throttle
    _lastPlay[name] = now;
    try { fn(); } catch (e) {}
  }

  // ---- SFX event wiring (EventBus is defined by GameManager, loaded first)
  EventBus.on('player:swing', function () { play('swing'); });
  EventBus.on('player:dash', function () { play('dash'); });
  EventBus.on('enemy:hit', function () { play('hit'); });
  EventBus.on('player:damaged', function () { play('hurt'); });
  EventBus.on('player:healed', function (d) { if (d && d.amount > 0) play('eat'); });
  EventBus.on('item:added', function (d) { if (!d || d.itemId !== 'axolotl_bucket') play('pickup'); });
  EventBus.on('chest:opened', function () { play('chest'); });
  EventBus.on('item:crafted', function () { play('craft'); });
  EventBus.on('companion:recruited', function () { play('rescue'); });
  EventBus.on('enemy:killed', function (d) { play(d && d.kind === 'shark' ? 'fanfare' : 'baddieDown'); });
  EventBus.on('boss:telegraph', function () { play('roar'); });
  EventBus.on('boss:engaged', function () { play('roar'); });
  EventBus.on('boss:rematch', function () { play('roar'); });
  EventBus.on('chests:complete', function () { play('fanfare'); });
  EventBus.on('achievement:unlocked', function () { play('chime'); });
  EventBus.on('worm:collected', function () { play('chime'); });

  // First gesture unlocks audio (DIVE IN click / first tap / first key).
  function onGesture() { ensureCtx(); start(); }
  window.addEventListener('pointerdown', onGesture);
  window.addEventListener('keydown', onGesture);
  window.addEventListener('touchstart', onGesture);

  // Sleep with the tab, wake on return.
  document.addEventListener('visibilitychange', function () {
    if (!ctx) return;
    if (document.hidden) ctx.suspend();
    else ctx.resume();
  });

  return {
    start: start,
    setVolume: setVolume,
    setSfxVolume: setSfxVolume,
    playSfx: play,
    get started() { return started; },
    _qa: { get vol() { return vol; }, get track() { return TRACK; },
           get sfxNames() { var k = []; for (var n in SFX) k.push(n); return k; } }
  };
})();
