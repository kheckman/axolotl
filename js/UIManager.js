/* =========================================================================
 * UIManager.js — HUD, inventory modal, drag-and-drop, crafting, start screen
 * -------------------------------------------------------------------------
 * Public API:
 *   UIManager.init()
 *   UIManager.showStartScreen(onStart)
 *   UIManager.toggleInventory()
 *   UIManager.isModalOpen()
 *   UIManager.update(dt)          -> animates preview/portrait renders
 *   UIManager.showDeathScreen()
 * Extra bus channels consumed: 'boss:hp' {hp,max}, 'boss:engaged'
 * ========================================================================= */

var UIManager = (function () {
  'use strict';
  var hudRoot, invModal, startScreen, deathScreen, bossBar, toastBox;
  var hpFill, hpText, packCount, zoneLabel, baitHint;
  var portraitRenderer, portraitScene, portraitCam, portraitModel;
  var previewRenderer, previewScene, previewCam, previewModel;
  var invOpen = false, previewSpin = 0;
  var dragFrom = null; // {kind:'grid'|'equip', idx|slot}

  // low-HP: the red vignette settles at a visible level instead of vanishing
  var _lowHpToastAt = 0;
  function vignetteBaseline() {
    var st = GameManager.state;
    return (st.hp > 0 && st.hp <= 30) ? 0.45 : 0;
  }

  var CSS = [
    '#hud{position:fixed;inset:0;pointer-events:none;font-family:"Segoe UI",Arial,sans-serif;z-index:10}',
    // bag-full warning chip (pairs with pickups waiting on the sand)
    '#bagFull{display:none;margin-top:3px;font-size:11px;font-weight:800;letter-spacing:1px;color:#ff8a8a;animation:bagPulse 1.1s infinite alternate}',
    '@keyframes bagPulse{from{opacity:.65}to{opacity:1}}',
    // achievements panel
    '#achPanel{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;background:rgba(2,10,20,.85);z-index:26;font-family:"Segoe UI",Arial,sans-serif;color:#eaffff}',
    '#achPanel h1{font-size:26px;margin:0 0 14px;letter-spacing:4px;text-shadow:0 0 16px #ffd24a}',
    '#achGrid{display:grid;grid-template-columns:repeat(2,270px);gap:10px;max-height:60vh;overflow-y:auto;padding:4px}',
    '@media (max-width:600px){#achGrid{grid-template-columns:1fr;max-width:94vw}}',
    '.achCard{display:flex;align-items:center;gap:10px;background:#0d2233;border:1.5px solid #24455e;border-radius:11px;padding:9px 12px}',
    '.achCard.got{border-color:#ffd24a;background:#1c2f1c;box-shadow:0 0 10px rgba(255,210,74,.25)}',
    '.achCard .aName{font-size:13px;font-weight:800;color:#cfeeff}',
    '.achCard.got .aName{color:#ffe14d}',
    '.achCard .aDesc{font-size:11px;color:#9fc9dd}',
    '.achCard .aIcon{opacity:.35}.achCard.got .aIcon{opacity:1}',
    '#achClose{margin-top:16px;background:linear-gradient(90deg,#7dff9b,#3fd8ff);border:none;color:#04140a;font-weight:bold;font-size:14px;padding:10px 36px;border-radius:22px;cursor:pointer;letter-spacing:2px}',
    '#portraitBox{position:absolute;top:14px;left:14px;background:rgba(6,24,40,.72);border:2px solid #3fd8ff;border-radius:12px;padding:8px;display:flex;gap:10px;align-items:center}',
    '#portraitCanvasWrap{width:84px;height:84px;border-radius:8px;overflow:hidden;background:radial-gradient(circle,#0e3a56,#061826)}',
    '#hudStats{min-width:150px}',
    '#hpBar{width:150px;height:16px;background:#1a2b3a;border-radius:8px;overflow:hidden;border:1px solid #3fd8ff55}',
    '#hpFill{height:100%;width:100%;background:linear-gradient(90deg,#ff5e78,#ff9d5c);transition:width .2s}',
    '#hpText{color:#dff6ff;font-size:12px;margin-top:2px}',
    '#gearRow{display:flex;gap:4px;margin-top:4px}',
    '.gearChip{width:22px;height:22px;border-radius:5px;background:#12293d;border:1px solid #3fd8ff44;display:flex;align-items:center;justify-content:center;font-size:13px}',
    '#packCount{color:#ffd6f8;font-size:12px;margin-top:3px}',
    '#zoneLabel{position:absolute;top:16px;left:50%;transform:translateX(-50%);color:#bfe9ff;font-size:15px;letter-spacing:3px;text-shadow:0 0 12px #000;text-transform:uppercase}',
    '#crosshair{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#eaffff;font-size:18px;text-shadow:0 0 6px #003}',
    '#baitHint{position:absolute;bottom:64px;left:50%;transform:translateX(-50%);color:#ffe9a8;font-size:13px;text-shadow:0 0 8px #000;display:none}',
    '#controlsHint{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);color:#9fc9dd99;font-size:12px;text-shadow:0 0 6px #000}',
    '#bossBar{position:absolute;top:52px;left:50%;transform:translateX(-50%);width:420px;display:none}',
    '#bossBar .label{color:#ff9d9d;text-align:center;font-size:14px;letter-spacing:2px;text-shadow:0 0 8px #000}',
    '#bossBar .track{height:14px;background:#200a12;border:1px solid #ff5e78;border-radius:7px;overflow:hidden;margin-top:3px}',
    '#bossBar .fill{height:100%;width:100%;background:linear-gradient(90deg,#ff2c4e,#ff8a5e)}',
    '#toastBox{position:absolute;bottom:110px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:5px}',
    // big center-screen pickup notifications — bottom-anchored stack: new ones
    // appear at the anchor and bump older ones upward; they fade in arrival order
    '#pickupCenter{position:absolute;bottom:56%;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none}',
    '.pickupBig{display:flex;align-items:center;gap:12px;font-size:28px;font-weight:800;color:#fff;text-shadow:0 2px 10px #000,0 0 22px rgba(63,216,255,.5);animation:pickPop 3.4s forwards;white-space:nowrap}',
    '.pickupBig .pIcon{filter:drop-shadow(0 0 10px rgba(255,255,255,.55))}',
    '@keyframes pickPop{0%{opacity:0;transform:scale(.4)}7%{opacity:1;transform:scale(1.12)}12%{transform:scale(1)}82%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(.92)}}',
    // persistent worm quest banner
    '#wormBanner{position:absolute;top:88px;left:50%;transform:translateX(-50%);display:none;background:rgba(40,8,22,.85);border:2px solid #ff8ab5;border-radius:14px;padding:10px 26px;color:#ffd1e0;font-size:19px;font-weight:700;letter-spacing:1px;text-align:center;text-shadow:0 0 10px #000;animation:wormPulse 1.6s infinite}',
    '@keyframes wormPulse{0%,100%{box-shadow:0 0 12px #ff8ab566}50%{box-shadow:0 0 30px #ff8ab5cc}}',
    // first-time intro
    '#introScreen{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;background:rgba(2,12,22,.92);z-index:35;font-family:"Segoe UI",Arial,sans-serif;color:#eaffff;text-align:center}',
    '#introScreen h1{font-size:30px;margin:0 0 4px;letter-spacing:4px;text-shadow:0 0 18px #3fd8ff}',
    '#introScreen .sub{color:#8fd3ff;font-size:13px;margin-bottom:16px}',
    '#introGrid{display:grid;grid-template-columns:repeat(3,240px);gap:12px;margin-bottom:16px}',
    '.introCard{background:rgba(10,40,62,.75);border:1px solid #3fd8ff44;border-radius:12px;padding:12px 14px;text-align:left}',
    '.introCard h3{margin:0 0 6px;color:#7dffd0;font-size:13px;letter-spacing:2px;text-transform:uppercase}',
    '.introCard p{margin:0;font-size:12.5px;color:#cfeeff;line-height:1.55}',
    '#introDismiss{background:linear-gradient(90deg,#ff48d0,#3fd8ff);border:none;color:#04101c;font-weight:bold;font-size:16px;padding:11px 40px;border-radius:24px;cursor:pointer;letter-spacing:2px}',
    // pack panel
    '#packWrap{max-height:400px;overflow-y:auto;width:230px;padding-right:4px}',
    '.packRow{background:#0d2233;border:1px solid #24455e;border-radius:9px;padding:6px 8px;margin-top:6px}',
    '.packRow .pHead{display:flex;align-items:center;gap:8px;margin-bottom:5px}',
    '.packRow .pName{font-size:12px;color:#cfeeff;font-weight:700}',
    '.packSlots{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}',
    '.pSlot{height:34px;background:#122c42;border:1.5px dashed #3fd8ff55;border-radius:7px;display:flex;align-items:center;justify-content:center;cursor:pointer}',
    '.pSlot.filled{border-style:solid}',
    '.pSlot.dragover{border-color:#ffe14d;background:#1a3a55}',
    // paint palette button + in-inventory color editor
    '#previewWrap{position:relative}',
    '#paintBtn{position:absolute;top:6px;right:6px;width:34px;height:34px;border-radius:9px;background:rgba(6,24,40,.85);border:1.5px solid #3fd8ff;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:2}',
    '#paintBtn:hover{background:#12405e}',
    '#colorEditor{display:none;background:#0d2233;border:1px solid #3fd8ff66;border-radius:10px;padding:8px 10px;width:200px}',
    '#colorEditor .palRow{max-width:200px;margin:4px 0 8px}',
    '#colorEditor .swatch{width:17px;height:17px}',
    '.palName{font-size:11px;color:#ffe14d;margin-left:6px;font-style:italic}',
    // victory dance stage
    '#danceStage{width:460px;height:210px;margin-bottom:10px;border-radius:12px;overflow:hidden;background:radial-gradient(circle at 50% 80%,#11486b,#04101c)}',
    // pack health bars
    '.pHpTrack{height:7px;background:#1a2b3a;border-radius:4px;overflow:hidden;margin:4px 0 5px;border:1px solid #3fd8ff33}',
    '.pHpFill{height:100%;background:linear-gradient(90deg,#5eff7d,#c8ff5e);transition:width .2s}',
    '.pHpFill.low{background:linear-gradient(90deg,#ff4d5e,#ff9d5c)}',
    '.packRow.downed{opacity:.65;border-color:#ff5e78}',
    '.pHpText{font-size:10px;color:#9fc9dd;margin-left:auto}',
    // forgiving drop areas
    '#playerCol.dragover{background:rgba(255,225,77,.06);border-radius:12px;outline:1.5px dashed #ffe14d66}',
    '.packRow.dragover{border-color:#ffe14d;background:#1a3a55}',
    // gold announcement (generic)
    '.announceBig{display:flex;align-items:center;gap:12px;font-size:32px;font-weight:900;color:#ffe14d;text-shadow:0 2px 12px #000,0 0 28px rgba(255,225,77,.6);animation:pickPop 5s forwards;white-space:nowrap}',
    // ALL CHESTS FOUND celebration
    '#chestParty{position:fixed;inset:0;pointer-events:none;z-index:28;overflow:hidden}',
    '#chestBanner{position:absolute;top:26%;left:50%;transform:translate(-50%,-50%);text-align:center;padding:22px 54px;background:linear-gradient(135deg,rgba(60,40,4,.92),rgba(28,18,2,.92));border:3px solid #ffd24a;border-radius:22px;box-shadow:0 0 60px rgba(255,210,74,.55),inset 0 0 30px rgba(255,210,74,.15);animation:chestBannerPop .7s cubic-bezier(.2,1.6,.4,1) both}',
    '#chestBanner h1{margin:0;font-family:"Segoe UI",Arial,sans-serif;font-size:40px;font-weight:900;letter-spacing:3px;background:linear-gradient(180deg,#fff6cf,#ffd24a 55%,#c98d1b);-webkit-background-clip:text;background-clip:text;color:transparent;text-shadow:0 3px 8px rgba(0,0,0,.55)}',
    '#chestBanner .sub{color:#ffe9a8;font-size:18px;font-weight:700;letter-spacing:2px;margin-top:6px;animation:chestSubPulse 1s infinite alternate}',
    '#chestBanner .stars{display:flex;justify-content:center;gap:10px;margin-bottom:4px}',
    '#chestBanner .stars svg{animation:chestStarSpin 1.6s ease-in-out infinite}',
    '#chestBanner .stars svg:nth-child(2){animation-delay:.2s}',
    '#chestBanner .stars svg:nth-child(3){animation-delay:.4s}',
    '@keyframes chestBannerPop{0%{transform:translate(-50%,-50%) scale(.2) rotate(-6deg);opacity:0}60%{transform:translate(-50%,-50%) scale(1.12) rotate(2deg)}100%{transform:translate(-50%,-50%) scale(1) rotate(0)}}',
    '@keyframes chestSubPulse{from{opacity:.75;transform:scale(1)}to{opacity:1;transform:scale(1.06)}}',
    '@keyframes chestStarSpin{0%,100%{transform:rotate(-12deg) scale(1)}50%{transform:rotate(12deg) scale(1.25)}}',
    '.confetti{position:absolute;top:-24px;width:12px;height:16px;border-radius:2px;animation:confettiFall linear forwards}',
    '@keyframes confettiFall{0%{transform:translateY(-20px) translateX(0) rotate(0)}25%{transform:translateY(28vh) translateX(34px) rotate(200deg)}50%{transform:translateY(55vh) translateX(-26px) rotate(420deg)}75%{transform:translateY(80vh) translateX(30px) rotate(640deg)}100%{transform:translateY(108vh) translateX(-14px) rotate(860deg);opacity:.6}}',
    '#chestParty.fadeout{animation:partyFade 1.2s forwards}',
    '@keyframes partyFade{to{opacity:0}}',
    // pause menu slider
    '#darkRow{width:260px;margin:14px 0 4px;text-align:left}',
    '#darkRow label{font-size:12px;color:#9fc9dd;letter-spacing:1px;display:flex;justify-content:space-between}',
    '#darkSlider{width:100%;accent-color:#3fd8ff;cursor:pointer}',
    // charge ring around crosshair
    '#chargeRing{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:46px;height:46px;border-radius:50%;border:4px solid rgba(255,255,255,.12);display:none}',
    '#chargeRing.ready{border-color:#ffe14d;box-shadow:0 0 18px #ffe14d88}',
    // win screen
    '#winScreen{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 30%,#0d5c3a,#02140a);z-index:40;font-family:"Segoe UI",Arial,sans-serif;color:#eaffea;text-align:center}',
    '#winScreen h1{font-size:40px;margin:0 0 6px;letter-spacing:4px;text-shadow:0 0 24px #7dff9b}',
    '#winScreen .sub{color:#a8ffcb;margin-bottom:14px}',
    '#scoreBreakdown{background:rgba(4,30,18,.7);border:1px solid #7dff9b55;border-radius:12px;padding:10px 26px;font-size:14px;color:#d2ffe2;line-height:1.7;margin-bottom:14px}',
    '#scoreBreakdown .total{font-size:22px;font-weight:800;color:#ffe14d}',
    '#nameEntry input{background:#08301c;border:2px solid #7dff9b;border-radius:10px;color:#fff;font-size:20px;padding:8px 14px;width:190px;text-align:center;letter-spacing:2px}',
    '#nameEntry .err{color:#ff9d9d;font-size:12px;min-height:16px;margin-top:5px}',
    '#winScreen button{background:linear-gradient(90deg,#7dff9b,#3fd8ff);border:none;color:#04140a;font-weight:bold;font-size:16px;padding:10px 34px;border-radius:22px;cursor:pointer;margin:8px 6px 0;letter-spacing:2px}',
    '#winScreen .linkish{background:none;color:#a8ffcb;font-size:12px;text-decoration:underline;padding:4px}',
    '#leaderboard{display:none;background:rgba(4,30,18,.7);border:1px solid #ffe14d66;border-radius:12px;padding:12px 30px;min-width:300px}',
    '#leaderboard h3{margin:0 0 8px;color:#ffe14d;letter-spacing:3px;font-size:15px}',
    '#leaderboard .rows{max-height:120px;overflow-y:auto;padding-right:6px}',
    '#leaderboard.full .rows{max-height:230px}',
    '#leaderboard .row{display:flex;justify-content:space-between;gap:24px;font-size:14px;padding:2px 0;color:#d2ffe2}',
    '#leaderboard .row.me{color:#ffe14d;font-weight:800;background:rgba(255,225,77,.08);border-radius:6px;padding:2px 6px;margin:0 -6px}',
    '#leaderboard .offline{color:#ff9d9d;font-size:11px;margin-top:6px}',
    '#rankLine{color:#ffe14d;font-size:20px;font-weight:900;letter-spacing:1px;margin:2px 0 8px;text-shadow:0 0 14px rgba(255,225,77,.5);animation:chestSubPulse 1s infinite alternate}',
    '.toast{background:rgba(4,20,34,.85);border:1px solid #3fd8ff66;color:#e6f8ff;padding:6px 16px;border-radius:16px;font-size:13px;animation:tfade 3s forwards}',
    '@keyframes tfade{0%{opacity:0;transform:translateY(8px)}10%{opacity:1;transform:none}80%{opacity:1}100%{opacity:0}}',
    '#vignette{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 140px 50px rgba(255,30,50,.55);opacity:0;transition:opacity .15s;z-index:9}',
    // ---- modal ----
    '#invModal{position:fixed;inset:0;display:none;align-items:center;justify-content:center;background:rgba(2,10,20,.6);z-index:20;font-family:"Segoe UI",Arial,sans-serif}',
    '#invPanel{position:relative;display:flex;flex-wrap:wrap;justify-content:center;gap:18px;background:linear-gradient(160deg,#0b2a42,#071826);border:2px solid #3fd8ff;border-radius:16px;padding:20px;box-shadow:0 0 40px #3fd8ff33;max-width:96vw;max-height:92vh;overflow-y:auto}',
    '#invClose{position:absolute;top:8px;right:12px;width:38px;height:38px;display:flex;align-items:center;justify-content:center;color:#9fe8ff;font-size:22px;font-weight:700;cursor:pointer;border:1.5px solid #3fd8ff66;border-radius:10px;background:#0d2233;z-index:2}',
    '#invClose:hover{background:#1a3a55}',
    '.slot,.equipSlot,.pSlot{touch-action:none}',
    // ---- responsive: tablets & phones ----
    '.touch #controlsHint{display:none}',
    '@media (max-width:900px){',
    '#invGrid{grid-template-columns:repeat(6,44px)}.slot{width:44px;height:44px;font-size:20px}',
    '#previewWrap{width:170px;height:200px}#craftWrap{width:210px;max-height:300px}#packWrap{width:200px;max-height:300px}',
    '#introGrid{grid-template-columns:repeat(2,minmax(200px,1fr));max-width:94vw;gap:8px}',
    '#startScreen h1{font-size:30px}#startScreen,#introScreen,#winScreen{overflow-y:auto;padding:16px 0}',
    '#danceStage{width:92vw;max-width:460px}#bossBar{width:80vw;max-width:420px}',
    '#chestBanner{padding:14px 26px}#chestBanner h1{font-size:26px}#chestBanner .sub{font-size:14px}',
    '.pickupBig{font-size:20px}.pickupBig svg{width:32px;height:32px}',
    '#wormBanner{font-size:15px;max-width:88vw;padding:8px 16px}',
    '}',
    '@media (max-width:560px){',
    '#introGrid{grid-template-columns:1fr}',
    '#invGrid{grid-template-columns:repeat(6,38px)}.slot{width:38px;height:38px}',
    '.palRow{max-width:94vw}.swatch{width:22px;height:22px}',
    '#portraitBox{transform:scale(.82);transform-origin:top left}',
    '}',
    '.invCol{display:flex;flex-direction:column;gap:10px}',
    '#previewWrap{width:210px;height:250px;border-radius:12px;overflow:hidden;background:radial-gradient(circle at 50% 35%,#11486b,#04101c);border:1px solid #3fd8ff44}',
    '#equipSlots{display:grid;grid-template-columns:1fr 1fr;gap:8px}',
    '.equipSlot{width:92px;height:52px;background:#0d2233;border:1.5px dashed #3fd8ff66;border-radius:9px;display:flex;align-items:center;gap:6px;padding:4px 6px;cursor:pointer}',
    '.equipSlot .icon{font-size:22px}.equipSlot .lbl{font-size:10px;color:#9fc9dd;line-height:1.15}',
    '#invGridWrap h3,#craftWrap h3,.invCol h3{margin:0;color:#bfe9ff;font-size:14px;letter-spacing:2px;text-transform:uppercase}',
    '#invGrid{display:grid;grid-template-columns:repeat(6,52px);gap:6px}',
    '.slot{width:52px;height:52px;background:#0d2233;border:1.5px solid #24455e;border-radius:9px;display:flex;align-items:center;justify-content:center;position:relative;font-size:24px;cursor:grab;user-select:none}',
    '.slot.dragover,.equipSlot.dragover{border-color:#ffe14d;background:#1a3a55}',
    '.slot .qty{position:absolute;bottom:1px;right:4px;font-size:11px;color:#fff;text-shadow:0 0 3px #000}',
    '.slot .rar{position:absolute;top:0;left:0;right:0;height:3px;border-radius:9px 9px 0 0}',
    '#craftWrap{max-height:380px;overflow-y:auto;width:250px;padding-right:4px}',
    '#rarityTabs{display:flex;gap:5px;margin:4px 0 6px;flex-wrap:wrap}',
    '.rTab{position:relative;flex:1;min-width:40px;padding:5px 2px;border-radius:8px;border:2px solid;background:#0d2233;color:#cfeeff;font-size:10px;font-weight:800;letter-spacing:.5px;text-align:center;cursor:pointer;text-transform:uppercase}',
    '.rTab.sel{background:#1a3a55;box-shadow:0 0 8px currentColor}',
    '.rTab .badge{position:absolute;top:-7px;right:-5px;min-width:16px;height:16px;border-radius:8px;background:#ffe14d;color:#08131c;font-size:10px;font-weight:900;display:flex;align-items:center;justify-content:center;padding:0 3px}',
    '.rTab .badge.zero{background:#28455e;color:#7fa8bd}',
    '.recipe{background:#0d2233;border:1px solid #24455e;border-radius:9px;padding:7px 9px;margin-top:6px}',
    '.recipe .rname{font-size:13px;color:#fff}.recipe .rcost{font-size:11px;color:#9fc9dd;margin:3px 0}',
    '.recipe button{background:#1c5c86;border:none;color:#eaffff;border-radius:6px;padding:3px 12px;font-size:12px;cursor:pointer}',
    '.recipe button:disabled{background:#122a3a;color:#557;cursor:default}',
    '.hint{font-size:11px;color:#7fa8bd}',
    // ---- start & death screens ----
    '#startScreen,#deathScreen{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 30%,#0d3a5c,#020a14);z-index:30;font-family:"Segoe UI",Arial,sans-serif;color:#eaffff}',
    '#startScreen h1{font-size:42px;margin:0 0 4px;letter-spacing:4px;text-shadow:0 0 24px #3fd8ff}',
    '#startScreen .sub{color:#8fd3ff;margin-bottom:20px}',
    '.palRow{display:flex;flex-wrap:wrap;gap:6px;max-width:460px;justify-content:center;margin:6px 0 14px}',
    '.swatch{width:26px;height:26px;border-radius:50%;cursor:pointer;border:2px solid transparent;transition:transform .1s}',
    '.swatch:hover{transform:scale(1.2)}.swatch.sel{border-color:#fff;box-shadow:0 0 10px #fff}',
    '.palLabel{font-size:13px;letter-spacing:2px;color:#bfe9ff;text-transform:uppercase}',
    '#startBtn,#respawnBtn{background:linear-gradient(90deg,#ff48d0,#3fd8ff);border:none;color:#04101c;font-weight:bold;font-size:18px;padding:12px 44px;border-radius:26px;cursor:pointer;margin-top:12px;letter-spacing:2px}',
    '#startPreviewWrap{width:180px;height:170px;margin-bottom:6px}',
    '#deathScreen{display:none;background:radial-gradient(circle,#3a0d14,#050208)}',
    '#deathScreen h1{color:#ff5e78;letter-spacing:6px}',
    // ESC pause menu
    '#pauseMenu{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;background:rgba(2,10,20,.78);z-index:25;font-family:"Segoe UI",Arial,sans-serif;color:#eaffff}',
    '#pauseMenu h1{font-size:32px;margin:0 0 4px;letter-spacing:5px;text-shadow:0 0 18px #3fd8ff}',
    '#pauseMenu .sub{color:#8fd3ff;font-size:13px;margin-bottom:22px}',
    '#pauseMenu button{display:block;width:260px;margin:7px 0;padding:12px 0;border:none;border-radius:22px;font-size:15px;font-weight:bold;letter-spacing:2px;cursor:pointer}',
    '#pmResume{background:linear-gradient(90deg,#7dff9b,#3fd8ff);color:#04140a}',
    '#pmReset{background:#3a1420;color:#ff9d9d;border:1.5px solid #ff5e78 !important}',
    '#pmReset.confirm{background:#ff2c4e;color:#fff}'
  ].join('\n');

  // ---- helpers -----------------------------------------------------------
  function el(tag, attrs, parent) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    if (parent) parent.appendChild(e);
    return e;
  }

  function miniRenderer(w, h) {
    var r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setSize(w, h);
    return r;
  }

  function modelScene() {
    var s = new THREE.Scene();
    s.add(new THREE.AmbientLight(0xffffff, 0.9));
    var d = new THREE.DirectionalLight(0xffffff, 0.8);
    d.position.set(2, 3, 4);
    s.add(d);
    return s;
  }

  // ---- init --------------------------------------------------------------
  function init() {
    el('style', { html: CSS }, document.head);
    hudRoot = el('div', { id: 'hud' }, document.body);
    el('div', { id: 'vignette' }, document.body);

    // portrait box
    var pb = el('div', { id: 'portraitBox' }, hudRoot);
    var pw = el('div', { id: 'portraitCanvasWrap' }, pb);
    portraitRenderer = miniRenderer(84, 84);
    pw.appendChild(portraitRenderer.domElement);
    var stats = el('div', { id: 'hudStats' }, pb);
    var bar = el('div', { id: 'hpBar' }, stats);
    hpFill = el('div', { id: 'hpFill' }, bar);
    hpText = el('div', { id: 'hpText', text: 'HP 100 / 100' }, stats);
    var gearRow = el('div', { id: 'gearRow' }, stats);
    gearRow.id = 'gearRow';
    packCount = el('div', { id: 'packCount', text: 'Pack: 0 axolotls' }, stats);
    var chestRow = el('div', { id: 'chestCounter', title: 'Unopened chests left on the map' }, stats);
    chestRow.style.cssText = 'display:flex;align-items:center;gap:5px;margin-top:3px;font-size:12px;color:#ffd98a';
    el('span', { html: GameData.shapeSVG('treasure', '#ffd24a', 16) }, chestRow);
    el('span', { id: 'chestCountText', text: '' }, chestRow);
    var sharkRow = el('div', { id: 'sharkCounter', title: 'Reef sharks defeated' }, stats);
    sharkRow.style.cssText = 'display:flex;align-items:center;gap:5px;margin-top:2px;font-size:12px;color:#9fc9dd';
    el('span', { html: GameData.shapeSVG('shark', '#8fb2c9', 18) }, sharkRow);
    el('span', { id: 'sharkCountText', text: '0' }, sharkRow);

    zoneLabel = el('div', { id: 'zoneLabel', text: 'Shallow Reef' }, hudRoot);
    el('div', { id: 'crosshair', text: '+' }, hudRoot);
    el('div', { id: 'chargeRing' }, hudRoot);
    // Chest Tracker compass: appears once the tracker item is collected
    var trackerArrow = el('div', { id: 'chestArrow', html:
      '<svg width="34" height="34" viewBox="0 0 24 24" style="display:block;filter:drop-shadow(0 0 6px rgba(255,210,74,0.9))">' +
      '<path d="M12 2 L17 12 L13.2 10.5 L13.2 21 L10.8 21 L10.8 10.5 L7 12 Z" fill="#ffd24a" stroke="rgba(90,60,0,0.6)" stroke-width="0.8"/></svg>' }, hudRoot);
    trackerArrow.style.cssText = 'position:absolute;top:calc(50% + 34px);left:50%;transform:translate(-50%,-50%);display:none';
    el('div', { id: 'pickupCenter' }, hudRoot);
    el('div', { id: 'wormBanner', html: 'A worm fell from the surface!<br><span style="font-size:14px;font-weight:400">Follow the pink beacon of light in the reef.</span>' }, hudRoot);
    baitHint = el('div', { id: 'baitHint', text: 'Press Q to throw Shark Bait' }, hudRoot); // retexted at show time
    el('div', { id: 'controlsHint', text: 'WASD swim (aim to dive/climb) · Space rise · Shift sprint · Click attack · Hold click = dash · E inventory · Q bait · Esc close' }, hudRoot);

    bossBar = el('div', { id: 'bossBar' }, hudRoot);
    el('div', { class: 'label', text: 'THE SHARK' }, bossBar);
    var track = el('div', { class: 'track' }, bossBar);
    el('div', { class: 'fill' }, track);

    toastBox = el('div', { id: 'toastBox' }, hudRoot);

    buildInventoryModal();
    buildPortraitScene();
    wireEvents();
    refreshAll();
    updateChestCounter();
    var skc = document.getElementById('sharkCountText');
    if (skc) skc.textContent = String(GameManager.state.stats.zombieKills || 0);
    el('div', { id: 'bagFull', text: 'BAG FULL!' }, document.getElementById('hudStats'));
    refreshBagFull();
  }

  function refreshBagFull() {
    var b = document.getElementById('bagFull');
    if (b) b.style.display = GameManager.isInventoryFull() ? 'block' : 'none';
  }

  function wireEvents() {
    EventBus.on('inventory:changed', function () { refreshAll(); refreshBagFull(); });
    EventBus.on('equipment:changed', function () { rebuildModels(); refreshAll(); });
    EventBus.on('colors:changed', function () { rebuildModels(); });
    EventBus.on('player:damaged', function (d) {
      refreshHP();
      var v = document.getElementById('vignette');
      v.style.opacity = '1';
      setTimeout(function () { v.style.opacity = String(vignetteBaseline()); }, 220);
      // low-HP nudge: young players don't watch the HP bar — tell them
      if (d && d.hp > 0 && d.hp <= 30 && performance.now() > _lowHpToastAt) {
        _lowHpToastAt = performance.now() + 12000;
        toast('Low health! Eat a fish from your bag to heal!', '#ff8a8a');
      }
    });
    EventBus.on('player:healed', function () {
      refreshHP();
      var v = document.getElementById('vignette');
      if (v) v.style.opacity = String(vignetteBaseline());
    });
    EventBus.on('companion:recruited', refreshAll);
    EventBus.on('toast', function (d) { toast(d.text, d.color); });
    EventBus.on('zone:changed', function (d) {
      zoneLabel.textContent = d.zone === 'reef' ? 'Shallow Reef' : d.zone === 'abyss' ? 'The Abyss' : 'The Shark Cave';
      updateBossBarVisibility();
    });
    EventBus.on('boss:engaged', function () { bossEngaged = true; updateBossBarVisibility(); });
    EventBus.on('boss:hp', function (d) {
      bossBar.querySelector('.fill').style.width = Math.max(0, (d.hp / d.max) * 100) + '%';
      if (d.hp <= 0) { bossEngaged = false; bossBar.style.display = 'none'; }
    });
    EventBus.on('pack:hp', function () { if (invOpen) refreshPack(); });
    EventBus.on('chests:complete', function (d) {
      showChestCelebration(d.total);
      toast('Every chest on the map has been opened!', '#ffe14d');
      updateChestCounter();
    });
    EventBus.on('chest:opened', updateChestCounter);
    EventBus.on('enemy:killed', function (d) {
      if (d.kind === 'zombie') {
        var t = document.getElementById('sharkCountText');
        if (t) t.textContent = String(GameManager.state.stats.zombieKills);
      }
    });
    EventBus.on('worm:spawned', function () {
      document.getElementById('wormBanner').style.display = 'block';
    });
    EventBus.on('worm:collected', function () {
      document.getElementById('wormBanner').style.display = 'none';
      baitHint.textContent = (typeof TouchControls !== 'undefined' && TouchControls.active)
        ? 'Tap BAIT to throw Shark Bait' : 'Press Q to throw Shark Bait';
      baitHint.style.display = 'block';
      setTimeout(function () { baitHint.style.display = 'none'; }, 6000);
    });
    EventBus.on('player:died', showDeathScreen);
    EventBus.on('item:added', function (d) {
      showPickup(d.itemId, d.qty);
      if (d.itemId === 'chest_tracker') {
        toast('Chest Tracker! The golden arrow points to the nearest unopened chest.', '#ffd24a');
      }
    });
    EventBus.on('boss:defeated', function (d) {
      var rematch = !!(d && d.rematch);
      setTimeout(function () { showWinScreen(rematch); }, 1400);
    });
    EventBus.on('achievement:unlocked', function (d) {
      showAchievementBanner(d);
    });
    EventBus.on('pack:changed', function () { rebuildModels(); refreshAll(); });
    EventBus.on('playerName:changed', syncNameFields);
  }

  // ---- 3D portrait & preview --------------------------------------------
  function buildPortraitScene() {
    portraitScene = modelScene();
    portraitCam = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
    portraitCam.position.set(0.9, 0.7, 3.1);
    portraitCam.lookAt(0, 0.1, 0.9);
    rebuildModels();
  }

  function rebuildModels() {
    var st = GameManager.state;
    if (portraitModel) portraitScene.remove(portraitModel);
    portraitModel = PlayerAndPack.buildAxolotlModel(st.colors, st.equipment);
    portraitScene.add(portraitModel);
    if (previewScene) {
      if (previewModel) previewScene.remove(previewModel);
      previewModel = PlayerAndPack.buildAxolotlModel(st.colors, st.equipment);
      previewModel.position.y = -0.2;
      previewScene.add(previewModel);
    }
  }

  // ---- Inventory modal ---------------------------------------------------
  var EQUIP_DEFS = [
    { slot: 'weapon', label: 'Weapon', shape: 'sword' },
    { slot: 'helmet', label: 'Helmet', shape: 'helmet' },
    { slot: 'chest',  label: 'Chest',  shape: 'chest' },
    { slot: 'tail',   label: 'Tail',   shape: 'shield' }
  ];

  function buildInventoryModal() {
    invModal = el('div', { id: 'invModal' }, document.body);
    var panel = el('div', { id: 'invPanel' }, invModal);
    var closeBtn = el('div', { id: 'invClose', text: '✕' }, panel);
    closeBtn.addEventListener('click', function () { toggleInventory(); });
    closeBtn.addEventListener('touchstart', function (e) { e.preventDefault(); e.stopPropagation(); toggleInventory(); }, { passive: false });

    // Left: preview + paint button + color editor + equip slots
    // The whole column is one big drop target: gear equips itself into the
    // right slot, fish get eaten — no precision required.
    var left = el('div', { class: 'invCol', id: 'playerCol' }, panel);
    makeDropTarget(left, handleDropOnPlayer);
    el('h3', { text: 'Your Axolotl' }, left);
    var prevWrap = el('div', { id: 'previewWrap' }, left);
    previewRenderer = miniRenderer(210, 250);
    prevWrap.appendChild(previewRenderer.domElement);
    var paintBtn = el('div', { id: 'paintBtn', html: GameData.shapeSVG('palette', '#ffd166', 22), title: 'Change your colors' }, prevWrap);
    paintBtn.addEventListener('click', toggleColorEditor);
    el('div', { id: 'colorEditor' }, left);
    previewScene = modelScene();
    previewCam = new THREE.PerspectiveCamera(38, 210 / 250, 0.1, 30);
    previewCam.position.set(0, 1.2, 4.6);
    previewCam.lookAt(0, 0, 0);
    var eq = el('div', { id: 'equipSlots' }, left);
    for (var i = 0; i < EQUIP_DEFS.length; i++) buildEquipSlot(eq, EQUIP_DEFS[i]);

    // Middle: grid
    var mid = el('div', { class: 'invCol', id: 'invGridWrap' }, panel);
    el('h3', { text: 'Inventory' }, mid);
    var grid = el('div', { id: 'invGrid' }, mid);
    for (var s = 0; s < GameManager.INV_SLOTS; s++) buildGridSlot(grid, s);
    makeDropTarget(grid, function () { handleDropOnGrid(-1); }); // drag gear here to unequip
    el('div', { class: 'hint', text: 'Drag gear onto your axolotl to equip, drag it back here to remove. Double-click a fish to eat it, or drag it onto anyone to feed them.' }, mid);

    // Right: crafting — rarity tab buttons with craftable-count badges
    var right = el('div', { class: 'invCol', id: 'craftWrap' }, panel);
    el('h3', { text: 'Crafting' }, right);
    var tabs = el('div', { id: 'rarityTabs' }, right);
    for (var rt = 0; rt < GameData.RARITY_ORDER.length; rt++) {
      (function (rar) {
        var tab = el('div', { class: 'rTab', 'data-rarity': rar, text: rar }, tabs);
        tab.style.borderColor = GameData.RARITY_COLORS[rar];
        tab.style.color = GameData.RARITY_COLORS[rar];
        el('span', { class: 'badge zero', text: '0' }, tab);
        tab.addEventListener('click', function () {
          selectedRarity = rar;
          refreshRecipes();
        });
      })(GameData.RARITY_ORDER[rt]);
    }
    el('div', { id: 'recipeList' }, right);

    // Far right: your pack — drop gear on a packmate's slots to equip them
    var packCol = el('div', { class: 'invCol' }, panel);
    el('h3', { text: 'Your Pack' }, packCol);
    var sortRow = el('div', {}, packCol);
    sortRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:11px;color:#9fc9dd';
    el('span', { text: 'Sort:' }, sortRow);
    var sortSel = el('select', { id: 'packSortSel' }, sortRow);
    sortSel.style.cssText = 'background:#0d2233;color:#cfeeff;border:1px solid #3fd8ff55;border-radius:6px;font-size:11px;padding:2px 4px';
    var sortOpts = [['rescued', 'Order rescued'], ['strength', 'Strength'], ['hp', 'HP'], ['alpha', 'Alphabetical']];
    for (var so = 0; so < sortOpts.length; so++) {
      var opt = el('option', { value: sortOpts[so][0], text: sortOpts[so][1] }, sortSel);
      if (GameManager.settings.packSort === sortOpts[so][0]) opt.setAttribute('selected', 'selected');
    }
    sortSel.addEventListener('change', function () {
      GameManager.settings.packSort = sortSel.value;
      GameManager.saveSettings();
      refreshPack();
    });
    // asc/desc toggle: bring low-HP friends to the top for easy healing
    var dirBtn = el('button', { id: 'packSortDir' }, sortRow);
    dirBtn.style.cssText = 'background:#0d2233;color:#cfeeff;border:1px solid #3fd8ff55;border-radius:6px;font-size:12px;padding:2px 8px;cursor:pointer';
    function dirLabel() {
      dirBtn.textContent = GameManager.settings.packSortDir === 'asc' ? '↑ low first' : '↓ high first';
    }
    dirLabel();
    dirBtn.addEventListener('click', function () {
      GameManager.settings.packSortDir = GameManager.settings.packSortDir === 'asc' ? 'desc' : 'asc';
      GameManager.saveSettings();
      dirLabel();
      refreshPack();
    });
    el('div', { id: 'packWrap' }, packCol);
    el('div', { class: 'hint', text: 'Drag crafted gear onto a packmate. Click a filled slot to take it back.' }, packCol);

    invModal.addEventListener('mousedown', function (e) {
      if (e.target === invModal) toggleInventory();
    });
  }

  // ---- Drop routing (forgiving: any target area works, item finds its slot)
  function findInvIndex(itemId) {
    for (var i = 0; i < GameManager.INV_SLOTS; i++) {
      var s = GameManager.state.inventory[i];
      if (s && s.itemId === itemId) return i;
    }
    return -1;
  }

  function handleDropOnPlayer() {
    var df = dragFrom; dragFrom = null;
    if (!df) return;
    if (df.kind === 'grid') {
      var s = GameManager.state.inventory[df.idx];
      if (!s) return;
      if (s.itemId === 'fish') { GameManager.consumeSlot(df.idx); return; }
      var item = GameData.ITEMS[s.itemId];
      if (item && item.slot) GameManager.equipFromSlot(df.idx);
      else toast("You can't equip that!", '#ff6b6b');
    } else if (df.kind === 'pack') {
      var member = GameManager.state.pack[df.mIdx];
      var itemId = member && member.equipment[df.slot];
      if (itemId && GameManager.unequipCompanion(df.mIdx, df.slot)) {
        var idx = findInvIndex(itemId);
        if (idx >= 0) GameManager.equipFromSlot(idx);
      }
    }
  }

  function handleDropOnPack(mIdx) {
    var df = dragFrom; dragFrom = null;
    if (!df) return;
    if (df.kind === 'grid') {
      var s = GameManager.state.inventory[df.idx];
      if (!s) return;
      if (s.itemId === 'fish') { GameManager.healCompanionWithFish(mIdx, df.idx); return; }
      var item = GameData.ITEMS[s.itemId];
      if (item && item.slot) GameManager.equipCompanionFromSlot(mIdx, df.idx);
      else toast("They can't use that!", '#ff6b6b');
    } else if (df.kind === 'equip') {
      var itemId = GameManager.state.equipment[df.slot];
      if (itemId && GameManager.unequip(df.slot)) {
        var idx = findInvIndex(itemId);
        if (idx >= 0) GameManager.equipCompanionFromSlot(mIdx, idx);
      }
    } else if (df.kind === 'pack') {
      if (df.mIdx === mIdx) return;
      var m2 = GameManager.state.pack[df.mIdx];
      var itemId2 = m2 && m2.equipment[df.slot];
      if (itemId2 && GameManager.unequipCompanion(df.mIdx, df.slot)) {
        var idx2 = findInvIndex(itemId2);
        if (idx2 >= 0) GameManager.equipCompanionFromSlot(mIdx, idx2);
      }
    }
  }

  function handleDropOnGrid(targetIdx) {
    var df = dragFrom; dragFrom = null;
    if (!df) return;
    if (df.kind === 'grid') { if (targetIdx >= 0) GameManager.moveSlot(df.idx, targetIdx); }
    else if (df.kind === 'equip') GameManager.unequip(df.slot);       // drag off to remove
    else if (df.kind === 'pack') GameManager.unequipCompanion(df.mIdx, df.slot);
  }

  function makeDropTarget(elToWatch, onDrop, hoverEl) {
    var h = hoverEl || elToWatch;
    elToWatch.__dropHandler = onDrop; // touch drags resolve targets via this
    elToWatch.addEventListener('dragover', function (e) { e.preventDefault(); h.classList.add('dragover'); });
    elToWatch.addEventListener('dragleave', function () { h.classList.remove('dragover'); });
    elToWatch.addEventListener('drop', function (e) {
      e.preventDefault(); h.classList.remove('dragover');
      onDrop();
    });
  }

  // ---- Touch drag-and-drop (HTML5 drag events don't exist on touch) -------
  // Finger drags spawn a floating ghost; on release we hit-test the element
  // under the finger and walk up to the nearest registered drop target.
  var touchGhost = null;
  function makeTouchDraggable(elm, getDragFrom, ghostHTML) {
    var startX = 0, startY = 0, dragging = false;
    elm.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dragging = false;
    }, { passive: true });
    elm.addEventListener('touchmove', function (e) {
      var t = e.touches[0];
      if (!dragging) {
        if (Math.abs(t.clientX - startX) + Math.abs(t.clientY - startY) < 10) return;
        var df = getDragFrom();
        if (!df) return;
        dragging = true;
        dragFrom = df;
        touchGhost = el('div', { html: ghostHTML() }, document.body);
        touchGhost.style.cssText = 'position:fixed;z-index:99;pointer-events:none;transform:translate(-50%,-50%);opacity:.85;filter:drop-shadow(0 4px 10px rgba(0,0,0,.5))';
      }
      e.preventDefault();
      touchGhost.style.left = t.clientX + 'px';
      touchGhost.style.top = t.clientY + 'px';
    }, { passive: false });
    elm.addEventListener('touchend', function (e) {
      if (!dragging) return;
      dragging = false;
      var t = e.changedTouches[0];
      if (touchGhost) { touchGhost.parentNode.removeChild(touchGhost); touchGhost = null; }
      var hit = document.elementFromPoint(t.clientX, t.clientY);
      while (hit && !hit.__dropHandler) hit = hit.parentElement;
      if (hit && hit.__dropHandler) hit.__dropHandler();
      dragFrom = null;
    });
  }

  function buildEquipSlot(parent, def) {
    var d = el('div', { class: 'equipSlot', 'data-slot': def.slot, draggable: 'true' }, parent);
    // drag OFF the slot to remove; drop anywhere near the axolotl to equip
    d.addEventListener('dragstart', function () {
      if (GameManager.state.equipment[def.slot]) dragFrom = { kind: 'equip', slot: def.slot };
    });
    makeTouchDraggable(d,
      function () { return GameManager.state.equipment[def.slot] ? { kind: 'equip', slot: def.slot } : null; },
      function () {
        var id = GameManager.state.equipment[def.slot];
        return id ? GameData.iconSVG(id, 44) : '';
      });
    makeDropTarget(d, handleDropOnPlayer);
    d.addEventListener('click', function () { GameManager.unequip(def.slot); });
  }

  function buildGridSlot(parent, idx) {
    var d = el('div', { class: 'slot', 'data-idx': idx, draggable: 'true' }, parent);
    d.addEventListener('dragstart', function () { dragFrom = { kind: 'grid', idx: idx }; });
    makeTouchDraggable(d,
      function () { return GameManager.state.inventory[idx] ? { kind: 'grid', idx: idx } : null; },
      function () {
        var s = GameManager.state.inventory[idx];
        return s ? GameData.iconSVG(s.itemId, 44) : '';
      });
    makeDropTarget(d, function () { handleDropOnGrid(idx); });
    // double-click (or double-tap): fish get EATEN, gear gets equipped
    function doubleAction() {
      var s = GameManager.state.inventory[idx];
      if (!s) return;
      if (s.itemId === 'fish') GameManager.consumeSlot(idx);
      else GameManager.equipFromSlot(idx);
    }
    d.addEventListener('dblclick', doubleAction);
    // manual double-tap (mobile browsers don't reliably fire dblclick)
    var lastTap = 0;
    d.addEventListener('touchend', function (e) {
      var now = Date.now();
      if (now - lastTap < 350) {
        lastTap = 0;
        e.preventDefault(); // no synthetic click/dblclick double-fire
        doubleAction();
      } else lastTap = now;
    });
    d.addEventListener('click', function () {
      var s = GameManager.state.inventory[idx];
      if (s && s.itemId === 'fish') {
        toast('Double-click the fish to eat it, or drag it onto a packmate to heal them.', '#8fd3ff');
      }
    });
    d.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      var s = GameManager.state.inventory[idx];
      if (s && s.itemId === 'fish') {
        toast('Double-click the fish to eat it, or drag it onto a packmate to heal them.', '#8fd3ff');
      }
    });
  }

  // ---- refresh -----------------------------------------------------------
  function refreshHP() {
    var st = GameManager.state;
    hpFill.style.width = Math.max(0, (st.hp / st.maxHP) * 100) + '%';
    hpText.textContent = 'HP ' + st.hp + ' / ' + st.maxHP + '  ·  DEF ' + GameManager.getDefense() + '  ·  ATK ' + GameManager.getAttack();
  }

  function refreshAll() {
    refreshHP();
    packCount.textContent = 'Pack: ' + GameManager.state.pack.length + ' axolotl' + (GameManager.state.pack.length === 1 ? '' : 's');
    // gear chips
    var gearRow = document.getElementById('gearRow');
    gearRow.innerHTML = '';
    var eqp = GameManager.state.equipment;
    for (var k in eqp) {
      var chip = el('div', { class: 'gearChip' }, gearRow);
      if (eqp[k]) {
        chip.innerHTML = GameData.iconSVG(eqp[k], 15);
        chip.style.borderColor = GameData.RARITY_COLORS[GameData.ITEMS[eqp[k]].rarity];
      } else chip.textContent = '·';
    }
    if (!invOpen) return;
    refreshGrid();
    refreshEquip();
    refreshRecipes();
    refreshPack();
  }

  function refreshGrid() {
    var slots = document.querySelectorAll('#invGrid .slot');
    for (var i = 0; i < slots.length; i++) {
      var d = slots[i];
      var s = GameManager.state.inventory[i];
      d.innerHTML = '';
      if (s) {
        var item = GameData.ITEMS[s.itemId];
        el('span', { html: GameData.iconSVG(s.itemId, 30) }, d);
        var rar = el('div', { class: 'rar' }, d);
        rar.style.background = GameData.RARITY_COLORS[item.rarity];
        if (s.qty > 1 || item.unlimited) {
          el('div', { class: 'qty', text: item.unlimited ? '∞' : String(s.qty) }, d);
        }
        d.title = item.name + ' — ' + item.desc;
      } else d.title = '';
    }
  }

  function refreshEquip() {
    var eSlots = document.querySelectorAll('.equipSlot');
    for (var i = 0; i < eSlots.length; i++) {
      var d = eSlots[i], slot = d.getAttribute('data-slot');
      var id = GameManager.state.equipment[slot];
      var def = EQUIP_DEFS[i];
      d.innerHTML = '';
      var ic = el('div', { class: 'icon' }, d);
      var lb = el('div', { class: 'lbl' }, d);
      if (id) {
        var item = GameData.ITEMS[id];
        ic.innerHTML = GameData.iconSVG(id, 24);
        lb.innerHTML = item.name + '<br><span style="color:' + GameData.RARITY_COLORS[item.rarity] + '">' +
          (item.dmg ? 'DMG ' + item.dmg : 'DEF ' + item.def) + '</span>';
        d.style.borderStyle = 'solid';
        d.style.borderColor = GameData.RARITY_COLORS[item.rarity];
        d.title = 'Click to unequip';
      } else {
        ic.innerHTML = GameData.shapeSVG(def.shape, '#4a6a82', 22); ic.style.opacity = '0.5';
        lb.textContent = def.label;
        d.style.borderStyle = 'dashed';
        d.style.borderColor = '#3fd8ff66';
        d.title = 'Drag gear here';
      }
    }
  }

  var selectedRarity = 'common';
  function refreshRecipes() {
    var list = document.getElementById('recipeList');
    list.innerHTML = '';
    // badge = how many recipes in that tier you can craft RIGHT NOW
    var craftable = {};
    for (var b = 0; b < GameData.RECIPES.length; b++) {
      var rr = GameData.ITEMS[GameData.RECIPES[b].id].rarity;
      if (GameManager.canCraft(GameData.RECIPES[b])) craftable[rr] = (craftable[rr] || 0) + 1;
    }
    var tabEls = document.querySelectorAll('.rTab');
    for (var te = 0; te < tabEls.length; te++) {
      var rar = tabEls[te].getAttribute('data-rarity');
      var n = craftable[rar] || 0;
      var badge = tabEls[te].querySelector('.badge');
      badge.textContent = String(n);
      badge.classList.toggle('zero', n === 0);
      tabEls[te].classList.toggle('sel', rar === selectedRarity);
    }
    for (var i = 0; i < GameData.RECIPES.length; i++) {
      (function (recipe) {
        var item = GameData.ITEMS[recipe.id];
        if (item.rarity !== selectedRarity) return; // tab filter
        var box = el('div', { class: 'recipe' }, list);
        el('div', { class: 'rname', html: '<span style="display:inline-block;vertical-align:-4px">' + GameData.iconSVG(recipe.id, 18) + '</span> ' + item.name +
          ' <span style="color:' + GameData.RARITY_COLORS[item.rarity] + ';font-size:10px">' + item.rarity.toUpperCase() + '</span>' }, box);
        var costParts = [];
        for (var mat in recipe.cost) {
          var have = GameManager.countItem(mat);
          var need = recipe.cost[mat];
          costParts.push('<span style="color:' + (have >= need ? '#7dff9b' : '#ff8a8a') + '">' +
            '<span style="display:inline-block;vertical-align:-3px">' + GameData.iconSVG(mat, 13) + '</span>' +
            GameData.ITEMS[mat].name + ' ' + have + '/' + need + '</span>');
        }
        el('div', { class: 'rcost', html: costParts.join(' · ') }, box);
        var btn = el('button', { text: 'Craft' }, box);
        btn.disabled = !GameManager.canCraft(recipe);
        btn.addEventListener('click', function () { GameManager.craft(recipe.id); });
      })(GameData.RECIPES[i]);
    }
  }

  // ---- Pack panel --------------------------------------------------------
  function refreshPack() {
    var wrap = document.getElementById('packWrap');
    if (!wrap) return;
    wrap.innerHTML = '';
    var pack = GameManager.state.pack;
    if (pack.length === 0) {
      el('div', { class: 'hint', text: 'No packmates yet — open chests to rescue caged axolotls!' }, wrap);
      return;
    }
    // sorted view — mIdx below is always the REAL pack index for equip ops
    var view = [];
    for (var vi = 0; vi < pack.length; vi++) view.push({ member: pack[vi], realIdx: vi });
    var mode = GameManager.settings.packSort || 'rescued';
    var dir = GameManager.settings.packSortDir === 'asc' ? 1 : -1; // asc puts LOW first
    if (mode === 'strength') view.sort(function (a, b) { return dir * (GameManager.companionStrength(a.member) - GameManager.companionStrength(b.member)); });
    else if (mode === 'hp') view.sort(function (a, b) { return dir * (a.member.hp - b.member.hp); });
    else if (mode === 'alpha') view.sort(function (a, b) { return dir * (a.member.name || '').localeCompare(b.member.name || ''); });
    else view.sort(function (a, b) { return dir * ((a.member.rescuedAt || 0) - (b.member.rescuedAt || 0)); });

    for (var m = 0; m < view.length; m++) {
      (function (member, mIdx) {
        var row = el('div', { class: 'packRow' }, wrap);
        if (member.downed) row.classList.add('downed');
        // whole row is a drop target: gear equips, fish heals
        makeDropTarget(row, function () { handleDropOnPack(mIdx); });
        var head = el('div', { class: 'pHead' }, row);
        el('span', { html: GameData.shapeSVG('axolotl', member.colors.body, 30, member.colors.gills) }, head);
        el('span', { class: 'pName', text: (member.name || 'Axolotl') + (member.downed ? ' (down!)' : '') }, head);
        el('span', { class: 'pHpText', text: Math.round(member.hp) + '/' + GameData.COMPANION_MAX_HP }, head);
        var track = el('div', { class: 'pHpTrack' }, row);
        var fill = el('div', { class: 'pHpFill' }, track);
        var frac = member.hp / GameData.COMPANION_MAX_HP;
        fill.style.width = (frac * 100) + '%';
        if (frac <= 0.3) fill.classList.add('low');
        var slots = el('div', { class: 'packSlots' }, row);
        for (var s = 0; s < EQUIP_DEFS.length; s++) {
          (function (def) {
            var d = el('div', { class: 'pSlot' }, slots);
            var id = member.equipment ? member.equipment[def.slot] : null;
            if (id) {
              d.innerHTML = GameData.iconSVG(id, 20);
              d.classList.add('filled');
              d.setAttribute('draggable', 'true');
              d.style.borderColor = GameData.RARITY_COLORS[GameData.ITEMS[id].rarity];
              d.title = GameData.ITEMS[id].name + ' — click or drag off to take back';
              d.addEventListener('dragstart', function (e) {
                e.stopPropagation();
                dragFrom = { kind: 'pack', mIdx: mIdx, slot: def.slot };
              });
              makeTouchDraggable(d,
                function () { return member.equipment[def.slot] ? { kind: 'pack', mIdx: mIdx, slot: def.slot } : null; },
                function () {
                  var pid = member.equipment[def.slot];
                  return pid ? GameData.iconSVG(pid, 44) : '';
                });
              d.addEventListener('click', function () { GameManager.unequipCompanion(mIdx, def.slot); });
            } else {
              d.innerHTML = GameData.shapeSVG(def.shape, '#3a5a72', 16);
              d.title = 'Drag a ' + def.label.toLowerCase() + ' here';
            }
          })(EQUIP_DEFS[s]);
        }
      })(view[m].member, view[m].realIdx);
    }
  }

  // ---- Player name field (shown wherever colors are picked) --------------
  function buildNameField(parent) {
    var row = el('div', { class: 'nameRow' }, parent);
    row.style.cssText = 'display:flex;align-items:center;gap:8px;margin:2px 0 10px;justify-content:center';
    var lab = el('span', { text: 'Name:' }, row);
    lab.style.cssText = 'font-size:12px;letter-spacing:2px;color:#bfe9ff;text-transform:uppercase';
    var input = el('input', { class: 'nameField', maxlength: '20' }, row);
    input.style.cssText = 'background:#0a2438;border:1.5px solid #3fd8ff88;border-radius:9px;color:#ffe14d;font-size:15px;font-weight:700;padding:5px 12px;width:170px;text-align:center';
    input.value = GameManager.state.playerName;
    input.title = 'Type your own name, or clear it to go back to color-based names';
    input.addEventListener('change', function () {
      input.value = GameManager.setPlayerName(input.value, true);
    });
    return input;
  }

  function syncNameFields() {
    var fields = document.querySelectorAll('.nameField');
    for (var i = 0; i < fields.length; i++) {
      if (document.activeElement !== fields[i]) fields[i].value = GameManager.state.playerName;
    }
  }

  // ---- Color palettes (start screen + in-inventory editor) ---------------
  // Renders 25 swatches + a live name label for the selected color.
  var _palettes = []; // registry so the randomizer can resync every palette
  function colorNameFor(hex) {
    hex = (hex || '').toUpperCase();
    for (var i = 0; i < GameData.CRAYOLA.length; i++) {
      if (GameData.CRAYOLA[i].hex.toUpperCase() === hex) return GameData.CRAYOLA[i].name;
    }
    return '';
  }
  function syncPalettes() {
    for (var p = 0; p < _palettes.length; p++) {
      var pal = _palettes[p];
      if (!pal.lab.isConnected) continue;
      var hex = GameManager.state.colors[pal.key].toUpperCase();
      pal.lab.innerHTML = pal.base + '<span class="palName">' + colorNameFor(hex) + '</span>';
      var sws = pal.row.querySelectorAll('.swatch');
      for (var s = 0; s < sws.length; s++) {
        sws[s].classList.toggle('sel', (sws[s].getAttribute('data-hex') || '').toUpperCase() === hex);
      }
    }
  }
  function buildPalette(parent, label, key, onChange) {
    var lab = el('div', { class: 'palLabel' }, parent);
    var row = el('div', { class: 'palRow' }, parent);
    _palettes.push({ key: key, lab: lab, base: label, row: row });
    for (var i = 0; i < GameData.CRAYOLA.length; i++) {
      (function (c) {
        var sw = el('div', { class: 'swatch', title: c.name, 'data-hex': c.hex }, row);
        sw.style.background = c.hex;
        sw.addEventListener('click', function () {
          GameManager.state.colors[key] = c.hex;
          syncPalettes();
          GameManager.refreshPlayerName(); // auto-name follows the colors
          EventBus.emit('colors:changed', GameManager.state.colors);
          if (onChange) onChange();
        });
      })(GameData.CRAYOLA[i]);
    }
    syncPalettes();
  }

  // Surprise me! — random body+gill combo, everything follows along
  function randomizeColors(onChange) {
    var c = GameData.CRAYOLA;
    GameManager.state.colors.body = c[Math.floor(Math.random() * c.length)].hex;
    GameManager.state.colors.gills = c[Math.floor(Math.random() * c.length)].hex;
    syncPalettes();
    GameManager.refreshPlayerName();
    EventBus.emit('colors:changed', GameManager.state.colors);
    if (onChange) onChange();
  }

  function buildRandomizeBtn(parent, onChange) {
    var b = el('button', { class: 'randColors', text: '🎲 Surprise me!' }, parent);
    b.setAttribute('style', 'display:block;margin:2px auto 8px;background:linear-gradient(90deg,#b44dff,#3fd8ff);border:none;color:#04101c;font-weight:800;font-size:13px;padding:7px 22px;border-radius:16px;cursor:pointer;letter-spacing:1px');
    b.addEventListener('click', function () { randomizeColors(onChange); });
    return b;
  }

  var colorEditorBuilt = false;
  function toggleColorEditor() {
    var ed = document.getElementById('colorEditor');
    if (!colorEditorBuilt) {
      colorEditorBuilt = true;
      buildNameField(ed);
      buildRandomizeBtn(ed, function () { GameManager.save(); });
      buildPalette(ed, 'Body', 'body', function () { GameManager.save(); });
      buildPalette(ed, 'Gills', 'gills', function () { GameManager.save(); });
    }
    ed.style.display = ed.style.display === 'block' ? 'none' : 'block';
  }

  // ---- toggle / update ---------------------------------------------------
  function toggleInventory() {
    invOpen = !invOpen;
    invModal.style.display = invOpen ? 'flex' : 'none';
    if (invOpen) { refreshAll(); document.exitPointerLock && document.exitPointerLock(); }
  }
  function isModalOpen() {
    return invOpen || pauseOpen || isAchievementsOpen() ||
      (startScreen && startScreen.style.display !== 'none') ||
      (introScreen && introScreen.style.display !== 'none') ||
      (deathScreen && deathScreen.style.display !== 'none' && deathScreen.style.display !== '') ||
      (winScreen && winScreen.style.display !== 'none');
  }
  function isInventoryOpen() { return invOpen; }

  function updateChestArrow() {
    var arrow = document.getElementById('chestArrow');
    if (!arrow) return;
    if (!GameManager.state.started || !GameManager.hasItem('chest_tracker')) {
      arrow.style.display = 'none';
      return;
    }
    // nearest unopened chest
    var cam = RenderEngine.camera;
    var best = null, bestD = Infinity;
    for (var i = 0; i < RenderEngine.chests.length; i++) {
      var ch = RenderEngine.chests[i];
      if (ch.opened) continue;
      var d = ch.pos.distanceToSquared(cam.position);
      if (d < bestD) { bestD = d; best = ch; }
    }
    if (!best) { arrow.style.display = 'none'; return; } // all found — the star has it covered
    arrow.style.display = 'block';
    // camera-relative bearing -> screen rotation (up = straight ahead)
    var dx = best.pos.x - cam.position.x, dz = best.pos.z - cam.position.z;
    var bearing = Math.atan2(dx, dz);
    var rel = bearing - (cam.rotation.y + Math.PI);
    var deg = -rel * 180 / Math.PI;
    arrow.style.transform = 'translate(-50%,-50%) rotate(' + deg.toFixed(1) + 'deg)';
  }

  function update(dt) {
    previewSpin += dt;
    updateChestArrow();
    // charge ring: grows with charge, gold when dash is ready
    var ring = document.getElementById('chargeRing');
    if (ring) {
      var c = PlayerAndPack.chargeLevel;
      if (c > 0.02) {
        ring.style.display = 'block';
        var size = 30 + c * 42;
        ring.style.width = size + 'px';
        ring.style.height = size + 'px';
        ring.classList.toggle('ready', PlayerAndPack.chargeReady);
      } else ring.style.display = 'none';
    }
    if (portraitModel) {
      portraitModel.rotation.y = Math.sin(previewSpin * 0.8) * 0.4 + 0.4;
      portraitRenderer.render(portraitScene, portraitCam);
    }
    if (invOpen && previewModel) {
      previewModel.rotation.y = previewSpin * 0.9;
      previewRenderer.render(previewScene, previewCam);
    }
  }

  function toast(text, color) {
    var t = el('div', { class: 'toast', text: text }, toastBox);
    if (color) t.style.borderColor = color;
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3000);
  }

  // Top-left chest counter: unopened chests left; a star when all are open
  function updateChestCounter() {
    var txt = document.getElementById('chestCountText');
    if (!txt) return;
    var left = 0;
    for (var i = 0; i < RenderEngine.chests.length; i++) if (!RenderEngine.chests[i].opened) left++;
    if (left === 0) {
      txt.innerHTML = GameData.shapeSVG('star', '#ffd24a', 15);
      txt.title = 'All chests found!';
    } else {
      txt.textContent = String(left);
    }
  }

  // Shark HP bar shows only near the lair (arena zone), while it lives
  var bossEngaged = false;
  function updateBossBarVisibility() {
    if (!bossBar) return;
    var show = bossEngaged && !GameManager.state.flags.bossDefeated &&
      GameManager.state.zone === 'arena';
    bossBar.style.display = show ? 'block' : 'none';
  }

  // Gold center-screen announcement (bigger + longer than a pickup banner)
  function showAnnounce(text) {
    var box = document.getElementById('pickupCenter');
    var b = el('div', { class: 'announceBig', text: text }, box);
    setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 5050);
  }

  // THE moment: every chest on the map found — confetti, spinning stars,
  // bouncing gold banner. One-time, celebratory, unmissable.
  function showChestCelebration(total) {
    var party = el('div', { id: 'chestParty' }, document.body);
    // confetti rain in Crayola colors
    for (var i = 0; i < 60; i++) {
      var bit = el('div', { class: 'confetti' }, party);
      var c = GameData.CRAYOLA[Math.floor(Math.random() * GameData.CRAYOLA.length)].hex;
      bit.style.background = c;
      bit.style.left = (Math.random() * 100) + '%';
      bit.style.animationDuration = (2.6 + Math.random() * 2.4) + 's';
      bit.style.animationDelay = (Math.random() * 1.6) + 's';
      if (Math.random() < 0.4) bit.style.borderRadius = '50%';
    }
    var banner = el('div', { id: 'chestBanner' }, party);
    var stars = el('div', { class: 'stars' }, banner);
    for (var s = 0; s < 3; s++) {
      el('span', { html: GameData.shapeSVG('star', '#ffd24a', s === 1 ? 34 : 24) }, stars);
    }
    el('h1', { text: 'TREASURE MASTER!' }, banner);
    el('div', { class: 'sub', text: 'You found ALL ' + total + ' chests on the map! +' + GameData.SCORING.allChestsBonus + ' BONUS' }, banner);
    setTimeout(function () { party.classList.add('fadeout'); }, 7000);
    setTimeout(function () { if (party.parentNode) party.parentNode.removeChild(party); }, 8300);
  }

  // Big, unmissable center-screen pickup banners. Bottom-anchored: each new
  // one appears at the anchor and pushes older ones up; each fades on its own
  // 3.4s clock, so rapid pickups never overwrite each other.
  function showPickup(itemId, qty) {
    var item = GameData.ITEMS[itemId];
    if (!item) return;
    var box = document.getElementById('pickupCenter');
    while (box.children.length >= 5) box.removeChild(box.firstChild);
    var b = el('div', { class: 'pickupBig' }, box);
    el('span', { class: 'pIcon', html: GameData.iconSVG(itemId, 46) }, b);
    el('span', { text: '+' + qty + ' ' + item.name }, b);
    b.style.color = item.color;
    setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 3450);
  }

  // ---- Win screen & high scores ------------------------------------------
  // rematch = a repeat victory: celebrate, but scores only go on the
  // leaderboard for the FIRST win (Kyle's rule — keeps the board honest).
  var winScreen = null, winShown = false;
  function showWinScreen(rematch) {
    if (winShown) return;
    winShown = true;
    if (winScreen && winScreen.parentNode) winScreen.parentNode.removeChild(winScreen);
    var st = GameManager.state.stats;
    var S = GameData.SCORING;
    winScreen = el('div', { id: 'winScreen' }, document.body);
    winScreen.style.display = 'flex';
    el('h1', { text: rematch ? 'YOU BEAT THE SHARK AGAIN!' : 'YOU DEFEATED THE SHARK!' }, winScreen);
    el('div', { class: 'sub', text: rematch ?
      'Rematch #' + (GameManager.state.flags.rematchLevel || 1) + ' won! (Scores only count the first victory.)' :
      'The reef is safe. Your pack is dancing!' }, winScreen);

    // Victory dance stage: pack in the back row, YOU front and center at 2x size
    var stage = el('div', { id: 'danceStage' }, winScreen);
    var danceRenderer = miniRenderer(460, 210);
    stage.appendChild(danceRenderer.domElement);
    var danceScene = modelScene();
    var danceCam = new THREE.PerspectiveCamera(38, 460 / 210, 0.1, 40);
    danceCam.position.set(0, 2.0, 10);
    danceCam.lookAt(0, 0.2, 0);
    var dancers = [];
    var packList = GameManager.state.pack;
    var nDancers = Math.min(6, packList.length);
    for (var di = 0; di < nDancers; di++) {
      var member = packList[di];
      var dm = PlayerAndPack.buildAxolotlModel(member.colors, member.equipment || {});
      dm.scale.set(0.62, 0.62, 0.62);
      dm.position.set((di - (nDancers - 1) / 2) * 1.9, 1.0, -1.5); // back row
      dm.rotation.y = 0.4;
      danceScene.add(dm);
      dancers.push({ g: dm, phase: di * 1.1, baseY: 1.0 });
    }
    // the hero: player's axolotl, twice a packmate's size, under the pack row
    var hero = PlayerAndPack.buildAxolotlModel(GameManager.state.colors, GameManager.state.equipment);
    hero.scale.set(1.24, 1.24, 1.24);
    hero.position.set(0, -1.6, 2.2);
    hero.rotation.y = 0.3;
    danceScene.add(hero);
    dancers.push({ g: hero, phase: 0.5, baseY: -1.6, hero: true });
    (function danceLoop() {
      if (!winScreen || winScreen.style.display === 'none') return;
      requestAnimationFrame(danceLoop);
      var t = performance.now() * 0.004;
      for (var i = 0; i < dancers.length; i++) {
        var d = dancers[i];
        var amp = d.hero ? 1.0 : 0.7;
        d.g.position.y = d.baseY + Math.abs(Math.sin(t + d.phase)) * amp;   // hop!
        d.g.rotation.y = (d.hero ? 0.3 : 0.4) + Math.sin(t * 0.7 + d.phase) * 0.9; // twist!
        d.g.rotation.z = Math.sin(t * 1.3 + d.phase) * 0.25;               // wiggle!
      }
      danceRenderer.render(danceScene, danceCam);
    })();

    var total = GameManager.computeScore();
    // personal best survives Start Over — the family record to chase
    var best = GameManager.recordBestScore(total);
    var chestTotal = RenderEngine.chests.length;
    var chestOpen = 0;
    for (var ci = 0; ci < chestTotal; ci++) if (RenderEngine.chests[ci].opened) chestOpen++;
    el('div', { id: 'scoreBreakdown', html:
      'Boss defeated: ' + S.base +
      '<br>Reef sharks defeated ×' + st.zombieKills + ': ' + (st.zombieKills * S.zombieKill) +
      '<br>Chests opened ' + chestOpen + ' / ' + chestTotal + ': ' + (st.chestsOpened * S.chestOpened) +
      (GameManager.state.flags.allChestsFound ? '<br>ALL CHESTS BONUS: +' + S.allChestsBonus : '') +
      '<br>Fish caught ×' + st.fishCaught + ': ' + (st.fishCaught * S.fishCaught) +
      '<br>Pack members ×' + GameManager.state.pack.length + ': ' + (GameManager.state.pack.length * S.packMember) +
      '<br>Pack gear equipped: ' + GameManager.packGearScore() +
      '<br>HP remaining ×' + Math.max(0, GameManager.state.hp) + ': ' + (Math.max(0, GameManager.state.hp) * S.hpRemaining) +
      '<br><span class="total">TOTAL: ' + total + '</span>' +
      (best.isNew
        ? '<br><span style="color:#ffe14d;font-weight:800">★ NEW PERSONAL BEST! ★</span>'
        : '<br><span style="color:#a8ffcb">Personal best: ' + best.best + '</span>') }, winScreen);

    var entry = null, input = null, err = null, submitBtn = null, skip = null;
    if (!rematch) {
      entry = el('div', { id: 'nameEntry' }, winScreen);
      input = el('input', { maxlength: '12', placeholder: 'YourName' }, entry);
      // prefill from the axolotl's name (leaderboard rules: letters only, 3-12)
      var prefill = (GameManager.state.playerName || '').replace(/[^A-Za-z]/g, '').slice(0, 12);
      if (prefill.length >= 3) input.value = prefill;
      err = el('div', { class: 'err' }, entry);
      submitBtn = el('button', { text: 'SUBMIT SCORE' }, entry);
      skip = el('button', { class: 'linkish', text: 'skip' }, entry);
    }
    var board = el('div', { id: 'leaderboard' }, winScreen);
    var btnRow = el('div', {}, winScreen);
    var keepBtn = el('button', { text: 'KEEP EXPLORING' }, btnRow);
    var rematchBtn = el('button', { text: 'REMATCH THE SHARK' }, btnRow);
    rematchBtn.style.background = 'linear-gradient(90deg,#ff5e78,#ffb347)';
    var overBtn = el('button', { text: 'START OVER' }, btnRow);

    function renderBoard(data, myName, full) {
      board.style.display = 'block';
      board.classList.toggle('full', !!full);
      board.innerHTML = '';
      // placement line right above the table. If the server didn't send a
      // rank (old scores.php, skip path, offline), compute one from the list.
      if (full) {
        var myRank = data.rank;
        var list0 = data.scores || [];
        if (myRank == null) {
          var pos = 1;
          for (var ri = 0; ri < list0.length; ri++) if (list0[ri].score > total) pos++;
          myRank = pos <= list0.length + 1 ? pos : null;
        }
        if (myRank) {
          el('div', { id: 'rankLine', text: 'You placed #' + myRank +
            (data.total ? ' of ' + data.total : '') + '!' }, board);
        } else {
          el('div', { id: 'rankLine', text: 'Beyond the top ' + list0.length + ' — keep training, hero!' }, board);
        }
      }
      el('h3', { text: full ? 'TOP 50 REEF HEROES' : 'TOP 10 — CAN YOU BEAT THEM?' }, board);
      var rows = el('div', { class: 'rows' }, board);
      var list = data.scores || [];
      if (list.length === 0) el('div', { class: 'row', text: 'No scores yet — you could be the first!' }, rows);
      var highlighted = false, meRow = null;
      for (var i = 0; i < list.length; i++) {
        var row = el('div', { class: 'row' }, rows);
        if (!highlighted && myName && list[i].name === myName && list[i].score === total &&
            (!data.rank || i === data.rank - 1)) {
          row.classList.add('me'); highlighted = true; meRow = row;
        }
        el('span', { text: (i + 1) + '. ' + list[i].name }, row);
        el('span', { text: String(list[i].score) }, row);
      }
      if (meRow && meRow.scrollIntoView) meRow.scrollIntoView({ block: 'center' });
      if (data.offline) el('div', { class: 'offline', text: 'Server unreachable — showing scores saved on this device.' }, board);
    }

    // straight away: show the current top 10 so she can compare her score
    GameManager.fetchScores(10).then(function (data) {
      if (winScreen && (!entry || entry.style.display !== 'none')) renderBoard(data, null, false);
    });

    if (!rematch) {
      submitBtn.addEventListener('click', function () {
        var name = input.value.trim();
        if (!/^[A-Za-z]{3,12}$/.test(name)) {
          err.textContent = 'Letters only, 3–12 characters.';
          return;
        }
        if (!GameManager.isValidName(name)) {
          err.textContent = 'Pick a nicer name, hero.';
          return;
        }
        err.textContent = '';
        submitBtn.disabled = true;
        GameManager.submitScore(name).then(function (data) {
          entry.style.display = 'none';
          renderBoard(data, name, true);
        }).catch(function () {
          submitBtn.disabled = false;
          err.textContent = 'Could not submit — try again.';
        });
      });
      skip.addEventListener('click', function () {
        entry.style.display = 'none';
        GameManager.fetchScores(50).then(function (data) { renderBoard(data, null, true); });
      });
    }

    function closeWinScreen() {
      if (!winScreen) return;
      winScreen.style.display = 'none'; // stops the dance loop
      if (winScreen.parentNode) winScreen.parentNode.removeChild(winScreen);
      winScreen = null;
      winShown = false; // a rematch victory may open it again
      try { danceRenderer.dispose(); } catch (e) {}
    }
    keepBtn.addEventListener('click', function () {
      closeWinScreen();
      EventBus.emit('menu:resumed'); // hands mouse capture back
    });
    rematchBtn.addEventListener('click', function () {
      closeWinScreen();
      if (typeof CombatAndEnemies !== 'undefined') CombatAndEnemies.startRematch();
      EventBus.emit('menu:resumed');
    });
    overBtn.addEventListener('click', function () {
      GameManager.wipeSave();
      location.reload();
    });
    document.exitPointerLock && document.exitPointerLock();
  }

  // ---- Start screen ------------------------------------------------------
  function showStartScreen(onStart) {
    startScreen = el('div', { id: 'startScreen' }, document.body);
    el('h1', { text: 'Axolotl Adventure' }, startScreen);
    el('div', { class: 'sub', text: 'A first-person underwater survival quest' }, startScreen);

    var prevWrap = el('div', { id: 'startPreviewWrap' }, startScreen);
    var sr = miniRenderer(180, 170);
    prevWrap.appendChild(sr.domElement);
    var ss = modelScene();
    var sc = new THREE.PerspectiveCamera(40, 180 / 170, 0.1, 30);
    sc.position.set(0, 1.1, 4.2); sc.lookAt(0, 0, 0);
    var model = null;
    function rebuild() {
      if (model) ss.remove(model);
      model = PlayerAndPack.buildAxolotlModel(GameManager.state.colors, {});
      ss.add(model);
    }
    rebuild();
    var spinning = true;
    (function spin() {
      if (!spinning) return;
      requestAnimationFrame(spin);
      if (model) model.rotation.y += 0.014;
      sr.render(ss, sc);
    })();

    if (!GameManager.state.playerName) GameManager.refreshPlayerName();
    buildNameField(startScreen);
    buildRandomizeBtn(startScreen, rebuild);
    buildPalette(startScreen, 'Body Color', 'body', rebuild);
    buildPalette(startScreen, 'Gill Color', 'gills', rebuild);

    var btn = el('button', { id: 'startBtn', text: 'DIVE IN' }, startScreen);
    btn.addEventListener('click', function () {
      spinning = false;
      startScreen.style.display = 'none';
      onStart();
    });
  }

  // ---- ESC pause menu ----------------------------------------------------
  var pauseMenu = null, pauseOpen = false;
  function buildPauseMenu() {
    pauseMenu = el('div', { id: 'pauseMenu' }, document.body);
    el('h1', { text: '⏸ PAUSED' }, pauseMenu);
    el('div', { class: 'sub', text: 'The reef waits for you…' }, pauseMenu);
    var resume = el('button', { id: 'pmResume', text: 'RESUME' }, pauseMenu);
    // Abyss darkness preference (saved on this device, survives Start Over)
    var darkRow = el('div', { id: 'darkRow' }, pauseMenu);
    var darkLab = el('label', {}, darkRow);
    el('span', { text: 'ABYSS DARKNESS' }, darkLab);
    var darkVal = el('span', { text: Math.round(GameManager.settings.darkness * 100) + '%' }, darkLab);
    var slider = el('input', { id: 'darkSlider', type: 'range', min: '0', max: '100' }, darkRow);
    slider.value = String(Math.round(GameManager.settings.darkness * 100));
    slider.addEventListener('input', function () {
      GameManager.settings.darkness = slider.value / 100;
      darkVal.textContent = slider.value + '%';
      GameManager.saveSettings();
    });
    // Graphics quality slider
    var qRow = el('div', { id: 'darkRow' }, pauseMenu);
    var qLab = el('label', {}, qRow);
    el('span', { text: 'GRAPHICS QUALITY' }, qLab);
    var qVal = el('span', { text: Math.round(GameManager.settings.quality * 100) + '%' }, qLab);
    var qSlider = el('input', { id: 'qualitySlider', type: 'range', min: '0', max: '100' }, qRow);
    qSlider.setAttribute('style', 'width:100%;accent-color:#7dff9b;cursor:pointer');
    qSlider.value = String(Math.round(GameManager.settings.quality * 100));
    qSlider.addEventListener('input', function () {
      GameManager.settings.quality = qSlider.value / 100;
      qVal.textContent = qSlider.value + '%';
      GameManager.saveSettings();
      RenderEngine.applyQuality();
    });
    // Music volume slider
    var mRow = el('div', { id: 'darkRow' }, pauseMenu);
    var mLab = el('label', {}, mRow);
    el('span', { text: 'MUSIC VOLUME' }, mLab);
    var mVal = el('span', { text: Math.round(GameManager.settings.musicVol * 100) + '%' }, mLab);
    var mSlider = el('input', { id: 'musicSlider', type: 'range', min: '0', max: '100' }, mRow);
    mSlider.setAttribute('style', 'width:100%;accent-color:#7dd8ff;cursor:pointer');
    mSlider.value = String(Math.round(GameManager.settings.musicVol * 100));
    mSlider.addEventListener('input', function () {
      GameManager.settings.musicVol = mSlider.value / 100;
      mVal.textContent = mSlider.value + '%';
      GameManager.saveSettings();
      if (typeof AudioManager !== 'undefined') AudioManager.setVolume(GameManager.settings.musicVol);
    });
    // Sound effects volume slider
    var sRow = el('div', { id: 'darkRow' }, pauseMenu);
    var sLab = el('label', {}, sRow);
    el('span', { text: 'SOUND EFFECTS' }, sLab);
    var sVal = el('span', { text: Math.round(GameManager.settings.sfxVol * 100) + '%' }, sLab);
    var sSlider = el('input', { id: 'sfxSlider', type: 'range', min: '0', max: '100' }, sRow);
    sSlider.setAttribute('style', 'width:100%;accent-color:#ffb347;cursor:pointer');
    sSlider.value = String(Math.round(GameManager.settings.sfxVol * 100));
    sSlider.addEventListener('input', function () {
      GameManager.settings.sfxVol = sSlider.value / 100;
      sVal.textContent = sSlider.value + '%';
      GameManager.saveSettings();
      if (typeof AudioManager !== 'undefined') {
        AudioManager.setSfxVolume(GameManager.settings.sfxVol);
        AudioManager.playSfx('pickup'); // instant preview at the new volume
      }
    });
    var helpBtn = el('button', { id: 'pmHelp', text: 'HOW TO PLAY' }, pauseMenu);
    helpBtn.style.cssText = 'background:#12314d;color:#9fe8ff;border:1.5px solid #3fd8ff88';
    helpBtn.addEventListener('click', function () {
      togglePauseMenu(); // close the menu, then replay the intro cards
      showIntro(function () { EventBus.emit('menu:resumed'); });
    });
    var achBtn = el('button', { id: 'pmAch', text: 'ACHIEVEMENTS' }, pauseMenu);
    achBtn.style.cssText = 'background:#2d2410;color:#ffe14d;border:1.5px solid #ffd24a88';
    achBtn.addEventListener('click', showAchievements);
    // rematch: only offered once the shark has been beaten and is not back yet
    var pmRematch = el('button', { id: 'pmRematch', text: 'REMATCH THE SHARK' }, pauseMenu);
    pmRematch.style.cssText = 'background:#3a1420;color:#ffb3c1;border:1.5px solid #ff5e78;display:none';
    pmRematch.addEventListener('click', function () {
      togglePauseMenu();
      if (typeof CombatAndEnemies !== 'undefined') CombatAndEnemies.startRematch();
      EventBus.emit('menu:resumed');
    });
    var reset = el('button', { id: 'pmReset', text: 'CLEAR SAVE & START OVER' }, pauseMenu);
    resume.addEventListener('click', function () {
      togglePauseMenu();
      EventBus.emit('menu:resumed');
    });
    reset.addEventListener('click', function () {
      if (!reset.classList.contains('confirm')) {
        // two-step confirm so a mis-click can't wipe the save
        reset.classList.add('confirm');
        reset.textContent = 'REALLY DELETE EVERYTHING?';
        return;
      }
      GameManager.wipeSave();
      location.reload();
    });
  }
  function togglePauseMenu() {
    if (!pauseMenu) buildPauseMenu();
    pauseOpen = !pauseOpen;
    pauseMenu.style.display = pauseOpen ? 'flex' : 'none';
    if (pauseOpen) {
      var reset = document.getElementById('pmReset');
      reset.classList.remove('confirm');
      reset.textContent = 'CLEAR SAVE & START OVER';
      var pmR = document.getElementById('pmRematch');
      if (pmR) pmR.style.display = GameManager.state.flags.bossDefeated ? 'block' : 'none';
      document.exitPointerLock && document.exitPointerLock();
    }
  }
  function isPauseMenuOpen() { return pauseOpen; }

  // ---- Achievements ------------------------------------------------------
  var achPanel = null;
  function showAchievements() {
    if (achPanel && achPanel.parentNode) achPanel.parentNode.removeChild(achPanel);
    achPanel = el('div', { id: 'achPanel' }, document.body);
    achPanel.style.display = 'flex';
    var got = 0, list = GameData.ACHIEVEMENTS;
    for (var c = 0; c < list.length; c++) if (GameManager.hasAchievement(list[c].id)) got++;
    el('h1', { text: 'ACHIEVEMENTS  ' + got + ' / ' + list.length }, achPanel);
    var grid = el('div', { id: 'achGrid' }, achPanel);
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      var has = GameManager.hasAchievement(a.id);
      var card = el('div', { class: 'achCard' + (has ? ' got' : '') }, grid);
      el('span', { class: 'aIcon', html: GameData.shapeSVG(a.icon, has ? '#ffd24a' : '#4a6a82', 30) }, card);
      var txt = el('div', {}, card);
      el('div', { class: 'aName', text: a.name }, txt);
      el('div', { class: 'aDesc', text: a.desc }, txt);
    }
    var close = el('button', { id: 'achClose', text: 'BACK' }, achPanel);
    close.addEventListener('click', closeAchievements);
  }
  function isAchievementsOpen() { return !!(achPanel && achPanel.parentNode); }
  function closeAchievements() {
    if (!achPanel) return;
    achPanel.style.display = 'none';
    if (achPanel.parentNode) achPanel.parentNode.removeChild(achPanel);
    achPanel = null;
  }

  // gold center-screen banner when a badge unlocks
  function showAchievementBanner(d) {
    if (!d) return;
    var box = document.getElementById('pickupCenter');
    if (!box) return;
    var b = el('div', { class: 'announceBig' }, box);
    el('span', { html: GameData.shapeSVG('star', '#ffd24a', 40) }, b);
    el('span', { text: 'ACHIEVEMENT: ' + d.name + '!' }, b);
    setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 5050);
    toast(d.desc, '#ffd24a');
  }

  // ---- First-time intro (also replayed via HOW TO PLAY) ------------------
  var introScreen = null;
  function showIntro(onDone) {
    if (introScreen && introScreen.parentNode) introScreen.parentNode.removeChild(introScreen);
    introScreen = el('div', { id: 'introScreen' }, document.body);
    introScreen.style.display = 'flex';
    el('h1', { text: 'Welcome to the Reef' }, introScreen);
    el('div', { class: 'sub', text: 'Here is everything you need to know:' }, introScreen);
    var grid = el('div', { id: 'introGrid' }, introScreen);
    // wording follows the controls actually IN USE (hybrid laptops stay mouse)
    var isTouch = (typeof TouchControls !== 'undefined' && TouchControls.active);
    var cards = isTouch ? [
      ['Swim', 'LEFT stick swims: push up to go wherever you are looking, pull back to swim backwards, sideways to scoot side to side. RIGHT stick looks: spin left and right, tilt up and down. Tap SPRINT for turbo!'],
      ['Fight', 'Tap ATTACK to swing your weapon. Hold it to charge up, then let go to DASH right through the baddies!'],
      ['Treasure & Crafting', 'Open chests and bonk the sneaky little reef sharks to collect shells, starfish, and coral. Tap the chest button to open your bag and craft cool weapons and armor!'],
      ['Your Pack', 'Every chest has a caged axolotl friend inside! Free them and they will swim with you, fight beside you, and even catch fish. Share your crafted gear with them!'],
      ['Snack Time', 'Fish are food! Open your bag and drag a fish onto your axolotl to eat it — or onto a pack friend to make them feel better.'],
      ['The Big Adventure', 'Follow the rainbow jellyfish into the deep dark water. The BIGGEST shark of all lives at the end! Swim away when it opens its mouth, and tap BAIT to trick it.']
    ] : [
      ['Swim', 'Move with W A S D and steer with your mouse — look up or down to swim that way. Space floats you up. Hold Shift to zoom!'],
      ['Fight', 'Click to swing your weapon. Hold the mouse button to charge up, then let go to DASH right through the baddies!'],
      ['Treasure & Crafting', 'Open chests and bonk the sneaky little reef sharks to collect shells, starfish, and coral. Press E to open your bag and craft cool weapons and armor!'],
      ['Your Pack', 'Every chest has a caged axolotl friend inside! Free them and they will swim with you, fight beside you, and even catch fish. Share your crafted gear with them!'],
      ['Snack Time', 'Fish are food! Open your bag and drag a fish onto your axolotl to eat it — or onto a pack friend to make them feel better.'],
      ['The Big Adventure', 'Follow the rainbow jellyfish into the deep dark water. The BIGGEST shark of all lives at the end! Swim away when it opens its mouth, and press Q to throw bait and trick it.']
    ];
    for (var i = 0; i < cards.length; i++) {
      var card = el('div', { class: 'introCard' }, grid);
      el('h3', { text: cards[i][0] }, card);
      el('p', { text: cards[i][1] }, card);
    }
    var btn = el('button', { id: 'introDismiss', text: "LET'S SWIM" }, introScreen);
    btn.addEventListener('click', function () {
      introScreen.style.display = 'none';
      if (onDone) onDone();
    });
  }

  // ---- Death screen ------------------------------------------------------
  function showDeathScreen() {
    if (!deathScreen) {
      deathScreen = el('div', { id: 'deathScreen' }, document.body);
      el('h1', { text: 'YOU FLOATED AWAY…' }, deathScreen);
      el('div', { class: 'sub', text: 'Your pack mourns. But axolotls regenerate!' }, deathScreen);
      var btn = el('button', { id: 'respawnBtn', text: 'REGENERATE' }, deathScreen);
      btn.addEventListener('click', function () {
        deathScreen.style.display = 'none';
        EventBus.emit('player:respawn');
      });
    }
    deathScreen.style.display = 'flex';
    document.exitPointerLock && document.exitPointerLock();
  }

  return {
    init: init, update: update,
    showStartScreen: showStartScreen, showDeathScreen: showDeathScreen,
    showWinScreen: showWinScreen, showIntro: showIntro,
    toggleInventory: toggleInventory, isModalOpen: isModalOpen,
    isInventoryOpen: isInventoryOpen,
    togglePauseMenu: togglePauseMenu, isPauseMenuOpen: isPauseMenuOpen,
    showAchievements: showAchievements,
    isAchievementsOpen: isAchievementsOpen, closeAchievements: closeAchievements,
    toast: toast,
    _qa: {
      setDragFrom: function (df) { dragFrom = df; },
      dropOnPlayer: function () { handleDropOnPlayer(); },
      dropOnGrid: function (idx) { handleDropOnGrid(idx); },
      dropOnPack: function (mIdx) { handleDropOnPack(mIdx); }
    }
  };
})();
