const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => element<HTMLInputElement>(id);
const editor = element<HTMLFormElement>('editor');
let selected: MemoryRecord | null = null;
let dirty = false;
let archived = false;
let nextOffset: number | null = null;
let searchGeneration = 0;
let openGeneration = 0;
let busy = false;
let bundle = '';

function notify(message = '') {
  element('notice').textContent = message;
  element('notice').hidden = !message;
}
function failure(error: unknown) { notify(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error)); }
function setDirty(value: boolean) {
  dirty = value;
  void window.mote.dirty(value);
  element('save-state').textContent = value ? 'Unsaved changes' : 'Saved locally';
}
async function canLeave() { return !dirty || await window.mote.discard(); }
function updateCounts() {
  element('summary-count').textContent = `${input('summary').value.length} / 240`;
  element('body-count').textContent = `${input('body').value.length.toLocaleString()} characters`;
  element('editor-kind').textContent = input('kind').value.toUpperCase();
}
function setBusy(value: boolean) {
  busy = value;
  editor.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLTextAreaElement | HTMLSelectElement>('input,textarea,button,select').forEach(node => node.disabled = value);
  input('memory-id').readOnly = !!selected;
  for (const id of ['new-memory', 'active-view', 'archive-view']) element<HTMLButtonElement>(id).disabled = value;
}
async function updateStatus() {
  try {
    const counts = await window.mote.call<{active: number; archived: number}>('status');
    element('active-count').textContent = String(counts.active);
    element('archive-count').textContent = String(counts.archived);
    element('connection-dot').classList.add('online');
    element('connection-label').textContent = 'Daemon connected';
    return true;
  } catch (error) {
    element('connection-dot').classList.remove('online');
    element('connection-label').textContent = 'Offline · Retry';
    failure(error); return false;
  }
}
function card(memory: MemorySummary) {
  const button = document.createElement('button');
  button.className = 'memory-card' + (memory.id === selected?.id ? ' selected' : '');
  button.dataset.id = memory.id;
  const top = document.createElement('div'); top.className = 'card-top';
  const kind = document.createElement('span'); kind.className = `kind ${memory.kind}`; kind.textContent = memory.kind.toUpperCase();
  const date = document.createElement('span'); date.className = 'card-date';
  date.textContent = new Date(memory.updated_at).toLocaleDateString(undefined, {month:'short', day:'numeric'});
  top.append(kind, date); button.append(top);
  for (const [className, text] of [['card-title', memory.title], ['card-summary', memory.summary], ['card-id', memory.id]]) {
    const span = document.createElement('span'); span.className = className; span.textContent = text; button.append(span);
  }
  button.onclick = () => { void openMemory(memory.id); };
  return button;
}
async function refresh(append = false) {
  const generation = ++searchGeneration;
  try {
    const result = await window.mote.call<{items: MemorySummary[]; next_offset: number | null}>('search', {
      query: input('search').value, scope: input('scope').value, limit: 30, offset: append ? nextOffset || 0 : 0, archived,
    });
    if (generation !== searchGeneration) return;
    if (!append) element('results').replaceChildren();
    element('results').append(...result.items.map(card));
    nextOffset = result.next_offset;
    element('more').hidden = nextOffset === null;
    element('empty-list').hidden = !!element('results').children.length;
    element('result-count').textContent = `${element('results').children.length}${nextOffset !== null ? '+' : ''} MEMORIES`;
  } catch (error) { failure(error); }
  if (generation === searchGeneration) await updateStatus();
}
function showRecord(record: MemoryRecord | null) {
  selected = record;
  editor.hidden = false; element('empty-detail').hidden = true;
  for (const key of ['title', 'summary', 'body', 'source']) input(key).value = record?.[key as keyof MemoryRecord] as string || '';
  input('memory-id').value = record?.id || input('scope').value;
  input('memory-id').readOnly = !!record;
  input('kind').value = record?.kind || 'note';
  input('tags').value = record?.tags.join(', ') || '';
  element('revision').textContent = record ? `VERSION ${record.version}` : 'NEW MEMORY';
  element('archive-memory').hidden = !record;
  element('archive-memory').textContent = record?.archived ? 'Restore' : 'Archive';
  element('reload-memory').hidden = !record;
  setDirty(!record); updateCounts();
  document.querySelectorAll<HTMLButtonElement>('.memory-card').forEach(button => button.classList.toggle('selected', button.dataset.id === record?.id));
}
async function openMemory(id: string) {
  if (busy || !(await canLeave())) return;
  const generation = ++openGeneration;
  setBusy(true);
  try {
    const record = await window.mote.call<MemoryRecord>('read', {id, max_chars: 16000});
    while (record.next_offset !== null) {
      const page = await window.mote.call<MemoryRecord>('read', {id, offset: record.next_offset, max_chars: 16000});
      if (page.version !== record.version) throw new Error('Memory changed while loading. Select it again.');
      record.body += page.body; record.next_offset = page.next_offset;
    }
    if (generation === openGeneration) { showRecord(record); notify(); }
  } catch (error) { failure(error); }
  finally { setBusy(false); }
}
editor.addEventListener('input', () => { setDirty(true); updateCounts(); });
editor.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !editor.reportValidity()) return;
  const draft = {
    id: input('memory-id').value, title: input('title').value, summary: input('summary').value,
    body: input('body').value, version: selected?.version || 0, kind: input('kind').value,
    tags: input('tags').value.split(',').map(tag => tag.trim()).filter(Boolean), source: input('source').value,
  };
  setBusy(true);
  try {
    const result = await window.mote.call<{version: number}>('write', draft);
    selected = {...draft, version: result.version, archived: selected?.archived || false,
      updated_at: new Date().toISOString(), offset: 0, next_offset: null, total_chars: draft.body.length};
    showRecord(selected); notify(); await refresh();
  } catch (error) { failure(error); }
  finally { setBusy(false); }
});
element('new-memory').onclick = async () => {
  if (busy || !(await canLeave())) return;
  ++openGeneration; showRecord(null); notify(); input('title').focus();
};
element('reload-memory').onclick = () => { if (selected) void openMemory(selected.id); };
element('archive-memory').onclick = async () => {
  if (!selected || busy || !(await canLeave())) return;
  setBusy(true);
  try {
    await window.mote.call('archive', {id: selected.id, version: selected.version, archived: !selected.archived});
    selected = null; editor.hidden = true; element('empty-detail').hidden = false; setDirty(false);
    notify(); await refresh();
  } catch (error) { failure(error); }
  finally { setBusy(false); }
};
async function switchView(value: boolean) {
  if (busy || !(await canLeave())) return;
  archived = value; selected = null; setDirty(false);
  editor.hidden = true; element('empty-detail').hidden = false;
  element('active-view').classList.toggle('active', !value);
  element('archive-view').classList.toggle('active', value);
  element('page-title').textContent = value ? 'Archive.' : 'All memories.';
  element('view-label').textContent = value ? 'Archive' : 'All memories';
  await refresh();
}
element('active-view').onclick = () => { void switchView(false); };
element('archive-view').onclick = () => { void switchView(true); };
let debounce: ReturnType<typeof setTimeout>;
for (const id of ['search', 'scope']) input(id).oninput = () => {
  ++searchGeneration; clearTimeout(debounce); debounce = setTimeout(() => { void refresh(); }, 180);
};
element('more').onclick = () => { void refresh(true); };
element('refresh').onclick = () => { notify(); void refresh(); };
element('connection').onclick = () => { notify(); void refresh(); };
const contextDialog = element<HTMLDialogElement>('context-dialog');
element('context-open').onclick = () => contextDialog.showModal();
element('context-build').onclick = async () => {
  if (!input('budget').reportValidity()) return;
  try {
    const result = await window.mote.call('context', {query: input('search').value, scope: input('scope').value, token_budget: Number(input('budget').value)});
    bundle = JSON.stringify(result);
    element('context-output').textContent = bundle;
    element('context-size').textContent = `${new TextEncoder().encode(bundle).length.toLocaleString()} bytes · conservative token bound`;
    element<HTMLButtonElement>('context-copy').disabled = false;
  } catch (error) { element('context-output').textContent = String(error); }
};
element('context-copy').onclick = async () => { await window.mote.copy(bundle); element('context-size').textContent = 'Copied to clipboard'; };
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || contextDialog.open) return;
  if (event.key === 'k') { event.preventDefault(); input('search').focus(); }
  if (event.key === 's') { event.preventDefault(); if (!editor.hidden && !busy) editor.requestSubmit(); }
});
void refresh();
