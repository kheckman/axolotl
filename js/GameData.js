/* =========================================================================
 * GameData.js — Shared data interfaces & static content
 * -------------------------------------------------------------------------
 * INTERFACES (JSDoc):
 *
 * @typedef {Object} Item
 *   @property {string} id
 *   @property {string} name
 *   @property {'material'|'weapon'|'armor'|'consumable'|'special'} type
 *   @property {'common'|'rare'|'legendary'} rarity
 *   @property {string} icon      - emoji glyph for inventory grid
 *   @property {string} color     - accent hex for slot border / 3D tint
 *   @property {number} [dmg]     - weapon damage
 *   @property {number} [def]     - armor defense
 *   @property {number} [heal]    - HP restored on consume
 *   @property {'weapon'|'helmet'|'chest'|'tail'} [slot] - equip slot
 *   @property {boolean} [unlimited] - never consumed on use (Shark Bait)
 *   @property {string} desc
 *
 * @typedef {Object} Recipe
 *   @property {string} id        - output item id
 *   @property {Object.<string,number>} cost - materialId -> qty
 *
 * @typedef {Object} EnemyStats
 *   @property {number} hp @property {number} dmg @property {number} speed
 *   @property {number} aggroRange @property {number} attackRange
 *
 * @typedef {Object} AxolotlColors
 *   @property {string} body - hex  @property {string} gills - hex
 * ========================================================================= */

var GameData = (function () {
  'use strict';

  // Top 25 brightest Crayola colors (incl. Lazer Lemon & Shocking Pink)
  var CRAYOLA = [
    { name: 'Lazer Lemon',        hex: '#FEFE22' },
    { name: 'Shocking Pink',      hex: '#FB7EFD' },
    { name: 'Electric Lime',      hex: '#CEFF1D' },
    { name: "Screamin' Green",    hex: '#76FF7A' },
    { name: 'Hot Magenta',        hex: '#FF1DCE' },
    { name: 'Razzle Dazzle Rose', hex: '#FF48D0' },
    { name: 'Purple Pizzazz',     hex: '#FE4EDA' },
    { name: 'Pink Flamingo',      hex: '#FC74FD' },
    { name: 'Atomic Tangerine',   hex: '#FFA474' },
    { name: 'Neon Carrot',        hex: '#FFA343' },
    { name: 'Outrageous Orange',  hex: '#FF6E4A' },
    { name: 'Mango Tango',        hex: '#FF8243' },
    { name: 'Radical Red',        hex: '#FF496C' },
    { name: 'Wild Watermelon',    hex: '#FC6C85' },
    { name: 'Wild Strawberry',    hex: '#FF43A4' },
    { name: 'Cotton Candy',       hex: '#FFBCD9' },
    { name: 'Sunglow',            hex: '#FFCF48' },
    { name: 'Canary',             hex: '#FFFF99' },
    { name: 'Inchworm',           hex: '#B2EC5D' },
    { name: 'Granny Smith Apple', hex: '#A8E4A0' },
    { name: 'Magic Mint',         hex: '#AAF0D1' },
    { name: 'Caribbean Green',    hex: '#00CC99' },
    { name: 'Turquoise Blue',     hex: '#77DDE7' },
    { name: 'Sky Blue',           hex: '#80DAEB' },
    { name: 'Aquamarine',         hex: '#78DBE2' }
  ];

  /** @type {Object.<string, Item>} */
  var ITEMS = {
    // ---- Materials -------------------------------------------------------
    shell:            { id:'shell', name:'Shell', type:'material', rarity:'common', icon:'🐚', color:'#d8c9a3', desc:'A common reef shell.' },
    starfish:         { id:'starfish', name:'Starfish', type:'material', rarity:'common', icon:'⭐', color:'#ff9d5c', desc:'A five-armed reef dweller.' },
    coral:            { id:'coral', name:'Coral', type:'material', rarity:'common', icon:'🪸', color:'#ff6f91', desc:'A chunk of vibrant coral.' },
    polished_shell:   { id:'polished_shell', name:'Polished Shell', type:'material', rarity:'rare', icon:'🐚', color:'#7fd4ff', desc:'A gleaming rare shell.' },
    crystal_starfish: { id:'crystal_starfish', name:'Crystal Starfish', type:'material', rarity:'rare', icon:'✨', color:'#b98cff', desc:'A rare crystalline starfish.' },
    fire_coral:       { id:'fire_coral', name:'Fire Coral', type:'material', rarity:'rare', icon:'🪸', color:'#ff4d3d', desc:'Rare coral that glows warm.' },
    prismatic_shell:  { id:'prismatic_shell', name:'Prismatic Shell', type:'material', rarity:'legendary', icon:'🌈', color:'#ffd700', desc:'A legendary rainbow shell.' },
    abyssal_coral:    { id:'abyssal_coral', name:'Abyssal Coral', type:'material', rarity:'legendary', icon:'🪸', color:'#8f00ff', desc:'Legendary coral from the deep.' },
    // ---- Weapons (colors match rarity tier) ------------------------------
    coral_sword:      { id:'coral_sword', name:'Coral Sword', type:'weapon', slot:'weapon', rarity:'common', icon:'🗡️', color:'#c3ced4', dmg:12, desc:'A sharp blade of reef coral.' },
    kelp_saber:       { id:'kelp_saber', name:'Kelp Saber', type:'weapon', slot:'weapon', rarity:'uncommon', icon:'🗡️', color:'#3fd977', dmg:16, desc:'A springy blade of hardened kelp.' },
    starfish_blade:   { id:'starfish_blade', name:'Starfish Blade', type:'weapon', slot:'weapon', rarity:'rare', icon:'⚔️', color:'#5aa9ff', dmg:20, desc:'Edged with crystal starfish arms.' },
    urchin_spear:     { id:'urchin_spear', name:'Urchin Spear', type:'weapon', slot:'weapon', rarity:'epic', icon:'🔱', color:'#b44dff', dmg:26, desc:'Bristling with urchin spines.' },
    prismatic_trident:{ id:'prismatic_trident', name:'Prismatic Trident', type:'weapon', slot:'weapon', rarity:'legendary', icon:'🔱', color:'#ffb347', dmg:32, desc:'A legendary trident of the abyss.' },
    // ---- Armor (all models keep gill cutouts; colors match rarity) -------
    shell_helmet:     { id:'shell_helmet', name:'Shell Helmet', type:'armor', slot:'helmet', rarity:'common', icon:'🪖', color:'#c3ced4', def:3, desc:'Open-sided so gills stay free.' },
    coral_chestplate: { id:'coral_chestplate', name:'Coral Chestplate', type:'armor', slot:'chest', rarity:'common', icon:'🦺', color:'#c3ced4', def:5, desc:'Coral plating, gill passthroughs.' },
    reef_tailguard:   { id:'reef_tailguard', name:'Reef Tailguard', type:'armor', slot:'tail', rarity:'common', icon:'🛡️', color:'#c3ced4', def:4, desc:'Protects the tail fin.' },
    kelp_helm:        { id:'kelp_helm', name:'Kelp Helm', type:'armor', slot:'helmet', rarity:'uncommon', icon:'🪖', color:'#3fd977', def:5, desc:'Woven kelp cap, gills free.' },
    kelp_vest:        { id:'kelp_vest', name:'Kelp Vest', type:'armor', slot:'chest', rarity:'uncommon', icon:'🦺', color:'#3fd977', def:7, desc:'Tough kelp weave, gill gaps.' },
    kelp_tailwrap:    { id:'kelp_tailwrap', name:'Kelp Tailwrap', type:'armor', slot:'tail', rarity:'uncommon', icon:'🛡️', color:'#3fd977', def:6, desc:'Wraps the tail in springy kelp.' },
    crystal_helmet:   { id:'crystal_helmet', name:'Crystal Helmet', type:'armor', slot:'helmet', rarity:'rare', icon:'🪖', color:'#5aa9ff', def:6, desc:'Crystal dome with gill vents.' },
    fire_chestplate:  { id:'fire_chestplate', name:'Fire Coral Chestplate', type:'armor', slot:'chest', rarity:'rare', icon:'🦺', color:'#5aa9ff', def:9, desc:'Warm plating, gills exposed.' },
    crystal_tailguard:{ id:'crystal_tailguard', name:'Crystal Tailguard', type:'armor', slot:'tail', rarity:'rare', icon:'🛡️', color:'#5aa9ff', def:8, desc:'Faceted crystal for the tail.' },
    urchin_helm:      { id:'urchin_helm', name:'Urchin Helm', type:'armor', slot:'helmet', rarity:'epic', icon:'🪖', color:'#b44dff', def:8, desc:'Spiky dome, gills untouched.' },
    urchin_mail:      { id:'urchin_mail', name:'Urchin Mail', type:'armor', slot:'chest', rarity:'epic', icon:'🦺', color:'#b44dff', def:11, desc:'Spine-studded mail, gill gaps.' },
    urchin_tailspike: { id:'urchin_tailspike', name:'Urchin Tailspike', type:'armor', slot:'tail', rarity:'epic', icon:'🛡️', color:'#b44dff', def:10, desc:'A spiked crown for the tail.' },
    abyssal_helmet:   { id:'abyssal_helmet', name:'Abyssal Crown', type:'armor', slot:'helmet', rarity:'legendary', icon:'👑', color:'#ffb347', def:10, desc:'Legendary crown, gill cutouts.' },
    abyssal_chestplate:{ id:'abyssal_chestplate', name:'Abyssal Chestplate', type:'armor', slot:'chest', rarity:'legendary', icon:'🦺', color:'#ffb347', def:14, desc:'Deep-forged, gills free.' },
    abyssal_tailfin:  { id:'abyssal_tailfin', name:'Abyssal Tailfin', type:'armor', slot:'tail', rarity:'legendary', icon:'🛡️', color:'#ffb347', def:12, desc:'A golden fin of the deep.' },
    // ---- Consumables / specials -----------------------------------------
    fish:             { id:'fish', name:'Reef Fish', type:'consumable', rarity:'common', icon:'🐟', color:'#8fd3ff', heal:25, desc:'Consume to restore 25 HP.' },
    shark_bait:       { id:'shark_bait', name:'Shark Bait', type:'special', rarity:'legendary', icon:'🪱', color:'#ff9d5c', unlimited:true, desc:'Unlimited use. Throw (Q) to distract the Shark.' },
    chest_tracker:    { id:'chest_tracker', name:'Chest Tracker', type:'special', rarity:'rare', icon:'🧭', color:'#ffd24a', unlimited:true, desc:'A golden arrow points you toward the nearest unopened chest.' },
    axolotl_bucket:   { id:'axolotl_bucket', name:'Axolotl Bucket', type:'special', rarity:'rare', icon:'🪣', color:'#77dde7', desc:'A caged friend! Auto-joins your pack.' }
  };

  /** @type {Recipe[]} */
  var RECIPES = [
    { id:'coral_sword',        cost:{ coral:3, shell:2 } },
    { id:'shell_helmet',       cost:{ shell:4, starfish:1 } },
    { id:'coral_chestplate',   cost:{ coral:4, shell:3 } },
    { id:'reef_tailguard',     cost:{ shell:2, starfish:2, coral:1 } },
    { id:'kelp_saber',         cost:{ coral:4, shell:3, starfish:1 } },
    { id:'kelp_helm',          cost:{ shell:5, starfish:2 } },
    { id:'kelp_vest',          cost:{ coral:5, shell:4 } },
    { id:'kelp_tailwrap',      cost:{ shell:3, starfish:3, coral:2 } },
    { id:'starfish_blade',     cost:{ crystal_starfish:2, fire_coral:2, shell:3 } },
    { id:'crystal_helmet',     cost:{ crystal_starfish:2, polished_shell:2 } },
    { id:'fire_chestplate',    cost:{ fire_coral:3, polished_shell:2, starfish:2 } },
    { id:'crystal_tailguard',  cost:{ crystal_starfish:1, polished_shell:2, shell:2 } },
    { id:'urchin_spear',       cost:{ fire_coral:2, crystal_starfish:2, polished_shell:2 } },
    { id:'urchin_helm',        cost:{ polished_shell:3, crystal_starfish:2 } },
    { id:'urchin_mail',        cost:{ fire_coral:3, polished_shell:3, crystal_starfish:1 } },
    { id:'urchin_tailspike',   cost:{ fire_coral:2, crystal_starfish:2, shell:4 } },
    { id:'prismatic_trident',  cost:{ prismatic_shell:1, abyssal_coral:1, crystal_starfish:2 } },
    { id:'abyssal_helmet',     cost:{ prismatic_shell:1, fire_coral:2, polished_shell:2 } },
    { id:'abyssal_chestplate', cost:{ abyssal_coral:1, prismatic_shell:1, fire_coral:3 } },
    { id:'abyssal_tailfin',    cost:{ abyssal_coral:1, crystal_starfish:2, fire_coral:2 } }
  ];

  // Weighted loot tables: [itemId, weight, minQty, maxQty]
  var LOOT_TABLES = {
    zombie: [
      ['shell', 40, 1, 3], ['starfish', 30, 1, 2], ['coral', 30, 1, 3],
      ['polished_shell', 8, 1, 1], ['crystal_starfish', 6, 1, 1], ['fire_coral', 6, 1, 1],
      ['prismatic_shell', 1.5, 1, 1], ['abyssal_coral', 1.5, 1, 1]
    ],
    chest: [
      ['shell', 25, 2, 5], ['coral', 25, 2, 5], ['starfish', 20, 2, 4],
      ['polished_shell', 12, 1, 2], ['crystal_starfish', 10, 1, 2], ['fire_coral', 10, 1, 2],
      ['prismatic_shell', 4, 1, 1], ['abyssal_coral', 4, 1, 1]
    ]
  };

  /** @type {Object.<string, EnemyStats>} */
  var ENEMIES = {
    zombie: { hp: 40,  dmg: 8,  speed: 2.2, aggroRange: 16, attackRange: 2.2, attackCooldown: 1.4 },
    shark:  { hp: 500, dmg: 30, speed: 7.5, aggroRange: 60, attackRange: 4.5, attackCooldown: 3.0 }
  };

  var RARITY_COLORS = { common: '#b8c6cc', uncommon: '#3fd977', rare: '#5aa9ff', epic: '#b44dff', legendary: '#ffb347' };
  var RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

  var WORLD = {
    reefRadius: 120,          // Zone 1 extent (x/z)
    seaLevel: 0,              // water surface y
    reefFloorY: -22,          // shallow reef floor
    abyssStartZ: 160,         // z beyond which the Abyss begins
    abyssFloorY: -60,         // abyss floor depth
    bossArenaCenter: { x: 0, y: -52, z: 420 },
    bossArenaRadius: 34,
    maxZ: 510                 // player travel bound
  };

  // Points awarded toward the final score
  var SCORING = {
    base: 1000, zombieKill: 25, chestOpened: 40, fishCaught: 10,
    packMember: 100, hpRemaining: 2, allChestsBonus: 500,
    // points per piece of gear equipped on packmates, by rarity
    packGearRarity: { common: 20, uncommon: 35, rare: 50, epic: 80, legendary: 120 }
  };
  var COMPANION_MAX_HP = 60;

  // Player-name fragments per Crayola color: [bodyWord, gillWord]
  // Auto-name = bodyWord(body color) + ' ' + gillWord(gill color)
  var NAME_BITS = {
    'Lazer Lemon':        ['Zesty', 'Sunbeam'],
    'Shocking Pink':      ['Rosy', 'Blossom'],
    'Electric Lime':      ['Limey', 'Zinger'],
    "Screamin' Green":    ['Minty', 'Sprout'],
    'Hot Magenta':        ['Punchy', 'Razzle'],
    'Razzle Dazzle Rose': ['Dazzly', 'Rosebud'],
    'Purple Pizzazz':     ['Jazzy', 'Pizzazz'],
    'Pink Flamingo':      ['Flamingo', 'Feather'],
    'Atomic Tangerine':   ['Tangy', 'Tangerine'],
    'Neon Carrot':        ['Carroty', 'Crunch'],
    'Outrageous Orange':  ['Zappy', 'Marmalade'],
    'Mango Tango':        ['Mango', 'Tango'],
    'Radical Red':        ['Peppy', 'Cherry'],
    'Wild Watermelon':    ['Melony', 'Seedling'],
    'Wild Strawberry':    ['Berry', 'Shortcake'],
    'Cotton Candy':       ['Fluffy', 'Cottonpuff'],
    'Sunglow':            ['Sunny', 'Glow'],
    'Canary':             ['Chirpy', 'Songbird'],
    'Inchworm':           ['Wiggly', 'Inchy'],
    'Granny Smith Apple': ['Crispy', 'Applesauce'],
    'Magic Mint':         ['Magic', 'Peppermint'],
    'Caribbean Green':    ['Island', 'Lagoon'],
    'Turquoise Blue':     ['Splashy', 'Seaspray'],
    'Sky Blue':           ['Skye', 'Cloudpuff'],
    'Aquamarine':         ['Aqua', 'Marina']
  };

  // Achievements — persisted OUTSIDE the save (survive Start Over).
  // test(state) runs against GameManager.state after relevant events.
  var ACHIEVEMENTS = [
    { id: 'first_friend',    name: 'First Friend',     desc: 'Rescue your first axolotl',            icon: 'bucket',
      test: function (s) { return s.pack.length >= 1; } },
    { id: 'big_family',      name: 'Big Family',       desc: 'Rescue 15 axolotls',                    icon: 'bucket',
      test: function (s) { return s.pack.length >= 15; } },
    { id: 'first_craft',     name: 'Little Smith',     desc: 'Craft your first item',                 icon: 'sword',
      test: function (s) { return (s.stats.crafts || 0) >= 1; } },
    { id: 'legend_smith',    name: 'Legend Smith',     desc: 'Craft a legendary item',                icon: 'crown',
      test: function (s) { return !!s.stats.craftedLegendary; } },
    { id: 'bonker_10',       name: 'Shark Bonker',     desc: 'Defeat 10 reef sharks',                 icon: 'shark',
      test: function (s) { return s.stats.zombieKills >= 10; } },
    { id: 'bonker_50',       name: 'Reef Guardian',    desc: 'Defeat 50 reef sharks',                 icon: 'shark',
      test: function (s) { return s.stats.zombieKills >= 50; } },
    { id: 'angler_25',       name: 'Master Angler',    desc: 'Catch 25 fish',                         icon: 'fish',
      test: function (s) { return s.stats.fishCaught >= 25; } },
    { id: 'treasure_master', name: 'Treasure Master',  desc: 'Open every chest on the map',           icon: 'treasure',
      test: function (s) { return !!s.flags.allChestsFound; } },
    { id: 'boss_slayer',     name: 'Shark Slayer',     desc: 'Defeat THE SHARK',                      icon: 'trident',
      test: function (s) { return !!s.flags.bossDefeated; } },
    { id: 'untouchable',     name: 'Untouchable',      desc: 'Defeat THE SHARK without ever fainting', icon: 'shield',
      test: function (s) { return !!s.flags.bossDefeated && !(s.stats.deaths || 0); } }
  ];

  // Cutesy names for rescued axolotls
  var AXOLOTL_NAMES = [
    'Bubbles', 'Mochi', 'Squishy', 'Pudding', 'Noodle', 'Wiggles', 'Peaches',
    'Sprinkles', 'Tofu', 'Muffin', 'Doodle', 'Pebbles', 'Sunny', 'Gilly',
    'Splash', 'Boba', 'Jelly', 'Cupcake', 'Waffles', 'Ducky', 'Momo',
    'Biscuit', 'Pip', 'Squirt', 'Nugget', 'Taffy', 'Bumble', 'Marshmallow',
    'Snickers', 'Pickle', 'Churro', 'Dumpling', 'Fluffy', 'Giggles', 'Sprout'
  ];

  // ---- Vector icon library ----------------------------------------------
  // Inline SVG replaces emoji (emoji fonts are missing on some devices).
  var ICON_SHAPES = {
    shell: function (c) {
      return '<path d="M12 3 C17.5 3 21 7.5 21 12.5 L12 21 L3 12.5 C3 7.5 6.5 3 12 3 Z" fill="' + c + '"/>' +
        '<path d="M12 3 L12 21 M6.5 4.5 L9.5 19 M17.5 4.5 L14.5 19" stroke="rgba(0,0,0,0.35)" stroke-width="1.2" fill="none"/>';
    },
    star: function (c) {
      return '<polygon points="12,2.5 14.7,9 21.5,9 16,13.2 18,20.5 12,16.2 6,20.5 8,13.2 2.5,9 9.3,9" fill="' + c + '" stroke="rgba(0,0,0,0.25)" stroke-width="0.8"/>';
    },
    coral: function (c) {
      return '<path d="M11 22 L11 13 C11 9.5 8 9.5 8 5.5 M13 22 L13 11.5 C13 8.5 16.5 8.5 16.5 4.5 M11 16.5 C8 16.5 6.5 14 6.5 11.5 M13 15 C16 15 17.5 13 17.5 10.5" stroke="' + c + '" stroke-width="2.6" fill="none" stroke-linecap="round"/>';
    },
    sword: function (c) {
      return '<polygon points="7.4,16.6 17,7 20.5,3.5 20.5,6.5 10.4,16.6 8.9,18.1" fill="' + c + '" stroke="rgba(0,0,0,0.25)" stroke-width="0.7"/>' +
        '<rect x="6.2" y="13.6" width="8" height="2" rx="1" transform="rotate(45 10.2 14.6)" fill="' + c + '"/>' +
        '<rect x="3.2" y="17.2" width="5" height="2.4" rx="1.2" transform="rotate(45 5.7 18.4)" fill="#6b4a2a"/>';
    },
    trident: function (c) {
      return '<path d="M12 22 V7 M6.2 3.5 V8.5 C6.2 11.5 8.8 12.8 12 12.8 C15.2 12.8 17.8 11.5 17.8 8.5 V3.5 M12 2.5 V12.8" stroke="' + c + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>' +
        '<path d="M4.8 4.5 L6.2 2 L7.6 4.5 Z M10.6 3.5 L12 1 L13.4 3.5 Z M16.4 4.5 L17.8 2 L19.2 4.5 Z" fill="' + c + '"/>';
    },
    helmet: function (c) {
      return '<path d="M4 13.5 A8 8 0 0 1 20 13.5 V16 H15.5 V13.5 A3.5 4.5 0 0 0 8.5 13.5 V16 H4 Z" fill="' + c + '"/>' +
        '<rect x="3" y="16.5" width="18" height="2.6" rx="1.2" fill="' + c + '"/>';
    },
    crown: function (c) {
      return '<path d="M4 18.5 V8.5 L8.5 12.8 L12 5 L15.5 12.8 L20 8.5 V18.5 Z" fill="' + c + '" stroke="rgba(0,0,0,0.25)" stroke-width="0.8"/>' +
        '<circle cx="12" cy="15.6" r="1.5" fill="#ffffff" opacity="0.9"/>' +
        '<circle cx="7.2" cy="15.8" r="1" fill="#ffffff" opacity="0.65"/>' +
        '<circle cx="16.8" cy="15.8" r="1" fill="#ffffff" opacity="0.65"/>';
    },
    chest: function (c) {
      return '<path d="M6.5 3.5 H17.5 L20 8 V16.5 C20 19 18 21 15 21 H9 C6 21 4 19 4 16.5 V8 Z" fill="' + c + '"/>' +
        '<path d="M9.5 3.5 C9.5 6 14.5 6 14.5 3.5" stroke="rgba(0,0,0,0.35)" stroke-width="1.4" fill="none"/>' +
        '<rect x="2.6" y="10" width="3" height="4.4" rx="1.2" fill="rgba(0,0,0,0.28)"/>' +
        '<rect x="18.4" y="10" width="3" height="4.4" rx="1.2" fill="rgba(0,0,0,0.28)"/>';
    },
    shield: function (c) {
      return '<path d="M12 2.5 L20 5.5 V12 C20 17 16.5 20.2 12 21.5 C7.5 20.2 4 17 4 12 V5.5 Z" fill="' + c + '"/>' +
        '<path d="M12 5 V19" stroke="rgba(0,0,0,0.3)" stroke-width="1.3"/>';
    },
    fish: function (c) {
      return '<ellipse cx="10.5" cy="12" rx="6.5" ry="4.2" fill="' + c + '"/>' +
        '<polygon points="15.8,12 22,7.5 22,16.5" fill="' + c + '"/>' +
        '<circle cx="7.5" cy="10.8" r="1" fill="#08131c"/>' +
        '<path d="M9 15.6 C10.5 14.4 12 14.4 13.5 15.4" stroke="rgba(0,0,0,0.35)" stroke-width="1" fill="none"/>';
    },
    worm: function (c) {
      return '<path d="M4 17.5 C6 12.5 9 12.5 11 15.5 C13 18.5 16 18.5 18 14.5 C19.5 11.5 19 8 17 6" stroke="' + c + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
        '<circle cx="17.2" cy="5.6" r="2" fill="' + c + '"/>' +
        '<circle cx="16.7" cy="5" r="0.55" fill="#08131c"/>';
    },
    bucket: function (c) {
      return '<path d="M5 7.5 H19 L17.6 19.8 C17.5 20.8 16.6 21.5 15.6 21.5 H8.4 C7.4 21.5 6.5 20.8 6.4 19.8 Z" fill="' + c + '"/>' +
        '<path d="M6.8 7 A5.2 4.2 0 0 1 17.2 7" stroke="' + c + '" stroke-width="1.8" fill="none"/>' +
        '<ellipse cx="12" cy="7.6" rx="7" ry="2.1" fill="rgba(0,0,0,0.28)"/>' +
        '<ellipse cx="12" cy="7.6" rx="5" ry="1.3" fill="#bfeaff"/>';
    },
    shark: function (c) {
      return '<path d="M21.5 12 C17.5 8.6 10 7.6 3.2 11.1 C4.8 12.2 6 12.8 7.6 13.3 C10.8 14.7 16.8 14.6 21.5 12 Z" fill="' + c + '"/>' +
        '<path d="M11 9.3 L13.6 5.6 L14.8 9.7 Z" fill="' + c + '"/>' +
        '<path d="M13.9 5.9 L14.5 7.2 L14.7 6 Z" fill="#10181e"/>' +
        '<path d="M3.4 11.2 L0.9 8.4 L1.7 12.1 L1 14.8 L4 12.6 Z" fill="' + c + '"/>' +
        '<path d="M0.9 8.4 L1.9 9.6 L1.6 8.9 Z" fill="#10181e"/>' +
        '<circle cx="18.8" cy="10.6" r="0.75" fill="#08131c"/>' +
        '<path d="M15 12.8 L14 15.3 L16.4 14.1" fill="' + c + '"/>' +
        '<path d="M17.2 12.3 C17.8 12.6 18.4 12.7 19 12.6 M16 13.1 C16.5 13.4 17 13.5 17.5 13.4" stroke="rgba(0,0,0,0.35)" stroke-width="0.5" fill="none"/>';
    },
    treasure: function (c) {
      return '<path d="M3 10.5 C3 6.8 6.5 4.5 12 4.5 C17.5 4.5 21 6.8 21 10.5 V11.5 H3 Z" fill="' + (c || '#d9a441') + '"/>' +
        '<rect x="3" y="11.5" width="18" height="8.5" rx="1.4" fill="#8a5a2b"/>' +
        '<path d="M7 4.9 V11.5 M12 4.5 V11.5 M17 4.9 V11.5 M7 11.5 V20 M17 11.5 V20" stroke="rgba(0,0,0,0.3)" stroke-width="1.1" fill="none"/>' +
        '<rect x="10.4" y="10" width="3.2" height="4.6" rx="0.9" fill="' + (c || '#d9a441') + '"/>' +
        '<rect x="11.4" y="12" width="1.2" height="1.6" fill="rgba(0,0,0,0.4)"/>';
    },
    palette: function (c) {
      return '<path d="M12 3 C6.5 3 3 7 3 12 C3 17 7 21 12 21 C13.6 21 14.3 20 14.3 19 C14.3 17.4 12.6 16.9 12.6 15.4 C12.6 13.9 14.2 13.4 16.2 13.4 C19.2 13.4 21 11.8 21 9.2 C21 5.4 17 3 12 3 Z" fill="' + c + '"/>' +
        '<circle cx="8" cy="8.2" r="1.4" fill="#FB7EFD"/><circle cx="12.6" cy="6.6" r="1.4" fill="#FEFE22"/>' +
        '<circle cx="16.6" cy="8.8" r="1.4" fill="#77DDE7"/><circle cx="6.8" cy="12.6" r="1.4" fill="#76FF7A"/>';
    },
    axolotl: function (body, gills) {
      return '<ellipse cx="10" cy="13" rx="7" ry="4.5" fill="' + body + '"/>' +
        '<circle cx="16" cy="11.5" r="4.2" fill="' + body + '"/>' +
        '<polygon points="3.5,13 0.5,10.5 1.5,14.5 0.5,17.5 3.5,15" fill="' + gills + '"/>' +
        '<path d="M17.5 7.8 L20.5 5.2 M19 9.4 L22.6 8 M19.6 11.6 L23.2 11.6" stroke="' + gills + '" stroke-width="1.7" stroke-linecap="round"/>' +
        '<path d="M14.5 8.2 L12 5.4 M13.4 9.6 L10 8" stroke="' + gills + '" stroke-width="1.7" stroke-linecap="round"/>' +
        '<circle cx="15.2" cy="11" r="0.8" fill="#08131c"/>' +
        '<path d="M15.5 13.4 C16.5 14.2 17.5 14 18.2 13.2" stroke="#08131c" stroke-width="0.8" fill="none"/>';
    }
  };

  var ICON_KEY = {
    shell: 'shell', polished_shell: 'shell', prismatic_shell: 'shell',
    starfish: 'star', crystal_starfish: 'star',
    coral: 'coral', fire_coral: 'coral', abyssal_coral: 'coral',
    coral_sword: 'sword', kelp_saber: 'sword', starfish_blade: 'sword',
    urchin_spear: 'trident', prismatic_trident: 'trident',
    shell_helmet: 'helmet', kelp_helm: 'helmet', crystal_helmet: 'helmet',
    urchin_helm: 'helmet', abyssal_helmet: 'crown',
    coral_chestplate: 'chest', kelp_vest: 'chest', fire_chestplate: 'chest',
    urchin_mail: 'chest', abyssal_chestplate: 'chest',
    reef_tailguard: 'shield', kelp_tailwrap: 'shield', crystal_tailguard: 'shield',
    urchin_tailspike: 'shield', abyssal_tailfin: 'shield',
    fish: 'fish', shark_bait: 'worm', axolotl_bucket: 'bucket', chest_tracker: 'treasure'
  };

  function shapeSVG(shape, color, size, color2) {
    var fn = ICON_SHAPES[shape];
    if (!fn) return '';
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" style="display:block">' +
      fn(color, color2) + '</svg>';
  }

  function iconSVG(itemId, size) {
    var item = ITEMS[itemId];
    if (!item) return '';
    return shapeSVG(ICON_KEY[itemId] || 'shell', item.color, size);
  }

  function rollLoot(tableName) {
    var table = LOOT_TABLES[tableName];
    var total = 0, i;
    for (i = 0; i < table.length; i++) total += table[i][1];
    var r = Math.random() * total;
    for (i = 0; i < table.length; i++) {
      r -= table[i][1];
      if (r <= 0) {
        var e = table[i];
        return { itemId: e[0], qty: e[2] + Math.floor(Math.random() * (e[3] - e[2] + 1)) };
      }
    }
    return { itemId: 'shell', qty: 1 };
  }

  return {
    CRAYOLA: CRAYOLA, ITEMS: ITEMS, RECIPES: RECIPES,
    LOOT_TABLES: LOOT_TABLES, ENEMIES: ENEMIES,
    RARITY_COLORS: RARITY_COLORS, RARITY_ORDER: RARITY_ORDER, WORLD: WORLD, SCORING: SCORING,
    COMPANION_MAX_HP: COMPANION_MAX_HP, AXOLOTL_NAMES: AXOLOTL_NAMES, ACHIEVEMENTS: ACHIEVEMENTS,
    NAME_BITS: NAME_BITS, rollLoot: rollLoot,
    iconSVG: iconSVG, shapeSVG: shapeSVG
  };
})();
