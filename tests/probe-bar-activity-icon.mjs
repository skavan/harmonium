/* BAR ACTIVITY GLYPH fence (fork — bug report: "when navigating to an
   activity, there is an icon in the tile bar. This is not the same as
   the one defined for the activity").
   The title bar now draws the ACTIVITY's OWN declared icon (the same
   glyph its tile draws — iconHtml: material:, icon-set path data, or
   artwork) beside the title, and the glyph follows the activity the
   title is about:
     · the running activity's icon while standing on its controller;
     · preview-as (S.pvActivity) wins, exactly like the title;
     · an activity with NO icon declares nothing → the slot stays
       hidden (no invented glyph);
     · a different activity reached from the controller (a nav to a
       room page) shows THAT activity's icon, not the previous one;
     · a set icon (phu:/mdi:) renders the minted path SVG, not the
       neutral fallback bullet. */
import { chromium } from 'playwright-core';

const errs = [];
const ck = (n, c) => { if (!c) errs.push(n); };

const CONFIG = { version: 2, home_screen: 'porch', screen_order: ['porch'],
  global: { room: 'Porch', activity_select: 'select.act' },
  remotes: { default: { capabilities: ['physical_dpad', 'touch', 'pointer'] } },
  devices: {}, dialects: {}, controllers: {
    tv: { name: 'TV Media Player', class: 'activity', type: 'controller',
      context: { media_player: 'media_player.tv' },
      dpad_passthrough: '$context.dpad',
      sections: [{ tiles: [{ id: 'np', type: 'media',
        entity: '$context.media_player', label: 'Now Playing', span: 2 }] }] },
    music: { name: 'Music Player', class: 'activity', type: 'controller',
      context: { media_player: 'media_player.spk' },
      sections: [{ tiles: [{ id: 'np2', type: 'media',
        entity: '$context.media_player', label: 'Now Playing', span: 2 }] }] },
  },
  activities: {
    watch: { name: 'Watch TV', icon: 'material:live_tv',
      screen: 'controller:tv', room_view: 'porch',
      context: { dpad: 'remote.firetv' },
      state: { entities: ['media_player.tv'],
        on: { any: [{ entity: 'media_player.tv', state: 'on' }] } } },
    music: { name: 'Listen to Music', icon: 'phu:spotify',
      screen: 'controller:music', room_view: 'porch',
      state: { entities: ['media_player.spk'],
        on: { any: [{ entity: 'media_player.spk', state: 'on' }] } } },
    bare: { name: 'Bare Activity', screen: 'controller:tv',
      room_view: 'porch', context: { dpad: 'remote.firetv' } },
  },
  icon_paths: { 'phu:spotify': { viewBox: '0 0 24 24',
    path: 'M12 2a10 10 0 100 20 10 10 0 000-20zm0 4a6 6 0 110 12 6 6 0 010-12z' } },
  screens: {
    porch: { name: 'Porch', class: 'room', room: true, type: 'hub',
      activity_select: 'select.act',
      tiles: [
        { id: 'a1', type: 'activity', activity: 'watch', label: 'Watch TV',
          icon: 'material:live_tv', span: 2 },
        { id: 'a2', type: 'activity', activity: 'music',
          label: 'Listen to Music', icon: 'phu:spotify', span: 2 },
      ] },
  } };

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const p = await (await b.newContext({ viewport: { width: 349, height: 700 } })).newPage();
p.on('pageerror', e => errs.push('pageerror: ' + String(e.message).slice(0, 120)));
await (p.context()).route('**/config.json*', r => r.fulfill({ json: CONFIG }));
await p.addInitScript(() => {
  localStorage.setItem('hakr_token', 't');
  localStorage.setItem('hakr_host', 'localhost:8482');
  window.WebSocket = class {
    constructor() { setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'auth_required' }) }), 20); }
    send(m) { const g = JSON.parse(m);
      const r = (o) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(o) }), 15);
      if (g.type === 'auth') r({ type: 'auth_ok' });
      else if (g.type === 'subscribe_entities') r({ type: 'result', id: g.id,
        success: true, result: null });
      else r({ type: 'result', id: g.id, success: true, result: null }); }
    close() {}
  };
});
await p.goto('http://localhost:8482/index.html');
await p.waitForTimeout(800);

const bar = () => p.evaluate(() => {
  const el = document.getElementById('barIcon');
  const ic = el.querySelector('.material-symbols-outlined, .ic');
  return {
    hidden: el.classList.contains('hidden'),
    text: (ic && ic.textContent) || '',
    html: el.innerHTML,
    title: document.getElementById('screenName').textContent,
    gamepad: !document.getElementById('ptIc').classList.contains('hidden'),
  };
});

/* 1. NOTHING RUNNING: the room page's bar shows no activity glyph */
let s = await bar();
ck('no activity → the bar glyph is hidden', s.hidden);

/* 2. NAVIGATE TO THE ACTIVITY: the bar shows the activity's declared
   icon (live_tv), matching its tile — not a gamepad/other glyph */
await p.evaluate(() => {
  S.states.set('media_player.tv', { s: 'on', a: { friendly_name: 'TV' } });
  S.states.set('media_player.spk', { s: 'idle', a: { friendly_name: 'Spk' } });
  navigate('controller:tv');
});
await p.waitForTimeout(200);
/* the activity is not yet the current one on this page (select still
   off) — start it the way a tap does: pending impersonation */
await p.evaluate(() => { S.pendingActivity = 'watch'; navigate('controller:tv', true); });
await p.waitForTimeout(150);
s = await bar();
ck('controller page: bar glyph visible', !s.hidden);
ck('controller page: glyph is the activity icon (live_tv)', s.text === 'live_tv');
ck('controller page: title is the activity name', s.title.indexOf('Watch TV') >= 0 || s.title.indexOf('TV Media Player') >= 0);
/* passthrough is live on this controller (physical pad drives the TV)
   — the gamepad cue yields the identity slot to the activity glyph */
ck('controller page: gamepad passthrough cue yields to the activity icon',
  !s.gamepad);

/* 3. PREVIEW-AS another activity (set icon, phu:spotify): the glyph
   follows and renders the minted path SVG, not the fallback bullet */
await p.evaluate(() => { S.pvActivity = 'music'; navigate('controller:music', true); });
await p.waitForTimeout(150);
s = await bar();
ck('preview-as music: glyph swaps to the set icon (SVG)', !s.hidden && /<svg/.test(s.html));
ck('preview-as music: not a bullet fallback', s.text !== '•');

/* 4. AN ACTIVITY WITH NO ICON declares nothing → slot hidden, and the
   gamepad passthrough cue RETURNS (the cue is never lost, it only
   yields the slot to identity) */
await p.evaluate(() => { S.pvActivity = 'bare'; navigate('controller:tv', true); });
await p.waitForTimeout(150);
s = await bar();
ck('iconless activity → no invented glyph', s.hidden);
ck('iconless activity + passthrough → the gamepad cue still shows', s.gamepad);

/* 5. BACK OUT: the room page shows no glyph again (the bar is about
   the page on screen, not a leftover) */
await p.evaluate(() => { S.pvActivity = null; S.pendingActivity = null;
  navigate('porch', true); });
await p.waitForTimeout(150);
s = await bar();
ck('room page with nothing running → no glyph', s.hidden);

console.log(JSON.stringify({ ok: !errs.length, errs }, null, 1));
await b.close();
process.exit(errs.length ? 1 : 0);
