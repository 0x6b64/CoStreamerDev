const token = document.querySelector('meta[name=token]').content;

export async function api(method, url, body = {}) {
  const response = await fetch(url, { method, headers: { 'content-type': 'application/json', 'x-narrator-token': token }, body: JSON.stringify(body) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'That did not work');
  return value;
}

export function live(onView, onLost) {
  const source = new EventSource('/live');
  source.onmessage = (e) => onView(JSON.parse(e.data));
  source.onopen = () => onLost(false);
  source.onerror = () => onLost(true);
}

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export const clock = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** The chat message a remark answers, if any. */
export const heard = (remark) => (remark.heard ? [el('q', { className: 'heard', textContent: `${remark.heard.viewer}: ${remark.heard.text}` })] : []);
