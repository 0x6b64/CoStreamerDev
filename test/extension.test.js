// Runs the VS Code extension against a stand-in for VS Code.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import Module, { createRequire } from 'node:module';
import { wait } from './helpers.js';
const { getToken } = await import('../shared/home.js');

test('reports opened files and what changed on save, but never private files', async (t) => {
  const token = getToken();
  const got = [];
  const server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { got.push({ token: req.headers['x-narrator-token'], ...JSON.parse(b) }); res.end('{}'); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  process.env.NARRATOR_TRACKER_PORT = String(server.address().port);

  const on = {};
  const event = (name) => (fn) => { on[name] = fn; return { dispose() {} }; };
  const doc = (file, text) => ({ uri: { scheme: 'file', fsPath: `/w/${file}`, toString: () => file }, getText: () => text });
  const vscode = {
    workspace: { textDocuments: [doc('a.js', 'one\ntwo\nthree')], asRelativePath: (u) => u.toString(), getWorkspaceFolder: () => ({ name: 'w' }), onDidOpenTextDocument: event('opened'), onDidCloseTextDocument: event('closed'), onDidSaveTextDocument: event('save') },
    window: { state: { focused: true }, activeTerminal: { processId: Promise.resolve(42) }, tabGroups: { activeTabGroup: {}, onDidChangeTabs: event('tabs'), onDidChangeTabGroups: event('groups') }, onDidChangeActiveTextEditor: event('editor'), onDidChangeTextEditorSelection: event('select'), onDidChangeActiveTerminal: event('terminal'), onDidChangeWindowState: event('window') },
    languages: { onDidChangeDiagnostics: event('problems'), getDiagnostics: () => [] }, DiagnosticSeverity: { Error: 0, Warning: 1 },
    tasks: { onDidEndTaskProcess: event('task') }, debug: { onDidStartDebugSession: event('debug1'), onDidTerminateDebugSession: event('debug2') },
  };
  const load = Module._load;
  Module._load = (id, ...rest) => (id === 'vscode' ? vscode : load(id, ...rest));
  const extension = createRequire(import.meta.url)('../vscode-extension/extension.js');
  Module._load = load;
  const context = { subscriptions: [] };
  extension.activate(context);
  t.after(() => context.subscriptions.forEach((s) => s.dispose()));

  on.save(doc('.env', 'KEY=1'));
  on.editor({ document: doc('.env.local', '') });
  on.editor({ document: doc('a.js', '') });
  on.save(doc('a.js', 'one\n2\n2.5\nthree'));
  await wait(() => got.some((g) => g.type === 'save') && got.some((g) => g.type === 'surface') && got.some((g) => g.type === 'open'));
  const save = got.find((g) => g.type === 'save');
  assert.deepEqual([save.file, save.added, save.removed, save.lines], ['a.js', 2, 1, ['2', '2.5']]);
  assert.equal(save.token, token);
  assert.equal(got.find((g) => g.type === 'surface').shellPid, 42);
  assert.ok(!JSON.stringify(got).includes('.env'));
});
