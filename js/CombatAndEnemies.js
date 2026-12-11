/* =========================================================================
 * CombatAndEnemies.js — Reef Shark Pup AI, Worm Event, Shark Boss, loot drops
 * -------------------------------------------------------------------------
 * Public API:
 *   CombatAndEnemies.init(scene)
 *   CombatAndEnemies.update(dt)
 *   CombatAndEnemies.getActiveEnemies() -> live enemy list (zombies + shark)
 *   CombatAndEnemies.damageEnemy(enemy, amount)
 *   CombatAndEnemies.playerAttack()     -> raycast hit: enemy / fish / chest
 *   CombatAndEnemies.throwBait()
 * Emits: 'enemy:killed', 'boss:engaged', 'boss:hp', 'boss:defeated',
 *        'worm:collected'
 * ========================================================================= */

var CombatAndEnemies = (function () {
  'use strict';
  var scene;
  var zombies = [], pickups = [], shark = null, worm = null, bait = null;
  var wormTimer = 0, wormDelay = 0;
  var trackerDropAt = 10 + Math.floor(Math.random() * 6); // kill # that drops the Chest Tracker
  var raycaster = new THREE.Raycaster();
  var W = GameData.WORLD;
  var time = 0;

  /* =====================================================================
     Blacktip reef shark pup — the small, lifelike cousin of the boss shark
     (authored by an Opus 5 agent). Fusiform LATHE body on a hand-tuned
     profile (pointed snout, deepest at the first dorsal, slim caudal
     peduncle), baked spine camber + asymmetric surface noise, heterocercal
     crescent tail, extruded falcate fins with painted BLACK TIPS, painted
     countershaded hide with 5 gill slits and an underslung mouth.
     11 meshes / ~1.6k verts; ALL geometry+materials cached across spawns.
     Nose faces +Z, length ~2.05, belly ~y0.37, dorsal tip ~y1.04 — the
     group's origin sits on the sand and the pup swims just above it.
     ===================================================================== */

  function makeMiniSharkTexture() {
    if (makeMiniSharkTexture.tex) return makeMiniSharkTexture.tex;

    var TW = 256, TH = 128;               // u=1 is the HEAD end, v=1 the dorsal ridge
    var cv = document.createElement('canvas');
    cv.width = TW; cv.height = TH;
    var c = cv.getContext('2d');
    var i, x, y, sd = 20857;

    function rnd() { sd = (sd * 16807) % 2147483647; return sd / 2147483647; }
    function rr(a, b) { return a + (b - a) * rnd(); }
    function a3(v) { return v.toFixed(3); }
    function soft(bx, by, rad, col, al) {   // feathered blob, no hard outline
      var rg = c.createRadialGradient(bx, by, 0, bx, by, rad);
      rg.addColorStop(0, 'rgba(' + col + ',' + a3(al) + ')');
      rg.addColorStop(0.55, 'rgba(' + col + ',' + a3(al * 0.45) + ')');
      rg.addColorStop(1, 'rgba(' + col + ',0)');
      c.fillStyle = rg;
      c.fillRect(bx - rad, by - rad, rad * 2, rad * 2);
    }

    // ---- countershading: blue-grey back -> soft boundary -> white belly ----
    var g0 = c.createLinearGradient(0, 0, 0, TH);
    g0.addColorStop(0.00, '#3D4C57');
    g0.addColorStop(0.12, '#4B5C68');
    g0.addColorStop(0.36, '#5B6C77');
    g0.addColorStop(0.52, '#6B7B84');
    g0.addColorStop(0.61, '#8C989B');
    g0.addColorStop(0.69, '#BFC6BF');
    g0.addColorStop(0.79, '#E4E4DA');
    g0.addColorStop(1.00, '#F2F1E7');
    c.fillStyle = g0; c.fillRect(0, 0, TW, TH);

    // ---- the pale flank band, broken up so the boundary reads organic ----
    for (i = 0; i < 30; i++) {
      x = i * 9 + rr(-4, 4);
      y = 76 + Math.sin(i * 0.44) * 4.5 - (x > 196 ? 9 : 0) + rr(-3, 3);
      soft(x, y, rr(9, 17), '238,240,231', rr(0.10, 0.22));
    }
    for (i = 0; i < 24; i++) {
      x = i * 11 + rr(-4, 4);
      y = 60 + Math.sin(i * 0.51 + 1.1) * 5 - (x > 196 ? 8 : 0) + rr(-3, 3);
      soft(x, y, rr(9, 16), '56,70,80', rr(0.06, 0.14));
    }

    // ---- faint mottling over the back ----
    for (i = 0; i < 16; i++) {
      soft(rr(4, TW - 4), rr(2, 62), rr(12, 26),
           rnd() > 0.42 ? '44,58,68' : '150,164,166', rr(0.05, 0.11));
    }

    // ---- dermal denticle speckle (dark up top, pale on the belly) ----
    for (i = 0; i < 540; i++) {
      x = rr(0, TW); y = rr(0, TH);
      var tv = y / TH;
      c.fillStyle = (rnd() < 0.55)
        ? 'rgba(24,36,44,' + a3(0.045 + 0.15 * (1 - tv)) + ')'
        : 'rgba(234,241,238,' + a3(0.035 + 0.12 * tv) + ')';
      c.fillRect(x, y, rr(0.8, 1.9), rr(0.8, 1.5));
    }
    // fine flow lines along the body
    for (i = 0; i < 46; i++) {
      var lx = rr(0, TW - 30), ly = rr(3, TH - 3);
      c.strokeStyle = (ly < 70)
        ? 'rgba(26,38,46,' + a3(rr(0.05, 0.13)) + ')'
        : 'rgba(240,244,238,' + a3(rr(0.05, 0.12)) + ')';
      c.lineWidth = rr(0.6, 1.3);
      c.beginPath(); c.moveTo(lx, ly);
      c.quadraticCurveTo(lx + 14, ly + rr(-3, 3), lx + rr(20, 34), ly + rr(-4, 4));
      c.stroke();
    }

    // ---- 5 gill slits, just ahead of the pectorals, longest at the front ----
    for (i = 0; i < 5; i++) {
      var gx = 192 - i * 6.6;
      var gTop = 45 + i * 2.2, gBot = 99 - i * 2.6;
      c.strokeStyle = 'rgba(228,234,228,0.20)'; c.lineWidth = 2.6;
      c.beginPath(); c.moveTo(gx + 2.2, gTop + 2);
      c.quadraticCurveTo(gx - 0.6, (gTop + gBot) * 0.5, gx - 1.4, gBot - 2);
      c.stroke();
      c.strokeStyle = 'rgba(20,30,36,0.62)'; c.lineWidth = 1.9;
      c.beginPath(); c.moveTo(gx, gTop);
      c.quadraticCurveTo(gx - 3.0, (gTop + gBot) * 0.5, gx - 3.8, gBot);
      c.stroke();
      c.strokeStyle = 'rgba(12,20,26,0.30)'; c.lineWidth = 3.6;
      c.beginPath(); c.moveTo(gx - 0.4, gTop + 6);
      c.quadraticCurveTo(gx - 3.2, (gTop + gBot) * 0.5, gx - 3.8, gBot - 6);
      c.stroke();
    }

    // ---- head: eye socket smudge, underslung mouth, nostrils, snout pores ----
    soft(217, 53, 10, '14,20,26', 0.45);
    soft(213, 58, 16, '18,26,32', 0.14);
    c.strokeStyle = 'rgba(236,240,232,0.22)'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(210, 62); c.quadraticCurveTo(198, 70, 186, 74); c.stroke();

    c.strokeStyle = 'rgba(226,228,216,0.55)'; c.lineWidth = 3.2;   // pale jaw rim
    c.beginPath(); c.moveTo(233, 126);
    c.quadraticCurveTo(220, 121, 204, 108); c.stroke();
    c.strokeStyle = 'rgba(26,24,28,0.78)'; c.lineWidth = 2.1;      // mouth line
    c.beginPath(); c.moveTo(234, 123);
    c.quadraticCurveTo(221, 118, 203, 105); c.stroke();
    c.strokeStyle = 'rgba(30,28,32,0.34)'; c.lineWidth = 4.4;      // shadowed gape
    c.beginPath(); c.moveTo(232, 120);
    c.quadraticCurveTo(220, 115, 205, 103); c.stroke();

    c.strokeStyle = 'rgba(28,32,34,0.55)'; c.lineWidth = 1.5;      // nostrils
    c.beginPath(); c.moveTo(245, 116); c.lineTo(249, 119); c.stroke();
    c.beginPath(); c.moveTo(243, 110); c.lineTo(246, 112); c.stroke();
    for (i = 0; i < 46; i++) {                                     // ampullae pores
      c.fillStyle = 'rgba(30,40,46,' + a3(rr(0.10, 0.26)) + ')';
      c.fillRect(rr(206, TW - 2), rr(74, TH - 2), rr(0.8, 1.4), rr(0.8, 1.4));
    }

    // ---- dorsal ridge shading + tail-stock darkening ----
    var gr = c.createLinearGradient(0, 0, 0, 16);
    gr.addColorStop(0, 'rgba(16,26,34,0.34)');
    gr.addColorStop(1, 'rgba(16,26,34,0)');
    c.fillStyle = gr; c.fillRect(0, 0, TW, 16);
    var gt = c.createLinearGradient(0, 0, 26, 0);
    gt.addColorStop(0, 'rgba(22,32,40,0.26)');
    gt.addColorStop(1, 'rgba(22,32,40,0)');
    c.fillStyle = gt; c.fillRect(0, 0, 26, TH);

    // ---- slight wet sheen ----
    var sh = c.createLinearGradient(0, TH, TW * 0.75, 0);
    sh.addColorStop(0, 'rgba(226,242,248,0)');
    sh.addColorStop(0.55, 'rgba(226,242,248,0.07)');
    sh.addColorStop(0.78, 'rgba(232,246,250,0.11)');
    sh.addColorStop(1, 'rgba(226,242,248,0)');
    c.fillStyle = sh; c.fillRect(0, 0, TW, TH);

    var tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    makeMiniSharkTexture.tex = tex;
    return tex;
  }

  /* Shark pup mesh. NAME KEPT — buildZombieMesh() calls makeRealDrownedMesh(). */
  function makeRealDrownedMesh() {
    var F = makeRealDrownedMesh;

    if (!F.geo) {
      F.geo = {};
      var BY = 0.56;                 // body centreline height above the sand
      var Z0 = -0.60, Z1 = 1.05;     // lathe axis: peduncle -> snout tip
      var PROF = [0.030, 0.044, 0.062, 0.084, 0.107, 0.130, 0.152, 0.170,
                  0.182, 0.188, 0.187, 0.178, 0.158, 0.126, 0.076, 0.017];
      var NP = PROF.length, SEG = 22;
      var i, j;

      function cl01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
      function radAt(z) {
        var t = cl01((z - Z0) / (Z1 - Z0)) * (NP - 1);
        var a = Math.floor(t); if (a > NP - 2) a = NP - 2;
        var w = t - a;
        return PROF[a] * (1 - w) + PROF[a + 1] * w;
      }

      // ---------- body: lathe, then hand-shaped ----------
      var pts = [];
      for (j = 0; j < NP; j++) {
        pts.push(new THREE.Vector2(PROF[j], Z0 + (Z1 - Z0) * (j / (NP - 1))));
      }
      var bodyGeo = new THREE.LatheGeometry(pts, SEG, 0, Math.PI * 2);

      var uv = bodyGeo.attributes.uv, phi, vv;
      for (i = 0; i <= SEG; i++) {
        phi = (i / SEG) * Math.PI * 2;
        vv = (1 - Math.cos(phi)) * 0.5;            // 0 = ventral midline, 1 = dorsal ridge
        for (j = 0; j < NP; j++) uv.setXY(j + i * NP, j / (NP - 1), vv);
      }
      uv.needsUpdate = true;

      bodyGeo.rotateX(Math.PI * 0.5);              // lathe axis -> +Z (nose forward)

      var pos = bodyGeo.attributes.position, px, py, pz, kk, msk, n1, n2;
      for (i = 0; i < pos.count; i++) {
        px = pos.getX(i); py = pos.getY(i); pz = pos.getZ(i);
        px *= 0.90;                                        // faintly compressed flanks
        kk = cl01((pz - 0.50) / 0.50);                     // head: depressed + widened
        if (py > 0) py *= 1 - 0.22 * kk;
        px *= 1 + 0.13 * kk;
        kk = cl01((-0.28 - pz) / 0.30);                    // caudal peduncle: slim, keeled
        px *= 1 - 0.32 * kk;
        py *= 1 + 0.16 * kk;
        // spine camber: tail stock rides high, snout tips down
        py += 0.045 * Math.pow(cl01(-pz / 0.60), 1.4)
            - 0.030 * Math.pow(cl01((pz - 0.62) / 0.43), 1.7);
        // asymmetric surface noise (identical on the lathe seam, faded at the snout)
        msk = 0.011 * cl01(radAt(pz) / 0.17);
        n1 = Math.sin(pz * 21.7 + px * 13.3) * Math.cos(pz * 8.9 - py * 15.1);
        n2 = Math.sin(pz * 37.3 - py * 11.9 + 1.7);
        py += msk * (n1 * 0.72 + n2 * 0.28);
        px += msk * 0.8 * Math.sin(pz * 16.1 + py * 9.7 + 0.6);
        pos.setXYZ(i, px, py + BY, pz);
      }
      pos.needsUpdate = true;
      bodyGeo.computeVertexNormals();
      var nrm = bodyGeo.attributes.normal, iA, iB, nx, ny, nz, nl;
      for (j = 0; j < NP; j++) {                            // weld the seam normals
        iA = j; iB = j + SEG * NP;
        nx = (nrm.getX(iA) + nrm.getX(iB)) * 0.5;
        ny = (nrm.getY(iA) + nrm.getY(iB)) * 0.5;
        nz = (nrm.getZ(iA) + nrm.getZ(iB)) * 0.5;
        nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (nl > 0.00001) { nx /= nl; ny /= nl; nz /= nl; }
        nrm.setXYZ(iA, nx, ny, nz); nrm.setXYZ(iB, nx, ny, nz);
      }
      nrm.needsUpdate = true;
      F.geo.body = bodyGeo;

      // ---------- fins: thin extruded blades, UV = distance from the root ----------
      function blade(shp, depth) {
        var e = new THREE.ExtrudeGeometry(shp, {
          depth: depth, bevelEnabled: false, curveSegments: 3, steps: 1
        });
        e.translate(0, 0, -depth * 0.5);
        return e;
      }
      // u runs 0 (root) -> 1 (tip), so the gradient map paints the BLACK TIP on
      function tipUV(e, ox, oy, dUp, dDn) {
        var p = e.attributes.position, q = e.attributes.uv, n, dx, dy, d, u2;
        for (n = 0; n < p.count; n++) {
          dx = p.getX(n) - ox; dy = p.getY(n) - oy;
          d = Math.sqrt(dx * dx + dy * dy);
          u2 = d / ((dy >= 0) ? dUp : dDn);
          if (u2 > 1) u2 = 1;
          q.setXY(n, u2, 0.5);
        }
        q.needsUpdate = true;
      }
      // vertical fin: +x forward, +y up (rotated into the y/z plane on placement)
      function dorsalShape(s) {
        var h = new THREE.Shape();
        h.moveTo(0.150 * s, 0.045 * s);
        h.quadraticCurveTo(0.110 * s, 0.220 * s, -0.020 * s, 0.345 * s);
        h.quadraticCurveTo(-0.100 * s, 0.260 * s, -0.290 * s, 0.012 * s);
        h.quadraticCurveTo(-0.240 * s, -0.005 * s, -0.150 * s, 0.028 * s);
        h.lineTo(0.150 * s, 0.045 * s);
        return h;
      }
      // paired fin: +x outboard (sx flips it), +y aft after rotateX(-90)
      function pairShape(s, sx) {
        var h = new THREE.Shape();
        h.moveTo(0.000, -0.110 * s);
        h.quadraticCurveTo(0.190 * s * sx, -0.085 * s, 0.385 * s * sx, 0.075 * s);
        h.quadraticCurveTo(0.335 * s * sx, 0.128 * s, 0.250 * s * sx, 0.152 * s);
        h.quadraticCurveTo(0.130 * s * sx, 0.112 * s, 0.015 * s * sx, 0.140 * s);
        h.lineTo(0.000, -0.110 * s);
        return h;
      }

      var e1;
      // first dorsal — tall falcate blade, free rear tip, big black flag on top
      e1 = blade(dorsalShape(0.82), 0.026);
      tipUV(e1, -0.082, -0.016, 0.312, 0.312);
      e1.rotateY(-Math.PI * 0.5); e1.translate(0, 0.700, 0.28);
      F.geo.dorsal1 = e1;
      // second dorsal — small, over the anal fin
      e1 = blade(dorsalShape(0.34), 0.020);
      tipUV(e1, -0.034, -0.007, 0.129, 0.129);
      e1.rotateY(-Math.PI * 0.5); e1.translate(0, 0.652, -0.24);
      F.geo.dorsal2 = e1;
      // anal fin — the second dorsal, mirrored below the tail stock
      e1 = blade(dorsalShape(0.30), 0.018);
      tipUV(e1, -0.030, -0.006, 0.114, 0.114);
      e1.scale(1, -1, 1);
      e1.rotateY(-Math.PI * 0.5); e1.translate(0, 0.500, -0.30);
      F.geo.anal = e1;
      // heterocercal caudal — long upper lobe, subterminal notch, short lower lobe
      var tail = new THREE.Shape();
      tail.moveTo(0.08, 0.050);
      tail.quadraticCurveTo(-0.12, 0.150, -0.52, 0.330);          // dorsal margin -> upper tip
      tail.quadraticCurveTo(-0.465, 0.238, -0.355, 0.105);        // subterminal notch
      tail.quadraticCurveTo(-0.28, 0.055, -0.245, 0.000);         // down into the fork
      tail.quadraticCurveTo(-0.320, -0.075, -0.340, -0.205);      // lower lobe tip
      tail.quadraticCurveTo(-0.190, -0.100, 0.020, -0.055);       // ventral margin
      tail.lineTo(0.08, -0.040);
      tail.lineTo(0.08, 0.050);
      e1 = blade(tail, 0.034);
      tipUV(e1, 0.10, 0.00, 0.70, 0.50);
      e1.rotateY(-Math.PI * 0.5); e1.translate(0, 0.600, -0.50);
      F.geo.tail = e1;
      // pectorals — swept back, angled down, black-tipped
      e1 = blade(pairShape(0.85, 1), 0.020);
      tipUV(e1, 0.0, 0.017, 0.340, 0.340);
      e1.rotateX(-Math.PI * 0.5); e1.rotateZ(-0.32); e1.translate(0.115, 0.440, 0.40);
      F.geo.pectR = e1;
      e1 = blade(pairShape(0.85, -1), 0.020);
      tipUV(e1, 0.0, 0.017, 0.340, 0.340);
      e1.rotateX(-Math.PI * 0.5); e1.rotateZ(0.32); e1.translate(-0.115, 0.440, 0.40);
      F.geo.pectL = e1;
      // pelvics — small, tucked under the mid-body
      e1 = blade(pairShape(0.42, 1), 0.016);
      tipUV(e1, 0.0, 0.008, 0.170, 0.170);
      e1.rotateX(-Math.PI * 0.5); e1.rotateZ(-0.50); e1.translate(0.050, 0.462, -0.06);
      F.geo.pelvR = e1;
      e1 = blade(pairShape(0.42, -1), 0.016);
      tipUV(e1, 0.0, 0.008, 0.170, 0.170);
      e1.rotateX(-Math.PI * 0.5); e1.rotateZ(0.50); e1.translate(-0.050, 0.462, -0.06);
      F.geo.pelvL = e1;

      F.geo.eye = new THREE.SphereGeometry(0.028, 8, 6);
    }

    if (!F.mat) {
      // black-tip gradient ramp shared by every fin (u: root -> tip)
      var fw = 64, fh = 8, k, s2 = 4177, uu;
      var fcv = document.createElement('canvas');
      fcv.width = fw; fcv.height = fh;
      var q2 = fcv.getContext('2d');
      var lg = q2.createLinearGradient(0, 0, fw, 0);
      lg.addColorStop(0.00, '#5D6D78');
      lg.addColorStop(0.34, '#556672');
      lg.addColorStop(0.58, '#4B5C69');
      lg.addColorStop(0.70, '#8E9A9E');
      lg.addColorStop(0.755, '#D9DDD5');     // pale band under the black tip
      lg.addColorStop(0.80, '#2A3238');
      lg.addColorStop(0.87, '#0C1014');
      lg.addColorStop(1.00, '#080B0E');
      q2.fillStyle = lg; q2.fillRect(0, 0, fw, fh);
      for (k = 0; k < 22; k++) {             // membrane rays, so it isn't a flat wash
        s2 = (s2 * 16807) % 2147483647;
        uu = (s2 / 2147483647) * 0.66;
        q2.fillStyle = (k % 2) ? 'rgba(20,30,36,0.16)' : 'rgba(216,226,226,0.10)';
        q2.fillRect(uu * fw, 0, 1.2, fh);
      }
      var ftex = new THREE.CanvasTexture(fcv);
      ftex.wrapS = ftex.wrapT = THREE.ClampToEdgeWrapping;
      ftex.needsUpdate = true;

      F.mat = {
        body: new THREE.MeshPhongMaterial({
          map: makeMiniSharkTexture(), shininess: 24, specular: 0x2b3a44
        }),
        fin: new THREE.MeshLambertMaterial({ map: ftex, side: THREE.DoubleSide }),
        eye: new THREE.MeshPhongMaterial({
          color: 0x05080b, shininess: 120, specular: 0xdfe9ff
        })
      };
    }

    var g = new THREE.Group();
    function add(geo, mat) { var m = new THREE.Mesh(geo, mat); g.add(m); return m; }

    add(F.geo.body, F.mat.body);
    var tailFin = add(F.geo.tail, F.mat.fin);
    add(F.geo.dorsal1, F.mat.fin);
    add(F.geo.dorsal2, F.mat.fin);
    add(F.geo.anal, F.mat.fin);
    add(F.geo.pectR, F.mat.fin);
    add(F.geo.pectL, F.mat.fin);
    add(F.geo.pelvR, F.mat.fin);
    add(F.geo.pelvL, F.mat.fin);

    var eR = add(F.geo.eye, F.mat.eye);
    eR.position.set(0.112, 0.606, 0.800); eR.scale.set(0.88, 1, 1);
    var eL = add(F.geo.eye, F.mat.eye);
    eL.position.set(-0.112, 0.606, 0.800); eL.scale.set(0.88, 1, 1);

    g.userData.tailFin = tailFin;
    return g;
  }

  function buildZombieMesh() {
    return makeRealDrownedMesh();
  }

  function spawnZombie(x, z) {
    var mesh = buildZombieMesh();
    mesh.scale.set(1.5, 1.5, 1.5); // pups grown 50% (bar is a child — scales along)
    var y = RenderEngine.terrainHeight(x, z);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    var st = GameData.ENEMIES.zombie;
    var bar = RenderEngine.makeBarSprite(1.3);
    bar.sprite.position.y = 1.35; // just above the shark pup's dorsal fin
    mesh.add(bar.sprite); // hidden until first hit
    var zb = {
      kind: 'zombie', mesh: mesh, hp: st.hp, maxHP: st.hp, bar: bar,
      state: 'patrol', patrolTarget: null, attackCd: 0, hurtFlash: 0,
      home: new THREE.Vector3(x, y, z)
    };
    zombies.push(zb);
    return zb;
  }

  function spawnAllZombies() {
    var spots = [
      [18, -12], [-26, 20], [40, 34], [-52, -18], [8, 60], [-14, -58],
      [62, -30], [-66, 42], [34, -64], [-38, 66], [55, 8], [5, 135], [-20, 170],
      [-55, 122], [65, 208],            // cove guardians
      [-20, 275], [25, 365], [0, 320],  // tunnel & abyss-path patrols
      [95, 50], [-100, 38], [90, -65], [-95, -75] // expanded outer-reef ring
    ];
    for (var i = 0; i < spots.length; i++) spawnZombie(spots[i][0], spots[i][1]);
  }

  // ---- Shark Boss --------------------------------------------------------
  // The boss is the same lifelike blacktip build as the pups, grown huge,
  // with its own (darker, non-shared) materials and an animated toothy jaw.
  function buildSharkMesh() {
    var g = new THREE.Group();
    var inner = makeRealDrownedMesh(); // lifelike shark shape
    // boss-only materials: cloned so the damage flash never tints the pups,
    // and darkened so the matriarch reads older and meaner
    inner.traverse(function (o) {
      if (o.isMesh && o.material) {
        o.material = o.material.clone();
        if (o.material.color) o.material.color.offsetHSL(0, 0.02, -0.07);
      }
    });
    inner.scale.set(6, 6, 6);
    inner.position.y = -3.4; // recenter: origin back at mid-body like the old boss
    g.add(inner);

    // Animated lower jaw: a FLAT shovel tucked under the snout — nearly
    // invisible closed, swings down on the telegraph to bare a red mouth.
    var jawSkinMat = new THREE.MeshPhongMaterial({ color: 0xcfd9de, shininess: 26 });
    var mouthMat = new THREE.MeshLambertMaterial({ color: 0x6e0d1a, emissive: 0x2a0006, emissiveIntensity: 0.45 });
    var toothGeo = new THREE.ConeGeometry(0.13, 0.5, 5);

    var jaw = new THREE.Group();
    // underside shell of the jaw (pale, like the shark's belly)
    var jawShell = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), jawSkinMat);
    jawShell.scale.set(1.15, 0.55, 1.35);
    jawShell.position.z = 1.05;
    jaw.add(jawShell);
    // red mouth floor facing UP (only visible when the jaw drops)
    var mouthFloor = new THREE.Mesh(new THREE.CircleGeometry(1, 14), mouthMat);
    mouthFloor.scale.set(1.05, 1.28, 1);
    mouthFloor.rotation.x = -Math.PI / 2;
    mouthFloor.position.set(0, 0.06, 1.05);
    jaw.add(mouthFloor);
    // lower teeth around the front rim, pointing up
    for (var i = -3; i <= 3; i++) {
      var t = new THREE.Mesh(toothGeo, jawSkinMat);
      var ta = (i / 3) * 0.75; // fan across the front arc
      t.position.set(Math.sin(ta) * 1.0, 0.16, 1.05 + Math.cos(ta) * 1.22);
      jaw.add(t);
    }
    jaw.position.set(0, -0.62, 3.55); // hinge just under the head
    g.add(jaw);
    g.userData.jaw = jaw;

    // upper teeth: a subtle row tucked up under the snout
    for (var u = -3; u <= 3; u++) {
      var ut = new THREE.Mesh(toothGeo, jawSkinMat);
      var ua = (u / 3) * 0.7;
      ut.position.set(Math.sin(ua) * 0.95, -0.42, 4.55 + Math.cos(ua) * 0.75);
      ut.rotation.x = Math.PI;
      g.add(ut);
    }
    return g;
  }

  function spawnShark() {
    var c = W.bossArenaCenter;
    var mesh = buildSharkMesh();
    mesh.position.set(c.x + 20, c.y + 6, c.z);
    scene.add(mesh);
    var st = GameData.ENEMIES.shark;
    // Rematch scaling: each rematch the shark returns with more HP and a
    // harder bite (speed unchanged — dodging stays learnable for kids).
    var lvl = GameManager.state.flags.rematchLevel || 0;
    var hp = Math.round(st.hp * (1 + 0.4 * lvl));
    var dmg = Math.min(50, st.dmg + 5 * lvl);
    var grow = 1 + 0.06 * Math.min(5, lvl);
    mesh.scale.set(grow, grow, grow);
    shark = {
      kind: 'shark', mesh: mesh, hp: hp, maxHP: hp, dmg: dmg,
      state: 'circle',        // circle -> telegraph -> charge -> recover
      stateT: 0, angle: 0, engaged: false, hurtFlash: 0,
      chargeDir: new THREE.Vector3(), baitTarget: null, baitT: 0
    };
  }

  // The shark is back! (win-screen / pause-menu button, only after a win)
  function startRematch() {
    if (shark || !GameManager.state.flags.bossDefeated) return false;
    GameManager.state.flags.rematchLevel = (GameManager.state.flags.rematchLevel || 0) + 1;
    GameManager.state.flags.bossDefeated = false; // the reef is in danger again
    GameManager.save();
    spawnShark();
    EventBus.emit('boss:rematch', { level: GameManager.state.flags.rematchLevel });
    EventBus.emit('toast', { text: 'THE SHARK is back — bigger and angrier!', color: '#ff5e78' });
    return true;
  }

  // ---- Worm Event --------------------------------------------------------
  function buildWormMesh() {
    var g = new THREE.Group();
    var mat = new THREE.MeshLambertMaterial({ color: 0xff8aa0, emissive: 0x882233, emissiveIntensity: 0.4 });
    for (var i = 0; i < 5; i++) {
      var seg = new THREE.Mesh(new THREE.SphereGeometry(0.28 - i * 0.03, 8, 6), mat);
      seg.position.z = -i * 0.4;
      g.add(seg);
    }
    var glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: RenderEngine.glowTexture(), color: 0xffb3c1, transparent: true,
      opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    glow.scale.set(5, 5, 1);
    g.add(glow);
    return g;
  }

  function spawnWorm() {
    // always lands in the sunlit reef (never the dark abyss), never on the player
    var p = PlayerAndPack.position;
    var x = 0, z = 0, tries = 0;
    do {
      var a = Math.random() * Math.PI * 2;
      var r = 22 + Math.random() * (W.reefRadius * 0.7 - 22);
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
      tries++;
    } while (tries < 24 && Math.sqrt((x - p.x) * (x - p.x) + (z - p.z) * (z - p.z)) < 30);
    worm = { mesh: buildWormMesh(), landed: false, beacon: null };
    worm.mesh.position.set(x, W.seaLevel - 1, z);
    scene.add(worm.mesh);
    // beacon pillar: floor all the way to the surface, visible across the reef
    var floorY = RenderEngine.terrainHeight(x, z);
    var h = W.seaLevel - floorY;
    var beacon = new THREE.Group();
    var outer = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.1, h, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xff8ab5, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    outer.position.set(x, floorY + h / 2, z);
    beacon.add(outer);
    var core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, h, 6),
      new THREE.MeshBasicMaterial({ color: 0xffd1e0, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
    core.position.copy(outer.position);
    beacon.add(core);
    var light = new THREE.PointLight(0xff8ab5, 1.6, 40);
    light.position.set(x, floorY + 6, z);
    beacon.add(light);
    scene.add(beacon);
    worm.beacon = beacon;
    GameManager.state.flags.wormSpawned = true;
    GameManager.save();
    EventBus.emit('worm:spawned', { x: x, z: z });
  }

  // ---- Loot pickups: item ICONS floating in the world (billboard sprites)
  var _iconTexCache = {};
  function iconTexture(itemId) {
    if (_iconTexCache[itemId]) return _iconTexCache[itemId];
    var canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 64;
    var tex = new THREE.CanvasTexture(canvas);
    _iconTexCache[itemId] = tex;
    try {
      if (typeof Image !== 'undefined') {
        var img = new Image();
        img.onload = function () {
          try {
            var ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, 64, 64);
            ctx.drawImage(img, 0, 0, 64, 64);
            tex.needsUpdate = true;
          } catch (e) {}
        };
        img.onerror = function () {};
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(GameData.iconSVG(itemId, 64));
      }
    } catch (e) {}
    return tex;
  }

  function spawnPickup(itemId, qty, pos) {
    var sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: iconTexture(itemId), transparent: true, depthTest: true
    }));
    sprite.scale.set(0.85, 0.85, 1);
    sprite.raycast = function () {}; // never intercept attack raycasts
    sprite.position.copy(pos);
    sprite.position.y += 0.8;
    // soft glow behind the icon so it pops against the reef
    var item = GameData.ITEMS[itemId];
    var glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: RenderEngine.glowTexture(), color: new THREE.Color(item.color),
      transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    glow.scale.set(1.4, 1.4, 1);
    glow.raycast = function () {};
    sprite.add(glow);
    scene.add(sprite);
    pickups.push({ mesh: sprite, itemId: itemId, qty: qty, t: Math.random() * 6, life: 120 });
  }

  function dropLoot(tableName, pos, rolls) {
    for (var i = 0; i < rolls; i++) {
      var roll = GameData.rollLoot(tableName);
      var p = pos.clone();
      p.x += (Math.random() - 0.5) * 1.6;
      p.z += (Math.random() - 0.5) * 1.6;
      spawnPickup(roll.itemId, roll.qty, p);
    }
  }

  // ---- Damage ------------------------------------------------------------
  function damageEnemy(enemy, amount) {
    if (enemy.hp <= 0) return;
    enemy.hp -= amount;
    enemy.hurtFlash = 0.15;
    flashMesh(enemy.mesh, 0xff4444);
    EventBus.emit('enemy:hit', { kind: enemy.kind });
    if (enemy.kind === 'shark') {
      EventBus.emit('boss:hp', { hp: enemy.hp, max: enemy.maxHP });
    } else if (enemy.bar) {
      // zombie health bar appears after the first hit
      enemy.bar.sprite.visible = enemy.hp > 0;
      enemy.bar.set(Math.max(0, enemy.hp) / enemy.maxHP);
    }
    if (enemy.hp <= 0) killEnemy(enemy);
  }

  function flashMesh(group, hex) {
    group.traverse(function (o) {
      if (o.isMesh && o.material && o.material.emissive) {
        if (o.userData._origEm === undefined) o.userData._origEm = o.material.emissive.getHex();
        o.material.emissive.setHex(hex);
      }
    });
    setTimeout(function () {
      group.traverse(function (o) {
        if (o.isMesh && o.material && o.material.emissive && o.userData._origEm !== undefined) {
          o.material.emissive.setHex(o.userData._origEm);
        }
      });
    }, 130);
  }

  function killEnemy(enemy) {
    if (enemy.kind === 'zombie') GameManager.state.stats.zombieKills++; // before the event: listeners read the stat
    EventBus.emit('enemy:killed', { kind: enemy.kind, pos: enemy.mesh.position.clone() });
    if (enemy.kind === 'zombie') {
      // one zombie between kill 10 and 15 carries the Chest Tracker
      if (!GameManager.state.flags.trackerDropped &&
          GameManager.state.stats.zombieKills >= trackerDropAt &&
          !GameManager.hasItem('chest_tracker')) {
        GameManager.state.flags.trackerDropped = true;
        GameManager.save();
        spawnPickup('chest_tracker', 1, enemy.mesh.position);
      }
      dropLoot('zombie', enemy.mesh.position, 2 + Math.floor(Math.random() * 2));
      scene.remove(enemy.mesh);
      enemy.dead = true;
      enemy.respawnT = 35; // respawns elsewhere for farming
    } else if (enemy.kind === 'shark') {
      var wasRematch = !!GameManager.state.flags.firstWinDone;
      GameManager.state.flags.bossDefeated = true;
      GameManager.state.flags.firstWinDone = true;
      GameManager.save();
      EventBus.emit('boss:hp', { hp: 0, max: enemy.maxHP });
      EventBus.emit('boss:defeated', { rematch: wasRematch });
      EventBus.emit('toast', { text: 'THE SHARK IS DEFEATED! The reef is safe!', color: '#ffd700' });
      // legendary loot shower
      var pos = enemy.mesh.position.clone();
      spawnPickup('prismatic_shell', 2, pos);
      spawnPickup('abyssal_coral', 2, pos);
      spawnPickup('crystal_starfish', 3, pos);
      scene.remove(enemy.mesh);
      shark = null;
    }
  }

  // ---- Player attack (raycast vs enemies, fish, chests) ------------------
  function playerAttack() {
    var ray = PlayerAndPack.attack();
    if (!ray) return;
    raycaster.set(ray.origin, ray.dir);
    raycaster.far = 4.2;

    // enemies
    var targets = getActiveEnemies();
    for (var i = 0; i < targets.length; i++) {
      var hit = raycaster.intersectObject(targets[i].mesh, true);
      if (hit.length > 0) {
        damageEnemy(targets[i], GameManager.getAttack());
        return;
      }
    }
    // fish
    raycaster.far = 3.6;
    var fishes = RenderEngine.fishes;
    for (var f = 0; f < fishes.length; f++) {
      if (!fishes[f].alive) continue;
      var fh = raycaster.intersectObject(fishes[f].mesh, true);
      if (fh.length > 0) {
        fishes[f].alive = false;
        fishes[f].mesh.visible = false;
        fishes[f].mesh.userData.keepHidden = true; // culling must not resurrect the ghost
        setTimeout((function (ff) { return function () { RenderEngine.respawnFish(ff); }; })(fishes[f]), 25000);
        GameManager.state.stats.fishCaught++;
        GameManager.addItem('fish', 1);
        return;
      }
    }
    // chests
    raycaster.far = 4.5;
    var chests = RenderEngine.chests;
    for (var c = 0; c < chests.length; c++) {
      if (chests[c].opened) continue;
      var ch = raycaster.intersectObject(chests[c].mesh, true);
      if (ch.length > 0) {
        GameManager.state.stats.chestsOpened++;
        RenderEngine.openChest(chests[c]);
        // every chest holds a caged axolotl + material loot
        GameManager.addItem('axolotl_bucket', 1);
        dropLoot('chest', chests[c].pos, 2 + Math.floor(Math.random() * 2));
        EventBus.emit('toast', { text: 'Chest opened!', color: '#d9a441' });
        // all chests on the map found?
        var allOpen = true;
        for (var ac = 0; ac < chests.length; ac++) if (!chests[ac].opened) allOpen = false;
        if (allOpen && !GameManager.state.flags.allChestsFound) {
          GameManager.state.flags.allChestsFound = true;
          GameManager.save();
          EventBus.emit('chests:complete', { total: chests.length });
        }
        return;
      }
    }
  }

  // ---- Shark Bait --------------------------------------------------------
  function throwBait() {
    if (!GameManager.hasItem('shark_bait')) {
      EventBus.emit('toast', { text: 'You have no Shark Bait…', color: '#ff8a8a' });
      return;
    }
    if (bait) { scene.remove(bait.mesh); bait = null; }
    var dir = new THREE.Vector3();
    RenderEngine.camera.getWorldDirection(dir);
    var mesh = buildWormMesh();
    mesh.scale.set(0.7, 0.7, 0.7);
    mesh.position.copy(PlayerAndPack.position).addScaledVector(dir, 2);
    scene.add(mesh);
    bait = { mesh: mesh, vel: dir.multiplyScalar(14), life: 14 };
    EventBus.emit('bait:thrown', { pos: mesh.position.clone() });
    EventBus.emit('toast', { text: 'Shark Bait thrown!', color: '#ffb3c1' });
    if (shark && shark.hp > 0) {
      shark.baitTarget = bait;
      shark.baitT = 7; // distracted duration
    }
  }

  // ---- Init & update -----------------------------------------------------
  function init(s) {
    scene = s;
    // tracker dropped last session but never picked up? let it drop again
    if (GameManager.state.flags.trackerDropped && !GameManager.hasItem('chest_tracker')) {
      GameManager.state.flags.trackerDropped = false;
    }
    spawnAllZombies();
    if (!GameManager.state.flags.bossDefeated) spawnShark();
    wormDelay = 50 + Math.random() * 90; // one-time random event timer
    if (GameManager.state.flags.wormCollected) {
      wormDelay = -1;
    } else if (GameManager.state.flags.wormSpawned) {
      wormDelay = 5;
    }
  }

  function getActiveEnemies() {
    var out = [];
    for (var i = 0; i < zombies.length; i++) if (!zombies[i].dead && zombies[i].hp > 0) out.push(zombies[i]);
    if (shark && shark.hp > 0 && shark.engaged) out.push(shark);
    return out;
  }

  function update(dt) {
    time += dt;
    var pp = PlayerAndPack.position;
    updateDashDamage(pp);
    updateZombies(dt, pp);
    updateShark(dt, pp);
    updateWorm(dt, pp);
    updateBait(dt);
    updatePickups(dt, pp);
  }

  // Charged dash: ram through enemies for double damage (once each per dash)
  function updateDashDamage(pp) {
    if (!PlayerAndPack.dashActive) return;
    var id = PlayerAndPack.dashId;
    var targets = getActiveEnemies();
    for (var i = 0; i < targets.length; i++) {
      var e = targets[i];
      if (e._dashHitId === id) continue;
      if (e.mesh.position.distanceTo(pp) < 3.6) {
        e._dashHitId = id;
        damageEnemy(e, GameManager.getAttack() * 2);
      }
    }
  }

  function updateZombies(dt, pp) {
    var st = GameData.ENEMIES.zombie;
    for (var i = 0; i < zombies.length; i++) {
      var z = zombies[i];
      if (z.dead) {
        z.respawnT -= dt;
        if (z.respawnT <= 0) {
          var a = Math.random() * Math.PI * 2, r = 25 + Math.random() * 80;
          var nx = Math.cos(a) * r, nz = Math.sin(a) * r;
          z.dead = false; z.hp = st.hp;
          z.bar.set(1); z.bar.sprite.visible = false;
          z.mesh.position.set(nx, RenderEngine.terrainHeight(nx, nz), nz);
          z.home.copy(z.mesh.position);
          scene.add(z.mesh);
        }
        continue;
      }
      z.attackCd -= dt;
      // Shark Bait pulls the pups too: nearby pups swarm the bait instead
      if (bait && z.mesh.position.distanceTo(bait.mesh.position) < 30) {
        var nib = bait.mesh.position.clone();
        nib.x += Math.sin(time * 1.3 + i) * 1.5;
        nib.z += Math.cos(time * 1.1 + i) * 1.5;
        moveToward(z, nib, st.speed * 0.9, dt);
        z.mesh.position.y += Math.sin(time * 2 + i) * 0.004;
        var bf = RenderEngine.terrainHeight(z.mesh.position.x, z.mesh.position.z);
        if (z.mesh.position.y < bf) z.mesh.position.y = bf;
        continue; // too busy nibbling to fight
      }
      // pick nearest target: the player or a (standing) companion
      var tPos = pp, tComp = null;
      var tDist = z.mesh.position.distanceTo(pp);
      var comps = PlayerAndPack.companions;
      for (var ci = 0; ci < comps.length; ci++) {
        if (comps[ci].member.downed) continue;
        var cd = z.mesh.position.distanceTo(comps[ci].group.position);
        if (cd < tDist) { tDist = cd; tPos = comps[ci].group.position; tComp = comps[ci]; }
      }
      if (tDist < st.aggroRange) z.state = 'chase';
      else if (z.state === 'chase' && tDist > st.aggroRange * 1.6) z.state = 'patrol';

      if (z.state === 'patrol') {
        if (!z.patrolTarget || z.mesh.position.distanceTo(z.patrolTarget) < 1.5) {
          z.patrolTarget = z.home.clone().add(new THREE.Vector3(
            (Math.random() - 0.5) * 20, 0, (Math.random() - 0.5) * 20));
          z.patrolTarget.y = RenderEngine.terrainHeight(z.patrolTarget.x, z.patrolTarget.z);
        }
        moveToward(z, z.patrolTarget, st.speed * 0.5, dt);
      } else {
        var goal = tPos.clone(); goal.y -= tComp ? 0 : 0.8;
        moveToward(z, goal, st.speed, dt);
        if (tDist < st.attackRange && z.attackCd <= 0) {
          z.attackCd = st.attackCooldown;
          if (tComp) GameManager.damageCompanion(tComp.member, st.dmg);
          else GameManager.damagePlayer(st.dmg);
          // lunge animation
          z.mesh.position.addScaledVector(tPos.clone().sub(z.mesh.position).normalize(), 0.3);
        }
      }
      // bob + arm sway
      z.mesh.position.y += Math.sin(time * 2 + i) * 0.004;
      var floorY = RenderEngine.terrainHeight(z.mesh.position.x, z.mesh.position.z);
      if (z.mesh.position.y < floorY) z.mesh.position.y = floorY;
    }
  }

  function moveToward(ent, goal, speed, dt) {
    var to = goal.clone().sub(ent.mesh.position);
    to.y *= 0.6;
    var d = to.length();
    if (d > 0.4) {
      to.normalize();
      ent.mesh.position.addScaledVector(to, speed * dt);
      var ang = Math.atan2(to.x, to.z);
      ent.mesh.rotation.y += (ang - ent.mesh.rotation.y) * Math.min(1, dt * 4);
    }
  }

  function updateShark(dt, pp) {
    if (!shark || shark.hp <= 0) return;
    var st = GameData.ENEMIES.shark;
    var c = W.bossArenaCenter;
    var inArena = RenderEngine.getZoneAt(pp) === 'arena';

    if (!shark.engaged) {
      // idle circling until player enters arena
      shark.angle += dt * 0.25;
      shark.mesh.position.set(
        c.x + Math.cos(shark.angle) * (W.bossArenaRadius - 8),
        c.y + 8 + Math.sin(time * 0.7) * 2,
        c.z + Math.sin(shark.angle) * (W.bossArenaRadius - 8));
      shark.mesh.rotation.y = -shark.angle;
      if (inArena) {
        shark.engaged = true;
        EventBus.emit('boss:engaged');
        EventBus.emit('boss:hp', { hp: shark.hp, max: shark.maxHP });
        EventBus.emit('toast', { text: 'THE SHARK has noticed you!', color: '#ff5e78' });
      }
      return;
    }

    // bait distraction
    var target = pp;
    if (shark.baitT > 0 && shark.baitTarget) {
      shark.baitT -= dt;
      target = shark.baitTarget.mesh.position;
      if (shark.baitT <= 0) shark.baitTarget = null;
    }
    var jaw = shark.mesh.userData.jaw;
    shark.stateT += dt;

    if (shark.state === 'circle') {
      shark.angle += dt * 0.55;
      var goal = new THREE.Vector3(
        target.x + Math.cos(shark.angle) * 16,
        target.y + 3 + Math.sin(time) * 1.5,
        target.z + Math.sin(shark.angle) * 16);
      var to = goal.sub(shark.mesh.position);
      shark.mesh.position.addScaledVector(to.normalize(), Math.min(st.speed * 0.7, to.length()) * dt * 3);
      faceToward(shark.mesh, target, dt, 2.5);
      jaw.rotation.x = 0;
      if (shark.stateT > 3.2) { shark.state = 'telegraph'; shark.stateT = 0; }
    } else if (shark.state === 'telegraph') {
      // TELEGRAPH: jaw opens wide + red flash — player has ~1s to dodge
      jaw.rotation.x = Math.min(0.9, shark.stateT * 2.2);
      faceToward(shark.mesh, target, dt, 4);
      if (!shark._roared) { shark._roared = true; EventBus.emit('boss:telegraph'); } // roar once per jaw-open warning
      if (shark.stateT > 0.55 && !shark._flashed) { shark._flashed = true; flashMesh(shark.mesh, 0x661111); }
      if (shark.stateT > 1.0) {
        shark.state = 'charge'; shark.stateT = 0; shark._flashed = false; shark._roared = false;
        shark.chargeDir = target.clone().sub(shark.mesh.position).normalize();
        shark._hitDone = false;
      }
    } else if (shark.state === 'charge') {
      shark.mesh.position.addScaledVector(shark.chargeDir, st.speed * 2.6 * dt);
      jaw.rotation.x = 0.9;
      // bite check — only against the player (dodge by moving out of path)
      if (!shark._hitDone && shark.mesh.position.distanceTo(pp) < st.attackRange) {
        shark._hitDone = true;
        GameManager.damagePlayer(shark.dmg || st.dmg); // rematch sharks bite harder
      }
      if (shark.stateT > 0.9) { shark.state = 'recover'; shark.stateT = 0; }
    } else if (shark.state === 'recover') {
      jaw.rotation.x = Math.max(0, 0.9 - shark.stateT * 2);
      faceToward(shark.mesh, target, dt, 1.5);
      // drift — vulnerable window
      if (shark.stateT > 1.6) { shark.state = 'circle'; shark.stateT = 0; }
    }

    // keep shark inside arena bubble
    var dx = shark.mesh.position.x - c.x, dz = shark.mesh.position.z - c.z;
    var dd = Math.sqrt(dx * dx + dz * dz);
    var maxR = W.bossArenaRadius + 6;
    if (dd > maxR) {
      shark.mesh.position.x = c.x + dx / dd * maxR;
      shark.mesh.position.z = c.z + dz / dd * maxR;
    }
    var fl = RenderEngine.terrainHeight(shark.mesh.position.x, shark.mesh.position.z) + 3;
    if (shark.mesh.position.y < fl) shark.mesh.position.y = fl;
    if (shark.mesh.position.y > c.y + 20) shark.mesh.position.y = c.y + 20;

    // disengage if player flees far
    if (!inArena && pp.distanceTo(new THREE.Vector3(c.x, c.y, c.z)) > W.bossArenaRadius + 40) {
      shark.engaged = false;
      shark.hp = Math.min(shark.maxHP, shark.hp + 60); // heals a bit
      EventBus.emit('boss:hp', { hp: shark.hp, max: shark.maxHP });
    }
  }

  function faceToward(mesh, target, dt, rate) {
    var to = target.clone().sub(mesh.position);
    var ang = Math.atan2(to.x, to.z);
    var diff = ang - mesh.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    mesh.rotation.y += diff * Math.min(1, dt * rate);
  }

  function updateWorm(dt, pp) {
    if (wormDelay > 0) {
      wormDelay -= dt;
      if (wormDelay <= 0 && !GameManager.state.flags.wormCollected) spawnWorm();
      return;
    }
    if (!worm) return;
    if (!worm.landed) {
      worm.mesh.position.y -= dt * 1.1; // gently floats down
      worm.mesh.rotation.y += dt;
      var fy = RenderEngine.terrainHeight(worm.mesh.position.x, worm.mesh.position.z) + 0.5;
      if (worm.mesh.position.y <= fy) { worm.mesh.position.y = fy; worm.landed = true; }
    } else {
      worm.mesh.position.y += Math.sin(time * 2) * 0.003;
    }
    if (worm.mesh.position.distanceTo(pp) < 2.6) {
      scene.remove(worm.mesh);
      if (worm.beacon) scene.remove(worm.beacon);
      worm = null;
      GameManager.state.flags.wormCollected = true;
      GameManager.addItem('shark_bait', 1);
      EventBus.emit('worm:collected');
      EventBus.emit('toast', { text: 'Unlocked SHARK BAIT (unlimited use)!', color: '#ffd700' });
    }
  }

  function updateBait(dt) {
    if (!bait) return;
    bait.life -= dt;
    // sharks EAT the bait: any shark mouth nearby chews it down fast,
    // shrinking it until it's gone
    var eaters = 0;
    for (var zi = 0; zi < zombies.length; zi++) {
      if (!zombies[zi].dead && zombies[zi].hp > 0 &&
          zombies[zi].mesh.position.distanceTo(bait.mesh.position) < 3.5) eaters++;
    }
    if (shark && shark.hp > 0 && shark.mesh.position.distanceTo(bait.mesh.position) < 8) eaters += 2;
    if (eaters > 0) {
      bait.life -= dt * 2.5 * eaters;
      var shrink = Math.max(0.15, Math.min(1, bait.life / 6));
      bait.mesh.scale.set(0.7 * shrink, 0.7 * shrink, 0.7 * shrink);
    }
    bait.vel.y -= dt * 3; // sinks
    bait.vel.multiplyScalar(Math.max(0, 1 - dt * 1.2));
    bait.mesh.position.addScaledVector(bait.vel, dt);
    var fy = RenderEngine.terrainHeight(bait.mesh.position.x, bait.mesh.position.z) + 0.4;
    if (bait.mesh.position.y < fy) { bait.mesh.position.y = fy; bait.vel.set(0, 0, 0); }
    if (bait.life <= 0) {
      scene.remove(bait.mesh);
      if (shark && shark.baitTarget === bait) { shark.baitTarget = null; shark.baitT = 0; }
      bait = null;
    }
  }

  var _bagFullToastT = 0;
  function updatePickups(dt, pp) {
    _bagFullToastT -= dt;
    for (var i = pickups.length - 1; i >= 0; i--) {
      var p = pickups[i];
      p.t += dt; p.life -= dt;
      p.mesh.rotation.y += dt * 2;
      p.mesh.position.y += Math.sin(p.t * 3) * 0.005;
      var d = p.mesh.position.distanceTo(pp);
      // Bag can't take it? The pickup WAITS instead of being destroyed:
      // no magnet pull, no despawn while you're near, gentle reminder toast.
      var accepts = GameManager.canAccept(p.itemId);
      if (!accepts) {
        if (d < 6) {
          p.life = Math.max(p.life, 30); // don't rot away in front of the player
          if (_bagFullToastT <= 0) {
            _bagFullToastT = 5;
            EventBus.emit('toast', { text: 'Bag full! Craft, equip, or eat something to make room.', color: '#ff8a8a' });
          }
        }
        continue;
      }
      if (d < 6) { // magnet
        p.mesh.position.addScaledVector(pp.clone().sub(p.mesh.position).normalize(), dt * 9);
      }
      if (d < 1.6) {
        if (GameManager.addItem(p.itemId, p.qty)) {
          scene.remove(p.mesh);
          pickups.splice(i, 1);
        }
      } else if (p.life <= 0) {
        scene.remove(p.mesh);
        pickups.splice(i, 1);
      }
    }
  }

  return {
    init: init, update: update,
    getActiveEnemies: getActiveEnemies, damageEnemy: damageEnemy,
    playerAttack: playerAttack, throwBait: throwBait, startRematch: startRematch,
    _qa: { get worm() { return worm; }, get shark() { return shark; }, get bait() { return bait; },
           get pickups() { return pickups; }, get zombies() { return zombies; } }
  };
})();
