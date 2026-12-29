// Goals in the real world, written as "camera: practice cursive". Progress on
// them is only visible in pictures of the camera page.
const MARK = /^\s*camera\s*:\s*/i;

/** What to do in front of the camera, or null for an ordinary goal. */
export function cameraTask(text) {
  return MARK.test(text ?? '') ? text.replace(MARK, '').trim() || null : null;
}

export const cameraTasks = (goals) => goals.filter((g) => g.status === 'active').map((g) => cameraTask(g.text)).filter(Boolean);
