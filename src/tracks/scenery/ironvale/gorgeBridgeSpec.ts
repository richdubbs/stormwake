/**
 * Shared numbers for the Ironvale freight rail bridge. Pure data (no three.js): imported by the gorge set-piece
 * (ironvale/gorgeBridge.ts) and by the gameplay-prop builders (dynamic/obstacles.ts pylon foot and wreck) so the
 * animated bridge, the pylon feet and the aftermath wreckage always agree.
 *
 * Bridge-local frame (used by every gorge bridge builder): origin on the water at the bridge centre
 * (main s = BRIDGE.s, u = 0), +X = RIGHT of travel (= +u), +Y up, -Z = direction of travel. A Group placed at
 * `ctx.frame(0, BRIDGE.s)` with `rotation.y = frame.yaw` converts it to world space.
 */
export const BRIDGE = {
  /** Main-spline distance of the bridge centre (spec: 2,780 m). */
  s: 2780,
  /** Rail-bed height above the water (spec: deck 24 m over the river). */
  deckY: 24,
  /** Lateral offset of both pylons (the layout's `pier` obstacles). */
  pylonU: 31,
  /** The concrete pylon foot (the `pier` obstacle visual) ends here; the riveted steel tower starts on its cap. */
  footTop: 9.5,
  /** Top of the steel towers (cable saddles). */
  towerTop: 36.8,
  /** Deck width across the direction of travel. */
  deckWidth: 12,
  /** Catastrophe id in layout.catastrophes. */
  catastropheId: 'bridgeCollapse',
  /** Number of independently falling deck sections. */
  sections: 6,
} as const;

/** True when the layout carries the rail-bridge catastrophe, i.e. the gorge module owns the pylon steel above the foot. */
export function layoutHasRailBridge(catastrophes: ReadonlyArray<{ id: string; kind: string }>): boolean {
  return catastrophes.some((c) => c.id === BRIDGE.catastropheId && c.kind === 'bridge');
}
