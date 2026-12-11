/* =========================================================================
 * GameManager.js — Global state, event bus, inventory ops, persistence
 * -------------------------------------------------------------------------
 * EVENT BUS CHANNELS (contract between all modules):
 *   'inventory:changed'   ()                    - grid/equip changed
 *   'equipment:changed'   ({slot, itemId})      - gear equipped/removed
 *   'colors:changed'      ({body, gills})       - customization updated
 *   'player:damaged'      ({amount, hp})        - player hit
 *   'player:healed'       ({amount, hp})
 *   'player:died'         ()
 *   'enemy:killed'        ({kind, pos})         - kind: 'zombie'|'shark'
 *   'companion:recruited' ({colors})
 *   'chest:opened'        ({pos})
 *   'worm:collected'      ()
 *   'bait:thrown'         ({pos})
 *   'zone:changed'        ({zone})              - 'reef'|'abyss'|'arena'
 *   'boss:defeated'       ()
 *   'boss:engaged'        ()
 *   'boss:hp'             ({hp, max})
 *   'item:added'          ({itemId, qty})       - big center-screen pickup UI
 *   'item:crafted'        ({itemId})            - recipe completed (SFX + stats)
 *   'player:swing'        ()                    - player swings weapon (SFX)
 *   'player:dash'         ()                    - charged dash released (SFX)
 *   'enemy:hit'           ({kind})              - enemy took damage (SFX)
 *   'boss:telegraph'      ()                    - shark jaw-open warning (SFX)
 *   'boss:rematch'        ({level})             - rematch shark spawned
 *   'achievement:unlocked'({id, name, desc, icon}) - badge earned (banner + SFX)
 *   'toast'               ({text, color})       - UI notification
 * ========================================================================= */

var EventBus = {
  _l: {},
  on: function (ev, fn) { (this._l[ev] = this._l[ev] || []).push(fn); },
  off: function (ev, fn) {
    var a = this._l[ev]; if (!a) return;
    var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
  },
  emit: function (ev, data) {
    var a = this._l[ev]; if (!a) return;
    for (var i = 0; i < a.length; i++) {
      try { a[i](data); } catch (e) { console.error('[EventBus]', ev, e); }
    }
  }
};

var GameManager = (function () {
  'use strict';
  var SAVE_KEY = 'axolotl_adventure_save_v1';
  var INV_SLOTS = 24;

  /** Central GameState */
  // Device settings — survive Start Over (separate from the save)
  var SETTINGS_KEY = 'axolotl_settings_v1';
  var settings = { darkness: 1, packSort: 'rescued', packSortDir: 'desc', quality: 0.8, musicVol: 0.6, sfxVol: 0.8 };
  try {
    var rawSettings = localStorage.getItem(SETTINGS_KEY);
    if (rawSettings) {
      var ds = JSON.parse(rawSettings);
      if (typeof ds.darkness === 'number') settings.darkness = Math.min(1, Math.max(0, ds.darkness));
      if (typeof ds.packSort === 'string') settings.packSort = ds.packSort;
      if (ds.packSortDir === 'asc' || ds.packSortDir === 'desc') settings.packSortDir = ds.packSortDir;
      if (typeof ds.quality === 'number') settings.quality = Math.min(1, Math.max(0, ds.quality));
      if (typeof ds.musicVol === 'number') settings.musicVol = Math.min(1, Math.max(0, ds.musicVol));
      if (typeof ds.sfxVol === 'number') settings.sfxVol = Math.min(1, Math.max(0, ds.sfxVol));
    }
  } catch (e) {}
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
  }

  var state = {
    started: false,
    hp: 100, maxHP: 100,
    colors: { body: '#FB7EFD', gills: '#FEFE22' }, // Shocking Pink / Lazer Lemon defaults
    playerName: '', nameCustomized: false,
    inventory: [],        // Array<{itemId, qty}|null> length INV_SLOTS
    equipment: { weapon: null, helmet: null, chest: null, tail: null },
    pack: [],             // Array<{colors:{body,gills}, equipment:{weapon,helmet,chest,tail}}>
    flags: { wormSpawned: false, wormCollected: false, bossDefeated: false, introSeen: false, allChestsFound: false, trackerDropped: false, firstWinDone: false, rematchLevel: 0 },
    stats: { zombieKills: 0, chestsOpened: 0, fishCaught: 0, deaths: 0, crafts: 0, craftedLegendary: false }, // score inputs + achievement counters
    zone: 'reef',
    openedChests: []      // chest ids already looted
  };
  for (var i = 0; i < INV_SLOTS; i++) state.inventory.push(null);

  // ---- Inventory ops -----------------------------------------------------
  function addItem(itemId, qty) {
    qty = qty || 1;
    var item = GameData.ITEMS[itemId];
    if (!item) return false;
    if (itemId === 'axolotl_bucket') { // auto-recruit, never stored
      EventBus.emit('item:added', { itemId: itemId, qty: qty });
      recruitCompanion();
      return true;
    }
    // stack first
    for (var i = 0; i < INV_SLOTS; i++) {
      var s = state.inventory[i];
      if (s && s.itemId === itemId && item.type !== 'weapon' && item.type !== 'armor') {
        s.qty += qty;
        EventBus.emit('inventory:changed');
        EventBus.emit('item:added', { itemId: itemId, qty: qty });
        save();
        return true;
      }
    }
    for (var j = 0; j < INV_SLOTS; j++) {
      if (!state.inventory[j]) {
        state.inventory[j] = { itemId: itemId, qty: qty };
        EventBus.emit('inventory:changed');
        EventBus.emit('item:added', { itemId: itemId, qty: qty });
        save();
        return true;
      }
    }
    EventBus.emit('toast', { text: 'Inventory full!', color: '#ff6b6b' });
    return false;
  }

  function removeItem(itemId, qty) {
    qty = qty || 1;
    var item = GameData.ITEMS[itemId];
    if (item && item.unlimited) return true; // Shark Bait never depletes
    for (var i = 0; i < INV_SLOTS; i++) {
      var s = state.inventory[i];
      if (s && s.itemId === itemId) {
        s.qty -= qty;
        if (s.qty <= 0) state.inventory[i] = null;
        EventBus.emit('inventory:changed');
        save();
        return true;
      }
    }
    return false;
  }

  function countItem(itemId) {
    var n = 0;
    for (var i = 0; i < INV_SLOTS; i++) {
      var s = state.inventory[i];
      if (s && s.itemId === itemId) n += s.qty;
    }
    if (state.equipment) {
      for (var k in state.equipment) if (state.equipment[k] === itemId) n += 1;
    }
    return n;
  }

  function hasItem(itemId) { return countItem(itemId) > 0; }

  // Would addItem(itemId) succeed right now? (Used so world pickups are NOT
  // destroyed when the bag is full — they wait on the sand instead.)
  function canAccept(itemId) {
    var item = GameData.ITEMS[itemId];
    if (!item) return false;
    if (itemId === 'axolotl_bucket') return true; // recruits, never stored
    var stackable = item.type !== 'weapon' && item.type !== 'armor';
    for (var i = 0; i < INV_SLOTS; i++) {
      var s = state.inventory[i];
      if (!s) return true;
      if (stackable && s.itemId === itemId) return true;
    }
    return false;
  }

  function isInventoryFull() {
    for (var i = 0; i < INV_SLOTS; i++) if (!state.inventory[i]) return false;
    return true;
  }

  function moveSlot(from, to) {
    if (from === to) return;
    var t = state.inventory[to];
    state.inventory[to] = state.inventory[from];
    state.inventory[from] = t;
    EventBus.emit('inventory:changed');
    save();
  }

  function equipFromSlot(slotIdx) {
    var s = state.inventory[slotIdx];
    if (!s) return false;
    var item = GameData.ITEMS[s.itemId];
    if (!item || !item.slot) return false;
    var prev = state.equipment[item.slot];
    state.equipment[item.slot] = s.itemId;
    state.inventory[slotIdx] = prev ? { itemId: prev, qty: 1 } : null;
    EventBus.emit('equipment:changed', { slot: item.slot, itemId: s.itemId });
    EventBus.emit('inventory:changed');
    save();
    return true;
  }

  function unequip(slot) {
    var id = state.equipment[slot];
    if (!id) return false;
    for (var i = 0; i < INV_SLOTS; i++) {
      if (!state.inventory[i]) {
        state.inventory[i] = { itemId: id, qty: 1 };
        state.equipment[slot] = null;
        EventBus.emit('equipment:changed', { slot: slot, itemId: null });
        EventBus.emit('inventory:changed');
        save();
        return true;
      }
    }
    EventBus.emit('toast', { text: 'Inventory full!', color: '#ff6b6b' });
    return false;
  }

  function consumeSlot(slotIdx) {
    var s = state.inventory[slotIdx];
    if (!s) return false;
    var item = GameData.ITEMS[s.itemId];
    if (!item || item.type !== 'consumable') return false;
    if (state.hp >= state.maxHP) {
      EventBus.emit('toast', { text: 'HP already full!', color: '#9fe8ff' });
      return false;
    }
    heal(item.heal || 10);
    removeItem(s.itemId, 1);
    EventBus.emit('toast', { text: 'Ate ' + item.name + ' (+' + item.heal + ' HP)', color: '#7dff9b' });
    return true;
  }

  // ---- Crafting ----------------------------------------------------------
  function canCraft(recipe) {
    for (var mat in recipe.cost) if (countItem(mat) < recipe.cost[mat]) return false;
    return true;
  }
  function craft(recipeId) {
    var recipe = null;
    for (var i = 0; i < GameData.RECIPES.length; i++)
      if (GameData.RECIPES[i].id === recipeId) recipe = GameData.RECIPES[i];
    if (!recipe || !canCraft(recipe)) return false;
    for (var mat in recipe.cost) removeItem(mat, recipe.cost[mat]);
    addItem(recipeId, 1);
    var it = GameData.ITEMS[recipeId];
    state.stats.crafts = (state.stats.crafts || 0) + 1;
    if (it.rarity === 'legendary') state.stats.craftedLegendary = true;
    save();
    EventBus.emit('toast', { text: 'Crafted ' + it.name + '!', color: it.color });
    EventBus.emit('item:crafted', { itemId: recipeId });
    return true;
  }

  // ---- Combat / stats ----------------------------------------------------
  function getDefense() {
    var d = 0;
    for (var k in state.equipment) {
      var id = state.equipment[k];
      if (id && GameData.ITEMS[id] && GameData.ITEMS[id].def) d += GameData.ITEMS[id].def;
    }
    return d;
  }
  function getAttack() {
    var id = state.equipment.weapon;
    return 5 + (id && GameData.ITEMS[id] && GameData.ITEMS[id].dmg ? GameData.ITEMS[id].dmg : 0);
  }
  function damagePlayer(amount) {
    var reduced = Math.max(1, Math.round(amount * (1 - Math.min(0.7, getDefense() * 0.025))));
    state.hp = Math.max(0, state.hp - reduced);
    EventBus.emit('player:damaged', { amount: reduced, hp: state.hp });
    if (state.hp <= 0) {
      state.stats.deaths = (state.stats.deaths || 0) + 1;
      save();
      EventBus.emit('player:died');
    }
    return reduced;
  }
  function heal(amount) {
    state.hp = Math.min(state.maxHP, state.hp + amount);
    EventBus.emit('player:healed', { amount: amount, hp: state.hp });
    save();
  }

  // ---- Pack --------------------------------------------------------------
  function pickAxolotlName() {
    var pool = GameData.AXOLOTL_NAMES;
    var used = {};
    for (var i = 0; i < state.pack.length; i++) used[state.pack[i].name] = true;
    var free = pool.filter(function (n) { return !used[n]; });
    if (free.length > 0) return free[Math.floor(Math.random() * free.length)];
    // pool exhausted: "Mochi II", "Mochi III", ...
    var base = pool[Math.floor(Math.random() * pool.length)], n = 2, name;
    var roman = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
    do { name = base + ' ' + (roman[n - 2] || n); n++; } while (used[name]);
    return name;
  }

  function recruitCompanion() {
    var c = GameData.CRAYOLA;
    var member = {
      name: pickAxolotlName(),
      colors: {
        body: c[Math.floor(Math.random() * c.length)].hex,
        gills: c[Math.floor(Math.random() * c.length)].hex
      },
      equipment: { weapon: null, helmet: null, chest: null, tail: null },
      hp: GameData.COMPANION_MAX_HP, downed: false,
      rescuedAt: state.pack.length // order rescued
    };
    state.pack.push(member);
    EventBus.emit('companion:recruited', { member: member });
    EventBus.emit('toast', { text: member.name + ' joined your pack! (' + state.pack.length + ')', color: member.colors.body });
    save();
  }

  // Gear strength for pack sorting: weapon damage + total armor defense
  function companionStrength(member) {
    var s = 0;
    for (var k in member.equipment) {
      var id = member.equipment[k];
      if (id && GameData.ITEMS[id]) s += (GameData.ITEMS[id].dmg || 0) + (GameData.ITEMS[id].def || 0);
    }
    return s;
  }

  // ---- Companion gear ----------------------------------------------------
  function equipCompanionFromSlot(memberIdx, slotIdx) {
    var member = state.pack[memberIdx];
    var s = state.inventory[slotIdx];
    if (!member || !s) return false;
    var item = GameData.ITEMS[s.itemId];
    if (!item || !item.slot) return false;
    var prev = member.equipment[item.slot];
    member.equipment[item.slot] = s.itemId;
    state.inventory[slotIdx] = prev ? { itemId: prev, qty: 1 } : null;
    EventBus.emit('pack:changed');
    EventBus.emit('inventory:changed');
    save();
    return true;
  }

  function unequipCompanion(memberIdx, slot) {
    var member = state.pack[memberIdx];
    if (!member || !member.equipment[slot]) return false;
    for (var i = 0; i < INV_SLOTS; i++) {
      if (!state.inventory[i]) {
        state.inventory[i] = { itemId: member.equipment[slot], qty: 1 };
        member.equipment[slot] = null;
        EventBus.emit('pack:changed');
        EventBus.emit('inventory:changed');
        save();
        return true;
      }
    }
    EventBus.emit('toast', { text: 'Inventory full!', color: '#ff6b6b' });
    return false;
  }

  // ---- High scores -------------------------------------------------------
  var PROFANITY = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'cock', 'piss',
    'twat', 'wank', 'nigg', 'fag', 'slut', 'whore', 'bastard', 'penis',
    'vagina', 'porn', 'rape', 'nazi', 'hitler', 'asshole', 'douche', 'boob'];

  // Letters only, 3–12 chars, no profanity (mirrored server-side in Supabase axo_submit)
  function isValidName(name) {
    if (!/^[A-Za-z]{3,12}$/.test(name)) return false;
    var low = name.toLowerCase();
    for (var i = 0; i < PROFANITY.length; i++) {
      if (low.indexOf(PROFANITY[i]) >= 0) return false;
    }
    return true;
  }

  // Points for outfitting your pack: rarer gear = more points per piece
  function packGearScore() {
    var S = GameData.SCORING, total = 0;
    for (var i = 0; i < state.pack.length; i++) {
      var eq = state.pack[i].equipment || {};
      for (var k in eq) {
        var id = eq[k];
        if (id && GameData.ITEMS[id]) total += S.packGearRarity[GameData.ITEMS[id].rarity] || 0;
      }
    }
    return total;
  }

  function computeScore() {
    var S = GameData.SCORING, st = state.stats;
    return S.base + st.zombieKills * S.zombieKill + st.chestsOpened * S.chestOpened +
      st.fishCaught * S.fishCaught + state.pack.length * S.packMember +
      packGearScore() +
      Math.max(0, state.hp) * S.hpRemaining +
      (state.flags.allChestsFound ? S.allChestsBonus : 0);
  }

  // Shared online leaderboard: Supabase (Creeper project, axo_* RPCs).
  // Publishable key only — the table has RLS on and no direct anon access;
  // all reads/writes go through SECURITY DEFINER RPCs that validate and
  // rate-limit (1 submit / 10 s per IP). Never cache *.supabase.co (sw.js).
  var SUPABASE_URL = 'https://mqpaicadnirfqxplwuxa.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_Qj02935D9o8_d9oOzzF2sw_Cj7PzooK';
  var LOCAL_SCORES_KEY = 'axolotl_scores_local';

  function rpc(fn, args) {
    return fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_KEY },
      body: JSON.stringify(args || {})
    }).then(function (r) {
      if (r.ok) return r.json();
      // 4xx = server rejected it (bad name / rate limited): don't fake an offline success
      var e = new Error('http ' + r.status); e.rejected = r.status >= 400 && r.status < 500; throw e;
    });
  }
  function localScores(addEntry, n) {
    var list = [];
    try { list = JSON.parse(localStorage.getItem(LOCAL_SCORES_KEY) || '[]'); } catch (e) {}
    var rank = null;
    if (addEntry) {
      list.push(addEntry);
      list.sort(function (a, b) { return b.score - a.score; });
      rank = list.indexOf(addEntry) + 1;
      var total = list.length;
      list = list.slice(0, 100);
      try { localStorage.setItem(LOCAL_SCORES_KEY, JSON.stringify(list)); } catch (e) {}
      return { offline: true, scores: list.slice(0, 50), rank: rank, total: total };
    }
    return { offline: true, scores: list.slice(0, n || 10) };
  }

  // Both return a Promise of {scores:[{name,score}], rank?, total?, offline?}
  function fetchScores(n) {
    n = n || 10;
    if (typeof fetch === 'undefined') return Promise.resolve(localScores(null, n));
    return rpc('axo_top', { p_limit: n }).catch(function () { return localScores(null, n); });
  }

  function submitScore(name) {
    var entry = { name: name, score: computeScore() };
    if (!isValidName(name)) return Promise.reject(new Error('invalid name'));
    if (typeof fetch === 'undefined') return Promise.resolve(localScores(entry));
    return rpc('axo_submit', { p_name: name, p_score: entry.score }).catch(function (e) {
      if (e && e.rejected) throw e;           // UI shows "Could not submit — try again."
      return localScores(entry);              // network down / Supabase paused
    });
  }

  // ---- Player name -------------------------------------------------------
  function colorNameOf(hex) {
    hex = (hex || '').toUpperCase();
    for (var i = 0; i < GameData.CRAYOLA.length; i++) {
      if (GameData.CRAYOLA[i].hex.toUpperCase() === hex) return GameData.CRAYOLA[i].name;
    }
    return null;
  }

  // Auto-name from the chosen colors, e.g. Rosy Sunbeam
  function autoPlayerName() {
    var b = GameData.NAME_BITS[colorNameOf(state.colors.body)];
    var g = GameData.NAME_BITS[colorNameOf(state.colors.gills)];
    return ((b ? b[0] : 'Splashy') + ' ' + (g ? g[1] : 'Friend'));
  }

  // Called on every color change; manual names stick
  function refreshPlayerName() {
    if (!state.nameCustomized) {
      state.playerName = autoPlayerName();
      EventBus.emit('playerName:changed', { name: state.playerName });
    }
  }

  function setPlayerName(name, isCustom) {
    name = String(name || '').replace(/[^A-Za-z ]/g, '').slice(0, 20).replace(/\s+/g, ' ');
    if (!name.trim()) { // cleared: go back to auto-naming
      state.nameCustomized = false;
      refreshPlayerName();
      save();
      return state.playerName;
    }
    state.playerName = name.trim();
    state.nameCustomized = !!isCustom;
    EventBus.emit('playerName:changed', { name: state.playerName });
    save();
    return state.playerName;
  }

  // ---- Companion health --------------------------------------------------
  function damageCompanion(member, amount) {
    if (!member || member.hp <= 0) return;
    member.hp = Math.max(0, member.hp - amount);
    if (member.hp <= 0) {
      member.downed = true;
      EventBus.emit('toast', { text: 'A packmate is down! Feed them a fish!', color: '#ff8a8a' });
    }
    EventBus.emit('pack:hp');
  }

  // Feed a fish to a packmate (consumes one fish from the given inventory slot)
  function healCompanionWithFish(memberIdx, invSlotIdx) {
    var member = state.pack[memberIdx];
    var s = state.inventory[invSlotIdx];
    if (!member || !s || s.itemId !== 'fish') return false;
    if (member.hp >= GameData.COMPANION_MAX_HP) {
      EventBus.emit('toast', { text: 'That axolotl is already healthy!', color: '#9fe8ff' });
      return false;
    }
    member.hp = Math.min(GameData.COMPANION_MAX_HP, member.hp + 25);
    if (member.hp >= 15) member.downed = false;
    removeItem('fish', 1);
    EventBus.emit('pack:hp');
    EventBus.emit('toast', { text: 'Packmate healed! (+25)', color: '#7dff9b' });
    save();
    return true;
  }

  // ---- Progress: achievements + personal best ----------------------------
  // Stored under its own key so it SURVIVES "Clear Save & Start Over"
  // (like settings). Achievements are forever; best score is the family record.
  var PROGRESS_KEY = 'axolotl_progress_v1';
  var progress = { best: 0, ach: {} };
  try {
    var rawProg = localStorage.getItem(PROGRESS_KEY);
    if (rawProg) {
      var dp = JSON.parse(rawProg);
      if (typeof dp.best === 'number' && dp.best > 0) progress.best = dp.best;
      if (dp.ach && typeof dp.ach === 'object') progress.ach = dp.ach;
    }
  } catch (e) {}
  function saveProgress() {
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch (e) {}
  }

  function hasAchievement(id) { return !!progress.ach[id]; }

  // Re-test every locked achievement against current state; unlock + announce
  function evaluateAchievements() {
    if (!state.started) return;
    var list = GameData.ACHIEVEMENTS;
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (progress.ach[a.id]) continue;
      var ok = false;
      try { ok = !!a.test(state); } catch (e) {}
      if (ok) {
        progress.ach[a.id] = Date.now();
        saveProgress();
        EventBus.emit('achievement:unlocked', { id: a.id, name: a.name, desc: a.desc, icon: a.icon });
      }
    }
  }
  // the events after which an achievement could newly be true
  EventBus.on('enemy:killed', evaluateAchievements);
  EventBus.on('companion:recruited', evaluateAchievements);
  EventBus.on('item:crafted', evaluateAchievements);
  EventBus.on('chests:complete', evaluateAchievements);
  EventBus.on('boss:defeated', evaluateAchievements);
  EventBus.on('item:added', evaluateAchievements);

  // Personal best: returns {best, isNew} (isNew = this score set a new record)
  function recordBestScore(score) {
    var isNew = score > progress.best;
    if (isNew) { progress.best = score; saveProgress(); }
    return { best: progress.best, isNew: isNew };
  }

  // ---- Zone tracking -----------------------------------------------------
  function setZone(z) {
    if (state.zone !== z) {
      state.zone = z;
      EventBus.emit('zone:changed', { zone: z });
    }
  }

  // ---- Persistence -------------------------------------------------------
  function save() {
    if (!state.started) return;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        hp: state.hp, colors: state.colors, inventory: state.inventory,
        equipment: state.equipment, pack: state.pack, flags: state.flags,
        stats: state.stats, openedChests: state.openedChests,
        playerName: state.playerName, nameCustomized: state.nameCustomized
      }));
    } catch (e) { /* storage unavailable — play without saves */ }
  }
  function load() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      var d = JSON.parse(raw);
      state.hp = d.hp != null ? d.hp : 100;
      if (state.hp <= 0) state.hp = 100;
      if (d.colors) state.colors = d.colors;
      if (d.inventory) state.inventory = d.inventory;
      while (state.inventory.length < INV_SLOTS) state.inventory.push(null);
      if (d.equipment) state.equipment = d.equipment;
      if (d.pack) {
        // migrate v3 pack entries ({body,gills}) to v4 ({colors,equipment})
        state.pack = d.pack.map(function (p) {
          var m = (p && p.colors) ? p :
            { colors: { body: p.body, gills: p.gills }, equipment: null };
          m.equipment = m.equipment || { weapon: null, helmet: null, chest: null, tail: null };
          if (typeof m.hp !== 'number') m.hp = GameData.COMPANION_MAX_HP;
          if (typeof m.downed !== 'boolean') m.downed = m.hp <= 0;
          return m;
        });
        // migrate: name + rescue order for pre-v6 saves
        for (var pi = 0; pi < state.pack.length; pi++) {
          if (typeof state.pack[pi].rescuedAt !== 'number') state.pack[pi].rescuedAt = pi;
          if (!state.pack[pi].name) state.pack[pi].name = pickAxolotlName();
        }
      }
      // merge (not replace): older saves lack newer flags/stats keys
      if (d.flags) for (var fk in d.flags) state.flags[fk] = d.flags[fk];
      if (d.stats) for (var sk in d.stats) state.stats[sk] = d.stats[sk];
      // migration: a pre-v27 beaten save already had its one score
      // submission — rematch wins must not open the leaderboard again
      if (state.flags.bossDefeated && !(d.flags && 'firstWinDone' in d.flags)) {
        state.flags.firstWinDone = true;
      }
      if (d.openedChests) state.openedChests = d.openedChests;
      if (typeof d.playerName === 'string') state.playerName = d.playerName;
      if (typeof d.nameCustomized === 'boolean') state.nameCustomized = d.nameCustomized;
      return true;
    } catch (e) { return false; }
  }
  function wipeSave() { try { localStorage.removeItem(SAVE_KEY); } catch (e) {} }

  return {
    state: state, INV_SLOTS: INV_SLOTS,
    addItem: addItem, removeItem: removeItem, countItem: countItem, hasItem: hasItem,
    canAccept: canAccept, isInventoryFull: isInventoryFull,
    hasAchievement: hasAchievement, recordBestScore: recordBestScore,
    get bestScore() { return progress.best; },
    moveSlot: moveSlot, equipFromSlot: equipFromSlot, unequip: unequip, consumeSlot: consumeSlot,
    canCraft: canCraft, craft: craft,
    getDefense: getDefense, getAttack: getAttack,
    damagePlayer: damagePlayer, heal: heal,
    recruitCompanion: recruitCompanion, setZone: setZone,
    equipCompanionFromSlot: equipCompanionFromSlot, unequipCompanion: unequipCompanion,
    damageCompanion: damageCompanion, healCompanionWithFish: healCompanionWithFish,
    companionStrength: companionStrength, packGearScore: packGearScore,
    settings: settings, saveSettings: saveSettings,
    autoPlayerName: autoPlayerName, refreshPlayerName: refreshPlayerName, setPlayerName: setPlayerName,
    isValidName: isValidName, computeScore: computeScore,
    fetchScores: fetchScores, submitScore: submitScore,
    save: save, load: load, wipeSave: wipeSave,
    _qa: { localScores: localScores }
  };
})();
