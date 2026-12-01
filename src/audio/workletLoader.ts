/** Loads the AudioWorklet modules. The `new URL(literal, import.meta.url)` form is what makes Vite emit them in a production build. */

export interface WorkletSupport { engine: boolean; music: boolean; limiter: boolean; acid: boolean }

export async function loadWorklets(ctx: BaseAudioContext): Promise<WorkletSupport> {
  const out: WorkletSupport = { engine: false, music: false, limiter: false, acid: false };
  const aw = (ctx as { audioWorklet?: AudioWorklet }).audioWorklet;
  if (!aw) {
    console.warn('[audio] AudioWorklet unavailable (insecure context or old browser): using the reduced fallback synth, no music.');
    return out;
  }
  const add = async (name: string, url: URL): Promise<boolean> => {
    try { await aw.addModule(url.href); return true; }
    catch (err) { console.warn(`[audio] failed to load worklet ${name}:`, err); return false; }
  };
  const [engine, music, limiter, acid] = await Promise.all([
    add('boat-engine', new URL('./boat-engine-worklet.js', import.meta.url)),
    add('music', new URL('./music-worklet.js', import.meta.url)),
    add('limiter', new URL('./master-limiter-worklet.js', import.meta.url)),
    add('acid', new URL('./acid-worklet.js', import.meta.url)),
  ]);
  out.engine = engine; out.music = music; out.limiter = limiter; out.acid = acid;
  return out;
}
