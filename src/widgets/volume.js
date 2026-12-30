/* VOLUME — up/down/mute strip + optional level slider; truth may
   come from a separate level_entity (the ARC split). */
/* MUTE is part of the volume truth (v0.83.7 — .88 status review:
   "no on remote indicator of mute status"). Truth reads from the
   reporting entity (level_entity when split), falling back to the
   command entity. */
const volMuted = (e, t) => {
  const m = st(lvlEnt(e, t)).a.is_volume_muted;
  return m != null ? !!m : !!st(e).a.is_volume_muted;
};
/* THE JUMP-BACK CURE (v0.83.10 — status review #1: "It jumps forward
   like 5pts and then jumps back like 3"). The optimistic nudge bumps
   by a NOMINAL step (5%), but the device steps by its OWN (a Sonos
   moves 2-3%) — so HA's echo yanked the meter backward mid-tap. Two
   fixes working together, per LEVEL entity:
   · a HOLD window: while taps are fresh (1.8s), an echo that
     disagrees is noted but the display keeps the optimistic value —
     truth is adopted the moment the window lapses;
   · a LEARNED step: an unambiguous single-tap echo teaches the
     device's real increment (persisted across restarts), so the next
     tap's optimism matches reality and there is nothing left to snap.
     Multi-tap echoes are never divided by the tap count — they may
     reflect only some of the queued commands and would invent
     impossible steps. */
const VOL_OPT = {};    /* level-entity → {v, until, truth0, taps, dir} */
const VOL_STEP_KEY = "hakr_vol_step_v2";
const VOL_STEP = {};   /* level-entity → learned device step */
/* Learned steps survive a restart: after a reload the first press used
   to fall back to the 5% nominal guess until an echo taught it again —
   on a 0.5%-step AVR the whole first readout was wrong. */
try {
  const saved = JSON.parse(localStorage.getItem(VOL_STEP_KEY) || "{}");
  for (const k in saved) {
    const v = +saved[k];
    /* reject old partial-echo artefacts (e.g. 0.0025 from a multi-tap
       echo divided by the wrong tap count) */
    if (v >= 0.005 && v <= 0.12) VOL_STEP[k] = v;
  }
} catch (e) {}
function volSaveSteps() {
  try {
    localStorage.setItem(VOL_STEP_KEY, JSON.stringify(VOL_STEP));
    localStorage.removeItem("hakr_vol_step");
  } catch (e) {}
}
function volPublishedStep(le) {
  const a = (S.states.get(le) || {}).a || {};
  const attr = +a.volume_step;
  return attr >= 0.001 && attr <= 0.2 ? attr : null;
}
/* a KNOWN device step: learned echo first, then HA's published
   volume_step; null means we have no device-specific value yet.
   A stored learned value wildly larger than the published step is
   old corruption — never let it override the integration's step. */
function volKnownStep(le) {
  const pub = volPublishedStep(le);
  const seen = +VOL_STEP[le];
  const seenOk = seen >= 0.005 && seen <= 0.12;
  if (seenOk && (pub == null || seen <= pub * 2 + 1e-9)) return seen;
  if (pub != null) return pub;
  return null;
}
/* the optimistic guess uses the known step, else the historic 5% */
function volStepOf(le) { return volKnownStep(le) || 0.05; }
/* direct sets snap to the device's step (0.5% when unknown) so a
   slider can never send an impossible 48.8 / 48.3 */
function volSnap(le, v) {
  const step = volKnownStep(le) || 0.005;
  return Math.max(0, Math.min(1, Math.round(v / step) * step));
}
/* direct sets (sliders, steppers) cancel a live key-path optimism */
function volCancel(le) { delete VOL_OPT[le]; }
function volNudgeOpt(le, dir) {
  const cur = S.states.get(le);
  if (!cur || !cur.a || cur.a.volume_level == null) return;
  const now = Date.now();
  let o = VOL_OPT[le];
  if (!o || now >= o.until)
    o = VOL_OPT[le] = {
      truth0: cur.a.volume_level, taps: 0, v: cur.a.volume_level,
      dir: dir, until: 0
    };
  o.taps += 1;
  const step = volStepOf(le);
  o.v = Math.max(0, Math.min(1, o.v + (dir === "up" ? step : -step)));
  o.until = now + 1800;
  /* truth stays in S.states — only display reads the held value, so
     an echo can never be overwritten by the optimistic guess */
}
/* called from render(): returns the level to DISPLAY, learning the
   device step from any echo that lands inside the hold window */
function volHeld(le, l) {
  const o = VOL_OPT[le];
  if (!o) return l;
  if (Date.now() >= o.until) { delete VOL_OPT[le]; return l; }
  if (l != null && Math.abs(l - o.v) > 0.001) {
    const moved = l - o.truth0;
    const dir = o.dir === "up" ? 1 : -1;
    const planned = Math.abs(o.v - o.truth0);
    const step = volStepOf(le);
    /* An echo beyond the optimistic target means the baseline HA
       state was stale (e.g. a restored value right after a restart)
       or the device jumped externally: adopt truth NOW, don't hold
       the wrong guess for the hold window and don't learn from it. */
    if (moved * dir > planned + Math.max(0.002, step * 0.5)) {
      delete VOL_OPT[le];
      return l;
    }
    /* learn ONLY from an unambiguous single-tap session in the same
       direction: a fast multi-tap echo may reflect one of several
       commands, and dividing by the current tap count invented
       impossible steps like 0.25% (48.8 from 49) */
    if (o.taps === 1 && moved * dir > 0) {
      const est = Math.abs(moved);
      if (est >= 0.005 && est <= 0.12) {
        VOL_STEP[le] = Math.round(est * 10000) / 10000;
        volSaveSteps();
      }
    }
    return o.v;
  }
  return l;
}
WIDGETS.volume = {
    /* commands go to `entity`; the meter reads `level_entity` when set
       (e.g. TV receives ARC volume keys, soundbar reports the level) */
    /* NO feature gate here, on purpose (2026-09-05, feedback-3 #4
       weighed it when the stock's volume row became this widget): an
       IR-driven TV publishes supported_features 0 and still has real
       volume — the keys ride the control target — so gating this
       widget on MPF bits would hide working rows (probe-entity-phase1
       encodes that case). The stepper keeps its gate; this widget
       stays ungated, as it has been since v0.58. */
    /* ONE LANGUAGE (2026-08-31 — Suresh: "we need a design language
       that is consistent"): the control owns its number in BOTH
       modes now — slider's center readout as always, and compact's
       value sits under its meter (the stepmid column every numeric
       row shares). The title line is the name, nothing else. */
    sub: () => "",
    isOn: e => st(e).s !== "off",
    meter: (e, t) => {
      const le = lvlEnt(e, t);
      return volHeld(le, st(le).a.volume_level) || 0;
    },
    /* NO MORE CAPTURE (2026-08-20 field round 4 — Suresh, volume
       tile focused: "DPad Up and Dpad Dn change the volume. They
       shouldn't — they should nav, like always. But DPad left and
       Right SHOULD. … OK doesn't mute. I thought we said it
       should"): the horizontal axis IS the value (the tile draws a
       horizontal slider), the vertical axis stays navigation, OK
       mutes immediately — no mode, the pad doctrine's final form.
       ◀▶ ride the same optimistic-nudge + volume_up/down pair the
       on-screen −/+ taps use; OK flips mute optimistically exactly
       like the icon tap. */
    keys: {
      left: (e, t) => {
        volNudgeOpt(resolveEntity(t && t.level_entity) || e, "down");
        callService("media_player", "volume_down", null, e);
      },
      right: (e, t) => {
        volNudgeOpt(resolveEntity(t && t.level_entity) || e, "up");
        callService("media_player", "volume_up", null, e);
      },
    },
    select: (e, t) => {
      if (!e) return;
      const re = resolveEntity(t && t.level_entity) || e;
      const cur = S.states.get(re);
      const next = !(cur && cur.a && cur.a.is_volume_muted);
      if (cur && cur.a) cur.a.is_volume_muted = next;
      callService("media_player", "volume_mute", { is_volume_muted: next }, e);
    },
    /* SLIDER TREATMENT (v0.57): the same fat .sldr track the stepper
       draws, so a screen full of zone volumes reads as ONE control
       repeated rather than two unrelated widgets. DEFAULT since
       v0.83.1 (statusreview: "I think default should be fat") —
       generated tiles say slider:false when a compact style was
       chosen; a bare hand-authored volume tile now draws the track. */
    /* v0.83.3 (Suresh, seeing the slider tile beside a stepper: "like
       the first example in height but with the volume % instead of a
       duplicate slider"): in slider mode the row's middle is the
       PERCENTAGE — the fat track two lines up already draws the
       level, and the mini-meter just duplicated it. Compact mode
       (slider:false) keeps the meter: with no track above, it IS the
       level. Row height unchanged either way. */
    /* COMPACT (the control language, 2026-08-31): the 32px track
       with the value INSET — continuous but secondary, and
       scrubbable (a track means scrubbable; the wire below already
       claims any .sldr present). The old 6px meter is retired. */
    body: t => {
      const sl = t && t.slider !== false;
      return (sl ? `<div class="sldr"><i></i></div>` : "") +
        `<div class="volrow">
      <button class="dpbtn" data-vol="down"><span class="material-symbols-outlined">remove</span></button>
      ${sl ? `<div class="volpct">–</div>`
        : `<div class="sldr inrow"><i></i><b class="inval">–</b></div>`}
      <button class="dpbtn" data-vol="up"><span class="material-symbols-outlined">add</span></button>
    </div>`;
    },
    wire: (el, t) => {
      /* OPTIMISTIC NUDGE (v0.83.1 — statusreview: "Doesn't update
         quickly"): +/- used to wait a full HA round-trip (plus the
         device's own report latency) before the meter moved. Bump
         the LOCAL state by a nominal step immediately and re-render;
         the next diff from HA overwrites with truth. */
      const nudge = (d) => {
        const le = resolveEntity(t && t.level_entity) || resolveEntity(t.entity);
        volNudgeOpt(le, d);
        renderStates();
      };
      /* TAP THE SPEAKER ICON TO MUTE (v0.83.10 — status review #7:
         "In a browser, Mute is a problem" — the only pointer path to
         mute was select-capture, and a mouse never long-presses).
         Optimistic flip on the reporting entity; HA's echo confirms. */
      const ic = el.querySelector(".icwrap") || el.querySelector(".top .ic");
      if (ic) {
        ic.style.cursor = "pointer";
        ic.title = "mute / unmute";
        ic.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const ce = resolveEntity(t.entity);
          if (!ce) return;
          const re = resolveEntity(t && t.level_entity) || ce;
          const cur = S.states.get(re);
          const next = !(cur && cur.a && cur.a.is_volume_muted);
          if (cur && cur.a) { cur.a.is_volume_muted = next; renderStates(); }
          callService("media_player", "volume_mute",
            { is_volume_muted: next }, ce);
        });
      }
      wireTaps(el, "vol", d => {
        nudge(d);
        callService("media_player", "volume_" + d, null, resolveEntity(t.entity));
      });
      const sl = el.querySelector(".sldr");
      if (!sl) return;
      /* drag/tap → volume_set on the COMMAND entity (never level_entity:
         an ARC pair reports on the soundbar but is driven at the TV).
         Optimistic fill, throttled calls, final on release — same
         contract as the stepper so the two feel identical. */
      const apply = (ev, final) => {
        const r = sl.getBoundingClientRect();
        let f = (ev.clientX - r.left) / r.width;
        f = Math.max(0, Math.min(1, f));
        setFill(sl, f);
        /* the drag is optimistic in STATE too (v0.83.1): the "Vol n%"
           title line and any sibling meter follow the finger, not the
           round-trip */
        const le = resolveEntity(t && t.level_entity) || resolveEntity(t.entity);
        volCancel(le);
        const nv = volSnap(le, f), cur = S.states.get(le);
        if (cur && cur.a) cur.a.volume_level = nv;
        /* the center % follows the finger */
        const pc = el.querySelector(".volpct");
        if (pc) pc.textContent = pct(nv);
        const now = Date.now();
        if ((final || now - (sl._t || 0) > 150) && nv !== sl._lastV) {
          sl._t = now; sl._lastV = nv;
          renderStates();
          callService("media_player", "volume_set",
            { volume_level: nv }, resolveEntity(t.entity));
        }
      };
      wireSlider(sl, apply, "h");   // intent-gated: vertical swipes scroll
    },
    /* keep the track in step with HA while not dragging */
    render: (el, e, t) => {
      if (!e) return;
      const le = lvlEnt(e, t);
      const l = volHeld(le, st(le).a.volume_level);
      const m = volMuted(e, t);
      const pc = el.querySelector(".volpct") ||
        el.querySelector(".inval");              /* compact's inset */
      /* muted: the readout becomes the mute glyph (v0.83.7) — the
         level is still on the track, dimmed, so unmuting is no
         surprise */
      if (pc) pc.innerHTML = m
        ? `<span class="material-symbols-outlined vmute">volume_off</span>`
        : (l != null ? pct(l) : "–");
      const sl = el.querySelector(".sldr");
      if (sl) sl.classList.toggle("muted", m);
      if (!sl || sl._drag) return;
      const f = Math.max(0, Math.min(1, l || 0));
      setFill(sl, f);
      /* the inset flips to accent ink past ~88% fill (one threshold) */
      const iv = sl.querySelector(".inval");
      if (iv) iv.classList.toggle("flip", f >= 0.88);
    }
  };
