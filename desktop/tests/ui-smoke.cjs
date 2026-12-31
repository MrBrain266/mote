// Run with: MOTE_TEST_PYTHON=/path/to/venv/python npm run test:ui
const { app, BrowserWindow, dialog } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mote-ui-'));
process.env.MOTE_HOME = directory;
const daemon = spawn(process.env.MOTE_TEST_PYTHON || 'python', ['-m', 'mote', 'daemon'], {
  env: process.env, stdio: 'ignore', windowsHide: true,
});
const { rpc } = require('../dist/rpc.js');
require('../dist/main.js');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await delay(40);
  }
  throw new Error('UI condition timed out');
}
app.whenReady().then(async () => {
  let window;
  try {
    await until(async () => { try { await rpc('status', {}); return true; } catch { return false; } });
    window = BrowserWindow.getAllWindows()[0];
    const js = source => window.webContents.executeJavaScript(source);
    await until(() => js("!!window.mote && !!document.getElementById('new-memory')"));
    assert.equal(await js("typeof require"), 'undefined');
    const fill = values => js(`for (const [id, value] of Object.entries(${JSON.stringify(values)})) {
      const node = document.getElementById(id); node.value = value;
      node.dispatchEvent(new Event('input', {bubbles:true}));
    }`);
    await js("document.getElementById('new-memory').click()");
    await until(() => js("!document.getElementById('editor').hidden"));
    await fill({'title': 'Local memory, by design', 'memory-id': 'mote/decisions/local-first',
      'summary': 'Keep durable memories in SQLite. Let agents retrieve small summaries before reading the full context.',
      'body': '# A small, durable memory\n\nThe daemon owns the database. The desktop window is optional.\n\n## Why this matters\n\n- Agents can recall context without loading the whole library.\n- Human edits and agent writes share the same version checks.\n- Closing the window never interrupts an agent.\n\nUse the summary to decide what to read. Keep the detail for when it matters.',
      'kind': 'decision', 'tags': 'architecture, durable', 'source': 'Mote / design notes'});
    await js("document.getElementById('editor').requestSubmit()");
    await until(() => js("document.getElementById('save-state').textContent === 'Saved locally' && !document.getElementById('save').disabled"));
    assert.equal((await rpc('read', {id:'mote/decisions/local-first'})).version, 1);

    await fill({body:'A human edit in progress.'});
    dialog.showMessageBox = async () => ({response:0, checkboxChecked:false});
    await js("document.getElementById('new-memory').click()");
    assert.equal(await js("document.getElementById('body').value"), 'A human edit in progress.');
    const original = await rpc('read', {id:'mote/decisions/local-first'});
    await rpc('write', {id:original.id, title:original.title, summary:original.summary,
      body:original.body, kind:original.kind, tags:original.tags, source:original.source, version:1});
    await js("document.getElementById('editor').requestSubmit()");
    await until(() => js("document.getElementById('notice').textContent.includes('version conflict') && !document.getElementById('save').disabled"));
    assert.equal(await js("document.getElementById('body').value"), 'A human edit in progress.');
    dialog.showMessageBox = async () => ({response:1, checkboxChecked:false});
    await js("document.getElementById('reload-memory').click()");
    await until(() => js("document.getElementById('revision').textContent === 'VERSION 2' && !document.getElementById('save').disabled"));

    await js("document.getElementById('archive-memory').click()");
    await until(async () => (await rpc('status', {})).archived === 1);
    await until(() => js("!document.getElementById('archive-view').disabled"));
    await js("document.getElementById('archive-view').click()");
    await until(() => js("document.querySelector('.memory-card') !== null && document.getElementById('view-label').textContent === 'Archive'"));
    await js("document.querySelector('.memory-card').click()");
    await until(() => js("document.getElementById('archive-memory').textContent === 'Restore' && !document.getElementById('archive-memory').disabled"));
    await js("document.getElementById('archive-memory').click()");
    await until(async () => (await rpc('status', {})).active === 1);
    await until(() => js("!document.getElementById('active-view').disabled"));
    await js("document.getElementById('active-view').click()");
    await until(() => js("document.getElementById('view-label').textContent === 'All memories'"));

    for (const entry of [
      ['mote/facts/progressive-retrieval','Read less. Remember more.','Summaries are the index. Full bodies are fetched only when a task needs them.','fact'],
      ['mote/tasks/next-session','Pick up where you left off','Start the next session by searching the project scope, then read relevant decisions.','task'],
      ['mote/notes/memory-shape','What makes a good memory?','One durable idea, a useful summary, and a source. Small enough to find, specific enough to trust.','note'],
      ['mote/decisions/versions','Safe to work together','Every update includes the version it read. Conflicts preserve the newer saved memory.','decision'],
    ]) await rpc('write', {id:entry[0],title:entry[1],summary:entry[2],body:entry[2],kind:entry[3]});
    await js("document.getElementById('refresh').click()");
    await until(() => js("document.querySelectorAll('.memory-card').length === 5"));
    await js("document.querySelector('[data-id=\"mote/decisions/local-first\"]').click()");
    await until(() => js("document.getElementById('memory-id').value === 'mote/decisions/local-first' && !document.getElementById('save').disabled"));

    await js("document.getElementById('context-open').click(); document.getElementById('context-build').click()");
    await until(() => js("!document.getElementById('context-copy').disabled"));
    const bundle = await js("document.getElementById('context-output').textContent");
    assert.ok(Buffer.byteLength(bundle) <= 2000);
    assert.equal(JSON.parse(bundle).memories.length, 5);
    await js("document.getElementById('context-dialog').close()");
    await delay(200); // Let Chromium paint after removing the dialog backdrop.
    if (process.env.MOTE_SCREENSHOT) fs.writeFileSync(process.env.MOTE_SCREENSHOT, (await window.webContents.capturePage()).toPNG());
    console.log('PASS: sandbox, create, save, dirty guard, conflict preservation, reload, archive, restore, context, renderer.');
    await window.webContents.executeJavaScript("window.mote.dirty(false)");
    app.quit();
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
app.on('will-quit', () => {
  if (process.platform === 'win32') {
    // Kill a possible Windows venv redirector child as well.
    require('node:child_process').spawnSync('taskkill', ['/pid', String(daemon.pid), '/t', '/f'], {windowsHide:true, stdio:'ignore'});
  } else daemon.kill();
  // The test owns this unique directory; never touch the user's configured library.
  if (process.platform === 'win32') fs.rmSync(directory, {recursive:true, force:true, maxRetries:5, retryDelay:100});
});
