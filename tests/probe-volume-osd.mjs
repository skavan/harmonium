/* VOLUME OSD (design-volume-osd) — the volume key's transient drawer.
   Modelled on probe-mute.mjs. RENDERED AT 350×582 — the devices' real
   CSS viewport (the np-styles matrix's pinned size; never widen).

   Covers: open on the bound volume key with the ARC-less default;
   renew without re-navigation; mute glyph + optimistic flip; timer
   dismiss restoring the opener; detail pages (brightness = no OSD,
   media_player = OSD on the VIEWED player); the activity's "none";
   Back's dismiss+replay vs touch-Back's dismiss-only; focus restore;
   and the unknown-level ruling (no readable level, no OSD). */
import { chromium } from 'playwright-core';
const STATES = {
  'media_player.ma_sonos_basement': { s: 'playing', a: {
    friendly_name: 'Basement Sonos', volume_level: 0.34,
    is_volume_muted: false, supported_features: 84351 } },
  'media_player.porch_speaker': { s: 'playing', a: {
    friendly_name: 'Porch Speaker', volume_level: 0.5,
    is_volume_muted: false, supported_features: 84351 } },
  'media_player.no_level': { s: 'playing', a: {
    friendly_name: 'Dumb Amp', is_volume_muted: false,
    supported_features: 4 } },          /* VOLUME_UP/DOWN only, no SET */
  'light.porch_lamp': { s: 'on', a: {
    friendly_name: 'Porch Lamp', brightness: 128 } },
  'select.harmonium_porch_activity': { s: 'music', a: { options: [] } },
};
/* the stock shape, injected into the fixture config (self-contained
   per tests/README — the Studio's plant is probe-stock-sync's job) */
const OSD_CONTROLLER = {
  name: "Volume OSD", gen: 1, class: "group", view_kind: "library",
  type: "library", drawer: true, osd: { seconds: 0.6 },
  focus_ring: "off",
  control_target: { label: "$activity.name", pass_through: [] },
  grid: { columns: 2, tile_style: "card" },
  sections: [{ tiles: [{
    id: "vol_osd", type: "volume_osd", span: 2,
    entity: "$context.volume", level_entity: "$context.volume_level",
    icon: "material:speaker", h: "60vh" }] }],
};
const EXEC = process.env.HARMONIUM_CHROMIUM_PATH || '/opt/pw-browsers/chromium';
const b = await chromium.launch({ executablePath: EXEC });
const ctx = await b.newContext({ viewport: { width: 350, height: 582 } });
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e.message).slice(0, 150)));
await p.addInitScript((STATES) => {
  localStorage.setItem('hakr_token', 't');
  localStorage.setItem('hakr_host', 'localhost:8482');
  window._calls = [];
  window.WebSocket = class {
    constructor() { setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'auth_required' }) }), 20); }
    send(m) { const msg = JSON.parse(m);
      const reply = (o) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(o) }), 15);
      if (msg.type === 'auth') reply({ type: 'auth_ok' });
      else if (msg.type === 'subscribe_entities') {
        reply({ type: 'result', id: msg.id, success: true, result: null });
        const a = {}; (msg.entity_ids || []).forEach(e => { if (STATES[e]) a[e] = STATES[e]; });
        reply({ type: 'event', id: msg.id, event: { a } });
      } else { if (msg.type === 'call_service') window._calls.push(msg);
        reply({ type: 'result', id: msg.id, success: true, result: null }); }
    }
    close() {}
  };
}, STATES);
await p.goto('http://localhost:8482/index.html');
await p.waitForTimeout(900);
await p.evaluate((OSD) => {
  CONFIG.controllers.volume_osd = OSD;
  navigate('controller:music');
}, OSD_CONTROLLER);
await p.waitForTimeout(500);

const r = {};
const osdState = () => p.evaluate(() => ({
  screen: S.screen,
  stackLen: S.stack.length,
  osd: !!(S.osd && S.osd.active),
  target: S.osd && S.osd.target,
  pct: document.querySelector('.vosd-pct')?.textContent.trim(),
  label: document.querySelector('.tile.wgt-volume_osd .lbl')?.textContent,
  muted: !!document.querySelector('.tile.wgt-volume_osd.muted'),
  focusId: S.focusId,
}));
const volCalls = () => p.evaluate(() =>
  window._calls.filter(c => c.domain === 'media_player' || c.domain === 'light'));
const tgt = c => (c.target && (Array.isArray(c.target.entity_id) ?
  c.target.entity_id.join(',') : c.target.entity_id)) || '';

/* 1 · first press opens the drawer, optimistic level on the dial
     (read EARLY — the 0.6s dismiss timer would race a longer wait) */
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(120);
r.opened = await osdState();
r.calls1 = (await volCalls()).map(c => c.domain + '.' + c.service + '→' + tgt(c));

/* 2 · a repeat renews without navigating again */
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(120);
r.renewed = await osdState();

/* 3 · mute joins the same drawer, flipped optimistically */
await p.evaluate(() => act('mute', true));
await p.waitForTimeout(120);
r.muted = await osdState();
r.muteCall = (await volCalls()).map(c => c.service + ':' +
  JSON.stringify(c.service_data)).filter(s => s.includes('volume_mute'));

/* 4 · the timer dismisses back to the opener (seconds: 0.6 above) */
await p.waitForTimeout(900);
r.dismissed = await osdState();

/* 5 · a light detail page: brightness nudge, NO drawer */
await p.evaluate(() => navigate('detail:light.porch_lamp'));
await p.waitForTimeout(300);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(200);
r.lightPage = await osdState();
r.lightCall = (await volCalls()).filter(c => c.domain === 'light')
  .map(c => c.service + ':' + JSON.stringify(c.service_data));

/* 6 · a media_player detail page: the drawer shows the VIEWED player */
await p.evaluate(() => navigate('detail:media_player.porch_speaker'));
await p.waitForTimeout(300);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(300);
r.mpDetail = await osdState();
r.setCall = (await volCalls()).filter(c => c.service === 'volume_set')
  .map(c => JSON.stringify(c.service_data));

/* 7 · Back dismisses AND replays under the opener's routing (the
     opener here is a plain panel page → it goes one level up) */
await p.evaluate(() => act('back', true));
await p.waitForTimeout(300);
r.afterPhysBack = await osdState();

/* 8 · the activity's "none" suppresses the drawer, never the key */
await p.evaluate(() => {
  CONFIG.activities.music.volume_osd = 'none';
  navigate('controller:music');
});
await p.waitForTimeout(300);
const beforeNone = await volCalls();
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(300);
r.suppressed = await osdState();
r.noneStillSent = (await volCalls()).length - beforeNone.length;
await p.evaluate(() => { delete CONFIG.activities.music.volume_osd; });

/* 9 · unknown level, no OSD — the command still runs */
await p.evaluate(() => navigate('detail:media_player.no_level'));
await p.waitForTimeout(300);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(200);
r.noLevel = await osdState();

/* 10 · touch Back dismisses only (no replay), focus restored */
await p.evaluate(() => {
  navigate('controller:music');
  setFocus('m_np');
});
await p.waitForTimeout(200);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(200);
await p.evaluate(() => act('back'));            /* touch: phys falsy */
await p.waitForTimeout(300);
r.touchBack = await osdState();

/* 11 · ARC SPLIT (design §Volume routing): the command lands on the
     Volume role, the level reads from $context.volume_level — and the
     drawer reports exactly that pair */
await p.evaluate(() => {
  CONFIG.activities.music.context.volume_level = 'media_player.porch_speaker';
  S.states.set('media_player.porch_speaker', { s: 'playing', a: {
    friendly_name: 'Porch Speaker', volume_level: 0.5,
    is_volume_muted: false, supported_features: 84351 } });
  navigate('controller:music');
  setFocus('m_np');                       /* a MEDIA tile — never a volume route */
});
await p.waitForTimeout(200);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(200);
r.arc = await osdState();
r.arcCall = (await volCalls()).slice(-1)[0];
r.arcCall = r.arcCall && (r.arcCall.service + '→' + tgt(r.arcCall));

/* 12 · FOCUSED volume tile, other player: the mute flip computes from
     the TILE's readout, not the activity's level entity (review: the
     activity's muted AVR made the key send the OPPOSITE command to an
     unmuted focused speaker) */
await p.evaluate(() => {
  CONFIG.controllers.music.tiles.find(t => t.id === 'm_vol').entity =
    'media_player.porch_speaker';
  S.states.set('media_player.ma_sonos_basement', { s: 'playing', a: {
    friendly_name: 'Basement Sonos', volume_level: 0.34,
    is_volume_muted: true, supported_features: 84351 } });
  S.states.set('media_player.porch_speaker', { s: 'playing', a: {
    friendly_name: 'Porch Speaker', volume_level: 0.5,
    is_volume_muted: false, supported_features: 84351 } });
  navigate('controller:music');           /* rebuild tiles with the patch */
  setFocus('m_vol');
});
await p.waitForTimeout(200);
await p.evaluate(() => act('mute', true));
await p.waitForTimeout(200);
r.focusMute = await osdState();
r.focusMuteCall = (await volCalls()).filter(c => c.service === 'volume_mute')
  .slice(-1).map(c => tgt(c) + ':' + JSON.stringify(c.service_data))[0];

/* 13 · TAKEOVER BINDINGS UNDER THE SWAP (review: a repeat press lost
     the opener's inherited bindings because the drawer's own history
     entry sat where boundButtons looks for the opener). The room's
     binding names porch_speaker; the device page's own $context.volume
     is the AVR — a missed binding visibly re-aims the drawer. */
await p.evaluate(() => {
  if (S.osd && S.osd.active) osdDismiss();
  delete CONFIG.activities.music.context.volume_level;
  CONFIG.screens.bindroom = {
    name: 'Bind Room',
    tiles: [{ id: 'br_np', type: 'media', entity: 'media_player.porch_speaker' }],
    buttons: {
      vol_up: { service: 'media_player.volume_up', entity: 'media_player.porch_speaker' },
      vol_down: { service: 'media_player.volume_down', entity: 'media_player.porch_speaker' },
    },
  };
  CONFIG.controllers.binddev = {
    name: 'Bind Dev', class: 'activity', own_context: true,
    context: { media_player: 'media_player.ma_sonos_basement',
      volume: 'media_player.ma_sonos_basement' },
    tiles: [{ id: 'bd_np', type: 'media', entity: '$context.media_player' }],
  };
  S.states.set('media_player.porch_speaker', { s: 'playing', a: {
    friendly_name: 'Porch Speaker', volume_level: 0.5,
    is_volume_muted: false, supported_features: 84351 } });
  navigate('bindroom');
  navigate('controller:binddev');
});
await p.waitForTimeout(300);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(150);
r.bindFirst = await osdState();
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(150);
r.bindSecond = await osdState();
r.bindCalls = (await volCalls()).filter(c => c.service === 'volume_up')
  .slice(-2).map(c => tgt(c));

/* 14 · a volume-family NAVIGATION binding navigates, once (review: the
     swap restored the dead drawer over the destination and stranded
     it — no session, no timer, no way out) */
await p.evaluate(() => {
  if (S.osd && S.osd.active) osdDismiss();
  CONFIG.screens.binddest = { name: 'Dest',
    tiles: [{ id: 'x', type: 'media', entity: 'media_player.porch_speaker' }] };
  CONFIG.screens.bindroom.buttons.mute = { navigate: 'binddest' };
  navigate('controller:binddev');
});
await p.waitForTimeout(200);
await p.evaluate(() => act('vol_up', true));   /* the drawer opens on binddev */
await p.waitForTimeout(150);
await p.evaluate(() => act('mute', true));     /* the navigate binding fires */
await p.waitForTimeout(250);
r.navBinding = await osdState();

/* 15 · a DIRECT navigation away never leaves the drawer in history
     (review: Back from the next page resurrected the readout,
     timerless) */
await p.evaluate(() => navigate('controller:music'));
await p.waitForTimeout(200);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(150);
await p.evaluate(() => navigate('overview'));
await p.waitForTimeout(200);
r.directNav = await p.evaluate(() => ({
  screen: S.screen,
  osd: !!(S.osd && S.osd.active),
  top: S.stack[S.stack.length - 1],
}));

/* 16 · an ACTIVITY CHANGE ends the session (design: "end rather than
     send commands to a stale target") — the dismiss lands back on the
     opener, the readout does not linger for the old routing */
await p.evaluate(() => navigate('controller:music'));
await p.waitForTimeout(200);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(150);
await p.evaluate(() => applyDiff({ a: {
  'select.harmonium_porch_activity': { s: 'watch_firetv', a: { options: [] } },
} }));
await p.waitForTimeout(250);
r.actChange = await osdState();
await p.evaluate(() => applyDiff({ a: {
  'select.harmonium_porch_activity': { s: 'music', a: { options: [] } },
} }));
await p.waitForTimeout(150);

/* ---- ASSERT (design §3: "Assert outgoing command targets and
   services, not just the presence of the dial") — the fields above
   are the evidence; `fails: []` is the pass signal beside `errs`. */
const fails = [];
const expect = (name, cond, got) => {
  if (!cond) fails.push(name + (got !== undefined ?
    ' — got ' + JSON.stringify(got) : ''));
};

expect('1 open: first press opens the drawer',
  r.opened.osd === true && r.opened.screen === 'controller:volume_osd',
  r.opened);
expect('1 open: target is the activity Volume role',
  r.opened.target === 'media_player.ma_sonos_basement', r.opened.target);
expect('1 open: optimistic dial (34% + nudge)',
  r.opened.pct === '39.0%', r.opened.pct);
expect('1 open: volume_up sent to the Volume role',
  r.calls1.includes('media_player.volume_up→media_player.ma_sonos_basement'),
  r.calls1);
expect('2 renew: no re-navigation',
  r.renewed.osd === true && r.renewed.stackLen === r.opened.stackLen,
  { a: r.opened.stackLen, b: r.renewed.stackLen });
expect('2 renew: dial advanced', r.renewed.pct === '44.0%', r.renewed.pct);
expect('3 mute: joins the drawer, optimistic glyph',
  r.muted.osd === true && r.muted.muted === true, r.muted);
expect('3 mute: service carries the flip',
  r.muteCall.some(s => s.includes('volume_mute') && s.includes('true')),
  r.muteCall);
expect('4 timer: dismisses back to the opener',
  r.dismissed.osd === false && r.dismissed.screen === 'controller:music',
  r.dismissed);
expect('5 light page: nudge, no drawer',
  r.lightPage.osd === false && r.lightPage.screen === 'detail:light.porch_lamp',
  r.lightPage);
expect('5 light page: brightness stepped',
  r.lightCall.some(s => s.startsWith('turn_on:') && s.includes('brightness_pct')),
  r.lightCall);
expect('6 mp detail: drawer shows the VIEWED player',
  r.mpDetail.osd === true && r.mpDetail.target === 'media_player.porch_speaker',
  r.mpDetail);
expect('6 mp detail: volume_set to the viewed player',
  r.setCall.some(s => s.includes('volume_level')), r.setCall);
expect('7 physical back: dismiss + replay under the opener',
  r.afterPhysBack.osd === false &&
  r.afterPhysBack.screen !== 'controller:volume_osd' &&
  r.afterPhysBack.screen !== 'controller:music', r.afterPhysBack);
expect('8 none: suppressed, command still sent',
  r.suppressed.osd === false && r.noneStillSent === 1,
  { osd: r.suppressed.osd, sent: r.noneStillSent });
expect('9 unknown level: no drawer',
  r.noLevel.osd === false && r.noLevel.screen === 'detail:media_player.no_level',
  r.noLevel);
expect('10 touch back: dismiss only, focus restored',
  r.touchBack.osd === false && r.touchBack.screen === 'controller:music' &&
  r.touchBack.focusId === 'm_np', r.touchBack);
expect('11 ARC: command to the Volume role, dial reads the level entity',
  r.arcCall === 'volume_up→media_player.ma_sonos_basement' &&
  r.arc.osd === true && r.arc.target === 'media_player.ma_sonos_basement' &&
  r.arc.pct === '55.0%', { call: r.arcCall, osd: r.arc });
expect('12 focused mute: flip computed from the TILE\'s readout',
  r.focusMuteCall === 'media_player.porch_speaker:{"is_volume_muted":true}' &&
  r.focusMute.target === 'media_player.porch_speaker' &&
  r.focusMute.muted === true,
  { call: r.focusMuteCall, osd: r.focusMute });
expect('13 swap: repeat press keeps the opener\'s inherited binding',
  r.bindFirst.target === 'media_player.porch_speaker' &&
  r.bindSecond.target === 'media_player.porch_speaker' &&
  r.bindCalls.join(',') === 'media_player.porch_speaker,media_player.porch_speaker',
  { first: r.bindFirst.target, second: r.bindSecond.target, calls: r.bindCalls });
expect('14 nav binding: the navigation stands, the drawer is gone',
  r.navBinding.screen === 'binddest' && r.navBinding.osd === false,
  r.navBinding);
expect('15 direct nav: the drawer never enters Back history',
  r.directNav.screen === 'overview' && r.directNav.osd === false &&
  r.directNav.top === 'controller:music', r.directNav);
expect('16 activity change: the session ends on the opener',
  r.actChange.osd === false && r.actChange.screen === 'controller:music',
  r.actChange);

console.log(JSON.stringify({ r, fails, errs }));
if (fails.length || errs.length) process.exitCode = 1;
await b.close();
