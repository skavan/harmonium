# Volume OSD — a transient controller for the volume keys

Status: **BUILT (2026-12-25).** Engine + Studio + stock + validation + `tests/probe-volume-osd.mjs`, fenced by the smoke battery and `probe-syntax-floor`. Inspired by [Harmonium #13](https://github.com/skavan/harmonium/issues/13). The first version is an opaque, full-screen drawer, not an overlay: press volume or mute to see a large readout, then return to the previous page two seconds after the last eligible press.

## Controller and authoring

Ship a locked stock controller, `controller:volume_osd`, using normal drawer navigation (`drawer: true`). It contains one new, **read-only** `volume_osd` widget: a Chromium-61-safe SVG ring, a percentage, a label, and a mute indication. Omit `label` in stock to use the target's name; an explicit empty label hides it. Set `focus_ring: "off"` on the stock page. Give the page a scoped CSS class and theme tokens so effects can be explored later without changing controller assignments. True transparency over the previous page would still require a rendering change; it is not part of this version.

Studio uses the existing **Duplicate to edit** flow. Expose only **label, icon, and timeout** on a copy. The timeout belongs to the OSD controller (`osd.seconds`, default 2), not to the activity. Entity wiring, key bindings, and layout are not OSD customization options. Preview can hold the controller open for editing; a direct preview visit doesn't start a timeout.

## Which OSD opens

- A page or controller can set top-level `volume_osd: "none"` to suppress the OSD. Pages don't select a different OSD controller. Non-media generated device detail pages are excluded by default; media-player detail pages are eligible.
- Otherwise, resolve top-level `volume_osd` on the activity supplying the opener's context, then `global.volume_osd`, then the stock controller. An explicit `"none"` stops lookup; an absent or invalid reference falls through. Store canonical `controller:<id>` references in Studio. Only OSD controllers qualify.
- Default-on once stock is present. Fresh installs include it; existing installs gain it on the next Studio **Save & Deploy**. No duplicate stock definition baked into the engine.

## Volume routing and drawer lifecycle

**The OSD reports the command that actually ran; it never chooses where volume goes.** Resolve and dispatch through the opener's existing key policy before opening the drawer. Pass the resolved command target and reporting entity to the OSD session; do not infer them from the drawer's `$context`. They can differ (ARC), and a media-player detail page can send `volume_set` to the viewed player rather than volume steps to the activity's AVR.

- Only successfully dispatched logical volume and mute actions with a readable, numeric volume level can open or renew the drawer. A single-target `media_player` volume binding is eligible when its target and readout can be identified. Navigation, confirmation prompts before dispatch, opaque scripts/IR actions, and missing or unreadable levels don't open it. **The existing command still runs** when no OSD is shown. On-screen volume controls and non-audio range nudges don't trigger it.
- While open, resolve volume keys against the opener's routing, including its focus and bindings, not the drawer. Repeating a key keeps its original route; a different volume-family key may have its own route (e.g. focused-tile mute). Display and subscribe to the target actually adjusted. If the activity context backing the opener changes, end the session rather than continuing to send commands to a stale target.
- Display dispatched `volume_set` values immediately. For relative volume steps, reuse the existing optimistic nudge and reconcile with HA reports; for a dispatched mute toggle, reflect the requested state promptly. Keep command and readout roles separate. HA updates repaint the dial but don't extend the timeout.
- Opening creates one history entry for the opener. Repeats renew the timer without navigating. Expiry or an on-screen Back returns to the opener; a non-volume logical key dismisses first, then runs once under the opener's usual routing (including device Back on a TV page). The transient drawer must not become a later Back destination. Real navigation away or config replacement cancels the timer; an in-place repaint of the same screen does not.
- Restore opener scroll and focus if still applicable. Preserve the original D-pad claim deadline: time keeps running while the drawer is up, and dismissing must neither extend nor re-arm it. Don't depend on the normal `navigate()` resets to handle transient restoration implicitly.

## Implementation and checks

1. **Engine first:** add the widget and a small OSD session module. Wire it into the logical key dispatch, navigation, and filtered subscriptions. Keep command routing in the input path and timer/history restoration in the session, not in the widget. Measure open/return on an Astrion, including from the music library: full navigation rebuilds two grids and switches subscriptions twice.
2. **Stock and Studio:** add the locked stock to `studio-src/src/lib/stocklib.js` and `custom_components/harmonium/starter-config.json`; include it in the history generator and stock-sync probe. Add the OSD picker to the activity, a suppression setting on pages/controllers, and the three clone fields. The global setting can start in Code. Include references in rename, delete, and config validation, and keep OSD controllers out of ordinary activity landing pickers. Fork maintenance risk is accepted; posting upstream is not a prerequisite.
3. **Regression probe:** use the built engine, a self-contained fixture, a stubbed HA socket, and a 350×582 viewport. Assert outgoing command targets and services, not just the presence of the dial. Cover the starter's bound keys, default audio, ARC command/readout split, bare media-player detail and repeats, mute, unknown level, non-audio remaps, selection precedence and suppression, timeout renewal, same-screen repaint, real navigation, Back and TV D-pad replay, and scroll/focus/claim restoration. Check clone assignment survives save and rename; deletion refuses while referenced.

Deferred: composited overlays and effects, alternative meter styles, group-member readouts, and on-screen controls opening the OSD.
