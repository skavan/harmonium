/* ================================================================
   VOLUME OSD (design-volume-osd) — the volume key's transient page.

   The OSD is an ordinary drawer CONTROLLER (stock: volume_osd) shown
   by ordinary navigation when a hardware/logical volume or mute key
   dispatches an audio action, and dismissed by a timer (osd.seconds)
   or Back. It is a REPORTER, never a router: the key's target is
   resolved under the OPENER's policy before the drawer opens, and
   every press while it is up is resolved against the opener's screen,
   bindings and focus — never against the drawer itself.
   ================================================================ */

/* THE SELECTION LADDER (design §Which OSD): a page may only opt OUT
   ("none"); the choice of OSD controller lives activity → global →
   stock. An absent or invalid reference falls through to the next
   rung; "none" stops the lookup. Only controllers marked `osd`
   qualify, and default-on means the planted stock is used unless
   something says none. */
function volumeOsdFor() {
  const read = v => {
    if (v === "none" || v === false) return "none";
    if (typeof v !== "string" || !v) return null;
    const id = v.startsWith("controller:") ? v : "controller:" + v;
    const c = (CONFIG.controllers || {})[id.slice(11)];
    return c && c.osd ? id : null;          // invalid refs fall through
  };
  const sc = screenOf(S.screen) || {};
  const here = read(sc.volume_osd);
  if (here) return here === "none" ? null : here;
  const aid = renderActivityId();
  const act = aid && (CONFIG.activities || {})[aid];
  const fromAct = act && read(act.volume_osd);
  if (fromAct) return fromAct === "none" ? null : fromAct;
  const fromGlobal = read(CONFIG.global && CONFIG.global.volume_osd);
  if (fromGlobal) return fromGlobal === "none" ? null : fromGlobal;
  const stock = (CONFIG.controllers || {})[ "volume_osd" ];
  return stock && stock.osd ? "controller:volume_osd" : null;
}

/* eligibility (design §Trigger): the OSD reports the command that
   ACTUALLY ran. It opens only for a dispatched audio action whose
   readout is a numeric volume level — an opaque script/IR binding or
   an entity that reports no level runs silently, by design. The
   check runs BEFORE any optimistic local write, so a nudge can't
   fake readability. */
function osdLevelOf(readout) {
  const s = readout && st(readout);
  const l = s && s.a && s.a.volume_level;
  return typeof l === "number" ? l : null;
}

function osdActive() { return !!(S.osd && S.osd.active); }

/* open or renew. target/readout are RESOLVED entity ids: target took
   the command, readout reports the level (the ARC split — a TV that
   is driven but a soundbar that reports). Called from input.js AFTER
   the service call, on both the open press and every press while the
   drawer is up (the swapped dispatch restores the opener first). */
function osdTrigger(target, readout) {
  if (!target || !readout || osdLevelOf(readout) == null) return;
  if (osdActive()) {
    /* a different volume-family key may have its own route (a focused
       tile's mute while the drawer shows the AVR) — re-aim the
       drawer at the target that was ACTUALLY adjusted, and make the
       subscription follow it */
    if (S.osd.target !== target || S.osd.readout !== readout) {
      S.osd.target = target;
      S.osd.readout = readout;
      if (S.connected) subscribeFor(S.osd.screenId);
    }
    osdArm();
    return;
  }
  const sid = volumeOsdFor();
  if (!sid) return;
  const sc = screenOf(sid);
  if (!sc) return;
  S.osd = {
    active: true,
    screenId: sid,
    opener: S.screen,
    target: target,
    readout: readout,
    seconds: sc.osd && +sc.osd.seconds > 0 ? +sc.osd.seconds : 2,
    /* navigate() resets these; the dismiss restores them */
    snap: {
      scrollTop: grid.scrollTop,
      focusId: S.focusId,
      padLatch: S.padLatch || 0,
      padWindow: S.padWindow || 0,
    },
    t: null,
    _internal: false,
  };
  navigate(sid);
  osdArm();
}

function osdArm() {
  const s = S.osd;
  if (!s || !s.active) return;
  clearTimeout(s.t);
  s.t = setTimeout(osdDismiss, s.seconds * 1000);
}

/* timer expiry or a dismissing key: back to the opener, restoring
   what the round trip reset. The drawer pushed exactly one stack
   entry; popping it means the OSD can never become a later Back
   destination (design §Lifecycle). */
function osdDismiss() {
  const s = S.osd;
  if (!s || !s.active) return;
  clearTimeout(s.t);
  if (S.stack.length && S.stack[S.stack.length - 1] === s.opener)
    S.stack.pop();
  s._internal = true;
  navigate(s.opener, true);
  s._internal = false;
  grid.scrollTop = s.snap.scrollTop;
  if (s.snap.focusId && tileDef(s.snap.focusId)) setFocus(s.snap.focusId);
  /* the pad claim's ORIGINAL deadline: time kept running while the
     drawer was up — a dismiss neither extends nor re-arms it (input
     spec §6.2 rule 7) */
  if (s.snap.padLatch > Date.now() &&
      typeof padOwner === "function" && padOwner() === "device") {
    S.padLatch = s.snap.padLatch;
    S.padWindow = s.snap.padWindow;
    if (typeof padStrip === "function") padStrip();
    if (typeof drawClaimBar === "function") drawClaimBar();
  }
  S.osd = null;
}

/* navigate() calls this with its destination BEFORE switching: real
   navigation away drops the session; same-screen re-renders (tile-sig
   changes, config pushes, Studio preview repaints) keep it, so a
   repaint can never strand the drawer (review defect #4). The
   _internal guard covers osdDismiss's own navigate back. */
function osdOnNav(dest) {
  const s = S.osd;
  if (!s || !s.active || s._internal) return;
  if (dest === s.screenId || dest === S.screen) return;
  clearTimeout(s.t);
  S.osd = null;
}
