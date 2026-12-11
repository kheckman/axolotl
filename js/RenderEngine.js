/* =========================================================================
 * RenderEngine.js — Scene, lighting, biomes, jellyfish, chests, fish
 * -------------------------------------------------------------------------
 * Public API:
 *   RenderEngine.init(container)         -> sets up scene/camera/renderer
 *   RenderEngine.update(dt, playerPos)   -> animates world + fog transitions
 *   RenderEngine.scene / .camera / .renderer
 *   RenderEngine.chests    -> [{id, mesh, lid, pos, opened}]
 *   RenderEngine.fishes    -> [{mesh, ...}] catchable wild fish
 *   RenderEngine.openChest(chest)
 *   RenderEngine.getZoneAt(pos)          -> 'reef'|'abyss'|'arena'
 *   RenderEngine.terrainHeight(x, z)     -> approximate floor y
 * ========================================================================= */

var RenderEngine = (function () {
  'use strict';
  var W = GameData.WORLD;
  var scene, camera, renderer;
  var chests = [], fishes = [], jellies = [], seaweeds = [], particles = null;
  var causticsTex, causticsCanvas, causticsPlane, waterSurface;
  var sunLight, ambient, time = 0;

  var FOG_REEF  = { color: new THREE.Color(0x2e8ba8), near: 10, far: 120 };
  var FOG_ABYSS = { color: new THREE.Color(0x020a18), near: 4,  far: 42 };

  function init(container) {
    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(FOG_REEF.color.clone(), FOG_REEF.near, FOG_REEF.far);
    scene.background = FOG_REEF.color.clone();

    camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 400);
    camera.position.set(0, -8, 0);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // perf: 2.0 was overkill underwater
    // richer color: filmic tone mapping + sRGB output
    if (THREE.sRGBEncoding !== undefined) renderer.outputEncoding = THREE.sRGBEncoding;
    if (THREE.ACESFilmicToneMapping !== undefined) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
    }
    container.appendChild(renderer.domElement);

    window.addEventListener('resize', function () {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });

    buildLights();
    buildTerrain();
    buildWaterSurface();
    buildCaustics();
    buildReef();
    buildAbyss();
    buildJellyfishTrail();
    buildCovesAndTunnels();
    buildBossArena();
    buildChests();
    buildFish();
    buildAmbientFauna();
    buildParticles();
    applyQuality();
  }

  // ---- Ambient ecosystem (decorative): dolphins, turtles, crabs, shrimp,
  // stingrays. Purely atmospheric — they can't be caught or hurt.
  var fauna = [];


  // smooth building block: a scaled, optionally rotated sphere
  // perf: every blob shares ONE unit-sphere geometry
  var _unitSphere = null;
  function unitSphere() {
    if (!_unitSphere) _unitSphere = new THREE.SphereGeometry(1, 12, 9);
    return _unitSphere;
  }
  function blob(g, mat, sx, sy, sz, x, y, z, rx, ry, rz) {
    var m = new THREE.Mesh(unitSphere(), mat);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    if (rx) m.rotation.x = rx; if (ry) m.rotation.y = ry; if (rz) m.rotation.z = rz;
    g.add(m);
    return m;
  }
  var _eyeMat = null;
  function eyeMat() {
    if (!_eyeMat) _eyeMat = new THREE.MeshPhongMaterial({ color: 0x0a1016, shininess: 90 });
    return _eyeMat;
  }

  /* ---- Ambient-fauna modelling kit ---------------------------------------
   * Lathe/loft bodies, painted skins and merged detail clusters shared by the
   * background-wildlife makers below. Nothing here is called at run time: each
   * maker builds its geometry, textures and materials ONCE and caches them on
   * its own function object, so a species pays for its modelling exactly once
   * no matter how many individuals spawn.
   * ---------------------------------------------------------------------- */

  // paint a skin on a canvas -> CanvasTexture
  function paintSkin(w, h, paint, clamp) {
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    paint(cv.getContext('2d'), w, h);
    var t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  }

  // revolve a [z, radius] profile into a body lying along +Z.
  // UV: u=0/.5 flanks, u=.25 back, u=.75 belly; v runs tail -> nose.
  function latheZ(pairs, seg) {
    var pts = [], i;
    for (i = 0; i < pairs.length; i++) {
      pts.push(new THREE.Vector2(pairs[i][1] < 0.004 ? 0.004 : pairs[i][1], pairs[i][0]));
    }
    var g = new THREE.LatheGeometry(pts, seg, Math.PI * 0.5, Math.PI * 2);
    g.rotateX(Math.PI * 0.5);
    return g;
  }

  // revolve a [y, radius] profile about the vertical axis (shells, mantles)
  function latheY(pairs, seg) {
    var pts = [], i;
    for (i = 0; i < pairs.length; i++) {
      pts.push(new THREE.Vector2(pairs[i][1] < 0.004 ? 0.004 : pairs[i][1], pairs[i][0]));
    }
    return new THREE.LatheGeometry(pts, seg, Math.PI * 0.5, Math.PI * 2);
  }

  // loft a tube down a catmull-rom path, radFn(t) giving the radius at t.
  // UV: u along the path, v around it. geo.parameters.path keeps the curve.
  function tubeOf(pts, tubular, radial, radFn) {
    var curve = new THREE.CatmullRomCurve3(pts);
    var g = new THREE.TubeGeometry(curve, tubular, 1, radial, false);
    var pos = g.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3();
    var i, j, k, s;
    for (i = 0; i <= tubular; i++) {
      curve.getPointAt(i / tubular, c);
      s = radFn(i / tubular);
      for (j = 0; j <= radial; j++) {
        k = i * (radial + 1) + j;
        v.set(pos.getX(k), pos.getY(k), pos.getZ(k)).sub(c).multiplyScalar(s).add(c);
        pos.setXYZ(k, v.x, v.y, v.z);
      }
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    return g;
  }

  // a tapered open cylinder between two points, as a mergeParts part
  var _limbGeos = {}, _limbKit = null;
  function limbPart(parts, ax, ay, az, bx, by, bz, r, taper) {
    if (!_limbKit) {
      _limbKit = { up: new THREE.Vector3(0, 1, 0), d: new THREE.Vector3(),
                   q: new THREE.Quaternion(), p: new THREE.Vector3(),
                   s: new THREE.Vector3(), m: new THREE.Matrix4() };
    }
    var k = Math.round((taper == null ? 1 : taper) * 8) / 8;
    if (k < 0.02) k = 0.02;
    if (!_limbGeos[k]) _limbGeos[k] = new THREE.CylinderGeometry(k, 1, 1, 4, 1, true);
    _limbKit.d.set(bx - ax, by - ay, bz - az);
    var len = _limbKit.d.length();
    if (len < 0.0001) return parts;
    _limbKit.q.setFromUnitVectors(_limbKit.up, _limbKit.d.divideScalar(len));
    _limbKit.p.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    _limbKit.s.set(r, len, r);
    parts.push({ geo: _limbGeos[k], matrix: _limbKit.m.compose(_limbKit.p, _limbKit.q, _limbKit.s).clone() });
    return parts;
  }

  // low-poly sphere pool for the little glossy bits (eyes, glints, teeth)
  var _dsph = {};
  function dsph(n) {
    if (!_dsph[n]) _dsph[n] = new THREE.SphereGeometry(1, n, n - 2 < 2 ? 2 : n - 2);
    return _dsph[n];
  }
  var _detailMat = null;
  function detailMat() {
    if (!_detailMat) {
      _detailMat = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 120, specular: 0xb8ccd8 });
    }
    return _detailMat;
  }
  // every small glossy feature of a creature merged into ONE vertex-colored mesh
  function detailGeo(spec) {
    var parts = [], i, s;
    for (i = 0; i < spec.length; i++) {
      s = spec[i];
      parts.push({
        geo: dsph(s.n || 4), color: s.c,
        matrix: partMatrix(s.x, s.y, s.z, s.rx || 0, s.ry || 0, s.rz || 0,
          s.r, s.r * (s.sy == null ? 1 : s.sy), s.r * (s.sz == null ? 1 : s.sz))
      });
    }
    return mergeParts(parts, true);
  }
  // mirrored dark eyeball + catchlight on both flanks
  function eyePair(spec, r, x, y, z, n) {
    var i, sx;
    for (i = 0; i < 2; i++) {
      sx = i ? 1 : -1;
      spec.push({ c: '#0a1017', r: r, x: sx * x, y: y, z: z, n: n || 4 });
      spec.push({ c: '#ffffff', r: r * 0.30, x: sx * (x + r * 0.52),
                  y: y + r * 0.42, z: z + r * 0.40, n: 4 });
    }
    return spec;
  }
  // speckle/mottle wash used by several skins
  function speckle(x, w, h, col, n, sz) {
    x.fillStyle = col;
    for (var i = 0; i < n; i++) x.fillRect(Math.random() * w, Math.random() * h, sz, sz);
  }

  // Bottlenose: a lathed fusiform hull that is SCULPTED after revolving — the
  // melon swells over a low, narrow, slightly flattened rostrum and the
  // tailstock squeezes into a vertical keel — so the silhouette reads as a
  // bottlenose from every angle instead of a torpedo. Every fin is an extruded
  // foil tapered from a thick root to a wafer tip (falcate dorsal, swept
  // pectorals, notched flukes), and the counter-shaded skin is painted with a
  // feathered cape, an eye patch, an eye-to-flipper stripe and the smile.
  function makeDolphin() {
    var C = makeDolphin._c;
    if (!C) {
      C = makeDolphin._c = {};

      // cape half-width (in u, either side of the dorsal midline u=0.25)
      // sampled down the skin map; row 0 is the snout, row 1 the flukes.
      var CAPE = [[0.00, 0.045], [0.12, 0.058], [0.22, 0.076], [0.33, 0.098],
                  [0.45, 0.140], [0.58, 0.126], [0.72, 0.118], [0.86, 0.134],
                  [1.00, 0.172]];
      var capeHW = function (t) {
        var i = 0, a, b, k;
        if (t < 0) t = 0;
        if (t > 1) t = 1;
        while (i < CAPE.length - 2 && t > CAPE[i + 1][0]) i++;
        a = CAPE[i]; b = CAPE[i + 1];
        k = (t - a[0]) / (b[0] - a[0]);
        if (k < 0) k = 0;
        if (k > 1) k = 1;
        k = 0.5 - 0.5 * Math.cos(k * Math.PI);        // smooth, no facets
        return a[1] + (b[1] - a[1]) * k;
      };

      var skin = paintSkin(128, 96, function (x, w, h) {
        var i, k, t, hw, ex, bd, gr;
        gr = x.createLinearGradient(0, 0, w, 0);      // counter-shade across u
        gr.addColorStop(0.00, '#93a7b8'); gr.addColorStop(0.10, '#8497ab');
        gr.addColorStop(0.25, '#7387a0'); gr.addColorStop(0.40, '#8497ab');
        gr.addColorStop(0.50, '#93a7b8'); gr.addColorStop(0.62, '#c2d1dc');
        gr.addColorStop(0.72, '#eaf2f7'); gr.addColorStop(0.78, '#f7fbfd');
        gr.addColorStop(0.88, '#c2d1dc'); gr.addColorStop(1.00, '#93a7b8');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        // dark dorsal cape, feathered onto the flanks in three passes so the
        // boundary is soft — widest over the shoulder, narrow on the snout
        var pass = [[0.036, 'rgba(46,66,90,0.20)'], [0.017, 'rgba(42,60,82,0.32)'],
                    [0.000, 'rgba(45,64,86,0.92)']];
        for (k = 0; k < pass.length; k++) {
          x.fillStyle = pass[k][1];
          x.beginPath();
          for (i = 0; i <= 30; i++) {
            t = i / 30; hw = capeHW(t) + pass[k][0];
            if (i === 0) x.moveTo(w * (0.25 - hw), h * t);
            else x.lineTo(w * (0.25 - hw), h * t);
          }
          for (i = 30; i >= 0; i--) {
            t = i / 30; hw = capeHW(t) + pass[k][0];
            x.lineTo(w * (0.25 + hw), h * t);
          }
          x.closePath(); x.fill();
        }
        for (k = 0; k < 3; k++) {          // pale blaze up the mid-flank
          x.fillStyle = 'rgba(228,240,248,0.15)';
          x.beginPath(); x.ellipse(w * k * 0.5, h * 0.54, w * 0.055, h * 0.21, 0, 0, 7); x.fill();
        }
        // flank furniture: eye patch, eye-to-flipper stripe, the smile.
        // k=0/2 are the two halves of the wrapped left flank, k=1 the right.
        for (k = 0; k < 3; k++) {
          ex = w * (0.005 + k * 0.5); bd = (k === 1) ? 1 : -1;  // bd -> belly
          x.fillStyle = 'rgba(26,38,54,0.62)';
          x.beginPath(); x.ellipse(ex + bd * w * 0.005, h * 0.325, w * 0.031, h * 0.031, 0, 0, 7); x.fill();
          x.fillStyle = 'rgba(214,230,240,0.22)';   // pale lid crease above it
          x.beginPath(); x.ellipse(ex - bd * w * 0.026, h * 0.318, w * 0.016, h * 0.020, 0, 0, 7); x.fill();
          x.strokeStyle = 'rgba(40,58,80,0.40)'; x.lineWidth = 3.4;
          x.beginPath(); x.moveTo(ex + bd * w * 0.007, h * 0.360);
          x.quadraticCurveTo(ex + bd * w * 0.022, h * 0.405, ex + bd * w * 0.054, h * 0.500);
          x.stroke();
          x.strokeStyle = 'rgba(32,46,64,0.55)'; x.lineWidth = 2.2;  // gape
          x.beginPath(); x.moveTo(ex + bd * w * 0.026, h * 0.055);
          x.quadraticCurveTo(ex + bd * w * 0.030, h * 0.220, ex + bd * w * 0.013, h * 0.298);
          x.quadraticCurveTo(ex - bd * w * 0.003, h * 0.316, ex - bd * w * 0.018, h * 0.300);
          x.stroke();                                // ...curling up: the smile
        }
        x.fillStyle = 'rgba(24,36,52,0.72)';         // blowhole, on the midline
        x.beginPath(); x.ellipse(w * 0.25, h * 0.385, w * 0.020, h * 0.012, 0, 0, 7); x.fill();
        x.strokeStyle = 'rgba(238,248,255,0.18)'; x.lineWidth = 1.3;
        for (i = 0; i < 26; i++) {                   // rake marks
          var rx = Math.random() * w, ry = h * 0.34 + Math.random() * h * 0.56;
          x.beginPath(); x.moveTo(rx, ry);
          x.lineTo(rx + 7 + Math.random() * 15, ry + (Math.random() - 0.5) * 5);
          x.stroke();
        }
        speckle(x, w, h, 'rgba(20,32,46,0.08)', 200, 1.6);
      });
      C.skinMat = new THREE.MeshLambertMaterial({ map: skin });
      C.finMat = new THREE.MeshLambertMaterial({ color: 0x3a5068 });

      C.body = latheZ([
        [-1.50, 0.028], [-1.40, 0.058], [-1.28, 0.086], [-1.10, 0.130],
        [-0.85, 0.196], [-0.55, 0.282], [-0.20, 0.356], [0.10, 0.400],
        [0.35, 0.412], [0.60, 0.392], [0.80, 0.352], [0.95, 0.292],
        [1.08, 0.212], [1.18, 0.140], [1.26, 0.108], [1.36, 0.096],
        [1.48, 0.088], [1.60, 0.074], [1.75, 0.020]
      ], 15);
      displaceGeo(C.body, 0.004, 2.6);
      (function (geo) {   // sculpt the surface of revolution into a bottlenose
        var p = geo.attributes.position, i, y, z, xs, ys, yo, t;
        for (i = 0; i < p.count; i++) {
          y = p.getY(i); z = p.getZ(i);
          xs = 0.94; ys = 1; yo = 0;
          if (z > 1.16) {                 // rostrum: wider than tall, set low
            t = Math.min(1, (z - 1.16) / 0.42);
            xs *= 1 + 0.20 * t; ys = 1 - 0.26 * t; yo = -0.055 * t;
          }
          if (z > 0.86 && z < 1.30 && y > 0) {          // melon over the crease
            t = 1 - Math.abs(z - 1.05) / 0.24;
            if (t > 0) ys *= 1 + 0.30 * t;
          }
          if (z < -0.95) {                    // tailstock pressed into a keel
            t = Math.min(1, (-0.95 - z) / 0.50);
            xs *= 1 - 0.34 * t; ys *= 1 + 0.34 * t;
          }
          p.setXYZ(i, p.getX(i) * xs, y * ys + yo, z);
        }
        p.needsUpdate = true;
        geo.computeVertexNormals();
      })(C.body);

      // extruded foil: solid at the root, tapering to a wafer edge at the tip
      // (tipAxis 0 = tip along +y, 1 = tip along |x|)
      function foil(sh, depth, tipAxis, tipLen, bevel) {
        var g = new THREE.ExtrudeGeometry(sh, {
          depth: depth, curveSegments: 3, steps: 1, bevelEnabled: !!bevel,
          bevelSize: depth * 0.34, bevelThickness: depth * 0.34, bevelSegments: 1
        });
        g.translate(0, 0, -depth * 0.5);
        var p = g.attributes.position, i, t;
        for (i = 0; i < p.count; i++) {
          t = Math.abs(tipAxis ? p.getX(i) : p.getY(i)) / tipLen;
          if (t > 1) t = 1;
          p.setZ(i, p.getZ(i) * (1 - 0.78 * t * t));
        }
        p.needsUpdate = true;
        g.computeVertexNormals();
        return g;
      }

      var ds = new THREE.Shape();          // falcate dorsal: swept, concave aft
      ds.moveTo(-0.28, 0.00);
      ds.quadraticCurveTo(-0.10, 0.26, 0.15, 0.45);
      ds.quadraticCurveTo(0.24, 0.44, 0.29, 0.39);
      ds.quadraticCurveTo(0.25, 0.19, 0.36, 0.01);
      ds.quadraticCurveTo(0.04, -0.05, -0.28, 0.00);
      C.dorsal = foil(ds, 0.075, 0, 0.45, true);
      C.dorsal.rotateY(Math.PI / 2);       // shape +x -> aft, +y -> up

      function pecGeo(s) {                 // curved, swept-back flipper
        var ps = new THREE.Shape();
        ps.moveTo(0.00, 0.16);
        ps.quadraticCurveTo(s * 0.22, 0.10, s * 0.44, -0.13);
        ps.quadraticCurveTo(s * 0.38, -0.20, s * 0.29, -0.19);
        ps.quadraticCurveTo(s * 0.14, -0.15, 0.00, -0.06);
        ps.quadraticCurveTo(-s * 0.03, 0.05, 0.00, 0.16);
        var g = foil(ps, 0.055, 1, 0.44, false);
        g.rotateX(-Math.PI / 2);           // shape +y -> forward, +x -> outboard
        return g;
      }
      C.pecR = pecGeo(1); C.pecL = pecGeo(-1);

      var fs = new THREE.Shape();          // twin flukes, notched at the centre
      fs.moveTo(0.00, 0.10);
      fs.quadraticCurveTo(0.22, 0.06, 0.46, -0.10);
      fs.quadraticCurveTo(0.44, -0.17, 0.35, -0.17);
      fs.quadraticCurveTo(0.17, -0.12, 0.00, 0.00);
      fs.quadraticCurveTo(-0.17, -0.12, -0.35, -0.17);
      fs.quadraticCurveTo(-0.44, -0.17, -0.46, -0.10);
      fs.quadraticCurveTo(-0.22, 0.06, 0.00, 0.10);
      C.fluke = foil(fs, 0.062, 1, 0.46, false);
      C.fluke.rotateX(-Math.PI / 2);

      var sp = eyePair([], 0.036, 0.176, 0.020, 1.100, 5);   // small, low, aft
      sp.push({ c: '#1b2734', r: 0.040, sy: 0.34, sz: 0.72, x: 0, y: 0.300, z: 0.950 });
      C.detail = detailGeo(sp);
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.body, C.skinMat));
    var d = new THREE.Mesh(C.dorsal, C.finMat);
    d.position.set(0, 0.33, 0.10); g.add(d);
    var pl = new THREE.Mesh(C.pecL, C.finMat);
    pl.position.set(-0.27, -0.21, 0.62); pl.rotation.z = 0.45; pl.rotation.y = -0.30; g.add(pl);
    var pr = new THREE.Mesh(C.pecR, C.finMat);
    pr.position.set(0.27, -0.21, 0.62); pr.rotation.z = -0.45; pr.rotation.y = 0.30; g.add(pr);
    var tail = new THREE.Group();                       // animated: rotation.x
    tail.position.set(0, 0.00, -1.33);
    tail.add(new THREE.Mesh(C.fluke, C.finMat));
    g.add(tail);
    g.userData.tail = tail;
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Green turtle: displaced lathed carapace painted with a real scute layout
  // (5 vertebral / 8 costal / marginal ring), a domed plastron, a lathed
  // neck-and-head in wrinkled skin, and four flat paddle flippers.
  function makeTurtle() {
    var C = makeTurtle._c;
    if (!C) {
      C = makeTurtle._c = {};
      // carapace map: v=0 at the rim, v=1 at the apex -> rows run bottom-up
      var shellTex = paintSkin(128, 128, function (x, w, h) {
        var i, j;
        x.fillStyle = '#4a7a46'; x.fillRect(0, 0, w, h);
        function cell(cx, cy, cw, ch, fill) {
          x.fillStyle = fill;
          x.beginPath(); x.rect(cx + 1.2, cy + 1.2, cw - 2.4, ch - 2.4); x.fill();
          x.strokeStyle = 'rgba(24,44,26,0.75)'; x.lineWidth = 2.2;
          x.beginPath(); x.rect(cx + 1.2, cy + 1.2, cw - 2.4, ch - 2.4); x.stroke();
          x.strokeStyle = 'rgba(196,178,104,0.30)'; x.lineWidth = 1.4;
          for (var k = 0; k < 4; k++) {   // radiating growth streaks
            x.beginPath();
            x.moveTo(cx + cw * 0.5, cy + ch * 0.5);
            x.lineTo(cx + cw * (0.1 + 0.27 * k), cy + ch * (k % 2 ? 0.12 : 0.88));
            x.stroke();
          }
        }
        for (i = 0; i < 5; i++) cell(i * w / 5, 0, w / 5, h * 0.26, '#5b8a4e');   // vertebral
        for (i = 0; i < 8; i++) cell(i * w / 8, h * 0.26, w / 8, h * 0.40, '#4e7c44'); // costal
        for (i = 0; i < 14; i++) cell(i * w / 14, h * 0.66, w / 14, h * 0.34, '#41682f'); // marginal
        x.fillStyle = 'rgba(20,36,20,0.25)';
        for (i = 0; i < 90; i++) {
          x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 0, 7); x.fill();
        }
        var rim = x.createLinearGradient(0, h, 0, h * 0.7);
        rim.addColorStop(0, 'rgba(12,26,14,0.45)'); rim.addColorStop(1, 'rgba(12,26,14,0)');
        x.fillStyle = rim; x.fillRect(0, h * 0.7, w, h * 0.3);
      });
      // wrinkled skin: polygonal scale cells over an olive base
      var skinTex = paintSkin(96, 96, function (x, w, h) {
        var i, k, cx, cy, rr, a;
        x.fillStyle = '#8faa63'; x.fillRect(0, 0, w, h);
        for (i = 0; i < 70; i++) {
          cx = Math.random() * w; cy = Math.random() * h; rr = 4 + Math.random() * 6;
          x.fillStyle = i % 3 ? 'rgba(120,142,86,0.55)' : 'rgba(72,92,50,0.45)';
          x.beginPath();
          for (k = 0; k < 6; k++) {
            a = k / 6 * Math.PI * 2;
            if (k === 0) x.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
            else x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
          }
          x.closePath(); x.fill();
          x.strokeStyle = 'rgba(50,66,34,0.5)'; x.lineWidth = 1.2; x.stroke();
        }
        speckle(x, w, h, 'rgba(226,232,190,0.25)', 160, 1.5);
      });
      C.shellMat = new THREE.MeshLambertMaterial({ map: shellTex });
      C.skinMat = new THREE.MeshLambertMaterial({ map: skinTex });
      C.finMat = new THREE.MeshLambertMaterial({ map: skinTex, side: THREE.DoubleSide });

      C.shell = latheY([
        [0.00, 0.800], [0.05, 0.786], [0.12, 0.734], [0.20, 0.652],
        [0.27, 0.522], [0.32, 0.352], [0.355, 0.188], [0.37, 0.004]
      ], 14);
      C.shell.scale(0.92, 1, 1.14);
      displaceGeo(C.shell, 0.03, 2.8);

      C.plastron = latheY([
        [-0.15, 0.004], [-0.125, 0.26], [-0.075, 0.50], [-0.026, 0.68], [0.00, 0.775]
      ], 14);
      C.plastron.scale(0.92, 1, 1.14);

      C.head = latheZ([
        [0.58, 0.098], [0.74, 0.132], [0.90, 0.164], [1.03, 0.180],
        [1.13, 0.174], [1.23, 0.144], [1.32, 0.100], [1.38, 0.048], [1.42, 0.010]
      ], 10);

      var ff = new THREE.Shape();                        // fore flipper paddle
      ff.moveTo(0.02, -0.15);
      ff.quadraticCurveTo(0.32, -0.20, 0.58, -0.09);
      ff.quadraticCurveTo(0.70, 0.01, 0.62, 0.10);
      ff.quadraticCurveTo(0.34, 0.11, 0.07, 0.17);
      ff.quadraticCurveTo(-0.02, 0.01, 0.02, -0.15);
      C.fpR = new THREE.ShapeGeometry(ff, 5); C.fpR.rotateX(-Math.PI / 2);
      C.fpL = C.fpR.clone(); C.fpL.scale(-1, 1, 1);

      var rf = new THREE.Shape();                        // hind flipper
      rf.moveTo(0.02, -0.11);
      rf.quadraticCurveTo(0.20, -0.13, 0.33, -0.02);
      rf.quadraticCurveTo(0.30, 0.09, 0.08, 0.14);
      rf.quadraticCurveTo(-0.01, 0.03, 0.02, -0.11);
      C.rpR = new THREE.ShapeGeometry(rf, 4); C.rpR.rotateX(-Math.PI / 2);
      C.rpL = C.rpR.clone(); C.rpL.scale(-1, 1, 1);

      var sp = eyePair([], 0.038, 0.086, 0.132, 1.235, 5);
      sp.push({ c: '#3b4a2a', r: 0.016, x: -0.032, y: 0.075, z: 1.395 });
      sp.push({ c: '#3b4a2a', r: 0.016, x: 0.032, y: 0.075, z: 1.395 });
      sp.push({ c: '#6a7a4a', r: 0.055, sy: 0.5, sz: 1.5, x: 0, y: -0.05, z: -0.92 }); // tail
      C.detail = detailGeo(sp);
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.shell, C.shellMat));
    g.add(new THREE.Mesh(C.plastron, C.skinMat));
    g.add(new THREE.Mesh(C.head, C.skinMat));
    var fl = [], i, m, sx;
    for (i = 0; i < 4; i++) {
      sx = (i % 2) ? 1 : -1;
      if (i < 2) {
        m = new THREE.Mesh(sx < 0 ? C.fpL : C.fpR, C.finMat);
        m.position.set(sx * 0.52, -0.03, 0.42);
        m.rotation.y = sx * 0.34;
      } else {
        m = new THREE.Mesh(sx < 0 ? C.rpL : C.rpR, C.finMat);
        m.position.set(sx * 0.48, -0.05, -0.50);
        m.rotation.y = -sx * 0.42;
      }
      g.add(m); fl.push(m);                              // animated: rotation.z
    }
    g.userData.flippers = fl;
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Reef crab: displaced lathed carapace with a granular painted shell, four
  // pairs of kneed walking legs merged into one mesh, and a lathed cheliped
  // (arm + palm + two fingers) instanced left/right.
  function makeCrab() {
    var C = makeCrab._c;
    if (!C) {
      C = makeCrab._c = {};
      var shellTex = paintSkin(128, 96, function (x, w, h) {
        var i, gr = x.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, '#e0663c'); gr.addColorStop(0.55, '#c94c30'); gr.addColorStop(1, '#93331f');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        for (i = 0; i < 70; i++) {         // mottled blotches
          x.fillStyle = i % 2 ? 'rgba(122,38,20,0.34)' : 'rgba(255,196,150,0.22)';
          x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 3 + Math.random() * 9, 0, 7); x.fill();
        }
        x.fillStyle = 'rgba(255,224,196,0.30)';   // granular tubercles
        for (i = 0; i < 260; i++) {
          x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 0.8 + Math.random() * 1.6, 0, 7); x.fill();
        }
        x.strokeStyle = 'rgba(96,28,14,0.45)'; x.lineWidth = 2.4;
        for (i = 0; i < 5; i++) {          // shallow carapace furrows
          x.beginPath();
          var yy = h * (0.25 + i * 0.13);
          for (var xx = 0; xx <= w; xx += 8) {
            var wy = yy + Math.sin(xx * 0.09 + i) * 4;
            if (xx === 0) x.moveTo(xx, wy); else x.lineTo(xx, wy);
          }
          x.stroke();
        }
        speckle(x, w, h, 'rgba(60,16,8,0.18)', 200, 1.5);
      });
      C.mat = new THREE.MeshLambertMaterial({ map: shellTex });
      C.underMat = new THREE.MeshLambertMaterial({ color: 0xe8b596, side: THREE.DoubleSide });

      C.shell = latheY([
        [0.000, 0.455], [0.050, 0.446], [0.110, 0.418], [0.160, 0.352],
        [0.198, 0.244], [0.222, 0.004]
      ], 14);
      C.shell.scale(1, 1, 0.76);
      displaceGeo(C.shell, 0.05, 3.4);
      C.shell.translate(0, 0.235, 0);
      C.under = new THREE.CircleGeometry(0.44, 14);
      C.under.rotateX(Math.PI / 2); C.under.scale(1, 1, 0.76);
      C.under.translate(0, 0.237, 0);

      // eight kneed legs + two eyestalks in a single merged mesh
      var parts = [], i, zb, kx, kz;
      for (i = 0; i < 4; i++) {
        zb = 0.16 - i * 0.13;
        for (var s = -1; s <= 1; s += 2) {
          kx = s * (0.50 + i * 0.015); kz = zb + s * 0 - i * 0.05;
          limbPart(parts, s * 0.28, 0.24, zb, kx, 0.33, kz + 0.06, 0.036, 0.75);
          limbPart(parts, kx, 0.33, kz + 0.06, s * (0.64 - i * 0.02), 0.0, kz + 0.12 - i * 0.03, 0.027, 0.25);
        }
      }
      limbPart(parts, -0.12, 0.30, 0.20, -0.135, 0.50, 0.215, 0.024, 0.9);
      limbPart(parts, 0.12, 0.30, 0.20, 0.135, 0.50, 0.215, 0.024, 0.9);
      C.legs = mergeParts(parts, false);

      // cheliped: merged arm + lathed palm + two fingers (right side)
      var palm = latheZ([
        [-0.16, 0.020], [-0.06, 0.094], [0.03, 0.096],
        [0.12, 0.072], [0.18, 0.038], [0.21, 0.008]
      ], 7);
      palm.scale(0.72, 1.05, 1);
      var cp = [{ geo: palm, matrix: partMatrix(0.50, 0.30, 0.46, 0, 0.34, 0.12, 1, 1, 1) }];
      limbPart(cp, 0.16, 0.27, 0.12, 0.47, 0.30, 0.34, 0.062, 0.85);
      limbPart(cp, 0.53, 0.265, 0.60, 0.585, 0.245, 0.78, 0.030, 0.22);  // fixed finger
      limbPart(cp, 0.545, 0.335, 0.58, 0.585, 0.285, 0.77, 0.028, 0.22); // dactyl
      C.clawR = mergeParts(cp, false);   // left claw = same geo, mesh scale.x -1

      var sp = eyePair([], 0.048, 0.135, 0.545, 0.215, 5);
      sp.push({ c: '#7b2a16', r: 0.05, sy: 0.4, sz: 0.5, x: 0, y: 0.24, z: 0.30 }); // mouthparts
      C.detail = detailGeo(sp);
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.shell, C.mat));
    g.add(new THREE.Mesh(C.under, C.underMat));
    g.add(new THREE.Mesh(C.legs, C.mat));
    g.add(new THREE.Mesh(C.clawR, C.mat));
    var cl = new THREE.Mesh(C.clawR, C.mat);
    cl.scale.x = -1; g.add(cl);
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Cleaner shrimp: one lofted, arched, tapered abdomen (the classic shrimp
  // curl) with painted segment bands, a scalloped tail fan, and merged
  // antennae + pereiopods.
  function makeShrimp() {
    var C = makeShrimp._c;
    if (!C) {
      C = makeShrimp._c = {};
      // u runs tail -> rostrum, so segment joints are vertical lines
      var tex = paintSkin(96, 48, function (x, w, h) {
        var i;
        x.fillStyle = '#ffc0c8'; x.fillRect(0, 0, w, h);
        var gr = x.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, 'rgba(255,255,255,0.35)');
        gr.addColorStop(0.5, 'rgba(255,120,140,0.0)');
        gr.addColorStop(1, 'rgba(196,60,90,0.30)');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        for (i = 0; i < 7; i++) {          // segment joints
          x.strokeStyle = 'rgba(190,52,84,0.55)'; x.lineWidth = 3;
          x.beginPath(); x.moveTo(i * w / 7 + 3, 0); x.lineTo(i * w / 7 + 3, h); x.stroke();
          x.strokeStyle = 'rgba(255,255,255,0.45)'; x.lineWidth = 1.6;
          x.beginPath(); x.moveTo(i * w / 7 + 6, 0); x.lineTo(i * w / 7 + 6, h); x.stroke();
        }
        x.strokeStyle = 'rgba(232,74,110,0.5)'; x.lineWidth = 2;   // lateral stripe
        x.beginPath(); x.moveTo(0, h * 0.42); x.lineTo(w, h * 0.42); x.stroke();
        speckle(x, w, h, 'rgba(255,255,255,0.30)', 90, 1.4);
      });
      C.mat = new THREE.MeshLambertMaterial({
        map: tex, transparent: true, opacity: 0.92,
        emissive: 0x4d1424, emissiveIntensity: 0.3
      });
      C.finMat = new THREE.MeshLambertMaterial({
        color: 0xffd2dc, transparent: true, opacity: 0.6, side: THREE.DoubleSide
      });

      C.body = tubeOf([
        new THREE.Vector3(0, 0.045, -0.175),
        new THREE.Vector3(0, 0.075, -0.105),
        new THREE.Vector3(0, 0.078, -0.02),
        new THREE.Vector3(0, 0.052, 0.07),
        new THREE.Vector3(0, 0.018, 0.135),
        new THREE.Vector3(0, 0.006, 0.185)
      ], 10, 6, function (t) {
        return 0.014 + 0.062 * Math.sin(Math.PI * Math.pow(t * 0.84 + 0.10, 1.45));
      });

      var fan = new THREE.Shape();                 // uropods + telson
      fan.moveTo(0, 0.02);
      fan.quadraticCurveTo(0.06, -0.02, 0.075, -0.10);
      fan.quadraticCurveTo(0.035, -0.09, 0.022, -0.12);
      fan.quadraticCurveTo(0.0, -0.09, -0.022, -0.12);
      fan.quadraticCurveTo(-0.035, -0.09, -0.075, -0.10);
      fan.quadraticCurveTo(-0.06, -0.02, 0, 0.02);
      C.fan = new THREE.ShapeGeometry(fan, 4);
      C.fan.rotateX(-Math.PI / 2 - 0.5);

      var parts = [], i;
      limbPart(parts, -0.014, 0.055, 0.15, -0.05, 0.10, 0.34, 0.005, 0.4);  // antennae
      limbPart(parts, 0.014, 0.055, 0.15, 0.05, 0.11, 0.33, 0.005, 0.4);
      limbPart(parts, -0.02, 0.05, 0.11, -0.045, 0.09, 0.19, 0.004, 0.5);
      limbPart(parts, 0.02, 0.05, 0.11, 0.045, 0.09, 0.19, 0.004, 0.5);
      for (i = 0; i < 3; i++) {                                             // pereiopods
        limbPart(parts, -0.02, 0.045, 0.06 - i * 0.05, -0.045, 0.0, 0.04 - i * 0.05, 0.005, 0.4);
        limbPart(parts, 0.02, 0.045, 0.06 - i * 0.05, 0.045, 0.0, 0.04 - i * 0.05, 0.005, 0.4);
      }
      C.limbs = mergeParts(parts, false);

      C.detail = eyePair([], 0.019, 0.032, 0.078, 0.108, 4);
      C.detail = detailGeo(C.detail);
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.body, C.mat));
    var f = new THREE.Mesh(C.fan, C.finMat);
    f.position.set(0, 0.055, -0.185); g.add(f);
    g.add(new THREE.Mesh(C.limbs, C.mat));
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Stingray: each wing is a cambered two-layer "pillow" — a dorsal sheet and
  // a ventral sheet lofted from the same outline, UV'd into opposite halves of
  // one skin so the top is spotted grey and the underside creamy white. Wings
  // pivot at the midline so rotation.z is a true flap.
  function makeStingray() {
    var C = makeStingray._c;
    if (!C) {
      C = makeStingray._c = {};
      // top half of the map = dorsal, bottom half = ventral
      var tex = paintSkin(128, 128, function (x, w, h) {
        var i, cx, cy, rr;
        var gr = x.createLinearGradient(0, 0, w, 0);
        gr.addColorStop(0, '#4f5f6d'); gr.addColorStop(0.6, '#6d7f8c'); gr.addColorStop(1, '#8b9aa2');
        x.fillStyle = gr; x.fillRect(0, 0, w, h * 0.5);
        for (i = 0; i < 60; i++) {          // mottled dorsal
          x.fillStyle = i % 2 ? 'rgba(40,52,62,0.35)' : 'rgba(160,176,186,0.22)';
          x.beginPath(); x.arc(Math.random() * w, Math.random() * h * 0.5, 3 + Math.random() * 8, 0, 7); x.fill();
        }
        for (i = 0; i < 34; i++) {          // pale ocelli
          cx = Math.random() * w; cy = 4 + Math.random() * (h * 0.5 - 8); rr = 2 + Math.random() * 4;
          x.fillStyle = 'rgba(206,220,228,0.75)';
          x.beginPath(); x.arc(cx, cy, rr, 0, 7); x.fill();
          x.strokeStyle = 'rgba(28,38,48,0.5)'; x.lineWidth = 1.4;
          x.beginPath(); x.arc(cx, cy, rr + 1.4, 0, 7); x.stroke();
        }
        var vg = x.createLinearGradient(0, h * 0.5, 0, h);
        vg.addColorStop(0, '#f2eee2'); vg.addColorStop(1, '#dcd6c4');
        x.fillStyle = vg; x.fillRect(0, h * 0.5, w, h * 0.5);
        x.strokeStyle = 'rgba(150,140,120,0.5)'; x.lineWidth = 2.6;
        for (i = 0; i < 5; i++) {           // gill slits on the underside
          x.beginPath();
          x.moveTo(6 + i * 3, h * 0.60 + i * 6);
          x.quadraticCurveTo(14 + i * 3, h * 0.63 + i * 6, 22 + i * 3, h * 0.60 + i * 6);
          x.stroke();
        }
        speckle(x, w, h * 0.5, 'rgba(24,34,44,0.12)', 180, 1.5);
      });
      C.mat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
      C.bodyMat = new THREE.MeshLambertMaterial({ map: tex });

      var ws = new THREE.Shape();            // right wing outline (shape y -> -z)
      ws.moveTo(0.02, -0.92);
      ws.bezierCurveTo(0.46, -0.82, 0.92, -0.42, 1.08, 0.06);
      ws.quadraticCurveTo(0.78, 0.36, 0.32, 0.78);
      ws.quadraticCurveTo(0.15, 0.80, 0.02, 0.66);
      ws.lineTo(0.02, -0.92);
      var flat = new THREE.ShapeGeometry(ws, 7);
      flat.rotateX(-Math.PI / 2);

      function sheet(sgn) {                  // camber + thickness + UV half
        var geo = flat.clone();
        var p = geo.attributes.position, uv = geo.attributes.uv;
        var i, xx, zz, u, th, camb, vv;
        for (i = 0; i < p.count; i++) {
          xx = p.getX(i); zz = p.getZ(i);
          u = Math.abs(xx) / 1.08; if (u > 1) u = 1;
          th = 0.085 * (1 - u * u) * Math.max(0, 1 - Math.abs(zz) / 1.05);
          camb = 0.05 * (1 - u) - 0.14 * u * u * u;
          p.setY(i, camb + sgn * th);
          vv = (0.9 - zz) / 1.8; if (vv < 0) vv = 0; if (vv > 1) vv = 1;
          uv.setXY(i, 0.03 + 0.92 * u, sgn > 0 ? 0.52 + 0.46 * vv : 0.02 + 0.46 * vv);
        }
        p.needsUpdate = true; uv.needsUpdate = true;
        geo.computeVertexNormals();
        return geo;
      }
      var idm = partMatrix(0, 0, 0, 0, 0, 0, 1, 1, 1);
      C.wingR = mergeParts([{ geo: sheet(1), matrix: idm }, { geo: sheet(-1), matrix: idm }], false);
      C.wingL = C.wingR.clone(); C.wingL.scale(-1, 1, 1);

      C.body = latheZ([
        [-0.72, 0.030], [-0.50, 0.100], [-0.25, 0.168], [0.05, 0.200],
        [0.35, 0.184], [0.60, 0.130], [0.78, 0.070], [0.90, 0.016]
      ], 10);
      C.body.scale(1.55, 0.52, 1);

      C.tail = latheZ([
        [-1.92, 0.004], [-1.60, 0.018], [-1.20, 0.030], [-0.85, 0.048], [-0.55, 0.080]
      ], 6);

      var sp = [];
      sp.push({ c: '#0a1017', r: 0.045, sy: 0.8, x: -0.125, y: 0.135, z: 0.52, n: 5 });
      sp.push({ c: '#0a1017', r: 0.045, sy: 0.8, x: 0.125, y: 0.135, z: 0.52, n: 5 });
      sp.push({ c: '#ffffff', r: 0.015, x: -0.145, y: 0.165, z: 0.545 });
      sp.push({ c: '#ffffff', r: 0.015, x: 0.145, y: 0.165, z: 0.545 });
      sp.push({ c: '#2a3640', r: 0.05, sy: 0.32, sz: 0.7, x: -0.16, y: 0.115, z: 0.33 }); // spiracles
      sp.push({ c: '#2a3640', r: 0.05, sy: 0.32, sz: 0.7, x: 0.16, y: 0.115, z: 0.33 });
      sp.push({ c: '#3d3527', r: 0.038, sy: 0.35, sz: 4.2, x: 0, y: 0.03, z: -1.08 });    // barb
      C.detail = detailGeo(sp);
    }

    var g = new THREE.Group();
    var wl = new THREE.Mesh(C.wingL, C.mat);   // animated: rotation.z (opposed)
    var wr = new THREE.Mesh(C.wingR, C.mat);
    g.add(wl); g.add(wr);
    g.userData.wings = [wl, wr];
    g.add(new THREE.Mesh(C.body, C.bodyMat));
    var t = new THREE.Mesh(C.tail, C.bodyMat);
    t.position.y = 0.04; t.rotation.x = 0.08; g.add(t);
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Seahorse: ONE lofted tube runs from the curled prehensile tail up through
  // the S-bent trunk to the neck, tapered along the way; the painted skin gives
  // the bony rings and tubercles. Horse head is a separate lathe with a
  // coronet, plus a fanned dorsal fin. Four cached colour morphs.
  function makeSeahorse() {
    var C = makeSeahorse._c;
    if (!C) {
      C = makeSeahorse._c = {};
      // u runs tail -> neck, so the bony rings are vertical bands
      var tex = paintSkin(128, 64, function (x, w, h) {
        var i, k;
        x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
        for (i = 0; i < 20; i++) {
          var bx = i * w / 20;
          x.fillStyle = 'rgba(120,86,40,0.20)';
          x.beginPath(); x.rect(bx, 0, w / 40, h); x.fill();
          x.strokeStyle = 'rgba(96,66,28,0.42)'; x.lineWidth = 1.6;
          x.beginPath(); x.moveTo(bx, 0); x.lineTo(bx, h); x.stroke();
          for (k = 0; k < 3; k++) {           // bony tubercles along each ring
            x.fillStyle = 'rgba(255,246,220,0.75)';
            x.beginPath(); x.arc(bx + w / 60, h * (0.2 + k * 0.3), 1.8, 0, 7); x.fill();
            x.fillStyle = 'rgba(90,62,26,0.30)';
            x.beginPath(); x.arc(bx + w / 60, h * (0.2 + k * 0.3) + 1.6, 1.6, 0, 7); x.fill();
          }
        }
        var gr = x.createLinearGradient(0, 0, 0, h);   // belly highlight
        gr.addColorStop(0, 'rgba(80,54,20,0.24)');
        gr.addColorStop(0.5, 'rgba(255,255,255,0.30)');
        gr.addColorStop(1, 'rgba(80,54,20,0.24)');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        speckle(x, w, h, 'rgba(255,255,255,0.35)', 120, 1.4);
      });
      var hues = [0xffb347, 0xff7f9c, 0xa8e46a, 0x7fd4ff];
      C.mats = []; C.fins = [];
      for (var q = 0; q < hues.length; q++) {
        C.mats.push(new THREE.MeshLambertMaterial({ color: hues[q], map: tex }));
        C.fins.push(new THREE.MeshLambertMaterial({
          color: hues[q], transparent: true, opacity: 0.62, side: THREE.DoubleSide
        }));
      }

      C.body = tubeOf([
        new THREE.Vector3(0, 0.055, 0.075),   // curled tail tip
        new THREE.Vector3(0, -0.015, 0.045),
        new THREE.Vector3(0, -0.030, -0.055),
        new THREE.Vector3(0, 0.045, -0.105),
        new THREE.Vector3(0, 0.145, -0.075),
        new THREE.Vector3(0, 0.235, 0.010),
        new THREE.Vector3(0, 0.345, 0.075),
        new THREE.Vector3(0, 0.465, 0.070),
        new THREE.Vector3(0, 0.570, 0.010),
        new THREE.Vector3(0, 0.640, -0.055)
      ], 20, 7, function (t) {
        return 0.019 + 0.070 * Math.sin(Math.PI * Math.pow(t * 0.86 + 0.075, 1.25));
      });

      C.head = latheZ([
        [-0.11, 0.020], [-0.055, 0.072], [0.000, 0.090], [0.050, 0.084],
        [0.090, 0.054], [0.130, 0.032], [0.230, 0.027], [0.265, 0.008]
      ], 9);

      var cor = new THREE.Shape();            // coronet
      cor.moveTo(-0.05, 0); cor.lineTo(-0.02, 0.075);
      cor.lineTo(0.005, 0.035); cor.lineTo(0.035, 0.09);
      cor.lineTo(0.055, 0.01); cor.lineTo(-0.05, 0);
      C.coronet = new THREE.ShapeGeometry(cor, 2);
      C.coronet.rotateY(Math.PI / 2);

      var dor = new THREE.Shape();            // dorsal fan (shape x -> -z: aft)
      dor.moveTo(0.0, -0.10);
      dor.quadraticCurveTo(0.10, -0.05, 0.115, 0.05);
      dor.quadraticCurveTo(0.06, 0.06, 0.02, 0.115);
      dor.quadraticCurveTo(-0.01, 0.05, 0.0, -0.10);
      C.dorsal = new THREE.ShapeGeometry(dor, 5);
      C.dorsal.rotateY(Math.PI / 2);

      var pec = new THREE.Shape();
      pec.moveTo(0, 0); pec.quadraticCurveTo(0.05, 0.05, 0.10, 0.02);
      pec.quadraticCurveTo(0.06, -0.03, 0, 0);
      var pg = new THREE.ShapeGeometry(pec, 3);
      C.pecs = mergeParts([
        { geo: pg, matrix: partMatrix(0.05, 0.61, 0.0, 0, 0.9, 0.3, 1, 1, 1) },
        { geo: pg, matrix: partMatrix(-0.05, 0.61, 0.0, 0, Math.PI - 0.9, -0.3, -1, 1, 1) }
      ], false);

      var sp = eyePair([], 0.030, 0.062, 0.735, 0.020, 5);
      C.detail = detailGeo(sp);
    }

    var k = Math.floor(Math.random() * C.mats.length);
    var mat = C.mats[k], fin = C.fins[k];
    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.body, mat));
    var hd = new THREE.Mesh(C.head, mat);
    hd.position.set(0, 0.715, -0.035); hd.rotation.x = -0.42; g.add(hd);
    var co = new THREE.Mesh(C.coronet, fin);
    co.position.set(0, 0.775, -0.06); g.add(co);
    var df = new THREE.Mesh(C.dorsal, fin);
    df.position.set(0, 0.335, -0.02); g.add(df);
    g.add(new THREE.Mesh(C.pecs, fin));
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Octopus: lumpy displaced lathed mantle over a lofted arm crown. Two cached
  // arm curls are instanced eight times with per-animal jitter, and the arm
  // skin carries two painted rows of suckers along its underside.
  function makeOctopus() {
    var C = makeOctopus._c;
    if (!C) {
      C = makeOctopus._c = {};
      var mantleTex = paintSkin(96, 96, function (x, w, h) {
        var i;
        var gr = x.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, '#8c47ae'); gr.addColorStop(0.6, '#b06ad0'); gr.addColorStop(1, '#c98ddb');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        for (i = 0; i < 80; i++) {          // chromatophore blotches
          x.fillStyle = i % 3 ? 'rgba(74,22,102,0.34)' : 'rgba(236,190,246,0.26)';
          x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 2 + Math.random() * 7, 0, 7); x.fill();
        }
        for (i = 0; i < 120; i++) {         // raised papillae
          var px = Math.random() * w, py = Math.random() * h, pr = 1 + Math.random() * 2;
          x.fillStyle = 'rgba(246,214,255,0.42)';
          x.beginPath(); x.arc(px, py, pr, 0, 7); x.fill();
          x.fillStyle = 'rgba(56,14,80,0.36)';
          x.beginPath(); x.arc(px + 0.9, py + 1.2, pr * 0.8, 0, 7); x.fill();
        }
      });
      // arm map: u along the arm, v around it -> sucker rows are horizontal
      var armTex = paintSkin(128, 48, function (x, w, h) {
        var i, r;
        var gr = x.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, '#8548a8'); gr.addColorStop(0.35, '#b26ed2');
        gr.addColorStop(0.65, '#e0b4e8'); gr.addColorStop(1, '#8548a8');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        for (i = 0; i < 26; i++) {          // two staggered sucker rows
          r = 3.4 - i * 0.09;
          var sx = 4 + i * (w - 8) / 26;
          x.fillStyle = 'rgba(255,236,248,0.85)';
          x.beginPath(); x.arc(sx, h * 0.56, r, 0, 7); x.fill();
          x.beginPath(); x.arc(sx + w / 52, h * 0.74, r * 0.85, 0, 7); x.fill();
          x.fillStyle = 'rgba(120,54,150,0.55)';
          x.beginPath(); x.arc(sx, h * 0.56, r * 0.45, 0, 7); x.fill();
          x.beginPath(); x.arc(sx + w / 52, h * 0.74, r * 0.38, 0, 7); x.fill();
        }
        speckle(x, w, h, 'rgba(70,20,96,0.20)', 140, 1.5);
      });
      C.mantleMat = new THREE.MeshLambertMaterial({ map: mantleTex });
      C.armMat = new THREE.MeshLambertMaterial({ map: armTex });

      C.mantle = latheY([
        [0.10, 0.300], [0.20, 0.398], [0.34, 0.452], [0.50, 0.440],
        [0.64, 0.378], [0.78, 0.278], [0.88, 0.158], [0.93, 0.004]
      ], 13);
      displaceGeo(C.mantle, 0.045, 3.0);
      C.skirt = new THREE.CircleGeometry(0.30, 13);
      C.skirt.rotateX(Math.PI / 2); C.skirt.translate(0, 0.10, 0);

      function armGeo(s) {
        return tubeOf([
          new THREE.Vector3(0.14, 0.30, 0),
          new THREE.Vector3(0.33, 0.17, s * 0.06),
          new THREE.Vector3(0.51, 0.075, s * 0.13),
          new THREE.Vector3(0.66, 0.030, s * 0.07),
          new THREE.Vector3(0.78, 0.075, -s * 0.05)
        ], 7, 5, function (t) { return 0.088 * (1 - t * 0.84); });
      }
      C.arm0 = armGeo(1); C.arm1 = armGeo(-1);

      var sp = [];
      sp.push({ c: '#e8d79a', r: 0.085, sy: 0.85, x: -0.185, y: 0.60, z: 0.25, n: 6 });
      sp.push({ c: '#e8d79a', r: 0.085, sy: 0.85, x: 0.185, y: 0.60, z: 0.25, n: 6 });
      sp.push({ c: '#08090c', r: 0.055, sy: 0.32, sz: 0.6, x: -0.20, y: 0.60, z: 0.30, n: 5 });
      sp.push({ c: '#08090c', r: 0.055, sy: 0.32, sz: 0.6, x: 0.20, y: 0.60, z: 0.30, n: 5 });
      sp.push({ c: '#ffffff', r: 0.022, x: -0.215, y: 0.645, z: 0.315 });
      sp.push({ c: '#ffffff', r: 0.022, x: 0.215, y: 0.645, z: 0.315 });
      C.detail = detailGeo(sp);
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.mantle, C.mantleMat));
    g.add(new THREE.Mesh(C.skirt, C.mantleMat));
    for (var i = 0; i < 8; i++) {
      var a = new THREE.Mesh(i % 2 ? C.arm1 : C.arm0, C.armMat);
      a.rotation.y = (i / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
      var s = 0.9 + Math.random() * 0.22;
      a.scale.set(s, 0.9 + Math.random() * 0.2, s);
      g.add(a);
    }
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Sea snail: the shell is a genuine logarithmic spiral — a tube lofted down
  // 2.2 whorls with both the coil radius and the tube radius growing — so the
  // whorl seam and spire read correctly from any angle. Painted spiral bands
  // run along the whorl; a lathed muscular foot glides beneath it.
  function makeSnail() {
    var C = makeSnail._c;
    if (!C) {
      C = makeSnail._c = {};
      // u runs along the whorl, v around the tube -> bands are horizontal
      var shellTex = paintSkin(128, 64, function (x, w, h) {
        var i;
        var gr = x.createLinearGradient(0, 0, 0, h);
        gr.addColorStop(0, '#b87c42'); gr.addColorStop(0.4, '#e8bb7e');
        gr.addColorStop(0.75, '#c9924f'); gr.addColorStop(1, '#8f6030');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        var bands = [0.18, 0.36, 0.58, 0.82];
        for (i = 0; i < bands.length; i++) {   // spiral colour bands
          x.fillStyle = i % 2 ? 'rgba(96,54,20,0.55)' : 'rgba(250,226,180,0.55)';
          x.beginPath(); x.rect(0, h * bands[i], w, h * 0.075); x.fill();
        }
        x.strokeStyle = 'rgba(88,50,18,0.30)'; x.lineWidth = 1.4;
        for (i = 0; i < 40; i++) {             // growth lines across the whorl
          var gx = i * w / 40 + Math.random() * 2;
          x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx + 2.5, h); x.stroke();
        }
        speckle(x, w, h, 'rgba(255,240,210,0.28)', 130, 1.5);
      });
      C.shellMat = new THREE.MeshLambertMaterial({ map: shellTex });
      C.bodyMat = new THREE.MeshLambertMaterial({
        color: 0xd8c4a2, map: organicTexture('#d8c4a2', 'rgba(120,96,60,0.35)', 'pores')
      });

      var pts = [], i, t, a, rr;
      for (i = 0; i <= 13; i++) {
        t = i / 13;
        a = t * Math.PI * 4.4;
        rr = 0.016 * Math.exp(a * 0.179);
        pts.push(new THREE.Vector3(0.125 * (1 - t) - 0.02, Math.cos(a) * rr, Math.sin(a) * rr));
      }
      C.shell = tubeOf(pts, 22, 7, function (u) { return 0.010 + 0.096 * Math.pow(u, 1.45); });
      C.shell.rotateY(-0.55);
      C.shell.translate(0, 0.235, -0.06); // seated ON the foot, not hovering

      C.foot = latheZ([
        [-0.30, 0.028], [-0.19, 0.098], [-0.02, 0.140], [0.16, 0.136],
        [0.30, 0.104], [0.40, 0.052], [0.44, 0.010]
      ], 9);
      C.foot.scale(1, 0.60, 1);
      C.foot.translate(0, 0.082, 0);

      var parts = [];
      limbPart(parts, -0.055, 0.13, 0.34, -0.075, 0.275, 0.44, 0.014, 0.85);  // optic
      limbPart(parts, 0.055, 0.13, 0.34, 0.075, 0.275, 0.44, 0.014, 0.85);
      limbPart(parts, -0.05, 0.10, 0.36, -0.085, 0.075, 0.46, 0.010, 0.4);    // sensory
      limbPart(parts, 0.05, 0.10, 0.36, 0.085, 0.075, 0.46, 0.010, 0.4);
      C.stalks = mergeParts(parts, false);

      C.detail = detailGeo(eyePair([], 0.024, 0.077, 0.288, 0.448, 4));
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.shell, C.shellMat));
    g.add(new THREE.Mesh(C.foot, C.bodyMat));
    g.add(new THREE.Mesh(C.stalks, C.bodyMat));
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Pufferfish: a lathed EGG (blunt-nosed, fat forward, faintly flattened) —
  // origin dead centre so the whole-group puff-up scale stays symmetric — wearing
  // a field of ~38 fibonacci-placed spines, each thin and sharply tapered and all
  // merged into one mesh. The face is built forward: big gold eyes bulging off
  // the cheeks, a pouty little beak, pinprick nostrils. Skin is painted sandy-
  // olive over the back with dark rounded spots, fading to a creamy belly.
  function makePuffer() {
    var C = makePuffer._c;
    if (!C) {
      C = makePuffer._c = {};
      // u: 0/0.5 flanks, 0.25 back, 0.75 belly.  row 0 = snout, row 1 = tail.
      var tex = paintSkin(128, 96, function (x, w, h) {
        var i, k, cx, cy, rr, ex, gr;
        gr = x.createLinearGradient(0, 0, w, 0);
        gr.addColorStop(0.00, '#c3ae5d'); gr.addColorStop(0.12, '#a3913f');
        gr.addColorStop(0.25, '#8a7c3a'); gr.addColorStop(0.38, '#a3913f');
        gr.addColorStop(0.50, '#c3ae5d'); gr.addColorStop(0.62, '#e4d69b');
        gr.addColorStop(0.74, '#f7f0d8'); gr.addColorStop(0.80, '#fbf7e6');
        gr.addColorStop(0.90, '#e4d69b'); gr.addColorStop(1.00, '#c3ae5d');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        gr = x.createLinearGradient(0, 0, 0, h);      // saddle: darker aft-top
        gr.addColorStop(0.0, 'rgba(96,84,34,0.00)'); gr.addColorStop(0.45, 'rgba(96,84,34,0.18)');
        gr.addColorStop(1.0, 'rgba(78,68,26,0.34)');
        x.fillStyle = gr; x.fillRect(w * 0.10, 0, w * 0.30, h);
        for (i = 0; i < 70; i++) {         // dark rounded spots, back-weighted
          cx = Math.random() * w; cy = Math.random() * h;
          if (cx > w * 0.62 && cx < w * 0.90 && Math.random() < 0.88) continue;
          rr = 2.2 + Math.random() * 5.0;
          if (cx > w * 0.10 && cx < w * 0.40) rr *= 1.25;
          x.fillStyle = 'rgba(48,38,12,0.60)';
          x.beginPath(); x.arc(cx, cy, rr, 0, 7); x.fill();
          x.fillStyle = 'rgba(24,18,4,0.30)';        // soft core
          x.beginPath(); x.arc(cx, cy, rr * 0.52, 0, 7); x.fill();
        }
        for (i = 0; i < 120; i++) {        // pale speckles between the spots
          x.fillStyle = 'rgba(255,250,214,0.38)';
          x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 0.8 + Math.random() * 1.7, 0, 7); x.fill();
        }
        for (k = 0; k < 2; k++) {          // eye ring: dark socket + pale rim
          ex = k ? w * 0.416 : w * 0.084;
          x.fillStyle = 'rgba(58,44,10,0.34)';
          x.beginPath(); x.arc(ex, h * 0.350, w * 0.070, 0, 7); x.fill();
          x.strokeStyle = 'rgba(252,244,206,0.45)'; x.lineWidth = 3;
          x.beginPath(); x.arc(ex, h * 0.350, w * 0.062, 0, 7); x.stroke();
        }
        speckle(x, w, h, 'rgba(70,54,12,0.14)', 180, 1.6);
      });
      C.mat = new THREE.MeshLambertMaterial({ map: tex });
      C.spikeMat = new THREE.MeshLambertMaterial({ color: 0xf2e5b4 });
      C.finMat = new THREE.MeshLambertMaterial({
        color: 0xf0dc86, transparent: true, opacity: 0.80, side: THREE.DoubleSide
      });

      C.body = latheZ([
        [-0.40, 0.030], [-0.35, 0.085], [-0.28, 0.160], [-0.18, 0.245],
        [-0.06, 0.310], [0.06, 0.340], [0.16, 0.345], [0.24, 0.330],
        [0.30, 0.296], [0.35, 0.240], [0.39, 0.160], [0.42, 0.080],
        [0.44, 0.020]
      ], 15);
      C.body.scale(1.02, 0.93, 1);          // ovoid, not a beach ball
      displaceGeo(C.body, 0.010, 4.0);

      var cone = new THREE.ConeGeometry(1, 1, 4, 1, true);
      var parts = [], up = new THREE.Vector3(0, 1, 0);
      var d = new THREE.Vector3(), q = new THREE.Quaternion();
      var pv = new THREE.Vector3(), sv = new THREE.Vector3(), mm = new THREE.Matrix4();
      var i, N = 68, len;         // -> 40 spines survive the face/belly/fin cuts
      for (i = 0; i < N; i++) {            // fibonacci spine field
        var yy = 1 - (i + 0.5) / N * 2;
        var rad = Math.sqrt(Math.max(0, 1 - yy * yy));
        var th = i * 2.39996;
        d.set(Math.cos(th) * rad, yy, Math.sin(th) * rad).normalize();
        if (d.z > 0.60) continue;          // the face stays clear
        if (d.y < -0.74) continue;         // smooth belly to sit on
        if (Math.abs(d.x) > 0.86 && Math.abs(d.y) < 0.34) continue;  // fin roots
        q.setFromUnitVectors(up, d);
        len = 0.20 * (0.78 + 0.36 * (0.5 + 0.5 * Math.sin(i * 1.7)));
        if (d.z > 0.25) len *= 0.74;       // shorter around the cheeks
        // seat the base on the hull, then let the spine stand proud of it
        pv.set(d.x * 0.318, d.y * 0.286, d.z * 0.348).addScaledVector(d, len * 0.46);
        sv.set(0.026, len, 0.026);
        parts.push({ geo: cone, matrix: mm.compose(pv, q, sv).clone() });
      }
      C.spikes = mergeParts(parts, false);

      var pf = new THREE.Shape();          // pectoral: little rounded fan
      pf.moveTo(0, 0.05);
      pf.quadraticCurveTo(0.11, 0.08, 0.19, 0.03);
      pf.quadraticCurveTo(0.20, -0.04, 0.14, -0.07);
      pf.quadraticCurveTo(0.05, -0.08, 0, -0.04);
      pf.quadraticCurveTo(-0.02, 0.00, 0, 0.05);
      C.pecR = new THREE.ShapeGeometry(pf, 3);
      C.pecL = C.pecR.clone(); C.pecL.scale(-1, 1, 1);

      var cf = new THREE.Shape();          // caudal (shape x -> -z, so it trails)
      cf.moveTo(0, 0.04);
      cf.quadraticCurveTo(0.11, 0.10, 0.22, 0.16);
      cf.quadraticCurveTo(0.15, 0.00, 0.22, -0.15);
      cf.quadraticCurveTo(0.11, -0.09, 0, -0.04);
      var cg = new THREE.ShapeGeometry(cf, 3);
      cg.rotateY(Math.PI / 2);
      C.caudal = cg;

      var sf = new THREE.Shape();          // dorsal + anal pair
      sf.moveTo(0, 0);
      sf.quadraticCurveTo(0.05, 0.06, 0.12, 0.11);
      sf.quadraticCurveTo(0.09, 0.03, 0.12, -0.01);
      sf.lineTo(0, 0);
      var sg = new THREE.ShapeGeometry(sf, 3);
      sg.rotateY(Math.PI / 2);
      C.small = mergeParts([
        { geo: sg, matrix: partMatrix(0, 0.20, -0.12, 0, 0, 0, 1, 1, 1) },
        { geo: sg, matrix: partMatrix(0, -0.20, -0.12, 0, 0, 0, 1, -1, 1) }
      ], false);

      var sp = [], sx;
      for (i = 0; i < 2; i++) {            // big forward-set expressive eyes
        sx = i ? 1 : -1;
        sp.push({ c: '#e9ba3c', r: 0.095, sz: 0.88, x: sx * 0.215, y: 0.125, z: 0.285, n: 6 });
        sp.push({ c: '#07090d', r: 0.058, sy: 0.72, sz: 0.52, x: sx * 0.238, y: 0.128, z: 0.330, n: 5 });
        sp.push({ c: '#ffffff', r: 0.026, x: sx * 0.246, y: 0.170, z: 0.352, n: 4 });
        sp.push({ c: '#4a3312', r: 0.016, x: sx * 0.096, y: 0.078, z: 0.392, n: 4 }); // nostril
      }
      sp.push({ c: '#dcbc7c', r: 0.068, sy: 0.55, sz: 0.42, x: 0, y: -0.030, z: 0.412, n: 5 });
      sp.push({ c: '#c9a45f', r: 0.058, sy: 0.46, sz: 0.38, x: 0, y: -0.088, z: 0.398, n: 5 });
      sp.push({ c: '#3d2712', r: 0.042, sy: 0.19, sz: 0.24, x: 0, y: -0.058, z: 0.438, n: 4 });
      C.detail = detailGeo(sp);
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.body, C.mat));
    g.add(new THREE.Mesh(C.spikes, C.spikeMat));
    var pl = new THREE.Mesh(C.pecL, C.finMat);
    pl.position.set(-0.30, 0.02, 0.09); pl.rotation.y = -1.15; pl.rotation.z = 0.25; g.add(pl);
    var pr = new THREE.Mesh(C.pecR, C.finMat);
    pr.position.set(0.30, 0.02, 0.09); pr.rotation.y = 1.15; pr.rotation.z = 0.25; g.add(pr);
    var cd = new THREE.Mesh(C.caudal, C.finMat);
    cd.position.set(0, 0.0, -0.40); g.add(cd);
    g.add(new THREE.Mesh(C.small, C.finMat));
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Moray: a lofted, laterally compressed body tapering head-to-tail along an
  // S-curve, a lathed skull with a dropped lower jaw (open-mouth hint with a
  // dark gullet and needle teeth), and a dorsal ribbon fin lofted rib-by-rib
  // along the SAME curve so it hugs every bend.
  function makeEel() {
    var C = makeEel._c;
    if (!C) {
      C = makeEel._c = {};
      var tex = paintSkin(128, 96, function (x, w, h) {
        var i, cx, cy, rr, k, a;
        var gr = x.createLinearGradient(0, 0, w, 0);
        gr.addColorStop(0.00, '#8fa855');
        gr.addColorStop(0.25, '#5f7a35'); gr.addColorStop(0.50, '#8fa855');
        gr.addColorStop(0.75, '#e2dfa8'); gr.addColorStop(1.00, '#8fa855');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        for (i = 0; i < 55; i++) {          // reticulated leopard blotches
          cx = Math.random() * w; cy = Math.random() * h; rr = 4 + Math.random() * 9;
          x.fillStyle = 'rgba(58,44,22,0.62)';
          x.beginPath();
          for (k = 0; k <= 7; k++) {
            a = k / 7 * Math.PI * 2;
            var q = rr * (0.7 + Math.random() * 0.5);
            if (k === 0) x.moveTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q);
            else x.lineTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q);
          }
          x.closePath(); x.fill();
        }
        for (i = 0; i < 40; i++) {          // pale flecks between the blotches
          x.fillStyle = 'rgba(246,240,186,0.5)';
          x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 1.5 + Math.random() * 3, 0, 7); x.fill();
        }
        speckle(x, w, h, 'rgba(40,32,14,0.16)', 200, 1.6);
      });
      C.mat = new THREE.MeshLambertMaterial({ map: tex });
      C.finMat = new THREE.MeshLambertMaterial({
        color: 0xd8d68e, transparent: true, opacity: 0.7, side: THREE.DoubleSide
      });

      var pts = [], i, t;
      for (i = 0; i <= 8; i++) {
        t = i / 8;
        pts.push(new THREE.Vector3(Math.sin(t * Math.PI * 2.1) * 0.19,
                                   Math.sin(t * Math.PI * 1.3) * 0.05, 1.05 - t * 2.2));
      }
      function radAt(u) { return 0.126 * (1 - Math.pow(u, 1.6) * 0.87); }
      C.body = tubeOf(pts, 20, 7, radAt);
      C.body.scale(0.86, 1.18, 1);

      C.head = latheZ([
        [0.86, 0.112], [0.98, 0.128], [1.10, 0.124], [1.22, 0.104],
        [1.33, 0.076], [1.42, 0.046], [1.48, 0.012]
      ], 10);
      C.head.scale(0.86, 1.18, 1);

      C.jaw = latheZ([
        [0.00, 0.070], [0.13, 0.072], [0.27, 0.056], [0.39, 0.032], [0.46, 0.010]
      ], 8);
      C.jaw.scale(0.78, 0.55, 1);

      // dorsal ribbon lofted along the body curve
      var path = C.body.parameters.path, cp = new THREE.Vector3();
      var pos = [], uvs = [], ind = [], N = 20, hgt, r0, b;
      for (i = 0; i <= N; i++) {
        t = i / N;
        path.getPointAt(t, cp);
        r0 = radAt(t);
        hgt = 0.05 + 0.085 * Math.sin(Math.PI * Math.pow(t, 0.65));
        pos.push(cp.x * 0.86, (cp.y + r0 * 0.72) * 1.18, cp.z);
        pos.push(cp.x * 0.86, (cp.y + r0 * 0.72 + hgt) * 1.18, cp.z);
        uvs.push(t, 0.06, t, 0.94);
        if (i < N) { b = i * 2; ind.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
      }
      var rib = new THREE.BufferGeometry();
      rib.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      rib.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      rib.setIndex(ind);
      rib.computeVertexNormals();
      C.ribbon = rib;

      var sp = eyePair([], 0.028, 0.072, 0.062, 1.235, 4);
      sp.push({ c: '#3a1218', r: 0.085, sy: 0.42, sz: 1.5, x: 0, y: -0.015, z: 1.16 }); // gullet
      sp.push({ c: '#fff6e2', r: 0.012, sy: 2.2, x: -0.045, y: 0.015, z: 1.24 });      // teeth
      sp.push({ c: '#fff6e2', r: 0.012, sy: 2.2, x: 0.045, y: 0.015, z: 1.24 });
      sp.push({ c: '#fff6e2', r: 0.011, sy: 2.0, x: -0.04, y: -0.062, z: 1.20 });
      sp.push({ c: '#fff6e2', r: 0.011, sy: 2.0, x: 0.04, y: -0.062, z: 1.20 });
      C.detail = detailGeo(sp);
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.body, C.mat));
    g.add(new THREE.Mesh(C.head, C.mat));
    var jaw = new THREE.Mesh(C.jaw, C.mat);
    jaw.position.set(0, -0.055, 0.95); jaw.rotation.x = -0.30; g.add(jaw);
    g.add(new THREE.Mesh(C.ribbon, C.finMat));
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  // Reef squid: one lathe runs mantle -> collar waist -> head so the whole
  // torpedo is a single surface pointing +Z (jet direction), swept lateral
  // fins, eight short arms lofted into one merged crown, and two longer
  // clubbed feeding tentacles. Built at scale 1 for the jet-squash animation.
  function makeSquid() {
    var C = makeSquid._c;
    if (!C) {
      C = makeSquid._c = {};
      var tex = paintSkin(128, 96, function (x, w, h) {
        var i, cx, cy, rr;
        var gr = x.createLinearGradient(0, 0, w, 0);
        gr.addColorStop(0.00, '#f0b6c6'); gr.addColorStop(0.16, '#cf7f9c');
        gr.addColorStop(0.25, '#b96585'); gr.addColorStop(0.36, '#cf7f9c');
        gr.addColorStop(0.50, '#f0b6c6'); gr.addColorStop(0.66, '#fbdde4');
        gr.addColorStop(0.75, '#fdf0f2'); gr.addColorStop(0.86, '#fbdde4');
        gr.addColorStop(1.00, '#f0b6c6');
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        for (i = 0; i < 320; i++) {        // chromatophore speckle
          cx = Math.random() * w; cy = Math.random() * h;
          rr = 0.8 + Math.random() * 2.2;
          x.fillStyle = Math.random() < 0.6 ? 'rgba(140,44,78,0.55)' : 'rgba(74,26,54,0.45)';
          x.beginPath(); x.arc(cx, cy, rr, 0, 7); x.fill();
        }
        for (i = 0; i < 26; i++) {         // iridescent flecks
          x.fillStyle = 'rgba(200,240,255,0.35)';
          x.beginPath(); x.arc(Math.random() * w, Math.random() * h, 1.6 + Math.random() * 3, 0, 7); x.fill();
        }
      });
      C.mat = new THREE.MeshLambertMaterial({ map: tex });
      C.finMat = new THREE.MeshLambertMaterial({
        map: tex, transparent: true, opacity: 0.82, side: THREE.DoubleSide
      });
      C.armMat = new THREE.MeshLambertMaterial({ color: 0xe89bb2 });

      C.mantle = latheZ([
        [-0.46, 0.052], [-0.38, 0.112], [-0.30, 0.132], [-0.20, 0.122],
        [-0.08, 0.150], [0.06, 0.160], [0.20, 0.150], [0.34, 0.124],
        [0.44, 0.084], [0.51, 0.042], [0.56, 0.008]
      ], 12);

      var fs = new THREE.Shape();          // rhombic fin, shape y -> -z
      fs.moveTo(0.02, -0.56);
      fs.quadraticCurveTo(0.20, -0.34, 0.245, -0.09);
      fs.quadraticCurveTo(0.15, -0.02, 0.03, -0.05);
      fs.lineTo(0.02, -0.56);
      var fg = new THREE.ShapeGeometry(fs, 6);
      fg.rotateX(-Math.PI / 2);
      var idm = partMatrix(0, 0, 0, 0, 0, 0, 1, 1, 1);
      C.fins = mergeParts([
        { geo: fg, matrix: idm },
        { geo: fg, matrix: partMatrix(0, 0, 0, 0, 0, 0, -1, 1, 1) }
      ], false);

      var parts = [], i, a;
      for (i = 0; i < 8; i++) {            // eight short arms, one merged crown
        a = (i / 8) * Math.PI * 2 + 0.2;
        parts.push({ geo: tubeOf([
          new THREE.Vector3(Math.cos(a) * 0.055, Math.sin(a) * 0.055, -0.44),
          new THREE.Vector3(Math.cos(a) * 0.105, Math.sin(a) * 0.105 - 0.01, -0.52),
          new THREE.Vector3(Math.cos(a) * 0.115, Math.sin(a) * 0.115 - 0.03, -0.60),
          new THREE.Vector3(Math.cos(a) * 0.075, Math.sin(a) * 0.075 - 0.05, -0.66)
        ], 4, 4, function (t) { return 0.026 * (1 - t * 0.8); }), matrix: idm });
      }
      C.arms = mergeParts(parts, false);

      C.tent = tubeOf([                    // long feeding tentacle + club
        new THREE.Vector3(0.04, -0.02, -0.44),
        new THREE.Vector3(0.075, -0.04, -0.56),
        new THREE.Vector3(0.085, -0.05, -0.64),
        new THREE.Vector3(0.06, -0.04, -0.71)
      ], 7, 4, function (t) { return 0.013 + 0.028 * Math.pow(Math.max(0, t - 0.62) / 0.38, 2); });

      var sp = [];
      sp.push({ c: '#dfe9ee', r: 0.072, x: -0.135, y: 0.010, z: -0.295, n: 5 });
      sp.push({ c: '#dfe9ee', r: 0.072, x: 0.135, y: 0.010, z: -0.295, n: 5 });
      sp.push({ c: '#06080c', r: 0.048, sz: 0.6, x: -0.175, y: 0.010, z: -0.305, n: 5 });
      sp.push({ c: '#06080c', r: 0.048, sz: 0.6, x: 0.175, y: 0.010, z: -0.305, n: 5 });
      sp.push({ c: '#ffffff', r: 0.020, x: -0.185, y: 0.048, z: -0.275 });
      sp.push({ c: '#ffffff', r: 0.020, x: 0.185, y: 0.048, z: -0.275 });
      C.detail = detailGeo(sp);
    }

    var g = new THREE.Group();
    g.add(new THREE.Mesh(C.mantle, C.mat));
    var f = new THREE.Mesh(C.fins, C.finMat);
    f.position.set(0, 0, 0.02); g.add(f);
    g.add(new THREE.Mesh(C.arms, C.armMat));
    var tl = new THREE.Mesh(C.tent, C.armMat);
    tl.scale.x = -1; g.add(tl);
    g.add(new THREE.Mesh(C.tent, C.armMat));
    g.add(new THREE.Mesh(C.detail, detailMat()));
    return g;
  }

  function spawnFauna(type, maker, count, place) {
    for (var i = 0; i < count; i++) {
      var e = { type: type, mesh: maker(), heading: Math.random() * Math.PI * 2,
                phase: Math.random() * Math.PI * 2, pauseT: 0, dartT: Math.random() * 3 };
      place(e, i);
      scene.add(e.mesh);
      registerCullable(e.mesh); // fog hides distant creatures — stop drawing them
      fauna.push(e);
    }
  }

  function floorPos(e, spread, lift) {
    var x = (Math.random() - 0.5) * spread, z = (Math.random() - 0.5) * spread;
    e.mesh.position.set(x, terrainHeight(x, z) + (lift || 0), z);
  }

  // A school is 9 REAL fish (the Opus lathe bodies + painted skins) merged
  // into two draw calls: one textured body mesh + one fin mesh per school.
  function makeSchool() {
    var g = new THREE.Group();
    var cols = [0x8fd3ff, 0xffd24a, 0xa0ffc9, 0xffa8b8, 0xc98cff];
    var col = cols[Math.floor(Math.random() * cols.length)];
    var species = 1 + Math.floor(Math.random() * 2); // wrasse or damsel schools
    makeRealFishMesh(species, col); // warm the geometry caches
    var bodyGeo = makeRealFishMesh._bodyGeo[species];
    var tailGeo = makeRealFishMesh._finGeo[species].caudal;
    var bodyParts = [], finParts = [];
    for (var i = 0; i < 9; i++) {
      var fx = (Math.random() - 0.5) * 2.2, fy = (Math.random() - 0.5) * 1.4, fz = (Math.random() - 0.5) * 2.2;
      var s = 0.45 + Math.random() * 0.2;
      bodyParts.push({ geo: bodyGeo, matrix: partMatrix(fx, fy, fz, 0, 0, 0, s, s, s) });
      finParts.push({ geo: tailGeo, matrix: partMatrix(fx - 0.31 * s, fy, fz, 0, 0, 0, s, s, s) });
    }
    var key = species + ':' + col;
    if (!makeSchool._mats) makeSchool._mats = {};
    if (!makeSchool._mats[key]) {
      makeSchool._mats[key] = {
        body: new THREE.MeshLambertMaterial({ map: makeRealFishTexture(species, col) }),
        fin: new THREE.MeshLambertMaterial({ color: col, transparent: true, opacity: 0.75, side: THREE.DoubleSide })
      };
    }
    g.add(new THREE.Mesh(mergeParts(bodyParts, false), makeSchool._mats[key].body));
    g.add(new THREE.Mesh(mergeParts(finParts, false), makeSchool._mats[key].fin));
    return g;
  }

  // Clownfish: real lathe fish wearing the REAL clown suit — orange with
  // three white bands edged in black (u = tail 0 → head 1 on the skin sheet)
  function makeClownfish() {
    if (!makeClownfish._mat) {
      var cv = document.createElement('canvas');
      cv.width = 256; cv.height = 128;
      var c = cv.getContext('2d');
      var grad = c.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0, '#ffd9a8');   // pale belly
      grad.addColorStop(0.45, '#ff8a2e');
      grad.addColorStop(1, '#e85f10');   // deeper orange back
      c.fillStyle = grad; c.fillRect(0, 0, 256, 128);
      // three white bands with black edges: head, middle (bulged), tail base
      function band(u, w, bulge) {
        var x0 = u * 256 - w / 2;
        c.fillStyle = '#141414';
        c.fillRect(x0 - 3, 0, w + 6, 128);
        c.fillStyle = '#f8f6f0';
        c.beginPath();
        c.moveTo(x0, 0);
        c.quadraticCurveTo(x0 - bulge, 64, x0, 128);
        c.lineTo(x0 + w, 128);
        c.quadraticCurveTo(x0 + w + bulge, 64, x0 + w, 0);
        c.closePath(); c.fill();
      }
      band(0.76 * 1, 22, 4);   // behind the eye
      band(0.47 * 1, 30, 9);   // the big middle band
      band(0.16 * 1, 18, 3);   // tail base
      // fine speckle + soft top shading
      for (var i = 0; i < 90; i++) {
        c.fillStyle = 'rgba(120,40,0,0.10)';
        c.fillRect(Math.random() * 256, Math.random() * 128, 1.6, 1.6);
      }
      var dg = c.createLinearGradient(0, 96, 0, 128);
      dg.addColorStop(0, 'rgba(60,20,0,0)');
      dg.addColorStop(1, 'rgba(60,20,0,0.30)');
      c.fillStyle = dg; c.fillRect(0, 96, 256, 32);
      var tex = new THREE.CanvasTexture(cv);
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      makeClownfish._mat = new THREE.MeshLambertMaterial({ map: tex });
      makeClownfish._finMat = new THREE.MeshLambertMaterial({
        color: 0xff7a2a, transparent: true, opacity: 0.85, side: THREE.DoubleSide
      });
    }
    var g = makeRealFishMesh(2, 0xff7a2a);
    g.traverse(function (o) {
      if (o.isMesh && o.geometry && o.geometry.type === 'LatheGeometry') o.material = makeClownfish._mat;
      else if (o.isMesh && o.material && o.material.transparent && o.material.side === THREE.DoubleSide) o.material = makeClownfish._finMat;
    });
    g.scale.set(0.75, 0.75, 0.75);
    return g;
  }

  function buildAmbientFauna() {
    spawnFauna('school', makeSchool, 5, function (e) {
      e.speed = 1.8 + Math.random() * 0.8;
      floorPos(e, 190, 4 + Math.random() * 8);
      e.baseY = e.mesh.position.y;
    });
    spawnFauna('clownfish', makeClownfish, 8, function (e) {
      e.speed = 0.9 + Math.random() * 0.5;
      floorPos(e, 170, 1 + Math.random() * 2);
      e.baseY = e.mesh.position.y;
      e.home = e.mesh.position.clone(); // stays near its anemone patch
    });
    spawnFauna('dolphin', makeDolphin, 6, function (e) {
      e.angle = Math.random() * Math.PI * 2;
      e.radius = 40 + Math.random() * 50;
      e.speed = 0.14 + Math.random() * 0.08;
      e.baseY = -3.5 - Math.random() * 2;
    });
    spawnFauna('turtle', makeTurtle, 8, function (e) {
      e.speed = 0.9 + Math.random() * 0.5;
      e.baseY = W.reefFloorY + 8 + Math.random() * 8;
      e.mesh.position.set((Math.random() - 0.5) * 190, e.baseY, (Math.random() - 0.5) * 190);
    });
    spawnFauna('crab', makeCrab, 16, function (e) { e.speed = 0.6 + Math.random() * 0.5; floorPos(e, 210, 0); });
    spawnFauna('shrimp', makeShrimp, 18, function (e) { floorPos(e, 200, 0.6 + Math.random()); });
    spawnFauna('stingray', makeStingray, 8, function (e) { e.speed = 1.6 + Math.random() * 0.8; floorPos(e, 200, 1.2); });
    spawnFauna('seahorse', makeSeahorse, 8, function (e) { floorPos(e, 170, 0.5 + Math.random() * 1.5); });
    spawnFauna('octopus', makeOctopus, 5, function (e) { floorPos(e, 180, 0.1); });
    spawnFauna('snail', makeSnail, 10, function (e) { e.speed = 0.08 + Math.random() * 0.08; floorPos(e, 190, 0.02); });
    spawnFauna('puffer', makePuffer, 6, function (e) { e.speed = 0.7 + Math.random() * 0.4; floorPos(e, 180, 3 + Math.random() * 4); e.baseY = e.mesh.position.y; });
    spawnFauna('eel', makeEel, 4, function (e) { e.speed = 1.0 + Math.random() * 0.5; floorPos(e, 180, 0.8); });
    spawnFauna('squid', makeSquid, 8, function (e) { floorPos(e, 190, 5 + Math.random() * 6); e.baseY = e.mesh.position.y; });
  }

  function updateFauna(dt) {
    for (var i = 0; i < fauna.length; i++) {
      var e = fauna[i], m = e.mesh, p = m.position;
      if (!m.visible && e.type !== 'dolphin') continue; // culled: skip the CPU too
      if (e.type === 'dolphin') {
        e.angle += e.speed * dt;
        p.set(Math.cos(e.angle) * e.radius,
              e.baseY + Math.sin(time * 1.1 + e.phase) * 2.2,
              Math.sin(e.angle) * e.radius);
        m.rotation.y = -e.angle;                      // face along the circle
        m.rotation.x = -Math.cos(time * 1.1 + e.phase) * 0.35; // arcing pitch
        if (m.userData.tail) m.userData.tail.rotation.x = Math.sin(time * 6 + e.phase) * 0.4;
      } else if (e.type === 'turtle') {
        e.heading += (Math.random() - 0.5) * 0.15 * dt * 10;
        p.x += Math.sin(e.heading) * e.speed * dt;
        p.z += Math.cos(e.heading) * e.speed * dt;
        p.y = e.baseY + Math.sin(time * 0.7 + e.phase) * 0.8;
        if (Math.abs(p.x) > 110 || Math.abs(p.z) > 110) e.heading += Math.PI;
        m.rotation.y = e.heading;
        var fl = m.userData.flippers;
        for (var f = 0; f < fl.length; f++) fl[f].rotation.z = Math.sin(time * 2.4 + e.phase + f) * 0.45;
      } else if (e.type === 'crab') {
        e.pauseT -= dt;
        if (e.pauseT <= 0) {
          if (Math.random() < 0.01) e.pauseT = 1 + Math.random() * 2; // stop and think
          p.x += Math.cos(e.heading) * e.speed * dt;                  // scuttle sideways
          p.z += Math.sin(e.heading) * e.speed * dt;
          if (Math.random() < 0.006) e.heading += (Math.random() - 0.5) * 2;
          m.position.y = terrainHeight(p.x, p.z) + Math.abs(Math.sin(time * 8 + e.phase)) * 0.05;
        }
        if (Math.abs(p.x) > 115 || Math.abs(p.z) > 115) e.heading += Math.PI;
        m.rotation.y = -e.heading + Math.PI / 2; // body faces sideways to travel
      } else if (e.type === 'shrimp') {
        e.dartT -= dt;
        if (e.dartT <= 0) { // quick backwards dart, then drift
          e.dartT = 1.5 + Math.random() * 3;
          e.heading = Math.random() * Math.PI * 2;
          e.dartV = 5;
        }
        if (e.dartV > 0.05) {
          p.x += Math.sin(e.heading) * e.dartV * dt;
          p.z += Math.cos(e.heading) * e.dartV * dt;
          e.dartV *= Math.max(0, 1 - dt * 5);
        }
        p.y = terrainHeight(p.x, p.z) + 0.6 + Math.sin(time * 3 + e.phase) * 0.3;
        if (Math.abs(p.x) > 110 || Math.abs(p.z) > 110) { p.x *= 0.9; p.z *= 0.9; }
        m.rotation.y = e.heading;
      } else if (e.type === 'stingray') {
        e.heading += Math.sin(time * 0.4 + e.phase) * 0.25 * dt;
        p.x += Math.sin(e.heading) * e.speed * dt;
        p.z += Math.cos(e.heading) * e.speed * dt;
        p.y = terrainHeight(p.x, p.z) + 1.2 + Math.sin(time * 1.3 + e.phase) * 0.4;
        if (Math.abs(p.x) > 115 || Math.abs(p.z) > 115) e.heading += Math.PI;
        m.rotation.y = e.heading;
        var wings = m.userData.wings;
        wings[0].rotation.z = Math.sin(time * 2.2 + e.phase) * 0.35;
        wings[1].rotation.z = -Math.sin(time * 2.2 + e.phase) * 0.35;
      } else if (e.type === 'seahorse') {
        // bobs in place near the grass, swaying gently
        p.y += Math.sin(time * 1.6 + e.phase) * 0.004;
        m.rotation.y = Math.sin(time * 0.5 + e.phase) * 0.7;
        m.rotation.z = Math.sin(time * 1.1 + e.phase) * 0.12;
      } else if (e.type === 'octopus') {
        // sits and breathes; occasionally jets to a new spot
        var squish = 1 + Math.sin(time * 1.8 + e.phase) * 0.06;
        m.scale.set(1 / squish, squish, 1 / squish);
        e.dartT -= dt;
        if (e.dartT <= 0) { e.dartT = 6 + Math.random() * 8; e.heading = Math.random() * Math.PI * 2; e.jetV = 4; }
        if (e.jetV > 0.05) {
          p.x += Math.sin(e.heading) * e.jetV * dt;
          p.z += Math.cos(e.heading) * e.jetV * dt;
          e.jetV *= Math.max(0, 1 - dt * 2.2);
          p.y = terrainHeight(p.x, p.z) + 0.4 + e.jetV * 0.2;
        } else p.y = terrainHeight(p.x, p.z) + 0.1;
        if (Math.abs(p.x) > 110 || Math.abs(p.z) > 110) { p.x *= 0.9; p.z *= 0.9; }
      } else if (e.type === 'snail') {
        p.x += Math.sin(e.heading) * e.speed * dt;
        p.z += Math.cos(e.heading) * e.speed * dt;
        p.y = terrainHeight(p.x, p.z) + 0.02;
        if (Math.random() < 0.002) e.heading += (Math.random() - 0.5);
        if (Math.abs(p.x) > 112 || Math.abs(p.z) > 112) e.heading += Math.PI;
        m.rotation.y = e.heading;
      } else if (e.type === 'puffer') {
        e.heading += Math.sin(time * 0.3 + e.phase) * 0.3 * dt;
        p.x += Math.sin(e.heading) * e.speed * dt;
        p.z += Math.cos(e.heading) * e.speed * dt;
        p.y = e.baseY + Math.sin(time * 0.9 + e.phase) * 0.6;
        if (Math.abs(p.x) > 110 || Math.abs(p.z) > 110) e.heading += Math.PI;
        m.rotation.y = e.heading;
        // startled puff-up every so often
        var puff = Math.pow(Math.max(0, Math.sin(time * 0.45 + e.phase)), 6);
        var ps = 1 + puff * 0.5;
        m.scale.set(ps, ps, ps);
      } else if (e.type === 'eel') {
        e.heading += Math.sin(time * 0.6 + e.phase) * 0.5 * dt;
        p.x += Math.sin(e.heading) * e.speed * dt;
        p.z += Math.cos(e.heading) * e.speed * dt;
        p.y = terrainHeight(p.x, p.z) + 0.8 + Math.sin(time + e.phase) * 0.3;
        if (Math.abs(p.x) > 112 || Math.abs(p.z) > 112) e.heading += Math.PI;
        m.rotation.y = e.heading;
        m.rotation.z = Math.sin(time * 3 + e.phase) * 0.15; // slither roll
      } else if (e.type === 'school') {
        // the school glides as one; members shimmer and bob individually
        e.heading += Math.sin(time * 0.5 + e.phase) * 0.35 * dt;
        p.x += Math.sin(e.heading) * e.speed * dt;
        p.z += Math.cos(e.heading) * e.speed * dt;
        p.y = e.baseY + Math.sin(time * 0.8 + e.phase) * 1.2;
        if (Math.abs(p.x) > 110 || Math.abs(p.z) > 110) e.heading += Math.PI;
        m.rotation.y = e.heading - Math.PI / 2; // minifish face +x
        m.rotation.z = Math.sin(time * 2.2 + e.phase) * 0.08; // gentle shoal shimmer
      } else if (e.type === 'clownfish') {
        // darts in little loops around home — facing its actual velocity
        var ha = time * 0.9 + e.phase;
        p.x = e.home.x + Math.cos(ha) * 1.6;
        p.z = e.home.z + Math.sin(ha * 1.3) * 1.6;
        p.y = e.baseY + Math.sin(time * 1.7 + e.phase) * 0.5;
        var cvx = -Math.sin(ha), cvz = Math.cos(ha * 1.3) * 1.3;
        m.rotation.y = Math.atan2(-cvz, cvx); // +X-facing model → face velocity
      } else if (e.type === 'squid') {
        e.dartT -= dt;
        if (e.dartT <= 0) { e.dartT = 2 + Math.random() * 3; e.heading = Math.random() * Math.PI * 2; e.jetV = 6; }
        if (e.jetV > 0.05) {
          p.x += Math.sin(e.heading) * e.jetV * dt;
          p.z += Math.cos(e.heading) * e.jetV * dt;
          e.jetV *= Math.max(0, 1 - dt * 3);
        }
        p.y = e.baseY + Math.sin(time * 1.4 + e.phase) * 0.8;
        m.rotation.y = e.heading; // jets mantle-first, tentacles trailing
        var sq = 1 + (e.jetV || 0) * 0.04;
        m.scale.set(1 / sq, 1 / sq, sq);
        if (Math.abs(p.x) > 110 || Math.abs(p.z) > 110) { p.x *= 0.9; p.z *= 0.9; }
      }
    }
  }

  // ---- Lighting ----------------------------------------------------------
  function buildLights() {
    ambient = new THREE.AmbientLight(0x6fb7d8, 0.75);
    scene.add(ambient);
    sunLight = new THREE.DirectionalLight(0xbfe8ff, 0.9);
    sunLight.position.set(30, 80, -20);
    scene.add(sunLight);
    var fill = new THREE.HemisphereLight(0x88ccee, 0x123, 0.5);
    scene.add(fill);
  }

  // ---- Terrain -----------------------------------------------------------
  var terrainGeo;
  function terrainHeight(x, z) {
    // depth ramps from reef floor to abyss floor along +z
    var t = Math.min(1, Math.max(0, (z - W.reefRadius) / (W.abyssStartZ + 80 - W.reefRadius)));
    var base = W.reefFloorY + (W.abyssFloorY - W.reefFloorY) * t;
    var bump = Math.sin(x * 0.15) * Math.cos(z * 0.13) * 1.6 + Math.sin(x * 0.05 + z * 0.07) * 2.2;
    return base + bump;
  }

  function buildTerrain() {
    terrainGeo = new THREE.PlaneGeometry(480, 720, 96, 144);
    terrainGeo.rotateX(-Math.PI / 2);
    terrainGeo.translate(0, 0, 220); // spans z ≈ -140 .. 580
    var pos = terrainGeo.attributes.position;
    var colors = [];
    // darker sand: bright floor made ground items hard to spot
    var sand = new THREE.Color(0x8a7a52), deep = new THREE.Color(0x0a1226);
    for (var i = 0; i < pos.count; i++) {
      var x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, terrainHeight(x, z));
      var t = Math.min(1, Math.max(0, (z - 60) / 160));
      var c = sand.clone().lerp(deep, t);
      // patchy ground variation: subtle algae/sediment noise
      var n = Math.sin(x * 0.11 + z * 0.07) * Math.cos(x * 0.05 - z * 0.09);
      c.offsetHSL(n * 0.02, n * 0.06, n * 0.03);
      colors.push(c.r, c.g, c.b);
    }
    terrainGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();
    var sandTex = organicTexture('#b09a6e', 'rgba(70,55,30,0.5)', 'sand');
    sandTex.repeat.set(40, 60);
    var mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: sandTex });
    scene.add(new THREE.Mesh(terrainGeo, mat));
  }

  // ---- Water surface (seen from below) -----------------------------------
  function buildWaterSurface() {
    var geo = new THREE.PlaneGeometry(600, 900, 40, 40);
    geo.rotateX(Math.PI / 2); // face downward
    var mat = new THREE.MeshLambertMaterial({
      color: 0x9fdcff, transparent: true, opacity: 0.35, side: THREE.DoubleSide
    });
    waterSurface = new THREE.Mesh(geo, mat);
    waterSurface.position.set(0, W.seaLevel, 220);
    scene.add(waterSurface);
  }

  // ---- Caustic light pattern (animated canvas texture on reef floor) -----
  function buildCaustics() {
    causticsCanvas = document.createElement('canvas');
    causticsCanvas.width = 256; causticsCanvas.height = 256;
    causticsTex = new THREE.CanvasTexture(causticsCanvas);
    causticsTex.wrapS = causticsTex.wrapT = THREE.RepeatWrapping;
    causticsTex.repeat.set(6, 6);
    var mat = new THREE.MeshBasicMaterial({
      map: causticsTex, transparent: true, opacity: 0.20,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    var geo = new THREE.PlaneGeometry(300, 300);
    geo.rotateX(-Math.PI / 2);
    causticsPlane = new THREE.Mesh(geo, mat);
    causticsPlane.position.set(0, W.reefFloorY + 3.2, 0);
    scene.add(causticsPlane);
  }

  function drawCaustics(t) {
    var ctx = causticsCanvas.getContext('2d');
    ctx.clearRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(190,240,255,0.55)';
    ctx.lineWidth = 2.4;
    for (var i = 0; i < 14; i++) {
      ctx.beginPath();
      for (var x = 0; x <= 256; x += 8) {
        var y = 18 * i + Math.sin(x * 0.05 + t * 1.6 + i * 1.3) * 7 +
                Math.cos(x * 0.11 + t * 2.1 + i) * 4;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    causticsTex.needsUpdate = true;
  }

  // ---- Zone 1: Shallow Reef ---------------------------------------------
  function buildReef() {
    var i, x, z, y;
    buildOrganicCorals(); // realistic textured ground cover (replaces primitive clusters)
    // Kelp (animated sway): tapered alpha-textured blades — no more flat slabs
    var kelpTex = organicTexture('#1f8f48', '#5fd67f', 'kelp');
    var weedMat = new THREE.MeshLambertMaterial({
      map: kelpTex, alphaTest: 0.4, transparent: true,
      color: 0x9fdc9f, side: THREE.DoubleSide
    });
    // kelp grows in stands; each stand is ONE merged mesh that sways as a unit
    var kelpGeo = new THREE.PlaneGeometry(1, 1, 1, 4);
    kelpGeo.translate(0, 0.5, 0);
    for (i = 0; i < 130; i++) {
      x = (Math.random() - 0.5) * W.reefRadius * 2.2;
      z = (Math.random() - 0.5) * W.reefRadius * 2.2;
      if (nearChestSpot(x, z, 3)) continue;
      y = terrainHeight(x, z);
      var nBlades = 2 + Math.floor(Math.random() * 2);
      var kelpParts = [];
      for (var kb = 0; kb < nBlades; kb++) {
        var h = 2.2 + Math.random() * 3.6;
        kelpParts.push({
          geo: kelpGeo,
          matrix: partMatrix(
            (Math.random() - 0.5) * 1.4, 0, (Math.random() - 0.5) * 1.4,
            0, Math.random() * Math.PI, 0,
            0.55 + h * 0.12, h, 1)
        });
      }
      var stand = new THREE.Mesh(mergeParts(kelpParts, false), weedMat);
      stand.position.set(x, y, z);
      stand.userData.phase = Math.random() * Math.PI * 2;
      seaweeds.push(stand);
      registerCullable(stand);
      scene.add(stand);
    }
    // Scattered rocks: ONE instanced draw call
    var rockMat = new THREE.MeshLambertMaterial({ color: 0x8a8f96, map: organicTexture('#8d9299', 'rgba(40,44,52,0.5)', 'mottle') });
    var rockGeo = displaceGeo(new THREE.SphereGeometry(1, 12, 9), 0.22, 2.2);
    var rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, 85);
    var rockDummy = new THREE.Object3D();
    for (i = 0; i < 85; i++) {
      var rockTry = 0;
      do {
        x = (Math.random() - 0.5) * W.reefRadius * 2.4;
        z = (Math.random() - 0.5) * W.reefRadius * 2.4;
      } while (nearChestSpot(x, z, 4) && ++rockTry < 12);
      var rockR = 0.8 + Math.random() * 1.8;
      y = terrainHeight(x, z);
      rockDummy.position.set(x, y + 0.4, z);
      rockDummy.rotation.set(Math.random(), Math.random(), Math.random());
      rockDummy.scale.set(rockR, rockR * (0.7 + Math.random() * 0.4), rockR);
      rockDummy.updateMatrix();
      rockMesh.setMatrixAt(i, rockDummy.matrix);
      // every rock is solid, and the collider covers the displaced lumps
      addCollider(x, z, rockR * 1.15, y - 2, y + rockR * 1.2 + 0.4);
    }
    scene.add(rockMesh);
    buildReefClutter();
    // (light shafts removed in the v20 performance pass — huge additive overdraw)
  }

  // ---- Organic reef ground cover -----------------------------------------
  // Realistic corals: displaced (noise-sculpted) geometry + hand-drawn canvas
  // textures, scattered densely via InstancedMesh. Bare sand survives only in
  // noise-driven splotches.
  var groundCoverCount = 0;

  // placement noise: below the threshold = bare sand splotch
  function patchNoise(x, z) {
    return Math.sin(x * 0.045 + z * 0.03) * Math.cos(x * 0.028 - z * 0.052) +
           Math.sin(x * 0.09 + 1.7) * 0.5 + Math.cos(z * 0.083 + 0.4) * 0.5;
  }

  function organicTexture(base, detail, style) {
    var c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    var ctx = c.getContext('2d');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 128, 128);
    var i;
    if (style === 'grooves') {          // brain coral: winding ridge lines
      ctx.strokeStyle = detail; ctx.lineWidth = 3;
      for (i = 0; i < 12; i++) {
        ctx.beginPath();
        var yy = i * 11 + Math.random() * 6;
        for (var xx = 0; xx <= 128; xx += 6) {
          var wy = yy + Math.sin(xx * 0.12 + i * 2.3) * 5 + Math.sin(xx * 0.31 + i) * 2.5;
          if (xx === 0) ctx.moveTo(xx, wy); else ctx.lineTo(xx, wy);
        }
        ctx.stroke();
      }
    } else if (style === 'pores') {     // polyps/plates: dotted pore field
      ctx.fillStyle = detail;
      for (i = 0; i < 240; i++) {
        ctx.beginPath();
        ctx.arc(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 2.4, 0, 7);
        ctx.fill();
      }
    } else if (style === 'stripes') {   // tube sponges: vertical striations
      ctx.strokeStyle = detail; ctx.lineWidth = 2;
      for (i = 0; i < 26; i++) {
        var sx = i * 5 + Math.random() * 3;
        ctx.beginPath(); ctx.moveTo(sx, 0);
        ctx.quadraticCurveTo(sx + (Math.random() - 0.5) * 8, 64, sx, 128);
        ctx.stroke();
      }
    } else if (style === 'mottle') {    // rocks/skin: layered blotches
      for (i = 0; i < 90; i++) {
        ctx.fillStyle = i % 2 ? detail : 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        ctx.arc(Math.random() * 128, Math.random() * 128, 3 + Math.random() * 9, 0, 7);
        ctx.fill();
      }
    } else if (style === 'sand') {      // seabed: speckles + ripple shadows
      ctx.fillStyle = detail;
      for (i = 0; i < 500; i++) {
        ctx.fillRect(Math.random() * 128, Math.random() * 128, 1.4, 1.4);
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.10)'; ctx.lineWidth = 3;
      for (i = 0; i < 7; i++) {
        ctx.beginPath();
        var ry = i * 19 + Math.random() * 8;
        for (var rx = 0; rx <= 128; rx += 8) {
          var wy2 = ry + Math.sin(rx * 0.08 + i * 2) * 6;
          if (rx === 0) ctx.moveTo(rx, wy2); else ctx.lineTo(rx, wy2);
        }
        ctx.stroke();
      }
    } else if (style === 'wood') {      // chest planks: grain lines
      ctx.strokeStyle = detail; ctx.lineWidth = 2;
      for (i = 0; i < 16; i++) {
        var wyy = i * 8 + Math.random() * 4;
        ctx.beginPath(); ctx.moveTo(0, wyy);
        ctx.quadraticCurveTo(64, wyy + (Math.random() - 0.5) * 10, 128, wyy);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      for (i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.ellipse(Math.random() * 128, Math.random() * 128, 3, 1.6, 0, 0, 7);
        ctx.fill();
      }
    } else if (style === 'kelp') {      // single tapered kelp blade on alpha
      ctx.clearRect(0, 0, 128, 128);
      var grad = ctx.createLinearGradient(0, 128, 0, 0);
      grad.addColorStop(0, base);
      grad.addColorStop(1, detail);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(64, 128);
      ctx.bezierCurveTo(20, 100, 30, 60, 50, 30);
      ctx.quadraticCurveTo(58, 10, 64, 2);
      ctx.quadraticCurveTo(70, 10, 78, 30);
      ctx.bezierCurveTo(98, 60, 108, 100, 64, 128);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,60,20,0.4)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(64, 126); ctx.quadraticCurveTo(60, 64, 64, 6); ctx.stroke();
    } else if (style === 'sanddollar') { // five-petal rosette on a tan disc
      ctx.fillStyle = base;
      ctx.beginPath(); ctx.arc(64, 64, 60, 0, 7); ctx.fill();
      ctx.fillStyle = detail;
      for (i = 0; i < 5; i++) {
        var pa = (i / 5) * Math.PI * 2 - Math.PI / 2;
        ctx.beginPath();
        ctx.ellipse(64 + Math.cos(pa) * 26, 64 + Math.sin(pa) * 26, 8, 22, pa + Math.PI / 2, 0, 7);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      for (i = 0; i < 60; i++) {
        ctx.fillRect(Math.random() * 128, Math.random() * 128, 1.6, 1.6);
      }
    } else if (style === 'blades') {    // seagrass: translucent blades on alpha
      ctx.clearRect(0, 0, 128, 128);
      for (i = 0; i < 14; i++) {
        var bx = 8 + Math.random() * 112;
        ctx.strokeStyle = i % 3 === 0 ? detail : base;
        ctx.lineWidth = 3 + Math.random() * 3;
        ctx.beginPath(); ctx.moveTo(bx, 128);
        ctx.quadraticCurveTo(bx + (Math.random() - 0.5) * 26, 60, bx + (Math.random() - 0.5) * 34, 4 + Math.random() * 30);
        ctx.stroke();
      }
    }
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  // sculpt a geometry with radial noise so nothing reads as a clean primitive
  function displaceGeo(geo, amt, freq) {
    var pos = geo.attributes.position;
    var v = new THREE.Vector3();
    for (var i = 0; i < pos.count; i++) {
      v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      var n = Math.sin(v.x * freq + v.y * 2.1) * Math.cos(v.z * freq - v.y * 1.3) +
              Math.sin(v.y * freq * 1.7 + v.x);
      v.multiplyScalar(1 + n * amt);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  // ---- Perf: merge many static parts into one draw call ------------------
  // parts: [{geo, matrix, color?}] -> single BufferGeometry (vertex-colored
  // when any part carries a color). Never mutates the source geometries.
  function mergeParts(parts, useColor) {
    var pos = [], nor = [], uvs = [], col = [];
    var tmpC = new THREE.Color();
    for (var p = 0; p < parts.length; p++) {
      var g = parts[p].geo.clone();
      if (g.index) g = g.toNonIndexed();
      g.applyMatrix4(parts[p].matrix);
      var pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv;
      for (var i = 0; i < pa.count; i++) {
        pos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
        if (na) nor.push(na.getX(i), na.getY(i), na.getZ(i)); else nor.push(0, 1, 0);
        if (ua) uvs.push(ua.getX(i), ua.getY(i)); else uvs.push(0, 0);
        if (useColor) {
          tmpC.set(parts[p].color || '#ffffff');
          col.push(tmpC.r, tmpC.g, tmpC.b);
        }
      }
    }
    var merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    if (useColor) merged.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return merged;
  }

  var _m4 = null;
  function partMatrix(px, py, pz, rx, ry, rz, sx, sy, sz) {
    if (!_m4) _m4 = { m: new THREE.Matrix4(), e: new THREE.Euler(), q: new THREE.Quaternion(), v: new THREE.Vector3(), s: new THREE.Vector3() };
    _m4.e.set(rx || 0, ry || 0, rz || 0);
    _m4.q.setFromEuler(_m4.e);
    _m4.v.set(px, py, pz);
    _m4.s.set(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz);
    _m4.m.compose(_m4.v, _m4.q, _m4.s);
    return _m4.m.clone();
  }

  // ---- Graphics quality (pause-menu slider) ------------------------------
  // Scales render resolution, culling range, and toggles the pricier effects
  function applyQuality() {
    var q = GameManager.settings ? GameManager.settings.quality : 0.8;
    // Recalibrated (v20): 100% now costs what the old ~30% did — render
    // resolution is the dominant GPU knob and it tops out at 1.0x.
    if (renderer && typeof window !== 'undefined') {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 0.6 + 0.4 * q));
    }
    CULL_DIST2 = Math.pow(80 + 60 * q, 2);
    if (causticsPlane) causticsPlane.visible = q > 0.2;
    cullTimer = 0; // re-evaluate visibility right away
  }

  // Fog-distance culling: hide far-away animated things the fog covers anyway
  var cullables = [], cullTimer = 0, CULL_DIST2 = 140 * 140;
  function registerCullable(obj) { cullables.push(obj); }
  function updateCulling(playerPos) {
    for (var i = 0; i < cullables.length; i++) {
      var o = cullables[i];
      if (o.userData.keepHidden) { o.visible = false; continue; } // e.g. caught fish
      o.visible = o.position.distanceToSquared(playerPos) < CULL_DIST2;
    }
  }

  // Chest locations — known up front so decoration NEVER spawns on top of them
  var CHEST_SPOTS = [
    [24, 18], [-30, 26], [45, -20], [-48, -34], [12, -52], [-16, 55],
    [60, 30], [-62, 8], [30, 68], [-8, -70], [70, -8], [-40, 60],
    [10, 128], [-18, 160], [22, 195],
    [-58, 127], [-52, 134],
    [62, 197], [68, 204],
    [-20, 305], [25, 395],
    [95, 55], [-98, 42], [88, -60],
    [-92, -70], [15, -105], [-30, 108],
    [105, -15], [-110, -20], [55, 100]
  ];
  function nearChestSpot(x, z, r) {
    for (var i = 0; i < CHEST_SPOTS.length; i++) {
      var dx = x - CHEST_SPOTS[i][0], dz = z - CHEST_SPOTS[i][1];
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  var creepers = []; // slow-moving instanced species (living sand dollars, starfish)

  function scatterInstanced(geo, mat, count, opts) {
    var mesh = new THREE.InstancedMesh(geo, mat, count);
    var dummy = new THREE.Object3D();
    var color = new THREE.Color();
    var placed = 0, guard = 0;
    var placements = opts.creep ? [] : null;
    while (placed < count && guard++ < count * 12) {
      var x = (Math.random() - 0.5) * W.reefRadius * 2.1;
      var z = (Math.random() - 0.5) * W.reefRadius * 2.1;
      if (Math.sqrt(x * x + z * z) > W.reefRadius * 1.05) continue;
      if (patchNoise(x, z) < opts.noiseMin) continue; // leave the sand splotch bare
      if (nearChestSpot(x, z, 2.6)) continue;         // never bury a chest
      var s = opts.sMin + Math.random() * (opts.sMax - opts.sMin);
      dummy.position.set(x, terrainHeight(x, z) + (opts.sink || 0) * s, z);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.8 + Math.random() * 0.4), s);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      if (opts.hues) {
        var h = opts.hues[Math.floor(Math.random() * opts.hues.length)];
        color.setHSL(h + (Math.random() - 0.5) * 0.04, 0.75 + Math.random() * 0.2, 0.56 + Math.random() * 0.16);
        mesh.setColorAt(placed, color);
      }
      if (placements) {
        placements.push({ x: x, z: z, s: s, sy: dummy.scale.y,
          heading: Math.random() * Math.PI * 2, rotY: dummy.rotation.y });
      }
      // big structural pieces are solid (opt-in per species)
      if (opts.solidMin && s >= opts.solidMin) {
        addCollider(x, z, s * (opts.solidR || 0.9), dummy.position.y - 1, dummy.position.y + s * 1.2);
      }
      placed++;
    }
    mesh.count = placed;
    groundCoverCount += placed;
    scene.add(mesh);
    if (placements) {
      creepers.push({ mesh: mesh, items: placements, speed: opts.creep, sink: opts.sink || 0 });
    }
    return mesh;
  }

  // Inch the living floor species along the sand
  var _creepDummy = null;
  function updateCreepers(dt) {
    if (!_creepDummy) _creepDummy = new THREE.Object3D();
    for (var c = 0; c < creepers.length; c++) {
      var cr = creepers[c];
      for (var i = 0; i < cr.items.length; i++) {
        var it = cr.items[i];
        if (Math.random() < 0.003) it.heading += (Math.random() - 0.5) * 1.5; // wander
        it.x += Math.sin(it.heading) * cr.speed * dt;
        it.z += Math.cos(it.heading) * cr.speed * dt;
        if (Math.abs(it.x) > W.reefRadius || Math.abs(it.z) > W.reefRadius) it.heading += Math.PI;
        _creepDummy.position.set(it.x, terrainHeight(it.x, it.z) + cr.sink * it.s, it.z);
        _creepDummy.rotation.set(0, it.rotY, 0);
        _creepDummy.scale.set(it.s, it.sy, it.s);
        _creepDummy.updateMatrix();
        cr.mesh.setMatrixAt(i, _creepDummy.matrix);
      }
      cr.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function buildOrganicCorals() {
    // Brain corals: noise-sculpted domes with winding groove texture
    var brainGeo = displaceGeo(new THREE.SphereGeometry(1, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), 0.07, 2.6);
    brainGeo.scale(1, 0.72, 1);
    var brainMat = new THREE.MeshLambertMaterial({ map: organicTexture('#c9856a', 'rgba(84,42,36,0.65)', 'grooves'), emissive: 0x141414 });
    scatterInstanced(brainGeo, brainMat, 1040, { noiseMin: -0.6, sMin: 0.5, sMax: 1.9, hues: [0.02, 0.05, 0.9, 0.93], solidMin: 1.15, solidR: 0.85 });

    // Plate corals: sculpted shallow tables with pore texture
    var plateGeo = displaceGeo(new THREE.CylinderGeometry(1.15, 0.35, 0.4, 12), 0.09, 3.1);
    var plateMat = new THREE.MeshLambertMaterial({ map: organicTexture('#d99a55', 'rgba(96,54,20,0.6)', 'pores'), emissive: 0x141414 });
    scatterInstanced(plateGeo, plateMat, 880, { noiseMin: -0.55, sMin: 0.5, sMax: 1.6, sink: 0.1, hues: [0.07, 0.11, 0.55, 0.6] });

    // Polyp mounds: lumpy little blobs everywhere
    var polypGeo = displaceGeo(new THREE.SphereGeometry(0.5, 10, 8), 0.16, 4.2);
    var polypMat = new THREE.MeshLambertMaterial({ map: organicTexture('#b8688a', 'rgba(60,20,44,0.6)', 'pores') });
    scatterInstanced(polypGeo, polypMat, 1700, { noiseMin: -0.62, sMin: 0.25, sMax: 0.85, hues: [0.85, 0.93, 0.98, 0.5, 0.13] });

    // Tube sponges: striated, slightly warped
    var tubeGeo = displaceGeo(new THREE.CylinderGeometry(0.16, 0.26, 1.5, 9), 0.06, 3.4);
    var tubeMat = new THREE.MeshLambertMaterial({ map: organicTexture('#8a5ec9', 'rgba(30,14,60,0.7)', 'stripes') });
    scatterInstanced(tubeGeo, tubeMat, 600, { noiseMin: -0.45, sMin: 0.5, sMax: 1.3, sink: 0.55, hues: [0.75, 0.8, 0.02, 0.48] });

    // Seagrass tufts: crossed alpha-tested blade planes
    var bladeTex = organicTexture('#3f9c58', '#63c96f', 'blades');
    var grassMat = new THREE.MeshLambertMaterial({ map: bladeTex, alphaTest: 0.35, side: THREE.DoubleSide, transparent: true });
    var grassGeo = (function () {
      var g = new THREE.BufferGeometry();
      var verts = [], uvs = [], idx = [];
      // two crossed quads
      var quads = [[-0.6, 0, 0, 0.6, 0, 0], [0, 0, -0.6, 0, 0, 0.6]];
      for (var q = 0; q < 2; q++) {
        var a = quads[q], base = q * 4;
        verts.push(a[0], 0, a[2], a[3], 0, a[5], a[3], 1.25, a[5], a[0], 1.25, a[2]);
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    })();
    scatterInstanced(grassGeo, grassMat, 1400, { noiseMin: -0.58, sMin: 0.6, sMax: 1.5, hues: [0.3, 0.34, 0.38] });

    // Sea urchins: heavily-sculpted spiky balls
    var urchinGeo = displaceGeo(new THREE.IcosahedronGeometry(0.35, 1), 0.55, 5.5);
    var urchinMat = new THREE.MeshLambertMaterial({ map: organicTexture('#3a2050', 'rgba(10,4,20,0.7)', 'pores') });
    scatterInstanced(urchinGeo, urchinMat, 180, { noiseMin: -0.5, sMin: 0.5, sMax: 1.1, hues: [0.78, 0.72, 0.95] });

    // Sand dollars: flat discs with the five-petal rosette
    var dollarGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.06, 18);
    var dollarMat = new THREE.MeshLambertMaterial({ map: organicTexture('#ddd0b0', 'rgba(120,105,70,0.55)', 'sanddollar') });
    scatterInstanced(dollarGeo, dollarMat, 150, { noiseMin: -0.9, sMin: 0.5, sMax: 1.0, hues: [0.11, 0.13], creep: 0.06 });

    // Starfish: extruded five-armed stars resting on the sand
    var starShape = new THREE.Shape();
    for (var sp = 0; sp < 10; sp++) {
      var sa = (sp / 10) * Math.PI * 2 - Math.PI / 2;
      var sr = sp % 2 === 0 ? 0.5 : 0.21;
      if (sp === 0) starShape.moveTo(Math.cos(sa) * sr, Math.sin(sa) * sr);
      else starShape.lineTo(Math.cos(sa) * sr, Math.sin(sa) * sr);
    }
    starShape.closePath();
    var starGeo = new THREE.ExtrudeGeometry(starShape, { depth: 0.12, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 });
    starGeo.rotateX(-Math.PI / 2);
    var starMat = new THREE.MeshLambertMaterial({ map: organicTexture('#ff8a4a', 'rgba(120,40,10,0.5)', 'pores'), emissive: 0x141008 });
    scatterInstanced(starGeo, starMat, 160, { noiseMin: -0.9, sMin: 0.4, sMax: 1.1, hues: [0.04, 0.08, 0.93, 0.6], creep: 0.1 });

    // Staghorn corals: perf — 12 pre-built bundle geometries, ALL placements
    // merged into two big meshes (one per color), 2 draw calls total.
    var stagMat1 = new THREE.MeshLambertMaterial({ map: organicTexture('#e0b06a', 'rgba(120,70,20,0.55)', 'pores'), color: 0xffc9a0 });
    var stagMat2 = new THREE.MeshLambertMaterial({ map: organicTexture('#d97a8f', 'rgba(90,20,40,0.55)', 'pores'), color: 0xff9db5 });
    var bundleGeos = [];
    for (var bg2 = 0; bg2 < 12; bg2++) {
      var bundleParts = [];
      var nBranch = 4 + Math.floor(Math.random() * 4);
      for (var b = 0; b < nBranch; b++) {
        var a = (b / nBranch) * Math.PI * 2 + Math.random();
        var lean = 0.35 + Math.random() * 0.5;
        var h = 1.4 + Math.random() * 1.8;
        var curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(Math.cos(a) * lean * 0.5, h * 0.45, Math.sin(a) * lean * 0.5),
          new THREE.Vector3(Math.cos(a) * lean * 1.2 + (Math.random() - 0.5) * 0.4, h * 0.8, Math.sin(a) * lean * 1.2),
          new THREE.Vector3(Math.cos(a) * lean * 1.5, h, Math.sin(a) * lean * 1.5)
        ]);
        bundleParts.push({ geo: new THREE.TubeGeometry(curve, 5, 0.09 + Math.random() * 0.05, 5, false),
          matrix: partMatrix(0, 0, 0, 0, 0, 0) });
      }
      bundleGeos.push(mergeParts(bundleParts, false));
    }
    var pool1 = [], pool2 = [];
    for (var i = 0; i < 440; i++) {
      var x = (Math.random() - 0.5) * W.reefRadius * 2;
      var z = (Math.random() - 0.5) * W.reefRadius * 2;
      if (Math.sqrt(x * x + z * z) > W.reefRadius) continue;
      if (patchNoise(x, z) < -0.5) continue;
      if (nearChestSpot(x, z, 3.2)) continue; // staghorns are tall — extra margin
      var sc = 0.7 + Math.random() * 0.9;
      var part = { geo: bundleGeos[Math.floor(Math.random() * bundleGeos.length)],
        matrix: partMatrix(x, terrainHeight(x, z), z, 0, Math.random() * Math.PI * 2, 0, sc, sc, sc) };
      (Math.random() < 0.5 ? pool1 : pool2).push(part);
      if (sc > 0.95) addCollider(x, z, sc * 0.9, terrainHeight(x, z) - 1, terrainHeight(x, z) + sc * 2.2);
      groundCoverCount++;
    }
    scene.add(new THREE.Mesh(mergeParts(pool1, false), stagMat1));
    scene.add(new THREE.Mesh(mergeParts(pool2, false), stagMat2));
  }

  // ---- Structure collision -----------------------------------------------
  // Cylinder colliders (x, z, r, y0, y1) for everything solid enough to block
  var colliders = [];
  function addCollider(x, z, r, y0, y1) {
    colliders.push({ x: x, z: z, r: r, y0: y0, y1: y1 });
  }

  // Push a position out of any collider it overlaps; kill inward velocity.
  function resolveCollision(p, pr, vel) {
    // cave ceiling: inside the dome you stay UNDER the rock
    if (cave) {
      var cdx = p.x - cave.x, cdz = p.z - cave.z;
      var cd2 = cdx * cdx + cdz * cdz;
      var innerR = cave.r - 3;
      if (cd2 < innerR * innerR) {
        var ceilY = cave.cy + Math.sqrt(Math.max(4, cave.r * cave.r - cd2)) - 2.5;
        if (p.y > ceilY) {
          p.y = ceilY;
          if (vel && vel.y > 0) vel.y = 0;
        }
      }
    }
    // two passes: pushing out of one collider can land you inside a
    // neighbor in dense coral clusters — the second pass settles it
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < colliders.length; i++) {
        var c = colliders[i];
        if (p.y < c.y0 || p.y > c.y1) continue;
        var dx = p.x - c.x, dz = p.z - c.z;
        var rr = c.r + pr;
        var d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr) continue;
        var d = Math.sqrt(d2), nx, nz;
        if (d < 0.01) { nx = 1; nz = 0; } // dead center: push out along +x
        else { nx = dx / d; nz = dz / d; }
        p.x = c.x + nx * rr;
        p.z = c.z + nz * rr;
        if (vel) {
          var dot = vel.x * nx + vel.z * nz;
          if (dot < 0) { vel.x -= nx * dot; vel.z -= nz * dot; }
        }
      }
    }
  }

  // Dense small-scale ground detail: sea fans, anemones, shell litter.
  // Perf: ALL of it bakes into a single vertex-colored merged mesh (1 draw).
  function buildReefClutter() {
    var i, j, x, z, y;
    var parts = [];
    var fanGeo = new THREE.CircleGeometry(1, 8, 0, Math.PI);
    var stalkGeo = new THREE.CylinderGeometry(0.28, 0.4, 0.7, 6);
    var tipGeo = new THREE.CylinderGeometry(0.05, 0.08, 0.6, 4);
    var shellGeo = new THREE.SphereGeometry(0.24, 6, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    var tmp = new THREE.Color();

    for (i = 0; i < 55; i++) { // sea fans (static now — the kelp carries the motion)
      x = (Math.random() - 0.5) * W.reefRadius * 2.1;
      z = (Math.random() - 0.5) * W.reefRadius * 2.1;
      y = terrainHeight(x, z);
      var fanS = 1 + Math.random() * 1.4;
      parts.push({ geo: fanGeo, color: Math.random() < 0.5 ? '#ff7aa8' : '#b479ff',
        matrix: partMatrix(x, y + 0.1, z, 0, Math.random() * Math.PI, 0, fanS, fanS, 1) });
    }
    for (i = 0; i < 90; i++) { // anemones: tan stalk + colorful tip crowns
      x = (Math.random() - 0.5) * W.reefRadius * 2;
      z = (Math.random() - 0.5) * W.reefRadius * 2;
      y = terrainHeight(x, z);
      tmp.setHSL(Math.random(), 0.9, 0.65);
      var tipCol = '#' + tmp.getHexString();
      parts.push({ geo: stalkGeo, color: '#d9c9a0', matrix: partMatrix(x, y + 0.35, z, 0, 0, 0) });
      for (j = 0; j < 7; j++) {
        var a = (j / 7) * Math.PI * 2;
        parts.push({ geo: tipGeo, color: tipCol,
          matrix: partMatrix(x + Math.cos(a) * 0.2, y + 0.95, z + Math.sin(a) * 0.2,
            Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5) });
      }
    }
    var litterCols = ['#d8c9a3', '#ff9d5c', '#ffffff', '#ffc9de'];
    for (i = 0; i < 120; i++) { // shell litter
      x = (Math.random() - 0.5) * W.reefRadius * 2.2;
      z = (Math.random() - 0.5) * W.reefRadius * 2.2;
      y = terrainHeight(x, z);
      var ls = 0.7 + Math.random() * 0.7;
      parts.push({ geo: shellGeo, color: litterCols[Math.floor(Math.random() * litterCols.length)],
        matrix: partMatrix(x, y + 0.06, z, 0, Math.random() * Math.PI, 0, ls, ls, ls) });
    }
    var clutterMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x0d0d0d });
    scene.add(new THREE.Mesh(mergeParts(parts, true), clutterMat));
  }

  // (light shafts removed — they cost far more GPU fill than they gave back)

  // ---- Zone 2: The Abyss -------------------------------------------------
  var spireGeo = null;
  function buildAbyss() {
    // sparse dark rock spires, sculpted + textured
    var mat = new THREE.MeshLambertMaterial({ color: 0x232f4a, map: organicTexture('#2a3550', 'rgba(8,12,26,0.6)', 'mottle') });
    spireGeo = displaceGeo(new THREE.ConeGeometry(1, 1, 9, 4), 0.12, 3.2);
    for (var i = 0; i < 60; i++) {
      var x, z, spireTry = 0;
      do { // never grow a spire over a chest (v22 clearance rule, abyss edition)
        x = (Math.random() - 0.5) * 220;
        z = W.abyssStartZ - 40 + Math.random() * 380;
      } while (nearChestSpot(x, z, 5.2) && ++spireTry < 12);
      var h = 6 + Math.random() * 18;
      var spireR = 1.5 + Math.random() * 3;
      var spire = new THREE.Mesh(spireGeo, mat);
      spire.scale.set(spireR, h, spireR);
      var sy = terrainHeight(x, z);
      spire.position.set(x, sy + h / 2 - 1, z);
      scene.add(spire);
      addCollider(x, z, spireR * 0.7, sy - 2, sy + h - 1);
    }
  }

  function buildParticles() {
    // (floating light particles removed in the v20 performance pass)
    particles = null;
  }

  // ---- Rainbow Jellyfish trail (guides to boss arena) --------------------
  function makeJellyfish(hue, withLight) {
    var g = new THREE.Group();
    var color = new THREE.Color().setHSL(hue, 1, 0.65);
    var bellMat = new THREE.MeshLambertMaterial({
      color: color, emissive: color, emissiveIntensity: 0.9,
      transparent: true, opacity: 0.85
    });
    var bell = new THREE.Mesh(new THREE.SphereGeometry(1.4, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), bellMat);
    g.add(bell);
    // perf: all 6 tentacles merged into one mesh
    var tenMat = new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.6 });
    if (!makeJellyfish._tenGeo) {
      var tenParts = [];
      var oneTen = new THREE.CylinderGeometry(0.05, 0.02, 2.6, 4);
      for (var i = 0; i < 6; i++) {
        var a = (i / 6) * Math.PI * 2;
        tenParts.push({ geo: oneTen, matrix: partMatrix(Math.cos(a) * 0.7, -1.3, Math.sin(a) * 0.7, 0, 0, 0) });
      }
      makeJellyfish._tenGeo = mergeParts(tenParts, false);
    }
    g.add(new THREE.Mesh(makeJellyfish._tenGeo, tenMat));
    if (withLight) {
      var light = new THREE.PointLight(color, 1.4, 26);
      light.position.y = 0.5;
      g.add(light);
    }
    var glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: color, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    glow.scale.set(8, 8, 1);
    g.add(glow);
    return g;
  }

  var _glowTex = null;
  function glowTexture() {
    if (_glowTex) return _glowTex;
    var c = document.createElement('canvas'); c.width = 64; c.height = 64;
    var ctx = c.getContext('2d');
    var grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 64, 64);
    _glowTex = new THREE.CanvasTexture(c);
    return _glowTex;
  }

  function buildJellyfishTrail() {
    // A rainbow chain from reef edge into the abyss toward the arena
    var start = new THREE.Vector3(0, -14, W.reefRadius - 10);
    var end = new THREE.Vector3(W.bossArenaCenter.x, W.bossArenaCenter.y + 14, W.bossArenaCenter.z - 20);
    var COUNT = 14;
    for (var i = 0; i < COUNT; i++) {
      var t = i / (COUNT - 1);
      var p = start.clone().lerp(end, t);
      p.x += Math.sin(t * Math.PI * 2) * 14;
      var jf = makeJellyfish(t * 0.9, i % 3 === 0); // rainbow hues; light every 3rd (perf)
      jf.position.copy(p);
      jf.userData.basePos = p.clone();
      jf.userData.phase = Math.random() * Math.PI * 2;
      jellies.push(jf);
      scene.add(jf);
    }
  }

  // ---- Coves & Tunnels ---------------------------------------------------
  // Coves: sheltered rock pockets with treasure. Tunnels: swim-through arch runs.
  var COVES = [
    { x: -55, z: 130, opening: 0 },          // opening faces +x (east)
    { x: 65,  z: 200, opening: Math.PI }     // opening faces -x (west)
  ];
  var TUNNELS = [
    { x: -20, z0: 250, z1: 300, n: 6 },
    { x: 25,  z0: 340, z1: 390, n: 6 }
  ];

  function buildCovesAndTunnels() {
    var rockMat = new THREE.MeshLambertMaterial({ color: 0x33465e, map: organicTexture('#3a4c66', 'rgba(12,18,32,0.55)', 'mottle') });
    var glowMat = new THREE.MeshLambertMaterial({ color: 0x59f2ff, emissive: 0x2fa8c9, emissiveIntensity: 0.9 });
    var i, j;
    // Coves: ring of tall spires with an opening arc; glow crystals + light inside
    for (i = 0; i < COVES.length; i++) {
      var cv = COVES[i];
      var R = 13;
      for (j = 0; j < 16; j++) {
        var a = (j / 16) * Math.PI * 2;
        // leave a ~70° opening
        var diff = Math.atan2(Math.sin(a - cv.opening), Math.cos(a - cv.opening));
        if (Math.abs(diff) < 0.6) continue;
        var sx = cv.x + Math.cos(a) * R, sz = cv.z + Math.sin(a) * R;
        var h = 12 + Math.random() * 8;
        var cvR = 2.2 + Math.random() * 1.6;
        var spire = new THREE.Mesh(new THREE.ConeGeometry(cvR, h, 6), rockMat);
        var cvY = terrainHeight(sx, sz);
        spire.position.set(sx, cvY + h / 2 - 1.5, sz);
        spire.rotation.y = Math.random() * Math.PI;
        scene.add(spire);
        addCollider(sx, sz, cvR * 0.75, cvY - 2, cvY + h - 1.5);
      }
      for (j = 0; j < 4; j++) {
        var ca = Math.random() * Math.PI * 2, cr = Math.random() * 7;
        var cx = cv.x + Math.cos(ca) * cr, cz = cv.z + Math.sin(ca) * cr;
        var crys = new THREE.Mesh(new THREE.OctahedronGeometry(0.5 + Math.random() * 0.5, 0), glowMat);
        crys.position.set(cx, terrainHeight(cx, cz) + 0.6, cz);
        scene.add(crys);
      }
      var cl = new THREE.PointLight(0x59f2ff, 1.1, 30);
      cl.position.set(cv.x, terrainHeight(cv.x, cv.z) + 6, cv.z);
      scene.add(cl);
    }
    // Tunnels: rows of stone arches to swim through, with guide lights
    for (i = 0; i < TUNNELS.length; i++) {
      var tn = TUNNELS[i];
      for (j = 0; j < tn.n; j++) {
        var tz = tn.z0 + (tn.z1 - tn.z0) * (j / (tn.n - 1));
        var ty = terrainHeight(tn.x, tz);
        var arch = new THREE.Mesh(new THREE.TorusGeometry(6.5, 1.8, 6, 10), rockMat);
        arch.position.set(tn.x, ty + 2.5, tz);
        arch.rotation.x = 0; // upright ring facing z — swim through it
        arch.rotation.z = (Math.random() - 0.5) * 0.2;
        scene.add(arch);
        // ring sides are solid; the middle stays swimmable
        addCollider(tn.x - 6.5, tz, 1.9, ty - 6, ty + 10);
        addCollider(tn.x + 6.5, tz, 1.9, ty - 6, ty + 10);
        if (j % 2 === 0) {
          var marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.4, 0), glowMat);
          marker.position.set(tn.x + 5.4, ty + 4, tz);
          scene.add(marker);
        }
      }
      var tl = new THREE.PointLight(0x7dffd0, 0.9, 34);
      tl.position.set(tn.x, terrainHeight(tn.x, (tn.z0 + tn.z1) / 2) + 6, (tn.z0 + tn.z1) / 2);
      scene.add(tl);
    }
  }

  // ---- Boss Arena --------------------------------------------------------
  function buildBossArena() {
    var c = W.bossArenaCenter;
    var mat = new THREE.MeshLambertMaterial({ color: 0x2b3a5e, emissive: 0x14355e, emissiveIntensity: 0.5, map: organicTexture('#31426b', 'rgba(10,16,34,0.55)', 'mottle') });
    for (var i = 0; i < 14; i++) {
      var a = (i / 14) * Math.PI * 2;
      var h = 10 + Math.random() * 10;
      var px = c.x + Math.cos(a) * W.bossArenaRadius, pz = c.z + Math.sin(a) * W.bossArenaRadius;
      var py = terrainHeight(px, pz);
      var pillar = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.4, h, 6), mat);
      pillar.position.set(px, py + h / 2 - 1, pz);
      scene.add(pillar);
      addCollider(px, pz, 2.1, py - 2, py + h - 1);
    }
    var arenaLight = new THREE.PointLight(0x3d6bff, 1.2, 70);
    arenaLight.position.set(c.x, c.y + 12, c.z);
    scene.add(arenaLight);
    buildBossCave(c);
  }

  // ---- The Shark Cave: a huge rock dome over the arena -------------------
  // Walls + ceiling with one entrance gap facing the approach (-z). You have
  // to swim IN through the mouth of the cave to face the boss.
  var cave = null; // {x, z, r, cy} for the ceiling clamp
  function buildBossCave(c) {
    var R = W.bossArenaRadius + 8;                 // dome radius (~42)
    var floorY = terrainHeight(c.x, c.z);
    var cy = floorY + 3;                           // dome center height
    var GAP = 0.55;                                // entrance angular width
    var caveMat = new THREE.MeshLambertMaterial({
      color: 0x232c44,
      map: organicTexture('#252f4a', 'rgba(6,10,22,0.6)', 'mottle'),
      side: THREE.DoubleSide
    });
    var dome = new THREE.Mesh(
      new THREE.SphereGeometry(R, 30, 18, GAP / 2, Math.PI * 2 - GAP, 0, Math.PI * 0.66),
      caveMat);
    dome.position.set(c.x, cy, c.z);
    dome.rotation.y = -Math.PI / 2; // swing the gap to face -z (the approach)
    scene.add(dome);

    // entrance frame: two big fang-spires flanking the mouth
    var halfGapWorld = GAP / 2;
    for (var s = -1; s <= 1; s += 2) {
      var a = -Math.PI / 2 + s * (halfGapWorld + 0.06);
      var fx = c.x + Math.cos(a) * (R - 1), fz = c.z + Math.sin(a) * (R - 1);
      var fy = terrainHeight(fx, fz);
      var h = 22 + Math.random() * 6;
      var fang = new THREE.Mesh(spireGeo, caveMat);
      fang.scale.set(3.4, h, 3.4);
      fang.position.set(fx, fy + h / 2 - 1, fz);
      scene.add(fang);
      addCollider(fx, fz, 2.6, fy - 2, fy + h);
    }

    // stalactites hanging inside the ceiling
    var stalGeo = new THREE.ConeGeometry(1, 1, 6);
    for (var st = 0; st < 10; st++) {
      var sa = Math.random() * Math.PI * 2;
      var sr = Math.random() * R * 0.55;
      var sx = c.x + Math.cos(sa) * sr, sz = c.z + Math.sin(sa) * sr;
      var ceilH = cy + Math.sqrt(Math.max(1, R * R - sr * sr)) - 1.5;
      var sh = 4 + Math.random() * 7;
      var stal = new THREE.Mesh(stalGeo, caveMat);
      stal.scale.set(1 + Math.random() * 1.4, sh, 1 + Math.random() * 1.4);
      stal.rotation.x = Math.PI; // point down
      stal.position.set(sx, ceilH - sh / 2, sz);
      scene.add(stal);
    }

    // glow crystals so the fight isn't pitch black
    var glowMat = new THREE.MeshLambertMaterial({ color: 0x59f2ff, emissive: 0x2fa8c9, emissiveIntensity: 1.1 });
    for (var gc = 0; gc < 6; gc++) {
      var ga = (gc / 6) * Math.PI * 2;
      var gx = c.x + Math.cos(ga) * (R - 6), gz = c.z + Math.sin(ga) * (R - 6);
      var crys = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), glowMat);
      crys.position.set(gx, terrainHeight(gx, gz) + 1, gz);
      scene.add(crys);
    }

    // wall colliders all around the rim, skipping the entrance
    var N = 40;
    for (var i = 0; i < N; i++) {
      var wa = (i / N) * Math.PI * 2 - Math.PI;
      // entrance faces -z => angle -PI/2 in atan2(z,x) terms
      var dGap = Math.atan2(Math.sin(wa + Math.PI / 2), Math.cos(wa + Math.PI / 2));
      if (Math.abs(dGap) < halfGapWorld + 0.10) continue;
      var wx = c.x + Math.cos(wa) * (R - 1.5);
      var wz = c.z + Math.sin(wa) * (R - 1.5);
      addCollider(wx, wz, 3.8, floorY - 4, cy + R);
    }
    cave = { x: c.x, z: c.z, r: R, cy: cy };
  }

  // ---- Chests ------------------------------------------------------------
  function makeChest(id, x, z) {
    var y = terrainHeight(x, z);
    var g = new THREE.Group();
    if (!makeChest._wood) {
      makeChest._wood = new THREE.MeshLambertMaterial({ color: 0x9a6a35, map: organicTexture('#8a5a2b', 'rgba(48,28,10,0.65)', 'wood') });
      makeChest._trim = new THREE.MeshLambertMaterial({ color: 0xd9a441, emissive: 0x553300, emissiveIntensity: 0.4, map: organicTexture('#d9a441', 'rgba(90,55,0,0.4)', 'mottle') });
    }
    var wood = makeChest._wood;
    var trim = makeChest._trim;
    var body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.0, 1.2), wood);
    body.position.y = 0.5;
    g.add(body);
    var lid = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.5, 1.2), trim);
    lid.position.set(0, 1.25, 0);
    g.add(lid);
    var latch = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.35, 0.1), trim);
    latch.position.set(0, 0.95, 0.65);
    g.add(latch);
    g.position.set(x, y, z);
    g.rotation.y = Math.random() * Math.PI * 2;
    scene.add(g);
    addCollider(x, z, 1.1, y - 1, y + 1.8);
    return { id: id, mesh: g, lid: lid, pos: g.position, opened: false };
  }

  function buildChests() {
    // deterministic-ish placement ring around reef + a few in abyss approach
    var spots = CHEST_SPOTS; // single source of truth (decor keeps clear of these)
    for (var i = 0; i < spots.length; i++) {
      var ch = makeChest('chest_' + i, spots[i][0], spots[i][1]);
      if (GameManager.state.openedChests.indexOf(ch.id) >= 0) {
        ch.opened = true;
        ch.lid.rotation.x = -1.9;
        ch.lid.position.set(0, 1.35, -0.5);
      }
      chests.push(ch);
    }
  }

  function openChest(chest) {
    if (chest.opened) return;
    chest.opened = true;
    chest.lid.rotation.x = -1.9;
    chest.lid.position.set(0, 1.35, -0.5);
    GameManager.state.openedChests.push(chest.id);
    EventBus.emit('chest:opened', { pos: chest.pos });
  }

  // ---- Wild fish ---------------------------------------------------------
  /* =====================================================================
     Tropical reef fish — texture + mesh builders (authored by Opus 5 agent)
     species: 0 = deep-bodied tang, 1 = slender wrasse, 2 = round damsel
     Head faces +X, tail at -X, total length ~0.84 units.
     ===================================================================== */

  function makeRealFishTexture(species, baseHex) {
    if (!makeRealFishTexture._cache) { makeRealFishTexture._cache = {}; }
    var sp = (((species | 0) % 3) + 3) % 3;
    var hex = (typeof baseHex === 'number') ? (baseHex | 0) : 0xff9a3d;
    var key = sp + ':' + hex;
    if (makeRealFishTexture._cache[key]) { return makeRealFishTexture._cache[key]; }

    var TW = 256, TH = 128;
    var cv = document.createElement('canvas');
    cv.width = TW;
    cv.height = TH;
    var c = cv.getContext('2d');

    var R0 = (hex >> 16) & 255, G0 = (hex >> 8) & 255, B0 = hex & 255;

    function cl(v) { v = Math.round(v); return v < 0 ? 0 : (v > 255 ? 255 : v); }
    function tone(f) {
      var r, g, b, t;
      if (f >= 1) {
        t = f - 1;
        r = R0 + (255 - R0) * t; g = G0 + (255 - G0) * t; b = B0 + (255 - B0) * t;
      } else {
        r = R0 * f; g = G0 * f; b = B0 * f;
      }
      return 'rgb(' + cl(r) + ',' + cl(g) + ',' + cl(b) + ')';
    }

    var seed = (sp * 7717 + (hex & 0xffff) + 9173) % 2147483647;
    if (seed <= 0) { seed += 2147483646; }
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

    var g0 = c.createLinearGradient(0, 0, 0, TH);
    g0.addColorStop(0.00, tone(0.34));
    g0.addColorStop(0.12, tone(0.58));
    g0.addColorStop(0.30, tone(0.86));
    g0.addColorStop(0.50, tone(1.02));
    g0.addColorStop(0.68, tone(1.18));
    g0.addColorStop(0.86, tone(1.50));
    g0.addColorStop(1.00, tone(1.78));
    c.fillStyle = g0;
    c.fillRect(0, 0, TW, TH);

    var i, k, x, y, r;

    if (sp === 0) {
      for (i = 0; i < 6; i++) {
        x = 12 + i * 38 + rnd() * 9;
        var wdt = 11 + rnd() * 9;
        var lean = 13 + rnd() * 7;
        c.beginPath();
        c.moveTo(x, 0);
        c.quadraticCurveTo(x + lean * 0.35, TH * 0.5, x + lean, TH);
        c.lineTo(x + lean + wdt, TH);
        c.quadraticCurveTo(x + lean * 0.35 + wdt * 1.1, TH * 0.5, x + wdt, 0);
        c.closePath();
        c.fillStyle = (i === 3) ? 'rgba(255,246,214,0.30)' : 'rgba(16,12,34,0.40)';
        c.fill();
      }
      c.beginPath();
      c.moveTo(212, 0);
      c.quadraticCurveTo(216, TH * 0.5, 210, TH * 0.86);
      c.lineTo(226, TH * 0.86);
      c.quadraticCurveTo(232, TH * 0.5, 228, 0);
      c.closePath();
      c.fillStyle = 'rgba(10,8,26,0.34)';
      c.fill();
      c.beginPath();
      c.ellipse(46, 40, 30, 20, 0, 0, Math.PI * 2);
      c.fillStyle = 'rgba(255,224,120,0.20)';
      c.fill();
    } else if (sp === 1) {
      for (i = 0; i < 5; i++) {
        y = 16 + i * 23 + rnd() * 4;
        c.beginPath();
        c.moveTo(-6, y + 13);
        c.bezierCurveTo(70, y + 6, 150, y - 3, 262, y - 12);
        c.lineWidth = 5 + rnd() * 5;
        c.strokeStyle = (i % 2 === 0) ? 'rgba(24,16,54,0.30)' : 'rgba(255,244,206,0.26)';
        c.stroke();
      }
      for (i = 0; i < 7; i++) {
        x = 18 + i * 32;
        c.beginPath();
        c.moveTo(x, 42);
        c.lineTo(x + 12, 62);
        c.lineTo(x, 82);
        c.lineWidth = 2.4;
        c.strokeStyle = 'rgba(255,255,255,0.16)';
        c.stroke();
      }
      c.beginPath();
      c.moveTo(0, 60);
      c.bezierCurveTo(80, 55, 160, 52, 256, 48);
      c.lineWidth = 2;
      c.strokeStyle = 'rgba(255,255,255,0.22)';
      c.stroke();
    } else {
      for (i = 0; i < 78; i++) {
        x = rnd() * TW;
        y = rnd() * TH;
        r = 1.8 + rnd() * 4.2;
        c.beginPath();
        c.ellipse(x, y, r, r * (0.72 + rnd() * 0.3), rnd() * 3, 0, Math.PI * 2);
        c.fillStyle = (rnd() > 0.46) ? 'rgba(255,255,255,0.26)' : 'rgba(14,18,48,0.28)';
        c.fill();
      }
      c.beginPath();
      c.arc(40, 44, 15, 0, Math.PI * 2);
      c.fillStyle = 'rgba(255,240,190,0.30)';
      c.fill();
      c.beginPath();
      c.arc(40, 44, 9, 0, Math.PI * 2);
      c.fillStyle = 'rgba(10,10,30,0.46)';
      c.fill();
    }

    c.lineWidth = 1;
    for (k = 0; k < 10; k++) {
      y = 8 + k * 12.6;
      var off = (k % 2) * 6.5;
      for (x = 4 + off; x < TW + 10; x += 13) {
        c.beginPath();
        c.arc(x, y, 6.6, Math.PI * 0.16, Math.PI * 0.84);
        c.strokeStyle = 'rgba(255,255,255,0.11)';
        c.stroke();
        c.beginPath();
        c.arc(x, y + 1.6, 6.6, Math.PI * 0.22, Math.PI * 0.78);
        c.strokeStyle = 'rgba(0,0,0,0.08)';
        c.stroke();
      }
    }

    var ir1 = c.createRadialGradient(150, 44, 3, 150, 44, 86);
    ir1.addColorStop(0, 'rgba(140,255,238,0.17)');
    ir1.addColorStop(1, 'rgba(140,255,238,0.0)');
    c.fillStyle = ir1;
    c.fillRect(0, 0, TW, TH);

    var ir2 = c.createRadialGradient(66, 78, 3, 66, 78, 72);
    ir2.addColorStop(0, 'rgba(255,150,235,0.14)');
    ir2.addColorStop(1, 'rgba(255,150,235,0.0)');
    c.fillStyle = ir2;
    c.fillRect(0, 0, TW, TH);

    var ir3 = c.createRadialGradient(226, 58, 3, 226, 58, 64);
    ir3.addColorStop(0, 'rgba(255,236,150,0.20)');
    ir3.addColorStop(1, 'rgba(255,236,150,0.0)');
    c.fillStyle = ir3;
    c.fillRect(0, 0, TW, TH);

    c.beginPath();
    c.moveTo(202, 2);
    c.bezierCurveTo(180, 40, 180, 90, 204, 126);
    c.lineTo(213, 126);
    c.bezierCurveTo(190, 90, 190, 40, 211, 2);
    c.closePath();
    c.fillStyle = 'rgba(8,10,28,0.30)';
    c.fill();
    c.beginPath();
    c.moveTo(213, 4);
    c.bezierCurveTo(192, 42, 192, 90, 215, 124);
    c.lineWidth = 2.2;
    c.strokeStyle = 'rgba(255,255,255,0.20)';
    c.stroke();

    var dg = c.createLinearGradient(0, 0, 0, 36);
    dg.addColorStop(0, 'rgba(5,9,26,0.52)');
    dg.addColorStop(1, 'rgba(5,9,26,0.0)');
    c.fillStyle = dg;
    c.fillRect(0, 0, TW, 36);

    var bg = c.createLinearGradient(0, 72, 0, TH);
    bg.addColorStop(0, 'rgba(255,252,244,0.0)');
    bg.addColorStop(0.55, 'rgba(255,252,244,0.32)');
    bg.addColorStop(1, 'rgba(255,252,244,0.70)');
    c.fillStyle = bg;
    c.fillRect(0, 72, TW, TH - 72);

    var pg = c.createLinearGradient(0, 0, 26, 0);
    pg.addColorStop(0, 'rgba(0,0,0,0.30)');
    pg.addColorStop(1, 'rgba(0,0,0,0.0)');
    c.fillStyle = pg;
    c.fillRect(0, 0, 26, TH);

    var sg = c.createLinearGradient(TW, 0, TW - 30, 0);
    sg.addColorStop(0, 'rgba(46,26,18,0.34)');
    sg.addColorStop(1, 'rgba(46,26,18,0.0)');
    c.fillStyle = sg;
    c.fillRect(TW - 30, 0, 30, TH);

    var tex = new THREE.CanvasTexture(cv);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    makeRealFishTexture._cache[key] = tex;
    return tex;
  }

  function makeRealFishMesh(species, baseHex) {
    var sp = (((species | 0) % 3) + 3) % 3;
    var hex = (typeof baseHex === 'number') ? (baseHex | 0) : 0xff9a3d;
    var group = new THREE.Group();

    if (!makeRealFishMesh._sphHi) { makeRealFishMesh._sphHi = new THREE.SphereGeometry(1, 10, 8); }
    if (!makeRealFishMesh._sphMd) { makeRealFishMesh._sphMd = new THREE.SphereGeometry(1, 8, 6); }
    if (!makeRealFishMesh._sphLo) { makeRealFishMesh._sphLo = new THREE.SphereGeometry(1, 6, 4); }

    function tint(col, amt) {
      var r = (col >> 16) & 255, g = (col >> 8) & 255, b = col & 255;
      r = Math.round(r + (255 - r) * amt);
      g = Math.round(g + (255 - g) * amt);
      b = Math.round(b + (255 - b) * amt);
      return (r << 16) | (g << 8) | b;
    }

    var SPEC = [
      { xt: -0.27, xh: 0.31, maxR: 0.150, full: 0.60, peak: 0.60, zf: 0.46,
        tail: 0.27, tallT: 1.28, fork: 0.52,
        dx0: -0.15, dx1: 0.17, dorH: 1.00, dorRays: 6,
        ax0: -0.15, ax1: 0.01, anaH: 0.62, anaRays: 4, finSc: 1.00 },
      { xt: -0.30, xh: 0.35, maxR: 0.084, full: 1.00, peak: 0.55, zf: 0.58,
        tail: 0.20, tallT: 1.60, fork: 0.34,
        dx0: -0.22, dx1: 0.20, dorH: 0.72, dorRays: 6,
        ax0: -0.20, ax1: 0.02, anaH: 0.52, anaRays: 4, finSc: 0.80 },
      { xt: -0.28, xh: 0.30, maxR: 0.132, full: 0.68, peak: 0.56, zf: 0.52,
        tail: 0.27, tallT: 1.24, fork: 0.44,
        dx0: -0.16, dx1: 0.13, dorH: 0.82, dorRays: 5,
        ax0: -0.15, ax1: 0.01, anaH: 0.56, anaRays: 3, finSc: 0.88 }
    ];
    var P = SPEC[sp];
    var LEN = P.xh - P.xt;
    var bias = Math.log(0.5) / Math.log(P.peak);

    function radT(t) {
      if (t < 0) { t = 0; }
      if (t > 1) { t = 1; }
      var q = Math.sin(Math.PI * Math.pow(t, bias));
      if (q < 0) { q = 0; }
      return P.maxR * Math.pow(q, P.full) +
             P.maxR * 0.17 * Math.pow(1 - t, 2.6) +
             P.maxR * 0.11 * Math.pow(t, 7);
    }
    function radX(x) { return radT((x - P.xt) / LEN); }
    function surfZ(x, y) {
      var rr = radX(x);
      var q = rr * rr - y * y;
      if (q < 0.000001) { q = 0.000001; }
      return P.zf * Math.sqrt(q);
    }

    // perf: body geometry is deterministic per species — build once, share
    if (!makeRealFishMesh._bodyGeo) { makeRealFishMesh._bodyGeo = {}; }
    var bodyGeo = makeRealFishMesh._bodyGeo[sp];
    var NP = 12, SEG = 24, PHI0 = Math.PI * 0.5;
    var j, i;
    if (!bodyGeo) {
      var pts = [], t, rr;
      for (j = 0; j < NP; j++) {
        t = j / (NP - 1);
        rr = radT(t);
        if (rr < 0.004) { rr = 0.004; }
        pts.push(new THREE.Vector2(rr, P.xt + LEN * t));
      }

      bodyGeo = new THREE.LatheGeometry(pts, SEG, PHI0, Math.PI * 2);

      var nrm = bodyGeo.attributes.normal;
      for (j = 0; j < NP; j++) {
        var iA = j, iB = j + SEG * NP;
        var nx = (nrm.getX(iA) + nrm.getX(iB)) * 0.5;
        var ny = (nrm.getY(iA) + nrm.getY(iB)) * 0.5;
        var nz = (nrm.getZ(iA) + nrm.getZ(iB)) * 0.5;
        var nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (nl > 0.00001) { nx /= nl; ny /= nl; nz /= nl; }
        nrm.setXYZ(iA, nx, ny, nz);
        nrm.setXYZ(iB, nx, ny, nz);
      }
      nrm.needsUpdate = true;

      var uv = bodyGeo.attributes.uv;
      for (i = 0; i <= SEG; i++) {
        var phi = PHI0 + (i / SEG) * Math.PI * 2;
        var vv = (1 - Math.sin(phi)) * 0.5;
        for (j = 0; j < NP; j++) {
          uv.setXY(j + i * NP, j / (NP - 1), vv);
        }
      }
      uv.needsUpdate = true;

      bodyGeo.rotateZ(-Math.PI * 0.5);
      bodyGeo.scale(1, 1, P.zf);
      makeRealFishMesh._bodyGeo[sp] = bodyGeo;
    }

    // perf: materials cached per species+color
    if (!makeRealFishMesh._mats) { makeRealFishMesh._mats = {}; }
    var matKey = sp + ':' + hex;
    var M = makeRealFishMesh._mats[matKey];
    if (!M) {
      M = makeRealFishMesh._mats[matKey] = {
        body: new THREE.MeshLambertMaterial({ map: makeRealFishTexture(sp, hex) }),
        fin: new THREE.MeshLambertMaterial({
          color: tint(hex, 0.34), transparent: true, opacity: 0.75, side: THREE.DoubleSide
        }),
        fin2: new THREE.MeshLambertMaterial({
          color: tint(hex, 0.20), transparent: true, opacity: 0.72, side: THREE.DoubleSide
        })
      };
    }
    var bodyMat = M.body, finMat = M.fin, finMat2 = M.fin2;
    var body = new THREE.Mesh(bodyGeo, bodyMat);
    group.add(body);

    // perf: fin geometries are deterministic per species — cache them too
    if (!makeRealFishMesh._finGeo) { makeRealFishMesh._finGeo = {}; }
    var FG = makeRealFishMesh._finGeo[sp];
    if (!FG) { FG = makeRealFishMesh._finGeo[sp] = {}; }

    if (!FG.caudal) {
      var TL = P.tail, THh = P.maxR * P.tallT, FK = P.fork;
      var cs = new THREE.Shape();
      cs.moveTo(0, P.maxR * 0.16);
      cs.quadraticCurveTo(-TL * 0.42, THh * 0.58, -TL, THh);
      cs.quadraticCurveTo(-TL * 0.74, THh * 0.30, -TL * FK, 0);
      cs.quadraticCurveTo(-TL * 0.74, -THh * 0.30, -TL, -THh);
      cs.quadraticCurveTo(-TL * 0.42, -THh * 0.58, 0, -P.maxR * 0.16);
      FG.caudal = new THREE.ShapeGeometry(cs, 6);
    }
    var caudal = new THREE.Mesh(FG.caudal, finMat);
    caudal.position.set(P.xt + 0.012, 0, 0);
    group.add(caudal);

    function rayedFin(x0, x1, sgn, hMul, rays, sink) {
      var s = new THREE.Shape();
      var xm = (x0 + x1) * 0.5;
      var by0 = sgn * radX(x0) * sink;
      var by1 = sgn * radX(x1) * sink;
      var bym = sgn * radX(xm) * sink * 1.35;
      s.moveTo(x0, by0);
      s.quadraticCurveTo(xm, bym, x1, by1);
      var kk, ta, tp, xt2, xp, env, envp, tipY, notchY;
      for (kk = 0; kk < rays; kk++) {
        ta = kk / (rays - 1);
        xt2 = x1 + (x0 - x1) * ta;
        env = Math.sin(Math.PI * (0.22 + 0.66 * ta));
        tipY = sgn * (radX(xt2) * 0.92 + P.maxR * hMul * env);
        if (kk === 0) {
          s.quadraticCurveTo(x1 + (x1 - x0) * 0.05, sgn * radX(x1) * 0.95, xt2, tipY);
        } else {
          tp = (kk - 0.5) / (rays - 1);
          xp = x1 + (x0 - x1) * tp;
          envp = Math.sin(Math.PI * (0.22 + 0.66 * tp));
          notchY = sgn * (radX(xp) * 0.92 + P.maxR * hMul * envp * 0.58);
          s.quadraticCurveTo(xp, notchY, xt2, tipY);
        }
      }
      s.lineTo(x0, by0);
      return new THREE.ShapeGeometry(s, 4);
    }

    if (!FG.dorsal) FG.dorsal = rayedFin(P.dx0, P.dx1, 1, P.dorH, P.dorRays, 0.86);
    if (!FG.anal) FG.anal = rayedFin(P.ax0, P.ax1, -1, P.anaH, P.anaRays, 0.86);
    group.add(new THREE.Mesh(FG.dorsal, finMat));
    group.add(new THREE.Mesh(FG.anal, finMat2));

    var fs = P.finSc;
    if (!FG.pelv) {
      var vs = new THREE.Shape();
      vs.moveTo(0.012 * fs, 0);
      vs.quadraticCurveTo(-0.010 * fs, -0.030 * fs, -0.052 * fs, -0.092 * fs);
      vs.quadraticCurveTo(-0.010 * fs, -0.050 * fs, -0.026 * fs, -0.012 * fs);
      FG.pelv = new THREE.ShapeGeometry(vs, 4);
    }
    var pelvGeo = FG.pelv;
    var pvx = P.xh - LEN * 0.34;
    var pvy = -radX(pvx) * 0.80;
    var pvz = surfZ(pvx, pvy) * 0.45;
    for (i = 0; i < 2; i++) {
      var pv = new THREE.Mesh(pelvGeo, finMat2);
      pv.position.set(pvx, pvy, (i === 0 ? 1 : -1) * pvz);
      pv.rotation.y = (i === 0 ? 1 : -1) * 0.32;
      pv.rotation.z = -0.18;
      group.add(pv);
    }

    if (!FG.pec) {
      var ps = new THREE.Shape();
      ps.moveTo(0.014 * fs, 0.014 * fs);
      ps.quadraticCurveTo(-0.030 * fs, 0.034 * fs, -0.108 * fs, 0.020 * fs);
      ps.quadraticCurveTo(-0.072 * fs, -0.008 * fs, -0.086 * fs, -0.048 * fs);
      ps.quadraticCurveTo(-0.036 * fs, -0.032 * fs, 0, -0.018 * fs);
      FG.pec = new THREE.ShapeGeometry(ps, 5);
    }
    var pecGeo = FG.pec;
    var pcx = P.xh - LEN * 0.28;
    var pcy = -radX(pcx) * 0.20;
    var pcz = surfZ(pcx, pcy) * 0.94;
    for (i = 0; i < 2; i++) {
      var pc = new THREE.Mesh(pecGeo, finMat);
      pc.position.set(pcx, pcy, (i === 0 ? 1 : -1) * pcz);
      pc.rotation.y = (i === 0 ? 1 : -1) * 0.55;
      pc.rotation.z = -0.20;
      group.add(pc);
    }

    var ex = P.xh - LEN * 0.145;
    var erad = radX(ex);
    var eyeY = erad * 0.32;
    var eyeZ = surfZ(ex, eyeY);
    var eyeR = erad * 0.27;

    if (!makeRealFishMesh._eyeMats) {
      makeRealFishMesh._eyeMats = {
        sclera: new THREE.MeshPhongMaterial({ color: 0xf6e7bc, emissive: 0x2b2415, specular: 0xbbbbbb, shininess: 55 }),
        pupil: new THREE.MeshPhongMaterial({ color: 0x05070c, emissive: 0x000000, specular: 0xffffff, shininess: 120 }),
        glint: new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0xffffff, shininess: 100 }),
        mouth: new THREE.MeshLambertMaterial({ color: 0x2b1c22 })
      };
    }
    var scleraMat = makeRealFishMesh._eyeMats.sclera;
    var pupilMat = makeRealFishMesh._eyeMats.pupil;
    var glintMat = makeRealFishMesh._eyeMats.glint;

    for (i = 0; i < 2; i++) {
      var sgnZ = (i === 0) ? 1 : -1;
      var zc = eyeZ * 0.66;

      var sclera = new THREE.Mesh(makeRealFishMesh._sphHi, scleraMat);
      sclera.position.set(ex, eyeY, sgnZ * zc);
      sclera.scale.set(eyeR, eyeR, eyeR * 0.62);
      group.add(sclera);

      var pupil = new THREE.Mesh(makeRealFishMesh._sphMd, pupilMat);
      pupil.position.set(ex, eyeY, sgnZ * (zc + eyeR * 0.42));
      pupil.scale.set(eyeR * 0.50, eyeR * 0.50, eyeR * 0.28);
      group.add(pupil);

      var glint = new THREE.Mesh(makeRealFishMesh._sphLo, glintMat);
      glint.position.set(ex + eyeR * 0.34, eyeY + eyeR * 0.34, sgnZ * (zc + eyeR * 0.62));
      glint.scale.set(eyeR * 0.19, eyeR * 0.19, eyeR * 0.12);
      group.add(glint);
    }

    var mx = P.xh - LEN * 0.045;
    var my = -radX(mx) * 0.40;
    var mouth = new THREE.Mesh(makeRealFishMesh._sphMd, makeRealFishMesh._eyeMats.mouth);
    mouth.position.set(mx, my, 0);
    mouth.scale.set(P.maxR * 0.13, P.maxR * 0.055, P.maxR * 0.15);
    mouth.rotation.z = -0.22;
    group.add(mouth);

    return group;
  }
  function fishTailGeo() {
    if (!fishTailGeo._g) {
      var s = new THREE.Shape();
      s.moveTo(0, 0);
      s.quadraticCurveTo(-0.28, 0.16, -0.4, 0.3);
      s.quadraticCurveTo(-0.24, 0.06, -0.22, 0);
      s.quadraticCurveTo(-0.24, -0.06, -0.4, -0.3);
      s.quadraticCurveTo(-0.28, -0.16, 0, 0);
      fishTailGeo._g = new THREE.ShapeGeometry(s, 6);
    }
    return fishTailGeo._g;
  }
  // Catchable reef fish — the model/texture builders below were authored by
  // an Opus 5 agent: lathe-profiled body, painted skin, rayed fins.
  function makeFishMesh() {
    var colors = [0xffa63d, 0x4dc3ff, 0xff5e78, 0xffe14d, 0x7dffb0, 0xc98cff];
    var col = colors[Math.floor(Math.random() * colors.length)];
    var species = Math.floor(Math.random() * 3);
    return makeRealFishMesh(species, col);
  }

  // small decorative fish for schools and clownfish
  function makeMiniFish(col, tex) {
    var g = new THREE.Group();
    var mat = new THREE.MeshLambertMaterial({ color: col, map: tex });
    var b = blob(g, mat, 0.16, 0.09, 0.05, 0, 0, 0);
    b.rotation.y = Math.PI / 2;
    var finMat = new THREE.MeshLambertMaterial({ color: col, transparent: true, opacity: 0.8, side: THREE.DoubleSide });
    var tail = new THREE.Mesh(fishTailGeo(), finMat);
    tail.position.set(-0.17, 0, 0);
    tail.scale.set(0.5, 0.45, 1);
    g.add(tail);
    blob(g, eyeMat(), 0.02, 0.02, 0.018, 0.1, 0.02, 0.045);
    blob(g, eyeMat(), 0.02, 0.02, 0.018, 0.1, 0.02, -0.045);
    return g;
  }

  function buildFish() {
    for (var i = 0; i < 30; i++) {
      var mesh = makeFishMesh();
      mesh.scale.set(1.5, 1.5, 1.5); // food fish are the snack you should SPOT
      // soft glow halo so they pop against the reef
      var halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xd8f4ff, transparent: true, opacity: 0.32,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      halo.scale.set(1.8, 1.4, 1);
      halo.raycast = function () {};
      mesh.add(halo);
      var x = (Math.random() - 0.5) * 200;
      var z = (Math.random() - 0.5) * 200;
      var y = W.reefFloorY + 6 + Math.random() * 12;
      mesh.position.set(x, y, z);
      registerCullable(mesh);
      var f = {
        mesh: mesh, alive: true,
        angle: Math.random() * Math.PI * 2,
        speed: 0.75 + Math.random() * 0.75, // half the old cruise speed
        turn: (Math.random() - 0.5) * 0.6,
        baseY: y, phase: Math.random() * Math.PI * 2
      };
      fishes.push(f);
      scene.add(mesh);
    }
  }

  function respawnFish(f) {
    f.alive = true;
    f.mesh.visible = true;
    f.mesh.userData.keepHidden = false;
    var x = (Math.random() - 0.5) * 200, z = (Math.random() - 0.5) * 200;
    f.baseY = W.reefFloorY + 6 + Math.random() * 12;
    f.mesh.position.set(x, f.baseY, z);
  }

  // ---- Zone detection & fog blending -------------------------------------
  function getZoneAt(pos) {
    var c = W.bossArenaCenter;
    var dx = pos.x - c.x, dz = pos.z - c.z;
    if (Math.sqrt(dx * dx + dz * dz) < W.bossArenaRadius + 10) return 'arena';
    if (pos.z > W.abyssStartZ) return 'abyss';
    return 'reef';
  }

  function updateFog(playerPos) {
    // blend factor: 0 = reef, 1 = abyss (by z position and depth)
    var t = Math.min(1, Math.max(0, (playerPos.z - 90) / 110));
    var depthT = Math.min(1, Math.max(0, (-playerPos.y - 20) / 30));
    t = Math.max(t, depthT * 0.55);
    // player darkness preference (pause menu slider): scales how dark it gets
    var dk = 0.35 + 0.65 * (GameManager.settings ? GameManager.settings.darkness : 1);
    t *= dk;
    scene.fog.color.copy(FOG_REEF.color).lerp(FOG_ABYSS.color, t);
    scene.fog.near = FOG_REEF.near + (FOG_ABYSS.near - FOG_REEF.near) * t;
    scene.fog.far = FOG_REEF.far + (FOG_ABYSS.far - FOG_REEF.far) * t;
    scene.background.copy(scene.fog.color);
    ambient.intensity = 0.85 - 0.62 * t;
    sunLight.intensity = 1.0 - 0.85 * t;
    causticsPlane.material.opacity = 0.2 * (1 - t);
  }

  // ---- Floating health bar sprites (companions, zombies) -----------------
  function makeBarSprite(scale) {
    var canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 10;
    var tex = new THREE.CanvasTexture(canvas);
    var sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    sprite.scale.set(1.7 * (scale || 1), 0.26 * (scale || 1), 1);
    sprite.visible = false;
    // health bars must never intercept attack raycasts (Sprite.raycast also
    // crashes without a raycaster camera) — make them ray-transparent
    sprite.raycast = function () {};
    function set(frac) {
      frac = Math.max(0, Math.min(1, frac));
      var ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, 64, 10);
      ctx.fillStyle = 'rgba(8,16,24,0.8)';
      ctx.fillRect(0, 0, 64, 10);
      ctx.fillStyle = frac > 0.5 ? '#5eff7d' : frac > 0.25 ? '#ffd24a' : '#ff4d5e';
      ctx.fillRect(1.5, 1.5, 61 * frac, 7);
      tex.needsUpdate = true;
    }
    set(1);
    return { sprite: sprite, set: set };
  }

  // ---- Frame update ------------------------------------------------------
  function update(dt, playerPos) {
    time += dt;
    var i;
    if (Math.floor(time * 12) !== Math.floor((time - dt) * 12)) drawCaustics(time);

    for (i = 0; i < seaweeds.length; i++) {
      seaweeds[i].rotation.z = Math.sin(time * 1.4 + seaweeds[i].userData.phase) * 0.18;
    }
    for (i = 0; i < jellies.length; i++) {
      var jf = jellies[i];
      jf.position.y = jf.userData.basePos.y + Math.sin(time * 0.9 + jf.userData.phase) * 1.6;
      var s = 1 + Math.sin(time * 2.2 + jf.userData.phase) * 0.08;
      jf.scale.set(s, 1 / s, s);
    }
    for (i = 0; i < fishes.length; i++) {
      var f = fishes[i];
      if (!f.alive) continue;
      if (!f.mesh.visible) continue; // fog-culled: frozen until you can see it
      f.angle += f.turn * dt;
      if (Math.random() < 0.01) f.turn = (Math.random() - 0.5) * 0.8;
      f.mesh.position.x += Math.cos(f.angle) * f.speed * dt;
      f.mesh.position.z += Math.sin(f.angle) * f.speed * dt;
      f.mesh.position.y = f.baseY + Math.sin(time * 2 + f.phase) * 0.5;
      f.mesh.rotation.y = -f.angle;
      // keep in bounds
      if (Math.abs(f.mesh.position.x) > 115 || Math.abs(f.mesh.position.z) > 115) f.angle += Math.PI;
    }
    if (waterSurface) {
      // rolling surface waves
      var wp = waterSurface.geometry.attributes.position;
      for (var vi = 0; vi < wp.count; vi++) {
        var wx = wp.getX(vi), wz = wp.getZ(vi);
        wp.setY(vi, Math.sin(wx * 0.05 + time * 1.1) * 0.6 + Math.cos(wz * 0.04 + time * 0.8) * 0.5);
      }
      wp.needsUpdate = true;
    }
    updateFauna(dt);
    updateCreepers(dt);
    cullTimer -= dt;
    if (playerPos && cullTimer <= 0) { cullTimer = 0.4; updateCulling(playerPos); }
    if (playerPos) updateFog(playerPos);
  }

  return {
    init: init, update: update,
    get scene() { return scene; }, get camera() { return camera; }, get renderer() { return renderer; },
    chests: chests, fishes: fishes, fauna: fauna,
    openChest: openChest, respawnFish: respawnFish,
    getZoneAt: getZoneAt, terrainHeight: terrainHeight, glowTexture: glowTexture,
    makeBarSprite: makeBarSprite,
    organicTexture: organicTexture, displaceGeo: displaceGeo, applyQuality: applyQuality,
    mergeParts: mergeParts,
    colliders: colliders, resolveCollision: resolveCollision,
    get creepers() { return creepers; },
    get groundCoverCount() { return groundCoverCount; }
  };
})();
