/* ACTIVITY AFTER-STOP LANDING (fork feature): an activity may declare
   navigate_after_stop — a screen id, controller id, or "$home" (boot
   view, else global.main_home). endActivity runs its Stop action and
   then lands there; absent leaves the remote on the ending page. */
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';

const CONFIG = {
  version: 2, home_screen: 'room', screen_order: ['room', 'other'],
  global: { room: 'Wohnzimmer', main_home: 'other',
    activity_select: 'select.harmonium_room_activity' },
  remotes: { default: { capabilities: ['touch', 'pointer'] } },
  sequences: {
    stop_tv: { name: 'TV Stop', actions: [{ action: 'homeassistant.turn_off',
      target: { entity_id: 'media_player.tv' } }] },
  },
  activities: {
    tv: { name: 'Fernsehen', room_view: 'room', kind: 'tv', screen: 'controller:tv',
      stop: 'sequence:stop_tv', navigate_after_stop: '$home',
      context: { media_player: 'media_player.tv' },
      state: { on: [{ entity: 'media_player.tv', in: ['playing', 'on'] }] } },
    plain: { name: 'Plain', room_view: 'room', kind: 'tv',
      context: { media_player: 'media_player.tv' } },
  },
  controllers: {
    tv: { name: 'TV', class: 'activity', sections: [{ tiles: [
      { id: 'tv_np', type: 'media_player', entity: 'media_player.tv' },
    ] }] },
  },
  screens: {
    room: { name: 'Wohnzimmer', tiles: [{ id: 'a1', type: 'activity', activity: 'tv' }] },
    other: { name: 'Home', tiles: [{ id: 'n1', type: 'nav', label: 'Other', target: 'room' }] },
  },
};

const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium' });
/* In a sandbox without a static server, route the engine in-process; when
   a server is running the route is never hit (playwright falls through). */
const ctx = await b.newContext({ viewport: { width: 350, height: 582 } });
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));
await ctx.route('**/config.json*', r => r.fulfill({ json: CONFIG }));
await ctx.route('**/index.html*', r => r.fulfill({
  body: readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8'),
  contentType: 'text/html',
}));
await p.addInitScript(() => {
  localStorage.setItem('hakr_token', 't');
  localStorage.setItem('hakr_host', 'localhost:8482');
  window.WebSocket = class {
    constructor() {
      setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: 'auth_required' }) }), 20);
    }
    send(m) {
      const msg = JSON.parse(m);
      const reply = (o) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(o) }), 5);
      if (msg.type === 'auth') reply({ type: 'auth_ok' });
      else if (msg.type === 'subscribe_entities') {
        reply({ type: 'result', id: msg.id, success: true, result: null });
        reply({ type: 'event', id: msg.id, event: { a: {
          'select.harmonium_room_activity': { s: 'tv', a: {} },
          'media_player.tv': { s: 'on', a: {} },
        } } });
      } else reply({ type: 'result', id: msg.id, success: true, result: null });
    }
    close() {}
  };
});
await p.goto('http://localhost:8482/index.html');
await p.waitForTimeout(900);

const r = await p.evaluate(async () => {
  window._sent = [];
  S.ws = { send: m => window._sent.push(JSON.parse(m)) };
  const out = {};
  const sentRuns = () => window._sent
    .filter(m => m.type === 'call_service' && m.domain === 'harmonium' && m.service === 'run')
    .map(m => m.service_data && m.service_data.sequence);

  /* 1. "$home" resolves to home_screen (boot view) and clears history */
  S.stack = ['room'];
  navigate('controller:tv');
  window._sent = [];
  endActivity(CONFIG.activities.tv);
  out.home = { screen: S.screen, stack: S.stack.slice(), runs: sentRuns() };

  /* 2. boolean true is the same shorthand */
  CONFIG.activities.tv.navigate_after_stop = true;
  navigate('controller:tv', true);
  window._sent = [];
  endActivity(CONFIG.activities.tv);
  out.trueHome = { screen: S.screen, stack: S.stack.slice(), runs: sentRuns() };

  /* 3. explicit screen id lands there, stop still sent */
  CONFIG.activities.tv.navigate_after_stop = 'other';
  navigate('controller:tv', true);
  window._sent = [];
  endActivity(CONFIG.activities.tv);
  out.explicit = { screen: S.screen, runs: sentRuns() };

  /* 4. absent keeps the old stay-put behaviour */
  delete CONFIG.activities.tv.navigate_after_stop;
  navigate('controller:tv', true);
  window._sent = [];
  endActivity(CONFIG.activities.tv);
  out.absent = { screen: S.screen, runs: sentRuns() };

  /* 5. $home falls back to global.main_home when home_screen is unnamed */
  CONFIG.home_screen = undefined;
  CONFIG.activities.tv.navigate_after_stop = '$home';
  navigate('controller:tv', true);
  window._sent = [];
  endActivity(CONFIG.activities.tv);
  out.mainHome = { screen: S.screen, runs: sentRuns() };
  CONFIG.home_screen = 'room';

  /* 6. CONFIRMED power_hold fallback: the first press arms the confirm
     and must NOT navigate (finding 2 — the remote would leave while
     the TV is still on); the second press fires and navigates. */
  CONFIG.activities.tv.navigate_after_stop = '$home';
  delete CONFIG.activities.tv.stop;
  CONFIG.global.buttons = { power_hold: { service: 'homeassistant.turn_off',
    entity: 'media_player.tv', confirm: { key: 'alloff', msg: 'again' } } };
  navigate('controller:tv', true);
  window._sent = [];
  endActivity(CONFIG.activities.tv);          /* first press: arms */
  out.confirmFirst = { screen: S.screen,
    calls: window._sent.filter(m => m.type === 'call_service').length };
  endActivity(CONFIG.activities.tv);          /* second press: fires */
  out.confirmSecond = { screen: S.screen,
    calls: window._sent.filter(m => m.type === 'call_service').length };
  delete CONFIG.global.buttons;
  return out;
});

const errsAll = [...errs];
const ck = (name, cond) => { if (!cond) errsAll.push(name); };
ck('$home lands on home_screen', r.home.screen === 'room');
ck('$home clears history', r.home.stack.length === 0);
ck('stop sequence sent', r.home.runs.includes('stop_tv'));
ck('true lands on home_screen', r.trueHome.screen === 'room');
ck('explicit screen lands there', r.explicit.screen === 'other');
ck('explicit keeps stop sequence', r.explicit.runs.includes('stop_tv'));
ck('absent stays put', r.absent.screen === 'controller:tv');
ck('absent still runs stop', r.absent.runs.includes('stop_tv'));
ck('$home main_home fallback', r.mainHome.screen === 'other');
ck('confirmed fallback: first press stays put', r.confirmFirst.screen === 'controller:tv');
ck('confirmed fallback: first press fires nothing', r.confirmFirst.calls === 0);
ck('confirmed fallback: second press navigates', r.confirmSecond.screen === 'room');
ck('confirmed fallback: second press fires the off', r.confirmSecond.calls === 1);

console.log(JSON.stringify({ ...r, ok: errsAll.length === 0, errs: errsAll }, null, 1));
await b.close();
if (errsAll.length) process.exit(1);
