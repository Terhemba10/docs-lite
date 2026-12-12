'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const views = { login: $('login-view'), list: $('list-view'), editor: $('editor-view') };
  let filter = 'all';
  const editor = $('editor');
  let me = null;
  let current = null; // { id, role }
  let saveTimer = null;
  let dirty = false;
  let toastTimer = null;

  async function api(method, url, body) {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && me) { me = null; show('login'); throw new Error('Your session ended. Please sign in again.'); }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function toast(msg, isError) {
    const t = $('toast');
    t.textContent = msg; t.className = isError ? 'error' : ''; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }
  const fail = (e) => toast(e.message || 'Something went wrong', true);

  function show(name) {
    for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
    $('shell').hidden = name === 'login';
    if (name !== 'editor') history.replaceState(null, '', location.pathname);
  }

  function fmtDate(iso) { return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); }
  function el(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    for (const k of kids) n.append(k);
    return n;
  }

  // ---------- Login ----------
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      me = await api('POST', '/api/login', { email: $('login-email').value, password: $('login-password').value });
      await showList();
    } catch (err) { fail(err); }
  });
  document.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => { $('login-email').value = b.dataset.email; $('login-password').value = 'demo1234'; }));
  $('logout-btn').addEventListener('click', async () => { try { await api('POST', '/api/logout'); } catch { /* ignore */ } me = null; show('login'); });

  // ---------- Document list ----------
  function initials(name) { return String(name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(); }

  function applyFilter() {
    $('owned-block').hidden = filter === 'shared';
    $('shared-block').hidden = filter === 'owned';
    $('list-title').textContent = filter === 'owned' ? 'My documents' : filter === 'shared' ? 'Shared with me' : 'All documents';
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.filter === filter));
  }
  document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', async () => {
    filter = b.dataset.filter;
    try { await showList(); } catch (err) { fail(err); }
  }));

  async function showList() {
    await flushSave();
    const { owned, shared } = await api('GET', '/api/docs');
    $('who').textContent = `${me.name} (${me.email})`;
    $('who-name').textContent = me.name; $('who-email').textContent = me.email; $('avatar').textContent = initials(me.name);
    $('count-all').textContent = owned.length + shared.length; $('count-owned').textContent = owned.length; $('count-shared').textContent = shared.length;
    const ol = $('owned-list'); ol.replaceChildren();
    if (!owned.length) ol.append(el('li', { className: 'empty', textContent: 'No documents yet. Create one or upload a .txt or .md file.' }));
    for (const d of owned) {
      const del = el('button', { textContent: 'Delete', title: 'Delete document', className: 'ghost' });
      del.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (!confirm(`Delete "${d.title}"? This also removes it for anyone it is shared with.`)) return;
        try { await api('DELETE', `/api/docs/${d.id}`); await showList(); } catch (err) { fail(err); }
      });
      const li = el('li', { className: 'open' }, el('span', { className: 'ico' }),
        el('span', { className: 'text' }, el('span', { className: 'name', textContent: d.title }), el('span', { className: 'muted', textContent: `Edited ${fmtDate(d.updated_at)}` })),
        el('span', { className: 'badge', textContent: 'Owner' }), del);
      li.addEventListener('click', () => openDoc(d.id));
      ol.append(li);
    }
    const sl = $('shared-list'); sl.replaceChildren();
    if (!shared.length) sl.append(el('li', { className: 'empty', textContent: 'Nothing has been shared with you yet.' }));
    for (const d of shared) {
      const li = el('li', { className: 'open' }, el('span', { className: 'ico' }),
        el('span', { className: 'text' }, el('span', { className: 'name', textContent: d.title }), el('span', { className: 'muted', textContent: `From ${d.owner_name} · edited ${fmtDate(d.updated_at)}` })),
        el('span', { className: `badge ${d.role}`, textContent: d.role === 'edit' ? 'Can edit' : 'View only' }));
      li.addEventListener('click', () => openDoc(d.id));
      sl.append(li);
    }
    applyFilter();
    show('list');
  }

  $('new-doc').addEventListener('click', async () => {
    try { const { id } = await api('POST', '/api/docs', {}); await openDoc(id); } catch (err) { fail(err); }
  });
  $('upload-btn').addEventListener('click', () => $('upload-input').click());
  $('upload-input').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (!/\.(txt|md|markdown)$/i.test(file.name)) return toast('Unsupported file type. Please choose a .txt or .md file.', true);
    if (file.size > 1024 * 1024) return toast('File is too large (max about 1 MB).', true);
    try {
      const text = await file.text();
      const { id } = await api('POST', '/api/upload', { filename: file.name, text });
      toast('File imported as a new document');
      await openDoc(id);
    } catch (err) { fail(err); }
  });

  // ---------- Editor ----------
  async function openDoc(id) {
    try {
      const doc = await api('GET', `/api/docs/${id}`);
      current = { id: doc.id, role: doc.role, shares: doc.shares || [] };
      $('title').value = doc.title;
      editor.innerHTML = doc.content;
      const canEdit = doc.role === 'owner' || doc.role === 'edit';
      editor.contentEditable = canEdit ? 'true' : 'false';
      $('title').readOnly = !canEdit;
      document.querySelectorAll('#toolbar button').forEach((b) => { b.disabled = !canEdit; });
      $('share-btn').hidden = doc.role !== 'owner';
      const badge = $('role-badge');
      badge.textContent = doc.role === 'owner' ? 'Owner' : doc.role === 'edit' ? `Shared by ${doc.owner_name} · can edit` : `Shared by ${doc.owner_name} · view only`;
      badge.className = `badge ${doc.role === 'view' ? 'view' : ''}`;
      $('save-state').textContent = canEdit ? 'All changes saved' : '';
      dirty = false;
      history.replaceState(null, '', `#doc-${doc.id}`);
      show('editor');
      if (canEdit) editor.focus();
    } catch (err) { fail(err); }
  }

  function scheduleSave() {
    dirty = true; $('save-state').textContent = 'Saving…';
    clearTimeout(saveTimer); saveTimer = setTimeout(save, 700);
  }
  async function save() {
    if (!current || !dirty) return;
    clearTimeout(saveTimer);
    const title = $('title').value.trim();
    if (!title) { $('save-state').textContent = 'Title cannot be empty'; return; }
    const payload = { title, content: editor.innerHTML };
    dirty = false;
    try { await api('PUT', `/api/docs/${current.id}`, payload); $('save-state').textContent = 'All changes saved'; }
    catch (err) { dirty = true; $('save-state').textContent = 'Not saved'; fail(err); }
  }
  async function flushSave() { if (dirty) await save(); }

  editor.addEventListener('input', scheduleSave);
  $('title').addEventListener('input', scheduleSave);
  editor.addEventListener('paste', (e) => { // paste as plain text to keep documents clean
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, text);
  });
  $('toolbar').addEventListener('mousedown', (e) => e.preventDefault()); // keep selection in the editor
  $('toolbar').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    editor.focus();
    if (b.dataset.cmd) document.execCommand(b.dataset.cmd);
    if (b.dataset.block) document.execCommand('formatBlock', false, b.dataset.block);
    scheduleSave();
  });
  $('back-btn').addEventListener('click', async () => { try { await flushSave(); await showList(); } catch (err) { fail(err); } });
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- Sharing ----------
  function renderShares() {
    const ul = $('share-list'); ul.replaceChildren();
    if (!current.shares.length) ul.append(el('li', { textContent: 'Not shared with anyone yet.' }));
    for (const s of current.shares) {
      const rm = el('button', { type: 'button', textContent: 'Remove' });
      rm.addEventListener('click', async () => {
        try { const r = await api('DELETE', `/api/docs/${current.id}/share/${s.user_id}`); current.shares = r.shares; renderShares(); } catch (err) { fail(err); }
      });
      ul.append(el('li', {}, el('span', { className: 'avatar', textContent: initials(s.name) }), el('span', { className: 'text' }, el('span', { className: 'name', textContent: s.name }), el('span', { className: 'muted', textContent: s.email })), el('span', { className: `badge ${s.role}`, textContent: s.role === 'edit' ? 'Can edit' : 'Can view' }), rm));
    }
  }
  $('share-btn').addEventListener('click', async () => { await flushSave(); renderShares(); $('share-dialog').showModal(); });
  $('share-close').addEventListener('click', () => $('share-dialog').close());
  $('share-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('POST', `/api/docs/${current.id}/share`, { email: $('share-email').value, role: $('share-role').value });
      current.shares = r.shares; $('share-email').value = ''; renderShares(); toast('Access updated');
    } catch (err) { fail(err); }
  });


  // Cursor glow: track the pointer inside interactive items so CSS can draw a spotlight there.
  const GLOW = '.doclist li.open, .nav-item, .sidebar button, .toolbar button, .editorbar button, .login-card button';
  document.addEventListener('mousemove', (e) => {
    const t = e.target.closest && e.target.closest(GLOW);
    if (!t) return;
    t.classList.add('glow');
    const r = t.getBoundingClientRect();
    t.style.setProperty('--mx', `${e.clientX - r.left}px`);
    t.style.setProperty('--my', `${e.clientY - r.top}px`);
  });

  // ---------- Start ----------
  (async () => {
    try { me = await api('GET', '/api/me'); await showList(); } catch { show('login'); }
  })();
})();
