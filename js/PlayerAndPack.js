/* =========================================================================
 * PlayerAndPack.js — FP swim controls, voxel axolotl builder, viewmodel,
 *                    companion pack AI
 * -------------------------------------------------------------------------
 * Public API:
 *   PlayerAndPack.init(camera, scene, domElement)
 *   PlayerAndPack.update(dt)
 *   PlayerAndPack.buildAxolotlModel(colors, equipment) -> THREE.Group
 *   PlayerAndPack.attack()            -> swings weapon, returns camera ray
 *   PlayerAndPack.position            -> THREE.Vector3 (camera position)
 *   PlayerAndPack.companions          -> [{group, ...}]
 *   PlayerAndPack.setPointerLocked(b)
 * ========================================================================= */

var PlayerAndPack = (function () {
  'use strict';
  var camera, scene, dom;
  var velocity = new THREE.Vector3();
  var keys = {};
  var yaw = 0, pitch = 0, roll = 0;
  var pointerLocked = false;
  var companions = [];
  var viewmodel = null, armL, armR, weaponMesh;
  var swingT = -1; // -1 = idle, else 0..1 swing progress
  var bobT = 0;
  // Charge / dash attack state
  var charging = false, chargeT = 0, dashT = 0, dashId = 0;
  var CHARGE_MIN = 0.35, CHARGE_MAX = 1.2, DASH_TIME = 0.45;
  // Touch look rates (right stick): angles persist — no auto-leveling
  var PITCH_RATE = 1.8, YAW_RATE = 2.1;

  var SWIM = { accel: 26, maxSpeed: 9, drag: 2.2, sprintMult: 1.5 };

  // ---- Axolotl Builder (smooth organic style) ----------------------------
  // colors: {body, gills}; equipment: {weapon, helmet, chest, tail} (ids or null)
  // Same coordinate frame as always: head +z (~1.05), tail -z, gills on the
  // head sides — armor overlays and the crown keep their positions.
  var _skinTexCache = {};
  function skinTexFor(hex) {
    if (!_skinTexCache[hex]) _skinTexCache[hex] = RenderEngine.organicTexture('#ffffff', 'rgba(0,0,0,0.12)', 'mottle');
    return _skinTexCache[hex];
  }

  /* =====================================================================
     Axolotl skin + body builders — port of the approved showcase piece,
     budget-adapted for a pack of 31.
     Superellipse loft with harmonic surface relief, hand-painted skin
     (dorsal ramp, speckles, cheek/gill blush, myomere chevrons), fern-row
     gill rami, ragged striated wrap-around fin, webbed 4/5 toes, smile and
     gold-ring eyes.  21 meshes / 5,427 verts / 7,234 tris per axolotl (body
     1,127, six gill rami 2,556, fin 240, four legs 880, face + mouth 624);
     every geometry is built once and shared by every axolotl, the skin
     sheet (512x256) is cached per body colour and the materials per
     body+gill colour pair.  No shader injection: the pack shares materials
     and toggles transparent/opacity for the downed ghost look.
     ===================================================================== */

  function makeAxolotlSkinTexture(bodyHexString) {
    if (!makeAxolotlSkinTexture._cache) { makeAxolotlSkinTexture._cache = {}; }
    var key = (typeof bodyHexString === 'string' && bodyHexString.length) ? bodyHexString.toUpperCase() : '#FB7EFD';
    if (makeAxolotlSkinTexture._cache[key]) { return makeAxolotlSkinTexture._cache[key]; }

    var hs = (key.charAt(0) === '#') ? key.substring(1) : key;
    if (hs.length === 3) {
      hs = hs.charAt(0) + hs.charAt(0) + hs.charAt(1) + hs.charAt(1) + hs.charAt(2) + hs.charAt(2);
    }
    var num = parseInt(hs, 16);
    if (isNaN(num)) { num = 0xFB7EFD; }
    var R0 = (num >> 16) & 255, G0 = (num >> 8) & 255, B0 = num & 255;

    // The body sheet: u = nose (0) .. tail tip (1) linear in anatomical z,
    // v = belly (0) .. spine (1).  Both flanks read the same half-sheet, so
    // 512x256 buys the showcase's 1024 density over the half it paints.
    var TW = 512, TH = 256;
    var cv = document.createElement('canvas');
    cv.width = TW;
    cv.height = TH;
    var c = cv.getContext('2d');

    // ---- palette maths: every ink is derived from the body colour, so the
    // showcase's leucistic pink generalises to any hue she picks ------------
    function cl(v) { v = Math.round(v); return v < 0 ? 0 : (v > 255 ? 255 : v); }
    function chan(v0, f) {
      if (f >= 1) { return v0 + (255 - v0) * (f - 1); }
      return v0 * f;
    }
    function tone(f) {
      return 'rgb(' + cl(chan(R0, f)) + ',' + cl(chan(G0, f)) + ',' + cl(chan(B0, f)) + ')';
    }
    function toneA(f, a) {
      return 'rgba(' + cl(chan(R0, f)) + ',' + cl(chan(G0, f)) + ',' + cl(chan(B0, f)) + ',' + a + ')';
    }
    // tone(f) pulled t of the way toward an arbitrary ink (blush rose, bone
    // white, cool tail cast) — keeps every accent inside the body's family.
    function mixA(f, tr, tg, tb, t, a) {
      var r = chan(R0, f), g = chan(G0, f), b = chan(B0, f);
      return 'rgba(' + cl(r + (tr - r) * t) + ',' + cl(g + (tg - g) * t) + ',' +
             cl(b + (tb - b) * t) + ',' + a + ')';
    }

    var seed = (num + 104729) % 2147483647;
    if (seed <= 0) { seed += 2147483646; }
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

    function uz(z) { return (1.575 - z) / 3.305 * TW; }   // anatomical z -> px
    function pv(v) { return (1 - v) * TH; }               // uv v -> canvas row

    var i, x, y, r, g, a, gr;

    // 1. dorsal -> belly ramp (row 0 is the spine)
    g = c.createLinearGradient(0, 0, 0, TH);
    g.addColorStop(0.00, tone(0.44));
    g.addColorStop(0.07, tone(0.62));
    g.addColorStop(0.20, tone(0.82));
    g.addColorStop(0.38, tone(0.99));
    g.addColorStop(0.56, tone(1.13));
    g.addColorStop(0.76, tone(1.36));
    g.addColorStop(1.00, tone(1.72));
    c.fillStyle = g;
    c.fillRect(0, 0, TW, TH);

    // 2. warmer pigment over the head, cool cast down the tail
    g = c.createLinearGradient(0, 0, TW, 0);
    g.addColorStop(0.00, mixA(1.10, 255, 196, 186, 0.34, 0.30));
    g.addColorStop(0.24, mixA(1.02, 255, 208, 200, 0.22, 0.13));
    g.addColorStop(0.66, toneA(1.00, 0.00));
    g.addColorStop(1.00, mixA(0.86, 150, 170, 210, 0.30, 0.20));
    c.fillStyle = g;
    c.fillRect(0, 0, TW, TH);

    // 3. broad low-contrast pigment blotches, strongest up on the dorsum
    for (i = 0; i < 64; i++) {
      x = rnd() * TW;
      y = rnd() * TH;
      r = 14 + rnd() * 52;
      var dn = 1 - y / TH;
      var dark = (rnd() > 0.42);
      a = (dark ? 0.13 : 0.15) * (0.35 + 0.65 * dn);
      gr = c.createRadialGradient(x, y, 1, x, y, r);
      gr.addColorStop(0.0, dark ? toneA(0.62, a) : toneA(1.55, a * 1.25));
      gr.addColorStop(0.55, dark ? toneA(0.70, a * 0.42) : toneA(1.40, a * 0.50));
      gr.addColorStop(1.0, toneA(1.00, 0.0));
      c.fillStyle = gr;
      c.beginPath();
      c.ellipse(x, y, r, r * (0.45 + rnd() * 0.50), rnd() * 3.1, 0, Math.PI * 2);
      c.fill();
    }

    // 4. capillary blush — cheeks, gill roots, snout — plus fine vessels
    function blush(px, py, rad, alpha, f, t) {
      gr = c.createRadialGradient(px, py, 1, px, py, rad);
      gr.addColorStop(0.0, mixA(f, 255, 96, 124, t, alpha));
      gr.addColorStop(0.45, mixA(f, 255, 96, 124, t, alpha * 0.42));
      gr.addColorStop(1.0, mixA(f, 255, 96, 124, t, 0));
      c.fillStyle = gr;
      c.beginPath();
      c.ellipse(px, py, rad, rad * 0.74, 0, 0, Math.PI * 2);
      c.fill();
    }
    blush(uz(1.27), pv(0.60), 34, 0.34, 1.05, 0.50);
    blush(uz(0.99), pv(0.56), 44, 0.40, 1.00, 0.58);
    blush(uz(0.93), pv(0.72), 26, 0.24, 0.98, 0.60);
    blush(uz(1.50), pv(0.34), 30, 0.18, 1.10, 0.42);
    blush(uz(0.62), pv(0.30), 34, 0.12, 1.10, 0.36);

    c.lineCap = 'round';
    for (i = 0; i < 26; i++) {
      var vx = uz(0.99) + (rnd() - 0.5) * 46;
      var vy = pv(0.58 + (rnd() - 0.5) * 0.28);
      c.beginPath();
      c.moveTo(vx, vy);
      c.bezierCurveTo(vx + (rnd() - 0.5) * 20, vy + (rnd() - 0.5) * 18,
                      vx + (rnd() - 0.5) * 28, vy + (rnd() - 0.5) * 24,
                      vx + (rnd() - 0.5) * 36, vy + (rnd() - 0.5) * 30);
      c.lineWidth = 0.5 + rnd() * 1.0;
      c.strokeStyle = mixA(0.90, 214, 76, 104, 0.55, 0.10 + rnd() * 0.14);
      c.stroke();
    }

    // 5. faint myomere chevrons down the tail
    for (i = 0; i < 18; i++) {
      var cxp = uz(-0.72 - 0.94 * (i / 17));
      c.beginPath();
      c.moveTo(cxp, pv(0.97));
      c.quadraticCurveTo(cxp - 9, pv(0.50), cxp, pv(0.03));
      c.lineWidth = 1.0 + rnd() * 1.3;
      c.strokeStyle = toneA(0.66, 0.05 + rnd() * 0.05);
      c.stroke();
    }

    // 6. speckles — dense on the head and dorsum, sparse on the belly
    for (i = 0; i < 1500; i++) {
      x = Math.pow(rnd(), 1.35) * TW;
      y = rnd() * TH;
      var sd = 1 - y / TH;
      if (rnd() > 0.14 + 0.86 * Math.pow(sd, 1.5)) { continue; }
      r = 0.40 + rnd() * 1.50;
      c.beginPath();
      c.ellipse(x, y, r, r * (0.65 + rnd() * 0.60), rnd() * 3.1, 0, Math.PI * 2);
      c.fillStyle = (rnd() > 0.60)
        ? mixA(1.70, 255, 255, 252, 0.55, 0.18 + rnd() * 0.28)
        : mixA(0.42, 96, 66, 82, 0.35, 0.12 + rnd() * 0.24);
      c.fill();
    }
    for (i = 0; i < 180; i++) {          // iridophore flecks on the crown
      x = rnd() * TW * 0.30;
      y = rnd() * TH * 0.22;
      r = 0.7 + rnd() * 1.4;
      c.beginPath();
      c.ellipse(x, y, r, r * 0.7, rnd() * 3.1, 0, Math.PI * 2);
      c.fillStyle = 'rgba(255,255,253,' + (0.10 + rnd() * 0.20) + ')';
      c.fill();
    }

    // 7. belly sheen, then a soft warm band along the lower flank — that band
    // is the baked stand-in for the showcase's additive fresnel shell, which
    // could not survive the pack's shared-material opacity toggling.
    g = c.createLinearGradient(0, pv(0.34), 0, TH);
    g.addColorStop(0.0, 'rgba(255,252,248,0.00)');
    g.addColorStop(0.55, 'rgba(255,252,248,0.30)');
    g.addColorStop(1.0, 'rgba(255,252,248,0.52)');
    c.fillStyle = g;
    c.fillRect(0, pv(0.34), TW, TH - pv(0.34));

    g = c.createLinearGradient(0, pv(0.42), 0, pv(0.24));
    g.addColorStop(0.0, mixA(1.45, 255, 226, 214, 0.35, 0.00));
    g.addColorStop(0.5, mixA(1.45, 255, 226, 214, 0.35, 0.16));
    g.addColorStop(1.0, mixA(1.45, 255, 226, 214, 0.35, 0.00));
    c.fillStyle = g;
    c.fillRect(0, pv(0.42), TW, pv(0.24) - pv(0.42));

    // 8. dorsal darkening + the thin mid-dorsal hairline on the spine seam
    g = c.createLinearGradient(0, 0, 0, 26);
    g.addColorStop(0.0, toneA(0.34, 0.46));
    g.addColorStop(1.0, toneA(0.40, 0.00));
    c.fillStyle = g;
    c.fillRect(0, 0, TW, 26);
    c.fillStyle = toneA(0.28, 0.30);
    c.fillRect(0, 0, TW, 3);

    var tex = new THREE.CanvasTexture(cv);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    makeAxolotlSkinTexture._cache[key] = tex;
    return tex;
  }

  function makeRealAxolotlBody(bodyHexString, gillHexString) {
    var F = makeRealAxolotlBody;
    var bodyHex = (typeof bodyHexString === 'string' && bodyHexString.length) ? bodyHexString : '#FB7EFD';
    var gillHex = (typeof gillHexString === 'string' && gillHexString.length) ? gillHexString : '#FF63B6';
    var V3 = THREE.Vector3;
    var TAU = Math.PI * 2;
    var Z_NOSE = 1.575, Z_TAIL = -1.730, Z_LEN = Z_NOSE - Z_TAIL;
    var i, m;

    // Station table — z, half width, back, belly, superellipse exponent.
    // n = 2 is a plain ellipse; > 2 flattens the head and squares the flanks.
    // The landmarks are unchanged: head centre (0, 0.08, 1.05) width 0.9,
    // torso width 0.9 with back +0.30 / belly -0.35, tail tip z -1.73.
    var ST = [
      [1.575, 0.000, 0.000, 0.000, 2.60],
      [1.545, 0.105, 0.055, -0.075, 2.70],
      [1.500, 0.175, 0.110, -0.135, 2.80],
      [1.440, 0.255, 0.180, -0.180, 2.95],
      [1.365, 0.335, 0.240, -0.205, 3.05],
      [1.285, 0.398, 0.290, -0.220, 3.10],
      [1.190, 0.436, 0.330, -0.222, 3.05],
      [1.050, 0.450, 0.358, -0.212, 2.95],
      [0.930, 0.440, 0.340, -0.230, 2.85],
      [0.820, 0.412, 0.312, -0.258, 2.72],
      [0.700, 0.392, 0.292, -0.288, 2.60],
      [0.560, 0.415, 0.293, -0.320, 2.50],
      [0.400, 0.438, 0.297, -0.342, 2.44],
      [0.260, 0.448, 0.300, -0.350, 2.40],
      [0.100, 0.450, 0.300, -0.352, 2.36],
      [-0.060, 0.446, 0.297, -0.346, 2.34],
      [-0.200, 0.432, 0.288, -0.332, 2.32],
      [-0.340, 0.400, 0.272, -0.310, 2.30],
      [-0.480, 0.350, 0.250, -0.282, 2.26],
      [-0.620, 0.288, 0.222, -0.250, 2.20],
      [-0.780, 0.212, 0.196, -0.212, 2.12],
      [-0.940, 0.155, 0.176, -0.185, 2.06],
      [-1.100, 0.118, 0.155, -0.160, 2.02],
      [-1.260, 0.090, 0.132, -0.136, 2.00],
      [-1.420, 0.065, 0.105, -0.110, 2.00],
      [-1.560, 0.043, 0.075, -0.080, 2.00],
      [-1.680, 0.022, 0.040, -0.044, 2.00],
      [-1.730, 0.000, 0.000, 0.000, 2.00]
    ];

    var gseed = 20260803;
    function grnd() { gseed = (gseed * 16807) % 2147483647; return gseed / 2147483647; }
    function clampV(x, a, b) { return x < a ? a : (x > b ? b : x); }

    // catmull-rom through one column of ST, u in [0,1] over the whole table
    function crCol(col, u) {
      var n = ST.length, x = clampV(u, 0, 1) * (n - 1), q = Math.floor(x);
      if (q > n - 2) { q = n - 2; }
      if (q < 0) { q = 0; }
      var f = x - q;
      var p0 = ST[q > 0 ? q - 1 : 0][col], p1 = ST[q][col];
      var p2 = ST[q + 1][col], p3 = ST[q + 2 < n ? q + 2 : n - 1][col];
      return 0.5 * ((2 * p1) + (-p0 + p2) * f +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f +
        (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
    }
    var _st = { z: 0, hw: 0, top: 0, bot: 0, n: 2 };
    function stationAt(u) {
      _st.z = crCol(0, u);
      _st.hw = Math.max(0, crCol(1, u));
      var tp = crCol(2, u), bt = crCol(3, u), md;
      if (tp - bt < 0.0012) { md = (tp + bt) * 0.5; tp = md + 0.0006; bt = md - 0.0006; }
      _st.top = tp;
      _st.bot = bt;
      _st.n = clampV(crCol(4, u), 1.8, 3.4);
      return _st;
    }
    // the loft is not linear in z, so features are placed by bisection
    function uAtZ(z) {
      var lo = 0, hi = 1, md, k;
      for (k = 0; k < 20; k++) {
        md = (lo + hi) * 0.5;
        if (stationAt(md).z > z) { lo = md; } else { hi = md; }
      }
      return (lo + hi) * 0.5;
    }
    function ringPoint(hw, top, bot, n, ang, out) {
      var s = Math.sin(ang), cs = Math.cos(ang), e = 2 / n;
      var yc = (top + bot) * 0.5, ht = top - yc, hb = yc - bot;
      out[0] = hw * (s >= 0 ? 1 : -1) * Math.pow(Math.abs(s), e);
      out[1] = (cs >= 0) ? (yc + ht * Math.pow(cs, e)) : (yc - hb * Math.pow(-cs, e));
      return out;
    }
    // asymmetric skin relief; every angular term is an integer harmonic so the
    // u seam stays watertight, and none of them alias at 22 radial samples.
    function surfNoise(ang, z) {
      var d = 0;
      d += 0.0070 * Math.sin(3 * ang + 2.7 * z + 1.3) * Math.sin(1.9 * z + 0.7);
      d += 0.0046 * Math.sin(5 * ang - 1.9 * z + 2.1);
      d += 0.0028 * Math.sin(8 * ang + 4.1 * z + 0.4) * Math.cos(1.1 * z);
      return d;
    }
    var _ra = [0, 0], _rb = [0, 0], _rc = [0, 0];
    // hull point + outward cross-section normal, used to seat eyes / nostrils
    // / gill arches / the mouth crease exactly on the lofted skin
    function surfSeat(z, ang, out) {
      var st = stationAt(uAtZ(z));
      var hw = st.hw, tp = st.top, bt = st.bot, ex = st.n;
      ringPoint(hw, tp, bt, ex, ang, _ra);
      ringPoint(hw, tp, bt, ex, ang - 0.02, _rb);
      ringPoint(hw, tp, bt, ex, ang + 0.02, _rc);
      var tx = _rc[0] - _rb[0], ty = _rc[1] - _rb[1];
      var L = Math.sqrt(tx * tx + ty * ty);
      if (L < 0.00001) { L = 1; }
      out.p.set(_ra[0], _ra[1], z);
      out.n.set(-ty / L, tx / L, 0);
      return out;
    }
    function tableLerp(tab, z) {
      var n = tab.length, q, f;
      if (z >= tab[0][0]) { return tab[0][1]; }
      if (z <= tab[n - 1][0]) { return tab[n - 1][1]; }
      for (q = 0; q < n - 1; q++) {
        if (z <= tab[q][0] && z >= tab[q + 1][0]) {
          f = (tab[q][0] - z) / ((tab[q][0] - tab[q + 1][0]) || 1);
          f = f * f * (3 - 2 * f);
          return tab[q][1] + (tab[q + 1][1] - tab[q][1]) * f;
        }
      }
      return 0;
    }

    // ---- scratch buffers -------------------------------------------------
    function Buf() { this.P = []; this.N = []; this.UV = []; this.C = []; this.I = []; }
    function bufGeo(b) {
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.P, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.UV, 2));
      if (b.C.length === b.P.length) {
        g.setAttribute('color', new THREE.Float32BufferAttribute(b.C, 3));
      }
      g.setIndex(b.I);
      if (b.N.length === b.P.length) {
        g.setAttribute('normal', new THREE.Float32BufferAttribute(b.N, 3));
      } else {
        g.computeVertexNormals();
      }
      return g;
    }
    // parallel-transport frames: no Frenet flips on the gill arcs
    function bufFrames(pts) {
      var n = pts.length, q, T = [], NN = [], BB = [], tv, up, nv;
      for (q = 0; q < n; q++) {
        tv = new V3();
        if (q === 0) { tv.subVectors(pts[1], pts[0]); }
        else if (q === n - 1) { tv.subVectors(pts[n - 1], pts[n - 2]); }
        else { tv.subVectors(pts[q + 1], pts[q - 1]); }
        if (tv.lengthSq() < 1e-14) { tv.set(0, 0, 1); }
        T.push(tv.normalize());
      }
      up = new V3(0, 1, 0);
      if (Math.abs(T[0].dot(up)) > 0.92) { up.set(1, 0, 0); }
      nv = new V3().crossVectors(T[0], up).normalize();
      for (q = 0; q < n; q++) {
        if (q > 0) {
          nv = nv.clone().addScaledVector(T[q], -nv.dot(T[q]));
          if (nv.lengthSq() < 1e-12) { nv.set(0, 1, 0).addScaledVector(T[q], -T[q].y); }
          if (nv.lengthSq() < 1e-12) { nv.set(1, 0, 0); }
          nv.normalize();
        }
        NN.push(nv.clone());
        BB.push(new V3().crossVectors(T[q], nv).normalize());
      }
      return { T: T, N: NN, B: BB };
    }
    function pushTube(b, pts, rFn, radial, uvRect, cFn, fr) {
      var n = pts.length, q, k, base = b.P.length / 3;
      fr = fr || bufFrames(pts);
      for (q = 0; q < n; q++) {
        var t = (n > 1) ? q / (n - 1) : 0;
        var rr = (typeof rFn === 'function') ? rFn(t) : rFn;
        var col = cFn ? cFn(t) : null;
        var Nv = fr.N[q], Bv = fr.B[q], p = pts[q];
        for (k = 0; k <= radial; k++) {
          var ang = (k / radial) * TAU, cs = Math.cos(ang), sn = Math.sin(ang);
          var nx = cs * Nv.x + sn * Bv.x;
          var ny = cs * Nv.y + sn * Bv.y;
          var nz = cs * Nv.z + sn * Bv.z;
          b.P.push(p.x + nx * rr, p.y + ny * rr, p.z + nz * rr);
          b.N.push(nx, ny, nz);
          b.UV.push(uvRect[0] + (uvRect[1] - uvRect[0]) * t,
                    uvRect[2] + (uvRect[3] - uvRect[2]) * (k / radial));
          if (col) { b.C.push(col[0], col[1], col[2]); }
        }
      }
      for (q = 0; q < n - 1; q++) {
        for (k = 0; k < radial; k++) {
          var i0 = base + q * (radial + 1) + k, i2 = i0 + radial + 1;
          b.I.push(i0, i0 + 1, i2, i0 + 1, i2 + 1, i2);
        }
      }
      return fr;
    }
    function pushEllipsoid(b, cx, cy, cz, rx, ry, rz, seg, rings, uvRect, col) {
      var base = b.P.length / 3, r, s;
      for (r = 0; r <= rings; r++) {
        var phi = (r / rings) * Math.PI, sp = Math.sin(phi), cp = Math.cos(phi);
        for (s = 0; s <= seg; s++) {
          var th = (s / seg) * TAU;
          var nx = sp * Math.cos(th), ny = cp, nz = sp * Math.sin(th);
          b.P.push(cx + rx * nx, cy + ry * ny, cz + rz * nz);
          var mx = nx / rx, my = ny / ry, mz = nz / rz;
          var ln = Math.sqrt(mx * mx + my * my + mz * mz);
          if (ln < 0.00001) { ln = 1; }
          b.N.push(mx / ln, my / ln, mz / ln);
          b.UV.push(uvRect[0] + (uvRect[1] - uvRect[0]) * (s / seg),
                    uvRect[2] + (uvRect[3] - uvRect[2]) * (1 - r / rings));
          if (col) { b.C.push(col[0], col[1], col[2]); }
        }
      }
      for (r = 0; r < rings; r++) {
        for (s = 0; s < seg; s++) {
          var i0 = base + r * (seg + 1) + s, i2 = i0 + seg + 1;
          b.I.push(i0, i0 + 1, i2, i0 + 1, i2 + 1, i2);
        }
      }
    }
    // double-wound so the toe webbing reads from above and below
    function pushTri(b, p0, p1, p2, uvRect, col) {
      var base = b.P.length / 3, q;
      var e1 = new V3().subVectors(p1, p0), e2 = new V3().subVectors(p2, p0);
      var nn = new V3().crossVectors(e1, e2);
      if (nn.lengthSq() < 1e-14) { nn.set(0, 1, 0); } else { nn.normalize(); }
      var ps = [p0, p1, p2];
      var uvs = [uvRect[0], uvRect[2], uvRect[1], uvRect[2], uvRect[1], uvRect[3]];
      for (q = 0; q < 3; q++) {
        b.P.push(ps[q].x, ps[q].y, ps[q].z);
        b.N.push(nn.x, nn.y, nn.z);
        b.UV.push(uvs[q * 2], uvs[q * 2 + 1]);
        if (col) { b.C.push(col[0], col[1], col[2]); }
      }
      b.I.push(base, base + 1, base + 2, base, base + 2, base + 1);
    }

    // one fern filament leaving the ramus at ~47 deg toward its tip, drooping
    function sprout(b, pts, fr, nseg, t, rowSign, len, r0, phase, S, cFn) {
      var idx = Math.round(t * nseg);
      if (idx < 0) { idx = 0; }
      if (idx > nseg) { idx = nseg; }
      var T = fr.T[idx], p0 = pts[idx];
      var row = new V3().crossVectors(T, S);
      if (row.lengthSq() < 1e-8) { row.copy(fr.N[idx]); }
      row.normalize().multiplyScalar(rowSign);
      var dir = new V3().addScaledVector(row, 0.735).addScaledVector(T, 0.678)
                        .addScaledVector(S, 0.17).normalize();
      var bend = new V3().addScaledVector(T, 0.50).addScaledVector(new V3(0, -1, 0), 0.46)
                         .addScaledVector(row, -0.18).normalize();
      var start = p0.clone().addScaledVector(dir, r0 * 0.60);
      var FSEG = 2, fp = [], q, s;
      for (q = 0; q <= FSEG; q++) {
        s = q / FSEG;
        fp.push(new V3(
          start.x + dir.x * len * s + bend.x * len * s * s * 0.52 + Math.sin(s * 3.4 + phase) * len * 0.05 * s,
          start.y + dir.y * len * s + bend.y * len * s * s * 0.52,
          start.z + dir.z * len * s + bend.z * len * s * s * 0.52 + Math.cos(s * 3.1 + phase) * len * 0.045 * s
        ));
      }
      pushTube(b, fp, function (ss) {
        return (ss > 0.94) ? r0 * 0.16 : r0 * (1 - 0.82 * Math.pow(ss, 1.3));
      }, 3, [0, 1, 0, 1], cFn);
    }

    if (!F._geo) {
      var G = {};
      var j, k, q, t, u, z, ang, s, h, v;

      // ---- BODY: one continuous superellipse loft ------------------------
      var NS = 48, NR = 22;
      var BP = [], BUV = [], BI = [];
      for (j = 0; j <= NS; j++) {
        var stt = stationAt(j / NS);
        var bz = stt.z, bhw = stt.hw, btop = stt.top, bbot = stt.bot, bex = stt.n;
        u = (Z_NOSE - bz) / Z_LEN;
        for (k = 0; k <= NR; k++) {
          ang = (k / NR) * TAU;
          ringPoint(bhw, btop, bbot, bex, ang, _ra);
          var px = _ra[0], pyv = _ra[1];
          if (bhw > 0.025) {
            ringPoint(bhw, btop, bbot, bex, ang - 0.02, _rb);
            ringPoint(bhw, btop, bbot, bex, ang + 0.02, _rc);
            var tx = _rc[0] - _rb[0], ty = _rc[1] - _rb[1];
            var L = Math.sqrt(tx * tx + ty * ty);
            if (L < 0.00001) { L = 1; }
            var dd = surfNoise(ang, bz);
            px += (-ty / L) * dd;
            pyv += (tx / L) * dd;
          }
          BP.push(px, pyv, bz);
          BUV.push(u, 0.5 * (1 + Math.cos(ang)));
        }
      }
      for (j = 0; j < NS; j++) {
        for (k = 0; k < NR; k++) {
          var b0 = j * (NR + 1) + k, b2 = b0 + NR + 1;
          BI.push(b0, b0 + 1, b2, b0 + 1, b2 + 1, b2);
        }
      }
      var bodyGeo = new THREE.BufferGeometry();
      bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(BP, 3));
      bodyGeo.setAttribute('uv', new THREE.Float32BufferAttribute(BUV, 2));
      bodyGeo.setIndex(BI);
      bodyGeo.computeVertexNormals();
      var nrm = bodyGeo.attributes.normal;
      for (j = 0; j <= NS; j++) {           // weld the spine seam normals
        var iA = j * (NR + 1), iB = iA + NR;
        var sx = (nrm.getX(iA) + nrm.getX(iB)) * 0.5;
        var sy = (nrm.getY(iA) + nrm.getY(iB)) * 0.5;
        var sz = (nrm.getZ(iA) + nrm.getZ(iB)) * 0.5;
        var sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
        if (sl < 0.00001) { sl = 1; }
        nrm.setXYZ(iA, sx / sl, sy / sl, sz / sl);
        nrm.setXYZ(iB, sx / sl, sy / sl, sz / sl);
      }
      for (k = 0; k <= NR; k++) {           // degenerate nose / tail poles
        nrm.setXYZ(k, 0, 0, 1);
        nrm.setXYZ(NS * (NR + 1) + k, 0, 0, -1);
      }
      nrm.needsUpdate = true;
      G.body = bodyGeo;

      // ---- FIN: one ragged striated membrane, dorsal crest -> around the
      // tail tip -> ventral.  Heights are above the back / below the belly
      // line, so the crest stays under the chest bands at z 0.28 / -0.12.
      var DH = [
        [0.62, 0.000], [0.50, 0.014], [0.34, 0.026], [0.10, 0.034], [-0.14, 0.040],
        [-0.34, 0.056], [-0.52, 0.090], [-0.70, 0.140], [-0.88, 0.200], [-1.06, 0.248],
        [-1.24, 0.270], [-1.40, 0.262], [-1.54, 0.228], [-1.64, 0.160], [-1.70, 0.075]
      ];
      var VH = [
        [-0.50, 0.000], [-0.56, 0.070], [-0.68, 0.140], [-0.82, 0.196], [-0.98, 0.232],
        [-1.16, 0.250], [-1.34, 0.245], [-1.50, 0.205], [-1.62, 0.150], [-1.70, 0.075]
      ];
      var Z_END = -1.700;
      var ribs = [], sd2;
      var DN = 34, VN = 22;
      for (i = 0; i < DN; i++) {
        z = 0.62 + (Z_END - 0.62) * Math.pow(i / (DN - 1), 1.10);
        sd2 = stationAt(uAtZ(z));
        ribs.push({ y: sd2.top - 0.008, z: z, h: tableLerp(DH, z) });
      }
      sd2 = stationAt(uAtZ(Z_END));
      var yT = sd2.top - 0.008, yB = sd2.bot + 0.008;
      var ycA = (yT + yB) * 0.5, ryA = (yT - yB) * 0.5;
      for (i = 1; i < 5; i++) {
        var th2 = (i / 5) * Math.PI;
        ribs.push({
          y: ycA + Math.cos(th2) * ryA,
          z: Z_END - Math.sin(th2) * 0.042,
          h: 0.075 + 0.014 * Math.sin(th2)
        });
      }
      for (i = 0; i < VN; i++) {
        z = Z_END + (-0.50 - Z_END) * Math.pow(i / (VN - 1), 0.92);
        sd2 = stationAt(uAtZ(z));
        ribs.push({ y: sd2.bot + 0.008, z: z, h: tableLerp(VH, z) });
      }
      var NRIB = ribs.length, jag = [], notch = [], sm;
      for (i = 0; i < NRIB; i++) { jag.push((grnd() - 0.5) * 2); notch.push(0); }
      for (k = 0; k < 2; k++) {
        sm = [];
        for (i = 0; i < NRIB; i++) {
          sm.push((jag[Math.max(0, i - 1)] + jag[i] * 2 + jag[Math.min(NRIB - 1, i + 1)]) * 0.25);
        }
        jag = sm;
      }
      for (i = 0; i < 7; i++) {              // a few soft bite-notches
        var ci = 4 + Math.floor(grnd() * (NRIB - 8));
        var dep = 0.05 + grnd() * 0.09, wdt = 1 + Math.floor(grnd() * 2);
        for (k = -wdt; k <= wdt; k++) {
          var ni = ci + k;
          if (ni < 1 || ni >= NRIB - 1) { continue; }
          notch[ni] = Math.max(notch[ni], dep * (1 - Math.abs(k) / (wdt + 1)));
        }
      }
      var fb = new Buf(), CROSS = 3;
      for (i = 0; i < NRIB; i++) {
        s = i / (NRIB - 1);
        var rPrev = ribs[Math.max(0, i - 1)], rNext = ribs[Math.min(NRIB - 1, i + 1)];
        var dy = rNext.y - rPrev.y, dz2 = rNext.z - rPrev.z;
        var L2 = Math.sqrt(dy * dy + dz2 * dz2);
        if (L2 < 0.00001) { L2 = 1; }
        var oy = -dz2 / L2, oz = dy / L2;
        h = ribs[i].h * (1 + 0.06 * jag[i] + 0.03 * Math.sin(s * 61.0) + 0.02 * Math.sin(s * 137.0 + 2.0));
        h *= (1 - notch[i]);
        if (h < 0) { h = 0; }
        for (k = 0; k <= CROSS; k++) {
          v = k / CROSS;
          var wob = (0.016 * Math.sin(s * 17.0 + 1.2) + 0.010 * Math.sin(s * 39.0)) * v * v;
          fb.P.push(wob, ribs[i].y + oy * h * v, ribs[i].z + oz * h * v);
          fb.UV.push(s, v);
        }
      }
      for (i = 0; i < NRIB - 1; i++) {
        for (k = 0; k < CROSS; k++) {
          var f0 = i * (CROSS + 1) + k, f2 = f0 + CROSS + 1;
          fb.I.push(f0, f0 + 1, f2, f0 + 1, f2 + 1, f2);
        }
      }
      G.fin = bufGeo(fb);

      // ---- GILLS: 3 rami a side, fleshy stalk + two opposing fern rows ----
      // Vertex colours ride from white at the arch to deep rose at the tips,
      // so one shared gradient tints correctly for any gill colour.
      function stalkCol(t) {
        var f = t < 1 ? t : 1;
        return [1 - 0.22 * f, 1 - 0.48 * f, 1 - 0.40 * f];
      }
      function filCol(t) {
        var f = t < 1 ? t : 1;
        return [0.95 - 0.40 * f, 0.86 - 0.58 * f, 0.88 - 0.52 * f];
      }
      var GSPEC = [
        { ang: 1.05, z: 1.020, up: 0.150, back: 0.340, out: 0.150, len: 1.00 },
        { ang: 1.36, z: 0.985, up: 0.050, back: 0.395, out: 0.185, len: 1.08 },
        { ang: 1.66, z: 0.930, up: -0.045, back: 0.360, out: 0.150, len: 0.96 }
      ];
      var NFIL = 15, GSEG = 10;
      var seat = { p: new V3(), n: new V3() };
      G.gill = [];
      for (m = 0; m < 2; m++) {
        var sg = (m === 0) ? 1 : -1;
        for (q = 0; q < 3; q++) {
          var sp = GSPEC[q];
          surfSeat(sp.z, sg > 0 ? sp.ang : (TAU - sp.ang), seat);
          var gbase = seat.p.clone().addScaledVector(seat.n, -0.030);
          var gn = seat.n.clone();
          var jit = 1 + (m === 0 ? 0.03 : -0.035) + (q - 1) * 0.02;
          var UP = new V3(0, 1, 0), BACK = new V3(0, 0, -1), OUT = new V3(sg, 0, 0);
          var nA = 0.16 * sp.len * jit, oA = sp.out * jit;
          var uA = sp.up * sp.len, bA = sp.back * sp.len * jit;
          var c0 = gbase.clone();
          var c1 = gbase.clone().addScaledVector(gn, nA * 0.55).addScaledVector(OUT, oA * 0.20)
                    .addScaledVector(UP, uA * 0.28).addScaledVector(BACK, bA * 0.12);
          var c2 = gbase.clone().addScaledVector(gn, nA * 0.85).addScaledVector(OUT, oA * 0.60)
                    .addScaledVector(UP, uA * 0.74).addScaledVector(BACK, bA * 0.48);
          var c3 = gbase.clone().addScaledVector(gn, nA).addScaledVector(OUT, oA)
                    .addScaledVector(UP, uA).addScaledVector(BACK, bA);
          var gcurve = new THREE.CatmullRomCurve3([c0, c1, c2, c3]);
          var gpts = [];
          for (i = 0; i <= GSEG; i++) { gpts.push(gcurve.getPoint(i / GSEG)); }
          var gb = new Buf();
          var gfr = pushTube(gb, gpts, function (tt) {
            return 0.060 - 0.042 * Math.pow(tt, 0.85);
          }, 5, [0, 1, 0, 1], stalkCol);
          var S = new V3(sg * 0.94, 0.20, 0.26).normalize();
          for (i = 0; i < NFIL; i++) {
            t = 0.10 + 0.86 * Math.pow(i / (NFIL - 1), 1.25);
            var flen = (0.150 - 0.072 * t) * sp.len;
            var fr0 = 0.0145 - 0.0060 * t;
            var ph = grnd() * TAU;
            sprout(gb, gpts, gfr, GSEG, t, 1, flen * (0.86 + grnd() * 0.30), fr0, ph, S, filCol);
            sprout(gb, gpts, gfr, GSEG, t, -1, flen * (0.84 + grnd() * 0.30), fr0 * 0.96, ph + 1.9, S, filCol);
          }
          // Hard guard: nothing in the crown zone (z 0.9..1.2) may climb into
          // the helmet band at y 0.46.  Squashed smoothly, and faded in over
          // z 0.80..0.90, so the fronds bend down instead of shearing flat.
          for (i = 0; i < gb.P.length; i += 3) {
            var wz = clampV((gb.P[i + 2] - 0.80) / 0.10, 0, 1);
            if (wz <= 0 || gb.P[i + 1] <= 0.34) { continue; }
            wz = wz * wz * (3 - 2 * wz);
            var ysq = 0.34 + (gb.P[i + 1] - 0.34) * 0.45;
            if (ysq > 0.42) { ysq = 0.42; }
            gb.P[i + 1] += (ysq - gb.P[i + 1]) * wz;
          }
          G.gill.push(bufGeo(gb));
        }
      }

      // ---- LEGS: 4 front toes, 5 hind, light webbing at the toe bases ----
      var LSPEC = [
        { s: 1, dz: 1, toes: 4, spread: 0.46, tl: 0.155, uz: 0.500 },
        { s: -1, dz: 1, toes: 4, spread: 0.44, tl: 0.150, uz: 0.500 },
        { s: 1, dz: -1, toes: 5, spread: 0.60, tl: 0.145, uz: -0.450 },
        { s: -1, dz: -1, toes: 5, spread: 0.58, tl: 0.150, uz: -0.450 }
      ];
      G.leg = [];
      for (i = 0; i < 4; i++) {
        var ls = LSPEC[i], sgl = ls.s, dzl = ls.dz;
        var uf = (Z_NOSE - ls.uz) / Z_LEN;
        var LEG_UV = [uf - 0.02, uf + 0.02, 0.10, 0.22];
        var WEB_UV = [uf, uf + 0.02, 0.14, 0.20];
        var lb = new Buf(), lpts = [];
        var lcurve = new THREE.CatmullRomCurve3([
          new V3(0, 0.030, 0),
          new V3(sgl * 0.055, -0.070, dzl * 0.012),
          new V3(sgl * 0.105, -0.170, dzl * 0.035),
          new V3(sgl * 0.138, -0.262, dzl * 0.062),
          new V3(sgl * 0.145, -0.312, dzl * 0.078)
        ]);
        for (k = 0; k <= 6; k++) { lpts.push(lcurve.getPoint(k / 6)); }
        pushTube(lb, lpts, function (tt) {
          return 0.105 - 0.055 * Math.pow(tt, 0.80);
        }, 6, LEG_UV);
        var palm = new V3(sgl * 0.150, -0.334, dzl * 0.092);
        pushEllipsoid(lb, palm.x, palm.y, palm.z, 0.078, 0.030, 0.084, 9, 5, LEG_UV);
        var bdir = new V3(sgl * 0.24, 0, dzl).normalize();
        var mids = [], bases = [];
        for (k = 0; k < ls.toes; k++) {
          var ff = (k - (ls.toes - 1) / 2) / ((ls.toes - 1) / 2);
          var d = bdir.clone().applyAxisAngle(new V3(0, 1, 0), sgl * ff * ls.spread);
          var lf = 0.76 + 0.40 * Math.sin(Math.PI * (k + 0.5) / ls.toes);
          var tlen = ls.tl * lf, droop = 0.026 * (0.6 + 0.5 * lf);
          var t0 = palm.clone().addScaledVector(d, 0.050);
          var t1 = palm.clone().addScaledVector(d, 0.050 + tlen * 0.50).add(new V3(0, -droop * 0.5, 0));
          var t2 = palm.clone().addScaledVector(d, 0.050 + tlen).add(new V3(0, -droop * 1.2, 0));
          var tc = new THREE.CatmullRomCurve3([t0, t1, t2]);
          var tpts = [];
          for (j = 0; j <= 3; j++) { tpts.push(tc.getPoint(j / 3)); }
          pushTube(lb, tpts, function (tt) {
            return (tt > 0.90) ? 0.008 : 0.028 * (1 - 0.60 * tt);
          }, 4, LEG_UV);
          mids.push(tc.getPoint(0.38));
          bases.push(t0);
        }
        for (k = 0; k < mids.length - 1; k++) {
          pushTri(lb, palm.clone().addScaledVector(bdir, 0.012), mids[k], mids[k + 1], WEB_UV);
          pushTri(lb, palm.clone().addScaledVector(bdir, 0.012), mids[k + 1], bases[k + 1], WEB_UV);
        }
        G.leg.push(bufGeo(lb));
      }

      // ---- MOUTH: a wide gentle smile creased into the snout -------------
      var mb = new Buf(), mpts = [], mseat = { p: new V3(), n: new V3() };
      for (k = 0; k <= 12; k++) {
        var w = -1 + 2 * k / 12, aw = Math.abs(w);
        var mz = 1.495 - 0.150 * Math.pow(aw, 1.25);
        var mang = Math.PI - (w >= 0 ? 1 : -1) * (1.40 * Math.pow(aw, 0.55));
        surfSeat(mz, mang, mseat);
        mpts.push(mseat.p.clone().addScaledVector(mseat.n, -0.012));
      }
      pushTube(mb, mpts, function (tt) {
        var e = Math.abs(tt - 0.5) * 2;
        return 0.019 * (1 - 0.30 * e * e * e);
      }, 5, [0, 1, 0, 1]);
      G.mouth = bufGeo(mb);

      // ---- FACE: eyes seated on the loft, gold iris rings, nostrils ------
      G.eye = new THREE.SphereGeometry(0.070, 10, 8);
      G.iris = new THREE.TorusGeometry(0.056, 0.0075, 5, 14);
      G.glint = new THREE.SphereGeometry(0.020, 6, 5);
      G.nose = new THREE.SphereGeometry(0.016, 6, 5);
      G.face = [];
      for (m = 0; m < 2; m++) {
        var fsg = (m === 0) ? 1 : -1;
        surfSeat(1.300, fsg > 0 ? 0.95 : (TAU - 0.95), seat);
        var nf = seat.n.clone();
        nf.z += 0.34;
        nf.normalize();
        var ec = seat.p.clone().addScaledVector(seat.n, -0.050);
        var gdir = nf.clone().addScaledVector(new V3(0, 1, 0), 0.55).normalize();
        var eface = {
          eye: ec,
          iris: ec.clone().addScaledVector(nf, 0.045),
          irisRY: Math.atan2(nf.x, nf.z),
          irisRX: -Math.asin(nf.y),
          glint: ec.clone().addScaledVector(gdir, 0.069),
          nose: null
        };
        surfSeat(1.505, fsg > 0 ? 0.62 : (TAU - 0.62), seat);
        eface.nose = seat.p.clone().addScaledVector(seat.n, -0.004);
        G.face.push(eface);
      }

      F._geo = G;
    }
    var G2 = F._geo;

    // Fin membrane striations — one shared sheet, colour independent.
    if (!F._finTex) {
      var FW = 128, FH = 64, fq;
      var fcv = document.createElement('canvas');
      fcv.width = FW;
      fcv.height = FH;
      var fc = fcv.getContext('2d');
      fc.fillStyle = '#ffffff';
      fc.fillRect(0, 0, FW, FH);
      fc.lineCap = 'butt';
      for (fq = 0; fq < 40; fq++) {              // fin rays (v runs outward)
        var fx = (fq + 0.5) / 40 * FW;
        fc.beginPath();
        fc.moveTo(fx, FH);
        fc.quadraticCurveTo(fx + ((fq % 3) - 1) * 1.6, FH * 0.5, fx + ((fq % 3) - 1) * 3.2, 0);
        fc.lineWidth = (fq % 4 === 0) ? 1.7 : 0.8;
        fc.strokeStyle = (fq % 2 === 0) ? 'rgba(150,116,136,0.32)' : 'rgba(186,158,176,0.17)';
        fc.stroke();
      }
      var frg = fc.createLinearGradient(0, 0, 0, 15);
      frg.addColorStop(0.0, 'rgba(124,92,112,0.50)');
      frg.addColorStop(1.0, 'rgba(124,92,112,0.0)');
      fc.fillStyle = frg;
      fc.fillRect(0, 0, FW, 15);
      var ftex = new THREE.CanvasTexture(fcv);
      ftex.wrapS = THREE.RepeatWrapping;
      ftex.wrapT = THREE.ClampToEdgeWrapping;
      ftex.repeat.set(4, 1);
      ftex.needsUpdate = true;
      F._finTex = ftex;
    }

    if (!F._mats) { F._mats = {}; }
    var mkey = bodyHex + '|' + gillHex;
    var M = F._mats[mkey];
    if (!M) {
      var gcol = new THREE.Color(gillHex);
      var gbright = new THREE.Color(gillHex).lerp(new THREE.Color(0xffffff), 0.30);
      var fcol = new THREE.Color(gillHex).lerp(new THREE.Color(0xffffff), 0.44);
      M = F._mats[mkey] = {
        skin: new THREE.MeshPhongMaterial({
          map: makeAxolotlSkinTexture(bodyHex), shininess: 16, specular: 0x4d4744
        }),
        gill: new THREE.MeshLambertMaterial({
          color: gbright, vertexColors: true, emissive: gcol, emissiveIntensity: 0.30,
          side: THREE.DoubleSide
        }),
        fin: new THREE.MeshLambertMaterial({
          color: fcol, emissive: gcol, emissiveIntensity: 0.16, map: F._finTex,
          transparent: true, opacity: 0.82, side: THREE.DoubleSide
        }),
        dark: new THREE.MeshPhongMaterial({ color: 0x121620, shininess: 95, specular: 0x7183a0 }),
        iris: new THREE.MeshLambertMaterial({ color: 0xC9A96A, emissive: 0x2a1e08, emissiveIntensity: 0.5 }),
        glint: new THREE.MeshBasicMaterial({ color: 0xffffff })
      };
    }

    // ---- perf: the 21 parts merge into 6 role meshes. The merged geometry
    // is IDENTICAL for every axolotl (only materials vary per color pair),
    // so it's built once and cached — a 30-strong pack drops ~450 draw calls.
    if (!F._mergedGeo) {
      // preserves existing vertex-color attributes (gill tip gradients!)
      var mergeKeepColors = function (parts) {
        var pos = [], nor = [], uvs = [], col = [], hasColor = false;
        var p2, g2b, k2;
        for (p2 = 0; p2 < parts.length; p2++) {
          if (parts[p2].geo.attributes.color) hasColor = true;
        }
        for (p2 = 0; p2 < parts.length; p2++) {
          g2b = parts[p2].geo.clone();
          if (g2b.index) g2b = g2b.toNonIndexed();
          g2b.applyMatrix4(parts[p2].matrix);
          var pa = g2b.attributes.position, na = g2b.attributes.normal,
              ua = g2b.attributes.uv, ca = g2b.attributes.color;
          for (k2 = 0; k2 < pa.count; k2++) {
            pos.push(pa.getX(k2), pa.getY(k2), pa.getZ(k2));
            if (na) nor.push(na.getX(k2), na.getY(k2), na.getZ(k2)); else nor.push(0, 1, 0);
            if (ua) uvs.push(ua.getX(k2), ua.getY(k2)); else uvs.push(0, 0);
            if (hasColor) {
              if (ca) col.push(ca.getX(k2), ca.getY(k2), ca.getZ(k2));
              else col.push(1, 1, 1);
            }
          }
        }
        var out = new THREE.BufferGeometry();
        out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        if (hasColor) out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        return out;
      };
      var bk = { skin: [], gill: [], fin: [], dark: [], iris: [], glint: [] };
      var tm = new THREE.Matrix4(), te = new THREE.Euler(), tq = new THREE.Quaternion(),
          tv = new THREE.Vector3(), ts = new THREE.Vector3(1, 1, 1);
      var put = function (role, geo, px, py, pz, rx, ry, rz, sx, sy, sz, ord) {
        te.set(rx || 0, ry || 0, rz || 0, ord || 'XYZ');
        tq.setFromEuler(te);
        tv.set(px || 0, py || 0, pz || 0);
        ts.set(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz);
        tm.compose(tv, tq, ts);
        bk[role].push({ geo: geo, matrix: tm.clone() });
      };
      put('skin', G2.body);
      put('fin', G2.fin);
      for (i = 0; i < 6; i++) put('gill', G2.gill[i]);
      var legPos = [[0.255, -0.150, 0.500], [-0.255, -0.150, 0.500],
                    [0.255, -0.145, -0.450], [-0.255, -0.145, -0.450]];
      for (i = 0; i < 4; i++) put('skin', G2.leg[i], legPos[i][0], legPos[i][1], legPos[i][2]);
      put('dark', G2.mouth);
      for (i = 0; i < 2; i++) {
        var fcd = G2.face[i];
        put('dark', G2.eye, fcd.eye.x, fcd.eye.y, fcd.eye.z, 0, 0, 0, 1.0, 0.96, 1.02);
        put('iris', G2.iris, fcd.iris.x, fcd.iris.y, fcd.iris.z, fcd.irisRX, fcd.irisRY, 0, 1, 1, 1, 'YXZ');
        put('glint', G2.glint, fcd.glint.x, fcd.glint.y, fcd.glint.z);
        put('dark', G2.nose, fcd.nose.x, fcd.nose.y, fcd.nose.z, 0, 0, 0, 1.0, 0.62, 0.86);
      }
      F._mergedGeo = {};
      for (var role in bk) F._mergedGeo[role] = mergeKeepColors(bk[role]);
    }

    var group = new THREE.Group();
    group.add(new THREE.Mesh(F._mergedGeo.skin, M.skin));
    var finMesh = new THREE.Mesh(F._mergedGeo.fin, M.fin);
    finMesh.userData.isFin = true;
    finMesh.renderOrder = 1;
    group.add(finMesh);
    var gillMesh = new THREE.Mesh(F._mergedGeo.gill, M.gill);
    gillMesh.userData.isGill = true;
    group.add(gillMesh);
    group.add(new THREE.Mesh(F._mergedGeo.dark, M.dark));
    group.add(new THREE.Mesh(F._mergedGeo.iris, M.iris));
    group.add(new THREE.Mesh(F._mergedGeo.glint, M.glint));
    return group;
  }

  function buildAxolotlModel(colors, equipment) {
    equipment = equipment || {};
    // The bare axolotl body is authored by an Opus 5 agent (lofted one-piece
    // hull, painted skin, feathery gill rami) — armor overlays attach below.
    var g = makeRealAxolotlBody(colors.body, colors.gills);

    // ---- Armor overlays (gill cutouts: nothing occupies gill zone) -------
    function itemColor(id) { return new THREE.Color(GameData.ITEMS[id].color); }
    if (equipment.helmet === 'abyssal_helmet') {
      // A REAL crown: gold band + points + jewels, perched on the head
      var goldMat = new THREE.MeshLambertMaterial({ color: 0xffd24a, emissive: 0x664400, emissiveIntensity: 0.35 });
      var jewelMat = new THREE.MeshLambertMaterial({ color: itemColor(equipment.helmet), emissive: itemColor(equipment.helmet), emissiveIntensity: 0.5 });
      var band = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.16, 8, 1, true), goldMat);
      band.material.side = THREE.DoubleSide;
      band.position.set(0, 0.46, 1.05);
      g.add(band);
      for (var ci = 0; ci < 5; ci++) {
        var ca = (ci / 5) * Math.PI * 2;
        var spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.24, 4), goldMat);
        spike.position.set(Math.cos(ca) * 0.32, 0.62, 1.05 + Math.sin(ca) * 0.32);
        g.add(spike);
        var jewel = new THREE.Mesh(new THREE.OctahedronGeometry(0.05, 0), jewelMat);
        jewel.position.set(Math.cos(ca) * 0.35, 0.48, 1.05 + Math.sin(ca) * 0.35);
        g.add(jewel);
      }
      var topJewel = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), jewelMat);
      topJewel.position.set(0, 0.56, 1.37);
      g.add(topJewel);
    } else if (equipment.helmet) {
      var hm = new THREE.MeshLambertMaterial({ color: itemColor(equipment.helmet), map: skinTexFor('armor') });
      // smooth open-sided cap: dome on top only, gills stay in the open
      var cap = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2.6), hm);
      cap.scale.set(0.47, 0.34, 0.47);
      cap.position.set(0, 0.22, 1.05);
      g.add(cap);
      var brim = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.045, 6, 14), hm);
      brim.rotation.x = Math.PI / 2;
      brim.position.set(0, 0.34, 1.05);
      g.add(brim);
    }
    if (equipment.chest) {
      var cm = new THREE.MeshLambertMaterial({ color: itemColor(equipment.chest), map: skinTexFor('armor') });
      // curved bands wrapping the torso, gaps at the sides
      var band1 = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.09, 8, 16), cm);
      band1.position.set(0, 0, 0.28);
      g.add(band1);
      var band2 = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.09, 8, 16), cm);
      band2.position.set(0, 0, -0.12);
      g.add(band2);
      band1.scale.set(1.05, 0.72, 1); band2.scale.set(1.05, 0.72, 1);
      var plate = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 3), cm);
      plate.scale.set(0.42, 0.28, 0.6);
      plate.position.set(0, 0.14, 0.05);
      g.add(plate);
    }
    if (equipment.tail) {
      var tm = new THREE.MeshLambertMaterial({ color: itemColor(equipment.tail), map: skinTexFor('armor') });
      var tring = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.08, 8, 14), tm);
      tring.position.set(0, 0.02, -0.78);
      tring.scale.set(1, 0.85, 1);
      g.add(tring);
    }
    if (equipment.weapon) {
      // held at the right side, blade forward
      var wp = buildWeaponMesh(equipment.weapon);
      wp.scale.set(0.8, 0.8, 0.8);
      wp.rotation.x = Math.PI / 2;
      wp.position.set(0.62, -0.25, 0.75);
      g.add(wp);
    }
    return g;
  }

  // ---- Weapon view-model meshes -----------------------------------------
  function buildWeaponMesh(weaponId) {
    var g = new THREE.Group();
    if (!weaponId) { // bare fist: tiny claw
      return g;
    }
    var col = new THREE.Color(GameData.ITEMS[weaponId].color);
    var mat = new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.15 });
    var gripMat = new THREE.MeshLambertMaterial({ color: 0x6b4a2a });
    var grip = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.35, 6), gripMat);
    g.add(grip);
    if (weaponId === 'prismatic_trident') {
      var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.1, 6), mat);
      pole.position.y = 0.6; g.add(pole);
      for (var i = -1; i <= 1; i++) {
        var prong = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.35, 5), mat);
        prong.position.set(i * 0.12, 1.25, 0);
        g.add(prong);
      }
      var cross = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.06), mat);
      cross.position.y = 1.05; g.add(cross);
    } else {
      var blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.85, 0.03), mat);
      blade.position.y = 0.65; g.add(blade);
      // chisel point matching the blade's exact cross-section (the old 4-sided
      // cone sat rotated 45° and bulged past the flat blade — looked bent)
      if (!buildWeaponMesh._tipGeo) {
        var tipShape = new THREE.Shape();
        tipShape.moveTo(-0.045, 0);
        tipShape.lineTo(0.045, 0);
        tipShape.lineTo(0, 0.18);
        tipShape.closePath();
        var tg = new THREE.ExtrudeGeometry(tipShape, { depth: 0.03, bevelEnabled: false });
        tg.translate(0, 0, -0.015); // center on the blade's thickness
        buildWeaponMesh._tipGeo = tg;
      }
      var tip = new THREE.Mesh(buildWeaponMesh._tipGeo, mat);
      tip.position.y = 1.075; // flush with the blade top
      g.add(tip);
      var guard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.06, 0.08), mat);
      guard.position.y = 0.2; g.add(guard);
    }
    return g;
  }

  // ---- First-person arms + weapon ---------------------------------------
  function buildViewmodel() {
    if (viewmodel) camera.remove(viewmodel);
    viewmodel = new THREE.Group();
    var st = GameManager.state;
    var bodyMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(st.colors.body), map: skinTexFor(st.colors.body) });
    function smoothArm() {
      var arm = new THREE.Group();
      var upper = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 0.5, 10), bodyMat);
      upper.rotation.x = Math.PI / 2;
      upper.position.set(0, 0, -0.2);
      arm.add(upper);
      var hand = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), bodyMat);
      hand.scale.set(1, 0.75, 1.1);
      hand.position.set(0, 0, -0.5);
      arm.add(hand);
      // tiny toes
      for (var t = -1; t <= 1; t++) {
        var toe = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 5), bodyMat);
        toe.position.set(t * 0.055, 0, -0.6);
        arm.add(toe);
      }
      return arm;
    }
    armL = smoothArm();
    armL.position.set(-0.38, -0.32, -0.55);
    armL.rotation.x = 0.25;
    viewmodel.add(armL);

    armR = smoothArm();
    weaponMesh = buildWeaponMesh(st.equipment.weapon);
    weaponMesh.rotation.x = -Math.PI / 2 + 0.5;
    weaponMesh.position.set(0, 0.05, -0.62);
    armR.add(weaponMesh);
    armR.position.set(0.38, -0.32, -0.55);
    armR.rotation.x = 0.25;
    viewmodel.add(armR);

    camera.add(viewmodel);
  }

  // ---- Input -------------------------------------------------------------
  function onKey(e, down) {
    keys[e.code] = down;
  }
  function onMouseMove(e) {
    if (!pointerLocked) return;
    var mx = e.movementX, my = e.movementY;
    // Pointer-lock browsers occasionally emit a single huge bogus delta
    // (a known Chromium bug) which reads as a violent screen "twitch".
    // Real mouse motion never exceeds ~200px/frame — drop outliers.
    if (!isFinite(mx) || !isFinite(my) || Math.abs(mx) > 200 || Math.abs(my) > 200) return;
    yaw -= mx * 0.0024;
    pitch -= my * 0.0024;
    pitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, pitch));
  }

  function init(cam, scn, domElement) {
    camera = cam; scene = scn; dom = domElement;
    scene.add(camera); // required for viewmodel children to render
    camera.rotation.order = 'YXZ';
    buildViewmodel();
    document.addEventListener('keydown', function (e) { onKey(e, true); });
    document.addEventListener('keyup', function (e) { onKey(e, false); });
    document.addEventListener('mousemove', onMouseMove);
    EventBus.on('equipment:changed', function () { buildViewmodel(); });
    EventBus.on('colors:changed', function () { buildViewmodel(); rebuildCompanions(); });
    // restore saved pack
    var pack = GameManager.state.pack;
    for (var i = 0; i < pack.length; i++) spawnCompanion(pack[i]);
    EventBus.on('companion:recruited', function (d) { spawnCompanion(d.member); });
    EventBus.on('pack:changed', rebuildCompanions); // gear changed -> new meshes
  }

  function setPointerLocked(b) { pointerLocked = b; }

  // Touch look: TouchControls feeds deltas here (no pointer lock on mobile)
  function addTouchLook(dx, dy) {
    yaw -= dx;
    pitch -= dy;
    pitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, pitch));
  }

  // ---- Movement ----------------------------------------------------------
  function update(dt) {
    var st = GameManager.state;
    if (!st.started || st.hp <= 0) return;

    camera.rotation.set(pitch, yaw, roll);

    var forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    var right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    var wish = new THREE.Vector3();
    if (keys['KeyW']) { wish.add(forward); wish.y = Math.sin(pitch); } // swim toward look direction
    if (keys['KeyS']) wish.sub(forward);
    if (keys['KeyA']) wish.sub(right);
    if (keys['KeyD']) wish.add(right);
    if (keys['Space']) wish.y += 1; // no descend key: aim down and swim
    // Twin sticks (mobile):
    //   LEFT stick moves — push up to swim WHERE YOU ARE LOOKING (full 3D,
    //   like KeyW), pull back to reverse straight backwards, sideways strafes.
    //   RIGHT stick looks — sideways spins left/right, up/down tilts the view
    //   (stick up looks up); tilt persists, full straight-up/straight-down range.
    var touchSprint = false;
    if (typeof TouchControls !== 'undefined' && TouchControls.active) {
      var tm = TouchControls.getMove();
      if (Math.abs(tm.spin) > 0.08) yaw -= tm.spin * YAW_RATE * dt;
      if (Math.abs(tm.tilt) > 0.06) {
        pitch += tm.tilt * PITCH_RATE * dt;
        pitch = Math.max(-Math.PI / 2 + 0.02, Math.min(Math.PI / 2 - 0.02, pitch));
      }
      if (Math.abs(tm.fwd) > 0.05) {
        wish.addScaledVector(forward, tm.fwd);   // along the look direction
        wish.y += Math.sin(pitch) * tm.fwd;      // (and its vertical part)
      }
      wish.addScaledVector(right, tm.strafe);
      touchSprint = tm.sprint;
    }
    if (wish.lengthSq() > 0) wish.normalize();

    // Shift = sprint (1.5x)
    var sprint = (keys['ShiftLeft'] || keys['ShiftRight'] || touchSprint) ? SWIM.sprintMult : 1;
    var maxSpd = SWIM.maxSpeed * sprint;

    // charge slows you; dash overrides drag briefly
    if (charging) { chargeT = Math.min(CHARGE_MAX, chargeT + dt); maxSpd *= 0.55; }
    if (dashT > 0) { dashT -= dt; maxSpd = 34; }

    velocity.addScaledVector(wish, SWIM.accel * sprint * dt);
    velocity.multiplyScalar(Math.max(0, 1 - SWIM.drag * (dashT > 0 ? 0.5 : 1) * dt)); // water drag / inertia
    if (velocity.length() > maxSpd) velocity.setLength(maxSpd);
    camera.position.addScaledVector(velocity, dt);

    // gentle roll when strafing
    var targetRoll = (keys['KeyA'] ? 0.05 : 0) + (keys['KeyD'] ? -0.05 : 0);
    roll += (targetRoll - roll) * Math.min(1, dt * 6);

    // world bounds
    var floorY = RenderEngine.terrainHeight(camera.position.x, camera.position.z) + 1.2;
    var W = GameData.WORLD;
    if (camera.position.y < floorY) { camera.position.y = floorY; velocity.y = Math.max(0, velocity.y); }
    if (camera.position.y > W.seaLevel - 0.6) { camera.position.y = W.seaLevel - 0.6; velocity.y = Math.min(0, velocity.y); }
    camera.position.x = Math.max(-200, Math.min(200, camera.position.x));
    camera.position.z = Math.max(-120, Math.min(W.maxZ, camera.position.z));
    RenderEngine.resolveCollision(camera.position, 0.7, velocity); // solid structures

    // view bobbing while moving
    bobT += dt * (1 + velocity.length() * 0.6);
    if (viewmodel) {
      viewmodel.position.y = Math.sin(bobT * 2.1) * 0.012;
      viewmodel.position.x = Math.cos(bobT * 1.1) * 0.008;
    }

    // swing animation
    if (swingT >= 0) {
      swingT += dt * 4.5;
      if (swingT >= 1) { swingT = -1; armR.rotation.x = 0.25; armR.rotation.z = 0; }
      else {
        var s = Math.sin(swingT * Math.PI);
        armR.rotation.x = 0.25 - s * 1.5;
        armR.rotation.z = -s * 0.4;
      }
    } else if (charging) {
      // pull weapon back while charging
      var cf = chargeT / CHARGE_MAX;
      armR.rotation.x = 0.25 + cf * 0.9;
      armR.rotation.z = cf * 0.35;
      armR.position.z = -0.55 + cf * 0.15;
    } else {
      armR.position.z = -0.55;
    }

    updateCompanions(dt);
    GameManager.setZone(RenderEngine.getZoneAt(camera.position));
  }

  function attack() {
    if (swingT >= 0 && swingT < 0.5) return null; // mid-swing
    swingT = 0;
    EventBus.emit('player:swing');
    var dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    return { origin: camera.position.clone(), dir: dir };
  }

  // ---- Charge & dash -----------------------------------------------------
  function startCharge() {
    if (dashT > 0) return;
    charging = true;
    chargeT = 0;
  }

  // Returns 'attack' (quick click), 'dash' (charged), or null
  function releaseCharge() {
    if (!charging) return null;
    charging = false;
    var held = chargeT;
    chargeT = 0;
    armR.rotation.x = 0.25; armR.rotation.z = 0; armR.position.z = -0.55;
    if (held < CHARGE_MIN) return 'attack';
    // execute dash: burst forward along look direction
    var dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    var power = 20 + 16 * Math.min(1, held / CHARGE_MAX);
    velocity.copy(dir).multiplyScalar(power);
    dashT = DASH_TIME;
    dashId++;
    swingT = 0;
    EventBus.emit('player:dash');
    return 'dash';
  }

  // Abandon a held charge without attacking or dashing. Called when a modal
  // opens mid-charge — otherwise the mouseup/touchend is swallowed by the
  // modal guard and the player is stuck slow with the weapon pulled back.
  function cancelCharge() {
    if (!charging) return;
    charging = false;
    chargeT = 0;
    if (armR) { armR.rotation.x = 0.25; armR.rotation.z = 0; armR.position.z = -0.55; }
  }

  // ---- Companion Pack AI -------------------------------------------------
  function spawnCompanion(member) {
    var group = buildAxolotlModel(member.colors, member.equipment || {});
    group.scale.set(0.7, 0.7, 0.7);
    var idx = companions.length;
    group.position.copy(camera ? camera.position : new THREE.Vector3());
    group.position.x += (idx % 2 === 0 ? -2 : 2);
    scene.add(group);
    var bar = RenderEngine.makeBarSprite(1);
    bar.sprite.position.y = 1.5;
    group.add(bar.sprite);
    var comp = {
      group: group, member: member, idx: idx, bar: bar,
      target: null, attackCd: 0, fishCd: 0, vel: new THREE.Vector3(), phase: Math.random() * 6
    };
    applyDownedLook(comp);
    companions.push(comp);
  }

  function applyDownedLook(c) {
    var downed = c.member.downed;
    c.group.traverse(function (o) {
      if (o.isMesh && o.material) {
        var m = o.material;
        // remember each material's REAL settings so restoring doesn't force
        // translucent things (fin membranes) opaque
        if (m.userData._baseT === undefined) {
          m.userData._baseT = m.transparent;
          m.userData._baseO = m.opacity;
        }
        m.transparent = downed ? true : m.userData._baseT;
        m.opacity = downed ? 0.35 : m.userData._baseO;
      }
    });
  }

  // Drop the whole pack at the player's side (used on respawn)
  function teleportPackToPlayer() {
    for (var i = 0; i < companions.length; i++) {
      var c = companions[i];
      var off = formationOffset(c.idx);
      c.group.position.set(camera.position.x + off.x, camera.position.y + off.y, camera.position.z + off.z);
      c.vel.set(0, 0, 0);
    }
  }

  function rebuildCompanions() {
    for (var i = 0; i < companions.length; i++) scene.remove(companions[i].group);
    companions.length = 0;
    var pack = GameManager.state.pack;
    for (var j = 0; j < pack.length; j++) spawnCompanion(pack[j]);
  }

  function formationOffset(idx) {
    // V formation behind player
    var row = Math.floor(idx / 2) + 1;
    var side = idx % 2 === 0 ? -1 : 1;
    return new THREE.Vector3(side * row * 1.8, -0.4 - row * 0.15, row * 2.2);
  }

  var packTime = 0; // game-time clock: orbit pauses when the game pauses
  function updateCompanions(dt) {
    packTime += dt;
    var t = packTime;
    var enemies = (typeof CombatAndEnemies !== 'undefined') ? CombatAndEnemies.getActiveEnemies() : [];
    for (var i = 0; i < companions.length; i++) {
      var c = companions[i];
      c.attackCd -= dt;
      c.fishCd -= dt;
      // slow natural recovery; revived at 15 HP
      var m = c.member;
      if (m.hp < GameData.COMPANION_MAX_HP) {
        m.hp = Math.min(GameData.COMPANION_MAX_HP, m.hp + 0.6 * dt);
        if (m.downed && m.hp >= 15) { m.downed = false; applyDownedLook(c); EventBus.emit('pack:hp'); }
      }
      // floating health bar: visible while hurt
      c.bar.sprite.visible = m.hp < GameData.COMPANION_MAX_HP - 0.5;
      if (c.bar.sprite.visible) c.bar.set(m.hp / GameData.COMPANION_MAX_HP);
      if (m.downed !== c._wasDowned) applyDownedLook(c); // both directions: ghost AND un-ghost
      c._wasDowned = m.downed;
      // acquire nearest hostile within 22u of player (downed axolotls don't fight)
      c.target = null;
      var best = 22 * 22;
      if (!m.downed) {
        for (var j = 0; j < enemies.length; j++) {
          var e = enemies[j];
          var d2 = e.mesh.position.distanceToSquared(camera.position);
          if (d2 < best) { best = d2; c.target = e; }
        }
      }
      // no hostiles? go fishing: seek nearest wild fish within 12u
      var fishTarget = null;
      if (!c.target && !m.downed && c.fishCd <= 0) {
        var fishes = RenderEngine.fishes, bestF = 12 * 12;
        for (var fi = 0; fi < fishes.length; fi++) {
          if (!fishes[fi].alive) continue;
          var fd2 = fishes[fi].mesh.position.distanceToSquared(c.group.position);
          if (fd2 < bestF) { bestF = fd2; fishTarget = fishes[fi]; }
        }
        if (fishTarget && c.group.position.distanceTo(fishTarget.mesh.position) < 2.4) {
          // caught! delivered straight to the player's inventory
          fishTarget.alive = false;
          fishTarget.mesh.visible = false;
          fishTarget.mesh.userData.keepHidden = true;
          (function (ff) { setTimeout(function () { RenderEngine.respawnFish(ff); }, 25000); })(fishTarget);
          c.fishCd = 5; // rest between catches
          GameManager.state.stats.fishCaught++;
          GameManager.addItem('fish', 1);
          fishTarget = null;
        }
      }
      var goal;
      if (c.target) {
        goal = c.target.mesh.position.clone();
        goal.x += Math.sin(t + c.phase) * 1.5;
        goal.y += 0.8 + Math.cos(t + c.phase) * 0.5;
      } else if (fishTarget) {
        goal = fishTarget.mesh.position.clone();
      } else {
        // idle: the crew parades in slow circles around the player — close
        // enough to admire, far enough to never block the view
        var orbitR = 6.5 + (c.idx % 3) * 1.3;
        var ang = t * 0.35 + (c.idx / Math.max(1, companions.length)) * Math.PI * 2;
        goal = new THREE.Vector3(
          camera.position.x + Math.cos(ang) * orbitR,
          camera.position.y - 0.8 + Math.sin(t * 1.2 + c.phase) * 0.6,
          camera.position.z + Math.sin(ang) * orbitR
        );
      }
      var to = goal.clone().sub(c.group.position);
      var dist = to.length();
      var speed = Math.min(11, 2 + dist * 1.4);
      if (dist > 0.2) {
        to.normalize();
        c.vel.lerp(to.multiplyScalar(speed), Math.min(1, dt * 3));
      } else c.vel.multiplyScalar(0.9);
      c.group.position.addScaledVector(c.vel, dt);
      // face travel direction
      if (c.vel.lengthSq() > 0.05) {
        var ang = Math.atan2(c.vel.x, c.vel.z);
        c.group.rotation.y += (ang - c.group.rotation.y) * Math.min(1, dt * 5);
      }
      // floor clamp
      var fy = RenderEngine.terrainHeight(c.group.position.x, c.group.position.z) + 0.8;
      if (c.group.position.y < fy) c.group.position.y = fy;
      // attack
      if (c.target && c.attackCd <= 0 &&
          c.group.position.distanceTo(c.target.mesh.position) < 2.6) {
        c.attackCd = 1.2;
        // crafted weapons make companions hit harder
        var wId = c.member && c.member.equipment ? c.member.equipment.weapon : null;
        var wDmg = wId && GameData.ITEMS[wId] ? GameData.ITEMS[wId].dmg : 0;
        if (typeof CombatAndEnemies !== 'undefined') CombatAndEnemies.damageEnemy(c.target, 4 + Math.round(wDmg * 0.5));
      }
    }
  }

  return {
    init: init, update: update, attack: attack,
    startCharge: startCharge, releaseCharge: releaseCharge, cancelCharge: cancelCharge,
    get charging() { return charging; },
    teleportPackToPlayer: teleportPackToPlayer, addTouchLook: addTouchLook,
    buildAxolotlModel: buildAxolotlModel, buildWeaponMesh: buildWeaponMesh,
    setPointerLocked: setPointerLocked,
    get position() { return camera.position; },
    get companions() { return companions; },
    get velocity() { return velocity; },
    get chargeLevel() { return charging ? Math.min(1, chargeT / CHARGE_MAX) : 0; },
    get chargeReady() { return charging && chargeT >= CHARGE_MIN; },
    get dashActive() { return dashT > 0; },
    get dashId() { return dashId; }
  };
})();
