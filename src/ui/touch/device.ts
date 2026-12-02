/**
 * Phone-only browser services, each behind a feature check and a try/catch: screen wake lock during a race,
 * fullscreen (from a tap), landscape lock (only works in fullscreen, on Android), and the iOS "add to home screen"
 * standalone flag. None of them is required: a browser without one simply plays without it.
 * Note: the wake lock and the sensors need a secure context (https or localhost); plain http on a LAN address has neither.
 */

interface WakeLockSentinelLike { release(): Promise<void>; addEventListener?(type: string, fn: () => void): void }
interface WakeLockApi { request(type: 'screen'): Promise<WakeLockSentinelLike> }

/** Keeps the screen on while `wanted` is true. `acquire()` is safe to call any number of times. */
export class WakeLockHolder {
  private sentinel: WakeLockSentinelLike | null = null;
  private wanted = false;
  private pending = false;

  constructor(private readonly win: Window, private readonly doc: Document) {
    this.doc.addEventListener('visibilitychange', this.onVisible);
  }

  private api(): WakeLockApi | null {
    const w = (this.win.navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
    return w && typeof w.request === 'function' ? w : null;
  }

  get supported(): boolean { return this.api() !== null; }
  get held(): boolean { return this.sentinel !== null; }

  acquire(): void {
    this.wanted = true;
    void this.take();
  }

  release(): void {
    this.wanted = false;
    const s = this.sentinel;
    this.sentinel = null;
    if (s) void s.release().catch(() => undefined);
  }

  dispose(): void {
    this.release();
    this.doc.removeEventListener('visibilitychange', this.onVisible);
  }

  private readonly onVisible = (): void => {
    // the browser drops the lock when the page is hidden: take it again when the race is still on
    if (this.wanted && !this.doc.hidden && !this.sentinel) void this.take();
  };

  private async take(): Promise<void> {
    const api = this.api();
    if (!api || this.sentinel || this.pending || this.doc.hidden) return;
    this.pending = true;
    try {
      const s = await api.request('screen');
      if (!this.wanted) { void s.release().catch(() => undefined); return; }
      this.sentinel = s;
      s.addEventListener?.('release', () => { if (this.sentinel === s) this.sentinel = null; });
    } catch {
      // not allowed (battery saver, no secure context): play on
    } finally {
      this.pending = false;
    }
  }
}

interface FullscreenDoc { fullscreenElement?: Element | null; webkitFullscreenElement?: Element | null; fullscreenEnabled?: boolean; webkitFullscreenEnabled?: boolean }
interface FullscreenEl { requestFullscreen?: (o?: { navigationUI?: 'hide' }) => Promise<void>; webkitRequestFullscreen?: () => void }

export function fullscreenAvailable(doc: Document): boolean {
  const d = doc as unknown as FullscreenDoc;
  const el = doc.documentElement as unknown as FullscreenEl;
  return (d.fullscreenEnabled === true || d.webkitFullscreenEnabled === true)
    && (typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function');
}

export function isFullscreen(doc: Document): boolean {
  const d = doc as unknown as FullscreenDoc;
  return !!(d.fullscreenElement ?? d.webkitFullscreenElement);
}

/** Must be called from a tap. Resolves true when the page went fullscreen. Also tries to lock landscape. */
export async function enterFullscreen(win: Window, doc: Document): Promise<boolean> {
  const el = doc.documentElement as unknown as FullscreenEl;
  try {
    if (typeof el.requestFullscreen === 'function') await el.requestFullscreen({ navigationUI: 'hide' });
    else if (typeof el.webkitRequestFullscreen === 'function') el.webkitRequestFullscreen();
    else return false;
  } catch {
    return false;
  }
  try {
    const so = win.screen?.orientation as (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined;
    if (so && typeof so.lock === 'function') await so.lock('landscape');
  } catch {
    // iOS and desktop browsers refuse: the prompt to turn the phone is the fallback
  }
  return true;
}

export async function exitFullscreen(doc: Document): Promise<void> {
  try {
    const d = doc as unknown as { exitFullscreen?: () => Promise<void>; webkitExitFullscreen?: () => void };
    if (typeof d.exitFullscreen === 'function') await d.exitFullscreen();
    else d.webkitExitFullscreen?.();
  } catch { /* ignore */ }
}

/** Launched from the home screen (iOS `navigator.standalone`, or display-mode: standalone / fullscreen). */
export function isStandalone(win: Window): boolean {
  const nav = win.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  try {
    return typeof win.matchMedia === 'function'
      && (win.matchMedia('(display-mode: standalone)').matches || win.matchMedia('(display-mode: fullscreen)').matches);
  } catch {
    return false;
  }
}
