import { App } from './app/App';
import { installDebug } from './app/debug';

const container = document.getElementById('app');
const uiRoot = document.getElementById('ui');
const params = new URLSearchParams(location.search);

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
  App.boot({ container, uiRoot, forceWebGL: params.get('webgl') === '1' })
    .then((app) => {
      if (params.has('debug')) installDebug(app);
      (window as unknown as { __ready?: boolean }).__ready = true;
    })
    .catch(showFatal);
}
