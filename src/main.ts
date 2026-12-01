import { App } from './app/App';
import { installDebug } from './app/debug';
import { readHostFragment } from './app/netViews';
import { parseKnobOffList, setExtremeKnobOverride } from './core/quality';
import { TRACK_BY_ID } from './tracks/trackCatalog';

const container = document.getElementById('app');
const uiRoot = document.getElementById('ui');
const params = new URLSearchParams(location.search);
const debug = params.has('debug');
// The host server opens the game as '#host=<key>'. The key is a secret: it leaves the address bar (and the history
// entry) before anything else happens, and from then on it is only held in memory.
const hostPage = readHostFragment(location.hash);
if (hostPage.present) history.replaceState(history.state, '', location.pathname + location.search);

if (debug) {
  // ?xoff=spray,farView (or all) replaces the list of HIGH QUALITY extras that are off, to measure one at a time.
  setExtremeKnobOverride(parseKnobOffList(params.get('xoff')));
  // ?unlock opens the card of the unreleased course for this page load only; the catalog in the code stays locked.
  if (params.has('unlock')) TRACK_BY_ID.synesthesia.playable = true;
}

function showFatal(error: unknown): void {
  console.error(error);
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;display:grid;place-content:center;padding:24px;text-align:center;'
    + 'font:16px/1.5 system-ui,sans-serif;color:#eaf6ff;background:#02060b;z-index:1000';
  const title = document.createElement('h1');
  title.textContent = 'STORMWAKE could not start';
  const detail = document.createElement('p');
  detail.textContent = error instanceof Error ? error.message : String(error);
  const hint = document.createElement('p');
  hint.textContent = 'It needs a browser with WebGPU (or WebGL2) and hardware acceleration turned on.';
  box.append(title, detail, hint);
  document.body.appendChild(box);
}

if (container && uiRoot) {
  App.boot({
    container, uiRoot, forceWebGL: params.get('webgl') === '1', safe: params.get('safe') === '1',
    trackTimestamp: debug && params.has('gputime'),
  })
    .then((app) => {
      if (hostPage.present) app.openHostPage(hostPage.key);
      if (debug) installDebug(app);
      (window as unknown as { __ready?: boolean }).__ready = true;
    })
    .catch(showFatal);
}
