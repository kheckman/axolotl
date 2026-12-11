/* =========================================================================
 * main.js — Bootstraps all modules and runs the game loop
 * ========================================================================= */
(function () {
  'use strict';
  var clock = new THREE.Clock();

  function boot() {
    GameManager.load(); // restore save (colors, inventory, pack, flags)
    // (phone-friendly quality default now lives in TouchControls.activate —
    // it must only apply when touch is actually USED, not merely available)

    var container = document.getElementById('game');
    RenderEngine.init(container);
    PlayerAndPack.init(RenderEngine.camera, RenderEngine.scene, RenderEngine.renderer.domElement);
    UIManager.init();
    CombatAndEnemies.init(RenderEngine.scene);
    TouchControls.init();

    // starting position
    RenderEngine.camera.position.set(0, -8, -20);

    UIManager.showStartScreen(function () {
      GameManager.state.started = true;
      GameManager.save();
      if (!GameManager.state.flags.introSeen) {
        // first dive: explain the game before handing over control
        UIManager.showIntro(function () {
          GameManager.state.flags.introSeen = true;
          GameManager.save();
          requestPointerLock();
        });
      } else {
        requestPointerLock();
      }
    });

    wireInput();
    loop();

    // the game booted — drop the "Diving in…" overlay from index.html
    var loadEl = document.getElementById('axo-loading');
    if (loadEl && loadEl.parentNode) loadEl.parentNode.removeChild(loadEl);
  }

  // ---- Pointer lock ------------------------------------------------------
  // Browsers refuse pointer-lock requests for ~1.3s after an Esc-exit.
  // If the first request fails, retry once after the cooldown so menus
  // reliably hand mouse capture back to the game.
  function requestPointerLock() {
    if (TouchControls.active) return; // no pointer capture on touch devices
    var canvas = RenderEngine.renderer.domElement;
    if (!canvas.requestPointerLock) return;
    var p = canvas.requestPointerLock();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        setTimeout(function () {
          if (!UIManager.isModalOpen() && document.pointerLockElement !== canvas) {
            try { canvas.requestPointerLock(); } catch (e) {}
          }
        }, 1400);
      });
    }
  }
  // While a menu is being Esc-closed, lock-loss events are menu juggling —
  // not a request to open the pause menu. Suppress the auto-open briefly.
  var suppressPauseUntil = 0;
  document.addEventListener('pointerlockchange', function () {
    var locked = document.pointerLockElement === RenderEngine.renderer.domElement;
    PlayerAndPack.setPointerLocked(locked);
    // Browsers swallow the Escape keydown while locked — losing the lock
    // mid-game (with nothing else open) IS the Esc press: open the menu.
    if (!locked && GameManager.state.started && !UIManager.isModalOpen() &&
        performance.now() > suppressPauseUntil) {
      UIManager.togglePauseMenu();
    }
  });

  // ---- Input -------------------------------------------------------------
  function wireInput() {
    document.addEventListener('mousedown', function (e) {
      if (TouchControls.active) return; // touch buttons handle combat on mobile
      if (!GameManager.state.started || UIManager.isModalOpen()) return;
      if (document.pointerLockElement !== RenderEngine.renderer.domElement) {
        requestPointerLock();
        return;
      }
      if (e.button === 0) PlayerAndPack.startCharge(); // hold = charge dash
    });
    document.addEventListener('mouseup', function (e) {
      if (TouchControls.active) return;
      if (!GameManager.state.started || UIManager.isModalOpen()) return;
      if (e.button !== 0) return;
      var result = PlayerAndPack.releaseCharge();
      if (result === 'attack') CombatAndEnemies.playerAttack(); // quick click = swing
      // 'dash' damage is applied continuously by CombatAndEnemies while dashing
    });
    document.addEventListener('keydown', function (e) {
      if (!GameManager.state.started) return;
      // Typing in a text box (name fields, leaderboard entry)? Letters belong
      // to the box — no game hotkeys. Escape just leaves the box.
      var ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) {
        if (e.code === 'Escape') ae.blur();
        return;
      }
      if (e.code === 'KeyE' || e.code === 'Tab' || e.code === 'KeyI') {
        e.preventDefault();
        UIManager.toggleInventory();
        if (!UIManager.isModalOpen()) requestPointerLock();
      }
      if (e.code === 'Escape') {
        if (UIManager.isAchievementsOpen()) {
          UIManager.closeAchievements(); // back to the pause menu beneath it
        } else if (UIManager.isInventoryOpen()) {
          // ONLY close the inventory — never cascade into the pause menu.
          // Relock is deferred past key-release: relocking during the Esc
          // press gets instantly kicked back out by the browser, and that
          // loss used to pop the pause menu open.
          UIManager.toggleInventory();
          suppressPauseUntil = performance.now() + 1600;
          setTimeout(requestPointerLock, 260);
        } else if (UIManager.isPauseMenuOpen()) {
          UIManager.togglePauseMenu();
          suppressPauseUntil = performance.now() + 1600;
          setTimeout(requestPointerLock, 260);
        } else if (!UIManager.isModalOpen()) {
          UIManager.togglePauseMenu(); // in-game Esc opens the pause menu
        }
      }
      if (e.code === 'KeyQ' && !UIManager.isModalOpen()) CombatAndEnemies.throwBait();
    });
    EventBus.on('menu:resumed', requestPointerLock);
    EventBus.on('player:respawn', function () {
      GameManager.state.hp = GameManager.state.maxHP;
      EventBus.emit('player:healed', { amount: 0, hp: GameManager.state.hp });
      RenderEngine.camera.position.set(0, -8, -20);
      PlayerAndPack.teleportPackToPlayer(); // pack regenerates with you
      GameManager.save();
      requestPointerLock();
    });
  }

  // ---- Loop --------------------------------------------------------------
  function loop() {
    requestAnimationFrame(loop);
    var dt = Math.min(0.05, clock.getDelta());
    var started = GameManager.state.started;
    if (started && !UIManager.isModalOpen()) {
      PlayerAndPack.update(dt);
      CombatAndEnemies.update(dt);
    } else if (PlayerAndPack.charging) {
      // a modal opened mid-charge: the release event will never arrive, so
      // drop the charge (otherwise: stuck slow with the weapon pulled back)
      PlayerAndPack.cancelCharge();
    }
    RenderEngine.update(dt, PlayerAndPack.position);
    UIManager.update(dt);
    TouchControls.update();
    RenderEngine.renderer.render(RenderEngine.scene, RenderEngine.camera);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else boot();
})();
