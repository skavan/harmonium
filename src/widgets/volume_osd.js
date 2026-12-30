/* VOLUME OSD (design-volume-osd) — the transient drawer's readout:
   one large dial reporting the target the volume key ACTUALLY drove.
   Read-only by doctrine: taps and the D-pad dismiss the drawer (the
   handling lives in input.js), nothing here captures. Truth rides the
   same split as the volume widget: commands land on `entity`, the
   level reads from `level_entity` (the ARC pair), and the display
   goes through volHeld so the key path's optimistic nudges and HA's
   echoes agree. While a session is live, screenOf substitutes the
   session's target/readout onto this tile — a bare $context binding
   only ever shows in the Studio preview. */
WIDGETS.volume_osd = {
  sub: () => "",
  isOn: e => st(e).s !== "off",
  /* the ring is an SVG arc: conic-gradient is Chrome 69+ and the floor
     is Chromium 61. A circle of r=44 has C ≈ 276.46; the arc starts
     at 12 o'clock through the baked rotate(-90) group, so no CSS
     transform is needed on the SVG (Ch61 SVG-transform quirks). */
  body: () =>
    `<div class="vosd">
      <svg class="vosd-dial" viewBox="0 0 100 100">
        <g transform="rotate(-90 50 50)">
          <circle class="vosd-track" cx="50" cy="50" r="44"></circle>
          <circle class="vosd-fill" cx="50" cy="50" r="44"></circle>
        </g>
      </svg>
      <div class="vosd-pct">–</div>
    </div>`,
  render: (el, e, t) => {
    if (!e) return;
    const le = lvlEnt(e, t);
    const l = volHeld(le, st(le).a.volume_level);
    const m = volMuted(e, t);
    const f = Math.max(0, Math.min(1, l || 0));
    const C = 2 * Math.PI * 44;
    const fill = el.querySelector(".vosd-fill");
    if (fill) fill.style.strokeDasharray = (f * C) + " " + C;
    const pc = el.querySelector(".vosd-pct");
    if (pc) pc.innerHTML = m
      ? `<span class="material-symbols-outlined vmute">volume_off</span>`
      : (l != null ? pct(l) : "–");
    el.classList.toggle("muted", m);
    /* the name: an authored label wins; an explicit "" hides it; no
       label at all = the target's own name (the stock spelling), so a
       bare binding never renders the word "undefined" */
    if (t.label == null) {
      const lb = el.querySelector(".lbl");
      if (lb) lb.textContent =
        (st(le).a && st(le).a.friendly_name) ||
        (e.split(".")[1] || e).replace(/_/g, " ");
    }
  }
};
