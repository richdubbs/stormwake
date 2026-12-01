/** Small menu-flow rules of the App that need no renderer. */
import type { PlayableTrackId, TrackId } from '../core/types';

/** NEXT TRACK: the next playable course in catalog order, wrapping round. */
export function nextCourse(
  catalog: readonly { readonly id: TrackId; readonly playable: boolean }[], current: PlayableTrackId,
): PlayableTrackId {
  const here = catalog.findIndex((t) => t.id === current);
  for (let i = 1; i <= catalog.length; i++) {
    const t = catalog[(Math.max(0, here) + i) % catalog.length]!;
    if (t.playable) return t.id as PlayableTrackId;
  }
  return current;
}

interface DropEvent {
  readonly dataTransfer?: { readonly types?: ArrayLike<string> } | null;
  preventDefault(): void;
}

/**
 * A file dropped anywhere must never make the browser leave the game. The music controls take audio drops on the
 * screens that show them; this only cancels the browser's own handling, and loads nothing.
 */
export function installAudioDropGuard(target: {
  addEventListener(type: string, listener: (e: Event) => void): void;
}): void {
  const guard = (e: Event): void => {
    const types = (e as unknown as DropEvent).dataTransfer?.types;
    if (types && Array.from(types).includes('Files')) e.preventDefault();
  };
  target.addEventListener('dragover', guard);
  target.addEventListener('drop', guard);
}
