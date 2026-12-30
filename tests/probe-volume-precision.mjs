/* VOLUME PRECISION / FIRST-READOUT probe.

   1. The OSD (and volume widgets) keep half-percent precision: 49%
      and 49.5% are different readouts, not both rounded to 49/50.
   2. The optimistic step follows the device: HA's published
      volume_step is used on the very first press, and a step learned
      from the echo is persisted across reloads (a restart no longer
      falls back to the 5% guess on a 0.5%-step receiver).
   3. An echo inside the hold window never loses the truth in state:
      after the window lapses the widget adopts the reported level. */
import { chromium } from 'playwright-core';

const STATES = {
  'media_player.avr': { s: 'on', a: {
    friendly_name: 'AVR', volume_level: 0.49,
    is_volume_muted: false, supported_features: 84351 } },
  'media_player.attr': { s: 'on', a: {
    friendly_name: 'Attr AVR', volume_level: 0.49, volume_step: 0.005,
    is_volume_muted: false, supported_features: 84351 } },
  'media_player.rapid': { s: 'on', a: {
    friendly_name: 'Rapid AVR', volume_level: 0.49,
    is_volume_muted: false, supported_features: 84351 } },
  'media_player.stale': { s: 'on', a: {
    friendly_name: 'Stale AVR', volume_level: 0.54, volume_step: 0.005,
    is_volume_muted: false, supported_features: 84351 } },
  'select.harmonium_den_activity': { s: 'listen', a: { options: ['listen', 'off'] } },
};
const CONFIG = {
  version: 2, home_screen: 'den', screen_order: ['den'],
  global: { room: 'Den', activity_select: 'select.harmonium_den_activity' },
  activities: { listen: { name: 'Listen', room_view: 'den',
    context: { media_player: 'media_player.avr', volume: 'media_player.avr' },
    screen: 'controller:m' } },
  screens: { den: { name: 'Den', type: 'hub', room: true,
    sections: [{ tiles: [{ id: 'acts', type: 'activities', room: 'den' }] }] } },
  controllers: {
    m: { name: 'M', type: 'controller', class: 'activity',
      view_kind: 'controller',
      control_target: { label: '$activity.name', volume: '$context.volume', pass_through: [] },
      tiles: [{ id: 'v', type: 'volume', entity: '$context.volume',
        label: 'Volume', span: 2 }] },
    volume_osd: { name: 'Volume OSD', gen: 1, class: 'group',
      view_kind: 'library', type: 'library', drawer: true, osd: { seconds: 30 },
      focus_ring: 'off',
      control_target: { label: '$activity.name', pass_through: [] },
      grid: { columns: 2, tile_style: 'card' },
      sections: [{ tiles: [{
        id: 'vol_osd', type: 'volume_osd', span: 2,
        entity: '$context.volume', level_entity: '$context.volume_level',
        icon: 'material:speaker', h: '60vh' }] }] },
  },
};

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const ctx = await b.newContext({ viewport: { width: 350, height: 582 } });
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e.message).slice(0, 150)));
await ctx.route('**/config.json*', r => r.fulfill({ json: CONFIG }));
await p.addInitScript((STATES) => {
  localStorage.setItem('hakr_token', 't');
  localStorage.setItem('hakr_host', 'localhost:8482');
  window._STATES = JSON.parse(JSON.stringify(STATES));
  window._calls = []; window._sockets = [];
  window.WebSocket = class {
    constructor() { window._sockets.push(this);
      setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'auth_required' }) }), 20); }
    send(m) { const msg = JSON.parse(m);
      const reply = (o) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(o) }), 15);
      if (msg.type === 'auth') reply({ type: 'auth_ok' });
      else if (msg.type === 'subscribe_entities') {
        this._subId = msg.id;
        reply({ type: 'result', id: msg.id, success: true, result: null });
        const a = {}; (msg.entity_ids || []).forEach(e => {
          if (window._STATES[e]) a[e] = window._STATES[e]; });
        reply({ type: 'event', id: msg.id, event: { a } });
      } else { if (msg.type === 'call_service') window._calls.push(msg);
        reply({ type: 'result', id: msg.id, success: true, result: null }); }
    }
    close() {}
  };
  window._echo = (ent, attrs) => {
    const s = window._STATES[ent];
    s.a = Object.assign({}, s.a, attrs);
    const ws = window._sockets[window._sockets.length - 1];
    ws._subId && ws.onmessage?.({ data: JSON.stringify({ type: 'event',
      id: ws._subId, event: { a: { [ent]: s } } }) });
  };
}, STATES);
await p.goto('http://localhost:8482/index.html');
await p.waitForTimeout(900);
await p.evaluate(() => navigate('controller:m'));
await p.waitForTimeout(300);

const r = {};
const tilePct = () => p.evaluate(() =>
  document.querySelector('#tile_v .volpct')?.textContent.trim());
const osdPct = () => p.evaluate(() =>
  document.querySelector('.vosd-pct')?.textContent.trim());

r.initial = await tilePct();                     /* 49.0% */
r.fmt = await p.evaluate(() => [pct(0.49), pct(0.495), pct(0.5)]);

/* 1 · first press: truth stays in state, OSD opens optimistically */
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(120);
r.firstOsd = await osdPct();                     /* 54.0% (no step known yet) */
r.firstState = await p.evaluate(() =>
  S.states.get('media_player.avr').a.volume_level); /* still 0.49 */

/* 2 · receiver echoes its real 0.5% move (.495) inside the hold:
       the dial holds optimism briefly, learns .005, then adopts truth */
await p.evaluate(() => window._echo('media_player.avr', { volume_level: 0.495 }));
await p.waitForTimeout(150);
r.echoOsd = await osdPct();                      /* 54.0% held */
r.echoState = await p.evaluate(() =>
  S.states.get('media_player.avr').a.volume_level); /* 0.495 preserved */
await p.waitForTimeout(1850);
await p.evaluate(() => renderStates());
await p.waitForTimeout(100);
r.settledOsd = await osdPct();                   /* 49.5% */
r.settledState = await p.evaluate(() =>
  S.states.get('media_player.avr').a.volume_level);
r.savedStep = await p.evaluate(() =>
  JSON.parse(localStorage.getItem('hakr_vol_step_v2') || '{}')['media_player.avr']);

/* 3 · dismiss: tile differentiates 49 vs 49.5 */
await p.evaluate(() => { if (S.osd && S.osd.active) osdDismiss(); });
await p.waitForTimeout(150);
r.tile495 = await tilePct();
await p.evaluate(() => window._echo('media_player.avr', { volume_level: 0.49 }));
await p.waitForTimeout(120);
r.tile49 = await tilePct();
await p.evaluate(() => window._echo('media_player.avr', { volume_level: 0.495 }));
await p.waitForTimeout(120);
r.tile495b = await tilePct();

/* 4 · reload (= remote/HA restart): learned .005 comes back from
       localStorage, so the first press lands on 49.5%, not 54%. */
await p.reload();
await p.waitForTimeout(900);
await p.evaluate(() => navigate('controller:m'));
await p.waitForTimeout(300);
r.afterReloadStep = await p.evaluate(() =>
  JSON.parse(localStorage.getItem('hakr_vol_step_v2') || '{}')['media_player.avr']);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(120);
r.reloadOsd = await osdPct();                    /* 49.5% */
await p.evaluate(() => { if (S.osd && S.osd.active) osdDismiss(); });
await p.waitForTimeout(100);

/* 5 · fresh entity with HA's published volume_step .005: first press
       is accurate without any learned history */
await p.evaluate(() => {
  window._calls.length = 0;
  CONFIG.activities.listen.context.volume = 'media_player.attr';
  S.states.set('media_player.attr',
    JSON.parse(JSON.stringify(window._STATES['media_player.attr'])));
  navigate('den');
  navigate('controller:m');
});
await p.waitForTimeout(250);
await p.evaluate(() => act('vol_up', true));
await p.waitForTimeout(120);
r.attrOsd = await osdPct();                      /* 49.5% */
r.attrCalls = await p.evaluate(() =>
  window._calls.filter(c => c.service === 'volume_up')
    .map(c => (c.target && c.target.entity_id) || ''));
await p.evaluate(() => { if (S.osd && S.osd.active) osdDismiss(); });
await p.waitForTimeout(100);

/* 6 · rapid taps may produce a partial echo: it must NEVER be saved
       as an impossible fractional step (49 -> 48.8 / 48.3 bug). */
await p.evaluate(() => {
  CONFIG.activities.listen.context.volume = 'media_player.rapid';
  S.states.set('media_player.rapid',
    JSON.parse(JSON.stringify(window._STATES['media_player.rapid'])));
  navigate('den');
  navigate('controller:m');
});
await p.waitForTimeout(250);
await p.evaluate(() => { act('vol_down', true); act('vol_down', true); });
await p.waitForTimeout(120);
r.rapidHeld = await osdPct();                    /* 39.0% (2 x nominal 5%) */
await p.evaluate(() => window._echo('media_player.rapid', { volume_level: 0.485 }));
await p.waitForTimeout(150);
r.rapidEcho = await osdPct();
r.rapidSaved = await p.evaluate(() =>
  JSON.parse(localStorage.getItem('hakr_vol_step_v2') || '{}')['media_player.rapid']);
await p.waitForTimeout(1850);
await p.evaluate(() => renderStates());
await p.waitForTimeout(100);
r.rapidSettled = await osdPct();                 /* truth 48.5% */
await p.evaluate(() => { if (S.osd && S.osd.active) osdDismiss(); });
await p.waitForTimeout(100);

/* 7 · stale restored baseline (54%) after a restart, real receiver
       48.5%: the echo beyond the optimistic target must adopt truth
       immediately instead of holding 53.5%. */
await p.evaluate(() => {
  CONFIG.activities.listen.context.volume = 'media_player.stale';
  S.states.set('media_player.stale',
    JSON.parse(JSON.stringify(window._STATES['media_player.stale'])));
  navigate('den');
  navigate('controller:m');
});
await p.waitForTimeout(250);
await p.evaluate(() => act('vol_down', true));
await p.waitForTimeout(120);
r.staleOpen = await osdPct();                    /* 53.5% from stale 54.0 */
await p.evaluate(() => window._echo('media_player.stale', { volume_level: 0.485 }));
await p.waitForTimeout(120);
r.staleEcho = await osdPct();                    /* immediately 48.5% */
r.staleStep = await p.evaluate(() =>
  JSON.parse(localStorage.getItem('hakr_vol_step_v2') || '{}')['media_player.stale']);

const fails = [];
const expect = (name, cond, got) => {
  if (!cond) fails.push(name + (got !== undefined ? ' — got ' + JSON.stringify(got) : ''));
};
expect('initial tile shows 49.0%', r.initial === '49.0%', r.initial);
expect('pct keeps half-percent precision with one decimal',
  r.fmt[0] === '49.0%' && r.fmt[1] === '49.5%' && r.fmt[2] === '50.0%', r.fmt);
expect('first press without a known step still nudges optimistically',
  r.firstOsd === '54.0%', r.firstOsd);
expect('echo inside the hold keeps the optimistic display',
  r.echoOsd === '54.0%', r.echoOsd);
expect('optimism does not overwrite HA truth in state',
  Math.abs(r.firstState - 0.49) < 1e-9, r.firstState);
expect('echo truth is preserved during the hold',
  Math.abs(r.echoState - 0.495) < 1e-9, r.echoState);
expect('OSD shows 49.5% after the hold settles', r.settledOsd === '49.5%', r.settledOsd);
expect('state stays at truth after settling',
  Math.abs(r.settledState - 0.495) < 1e-9, r.settledState);
expect('half-percent step learned and saved', Math.abs(r.savedStep - 0.005) < 1e-9, r.savedStep);
expect('volume tile distinguishes 49.5 vs 49',
  r.tile495 === '49.5%' && r.tile49 === '49.0%' && r.tile495b === '49.5%',
  { a: r.tile495, b: r.tile49, c: r.tile495b });
expect('learned step survives reload', Math.abs(r.afterReloadStep - 0.005) < 1e-9, r.afterReloadStep);
expect('first press after reload is accurate (49.5%, not 54%)',
  r.reloadOsd === '49.5%', r.reloadOsd);
expect('published volume_step makes the first press accurate',
  r.attrOsd === '49.5%', r.attrOsd);
expect('commands still target the driven entity',
  r.attrCalls.length >= 1 && r.attrCalls.every(x => x === 'media_player.attr'),
  r.attrCalls);
expect('rapid multi-tap still displays optimistically, consistently decimal',
  r.rapidHeld === '39.0%' && r.rapidEcho === '39.0%',
  { held: r.rapidHeld, echo: r.rapidEcho });
expect('partial echo never saves a fractional local step',
  r.rapidSaved === undefined, r.rapidSaved);
expect('rapid taps settle on the real 48.5% value',
  r.rapidSettled === '48.5%', r.rapidSettled);
expect('stale baseline opens optimistically, then adopts truth immediately',
  r.staleOpen === '53.5%' && r.staleEcho === '48.5%',
  { open: r.staleOpen, echo: r.staleEcho });
expect('stale echo is not learned as a fake 5.5% step',
  r.staleStep === undefined, r.staleStep);

console.log(JSON.stringify({ r, fails, errs }));
if (fails.length || errs.length) process.exitCode = 1;
await b.close();
