// Takes a picture of the camera page in a hidden window. The page is opened for
// each picture and closed right after, so nothing watches between pictures.
import { BrowserWindow, session, systemPreferences } from 'electron';

const WIDTH = 1280;
const HEIGHT = 720;
const LOAD_MS = 20_000;
const SETTLE_MS = 5000; // the page hides its controls after 4 seconds, and a camera that just woke up is dark

// Waits for a video or a picture stream; pages that draw the feed some other way are taken as they are.
const FEED_READY = `new Promise((done) => {
  const end = Date.now() + 5000;
  const check = () => {
    const ready = [...document.querySelectorAll('video')].some((v) => v.readyState >= 2 && v.videoWidth)
      || [...document.images].some((i) => i.naturalWidth >= 160);
    if (ready || Date.now() > end) done(); else setTimeout(check, 100);
  };
  check();
})`;

function cameraSession(origin) {
  const own = session.fromPartition('persist:camera');
  const allowed = (permission, url) => {
    try { return permission === 'media' && new URL(url).origin === origin; } catch { return false; }
  };
  own.setPermissionCheckHandler((_, permission, from) => allowed(permission, from));
  own.setPermissionRequestHandler(async (_, permission, answer, details) => {
    if (!allowed(permission, details.requestingUrl)) { answer(false); return; }
    try { answer(process.platform !== 'darwin' || await systemPreferences.askForMediaAccess('camera')); } catch { answer(false); }
  });
  return own;
}

function cameraWindow(url, options, webPreferences) {
  const { origin } = new URL(url);
  const win = new BrowserWindow({ width: WIDTH, height: HEIGHT, useContentSize: true, ...options,
    webPreferences: { session: cameraSession(origin), autoplayPolicy: 'no-user-gesture-required', ...webPreferences } });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, to) => { if (new URL(to).origin !== origin) event.preventDefault(); });
  return win;
}

/** A visible window for choosing the camera and framing. The page saves both, and pictures share its storage and shape. */
export function openCameraView(url) {
  const win = cameraWindow(url, { title: 'Camera view', minWidth: 480 });
  win.setAspectRatio(WIDTH / HEIGHT);
  win.loadURL(url).catch(() => {
    if (!win.isDestroyed()) win.loadURL(`data:text/plain,${encodeURIComponent(`Can't open ${url}. Start the camera page, then open this window again.`)}`);
  });
  return win;
}

/** Resolves to a JPEG as base64. The picture is never written to disk here. */
export async function takePicture(url, { signal } = {}) {
  signal?.throwIfAborted();
  const { host } = new URL(url);
  const win = cameraWindow(url, { show: false }, { offscreen: true, backgroundThrottling: false });
  const page = win.webContents;

  let giveUp;
  const stopped = new Promise((_, reject) => { giveUp = reject; });
  stopped.catch(() => {});
  const onAbort = () => giveUp(new Error('Paused'));
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => giveUp(new Error(`The camera page at ${host} took too long`)), LOAD_MS);
  const take = async () => {
    let status = 0;
    page.on('did-navigate', (_, __, code) => { status = code; });
    try { await page.loadURL(url); } catch { throw new Error(`Can't open the camera page at ${host}. Is it running?`); }
    if (status >= 400) throw new Error(`The camera page at ${host} answered with error ${status}`);
    await page.executeJavaScript(FEED_READY);
    await new Promise((r) => setTimeout(r, SETTLE_MS));
    const image = await page.capturePage();
    if (image.isEmpty()) throw new Error(`The picture of ${host} came out empty`);
    return image.resize({ width: WIDTH }).toJPEG(80).toString('base64');
  };
  const work = take();
  work.catch(() => {}); // closing the window early makes it fail after we stopped listening
  try {
    return await Promise.race([work, stopped]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    win.destroy();
  }
}
