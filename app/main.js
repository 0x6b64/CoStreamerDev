import { app, BrowserWindow, globalShortcut, screen, shell } from 'electron';
import { CAMERA_URL, jsonStore, TRACKER_PORT } from '../shared/home.js';
import { startTracker } from '../tracker/server.js';
import { startNarrator } from '../narrator/service.js';
import { openCameraView, takePicture } from './camera.js';

const PAUSE_KEYS = 'Control+Alt+M';
let base;
let widget;
let panel;
let cameraView;
let services = [];
const place = jsonStore('window.json', {});

function guard(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === `${base}/panel`) openPanel();
    else if (url === `${base}/camera`) openCamera();
    else if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(`${base}/`)) event.preventDefault(); });
}

function openWidget() {
  const { workArea } = screen.getPrimaryDisplay();
  const size = { width: 400, height: 440 };
  const saved = place.get();
  const visible = saved.width && screen.getAllDisplays().some(({ workArea: a }) => saved.x + 60 > a.x && saved.x < a.x + a.width - 60 && saved.y >= a.y - 5 && saved.y < a.y + a.height - 60);
  const bounds = visible ? saved : { ...size, x: workArea.x + workArea.width - size.width - 24, y: workArea.y + workArea.height - size.height - 24 };
  widget = new BrowserWindow({ ...bounds, minWidth: 300, minHeight: 220, frame: false, transparent: true, hasShadow: false, resizable: true, fullscreenable: false, skipTaskbar: true, title: 'Stream Narrator widget' });
  widget.setAlwaysOnTop(true, 'screen-saver');
  widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  widget.on('close', () => place.set(widget.getBounds()));
  widget.on('closed', () => { widget = null; });
  guard(widget);
  widget.loadURL(`${base}/widget?desktop`);
}

function openPanel() {
  if (panel) { panel.show(); panel.focus(); return; }
  panel = new BrowserWindow({ width: 980, height: 820, minWidth: 420, title: 'Stream Narrator', backgroundColor: '#FBEFF3' });
  panel.on('closed', () => { panel = null; });
  guard(panel);
  panel.loadURL(`${base}/panel`);
}

function openCamera() {
  if (cameraView) { cameraView.show(); cameraView.focus(); return; }
  cameraView = openCameraView(CAMERA_URL);
  cameraView.on('closed', () => { cameraView = null; });
}

async function start() {
  try {
    services.push(await startTracker());
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    console.log('Using the tracker that is already running.');
  }
  const narrator = await startNarrator({ trackerPort: TRACKER_PORT, camera: (options) => takePicture(CAMERA_URL, options) });
  services.push(narrator);
  base = `http://127.0.0.1:${narrator.port}`;
  openWidget();
  openPanel();
  const ok = globalShortcut.register(PAUSE_KEYS, () => narrator.narrator.setPaused(!narrator.narrator.paused));
  if (!ok) console.error('Another app already uses Control+Option+M, so the pause shortcut is off.');
  console.log(`Stream Narrator is running.\n  Control panel: ${base}/panel\n  For OBS:       ${base}/widget`);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (base) { if (!widget) openWidget(); openPanel(); } });
  app.on('activate', () => { if (base) { if (!widget) openWidget(); openPanel(); } });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => { if (widget) place.set(widget.getBounds()); for (const s of services) s.close(); services = []; });
  app.whenReady().then(start).catch((error) => {
    console.error(error.code === 'EADDRINUSE' ? 'Port 47801 is in use. Is the narrator already running?' : error);
    app.exit(1);
  });
}
