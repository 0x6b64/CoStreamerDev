const vscode = require('vscode');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const HOME = process.env.NARRATOR_HOME || path.join(os.homedir(), '.stream-narrator');
const PORT = Number(process.env.NARRATOR_TRACKER_PORT) || 47800;
const PRIVATE_FILES = /(^|[\\/])(\.env[^\\/]*|\.netrc|\.npmrc|id_[a-z0-9]+|[^\\/]*\.(pem|key|p12|pfx)|[^\\/]*(secret|credential)[^\\/]*)$/i;
const MAX_SIZE = 500_000;
const READING_AFTER_MS = 20_000;

function send(event) {
  let token;
  try { token = fs.readFileSync(path.join(HOME, 'auth-header'), 'utf8').trim().split(': ')[1]; } catch { return; }
  const body = JSON.stringify(event);
  const req = http.request({ host: '127.0.0.1', port: PORT, path: '/v1/collect/editor', method: 'POST', timeout: 2000,
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-narrator-token': token } }, (res) => res.resume());
  req.on('timeout', () => req.destroy());
  req.on('error', () => {}); // The narrator isn't running. Nothing to do.
  req.end(body);
}

/** The changed block between two versions: everything but the shared start and end. */
function changedLines(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const added = b.slice(start, b.length - end);
  return { added: added.length, removed: a.length - end - start, lines: added.map((l) => l.trim()).filter(Boolean).slice(0, 8) };
}

const isTracked = (doc) => doc.uri.scheme === 'file' && !PRIVATE_FILES.test(doc.uri.fsPath);
const describe = (doc) => ({ file: vscode.workspace.asRelativePath(doc.uri, false), project: vscode.workspace.getWorkspaceFolder(doc.uri)?.name });

function activate(context) {
  const saved = new Map();
  const remember = (doc) => { if (isTracked(doc)) { const text = doc.getText(); if (text.length < MAX_SIZE) saved.set(doc.uri.toString(), text); } };
  let area = 'idle';
  let areaTimer;
  let lastSurface = '';
  let lastProblems = '0/0';
  let problemsTimer;

  // Where the person is looking, so an agent's result is only revealed once they return to it.
  async function reportSurface() {
    if (!vscode.window.state.focused) return;
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const label = `${tab?.input?.viewType || ''} ${tab?.input?.viewType ? tab.label : ''}`.toLowerCase();
    const view = ['claude', 'codex', 'antigravity'].find((name) => label.includes(name)) || null;
    const shellPid = (await vscode.window.activeTerminal?.processId) || null;
    const surface = { type: 'surface', view, area, shellPid };
    const key = JSON.stringify(surface);
    if (key !== lastSurface) { lastSurface = key; send(surface); }
  }
  function setArea(next) {
    clearTimeout(areaTimer);
    if (next === 'editor') areaTimer = setTimeout(() => setArea('idle'), READING_AFTER_MS);
    if (next !== area) { area = next; reportSurface(); }
  }

  vscode.workspace.textDocuments.forEach(remember);
  reportSurface();

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(remember),
    vscode.workspace.onDidCloseTextDocument((doc) => saved.delete(doc.uri.toString())),
    vscode.window.onDidChangeActiveTextEditor((editor) => { if (editor && isTracked(editor.document)) send({ type: 'open', ...describe(editor.document) }); }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!isTracked(doc)) return;
      const before = saved.get(doc.uri.toString());
      remember(doc);
      const change = before === undefined ? {} : changedLines(before, doc.getText());
      if (change.added === 0 && change.removed === 0) return;
      send({ type: 'save', ...describe(doc), ...change });
    }),
    vscode.window.onDidChangeTextEditorSelection((e) => { if (e.kind) setArea('editor'); }),
    vscode.window.onDidChangeActiveTerminal(() => { setArea('terminal'); reportSurface(); }),
    vscode.window.onDidChangeWindowState(() => { lastSurface = ''; reportSurface(); }),
    vscode.window.tabGroups.onDidChangeTabs(reportSurface),
    vscode.window.tabGroups.onDidChangeTabGroups(reportSurface),
    vscode.languages.onDidChangeDiagnostics(() => {
      clearTimeout(problemsTimer);
      problemsTimer = setTimeout(() => {
        const all = vscode.languages.getDiagnostics().flatMap(([, list]) => list);
        const errors = all.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length;
        const warnings = all.filter((d) => d.severity === vscode.DiagnosticSeverity.Warning).length;
        const key = `${errors}/${warnings}`;
        if (key !== lastProblems) { lastProblems = key; send({ type: 'problems', errors, warnings }); }
      }, 5000);
    }),
    vscode.tasks.onDidEndTaskProcess((e) => send({ type: 'task', name: e.execution.task.name, exitCode: e.exitCode })),
    vscode.debug.onDidStartDebugSession((s) => send({ type: 'debug', name: s.name, state: 'started' })),
    vscode.debug.onDidTerminateDebugSession((s) => send({ type: 'debug', name: s.name, state: 'stopped' })),
    { dispose: () => { clearTimeout(areaTimer); clearTimeout(problemsTimer); } },
  );
}

module.exports = { activate, deactivate() {}, changedLines, PRIVATE_FILES };
