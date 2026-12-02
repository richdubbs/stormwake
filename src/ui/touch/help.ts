/** What each on-screen driving control does, for the pause menu and the settings CONTROLS page. */
export const TOUCH_HELP: readonly (readonly [string, string])[] = [
  ['Steer', 'Slide on the left bar'],
  ['Boost', 'Hold the BOOST button'],
  ['Jump', 'Hold JUMP, let go to launch'],
  ['Brake', 'Hold BRAKE'],
  ['Camera', 'Tap; hold to look back'],
  ['Reset', 'Hold RESET'],
  ['Air pitch', 'Drag up / down while airborne'],
];

/**
 * Loading tips whose wording names a key or a pad button, rewritten for the on-screen controls, by tip index
 * (see LOADING_TIPS in ui/art/titleLogic.ts). The loading screen uses them while the player is on touch.
 */
export const LOADING_TIPS_TOUCH: Readonly<Record<number, string>> = {
  0: 'SUPER START: hold BRAKE before the 3, let go as the 3 fades, BRAKE again as the 2 fades, then let go through GO.',
  9: 'Drifted off the line? Hold RESET to snap back to the spline at 25 kt.',
};

/** The tip to show at `index`: the touch wording where there is one and the player is on touch. */
export function loadingTip(tips: readonly string[], index: number, touch: boolean): string {
  if (tips.length === 0) return '';
  const i = ((index % tips.length) + tips.length) % tips.length;
  return (touch ? LOADING_TIPS_TOUCH[i] : undefined) ?? tips[i] ?? '';
}
