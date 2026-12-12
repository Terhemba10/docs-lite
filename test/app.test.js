'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');
const { sanitizeHtml, markdownToHtml } = require('../lib/content');

let server, base;
test.before(async () => {
  ({ server } = createApp({ dbPath: ':memory:' }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

async function call(method, url, body, cookie) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, password = 'demo1234') {
  const r = await call('POST', '/api/login', { email, password });
  assert.equal(r.status, 200);
  return r.cookie;
}

test('sanitizer removes scripts, handlers and unknown tags', () => {
  const dirty = '<p onclick="x()">Hi<script>alert(1)</script><img src=x onerror=alert(1)><b>ok</b></p><<script>';
  const clean = sanitizeHtml(dirty);
  assert.equal(clean.includes('script'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.equal(clean.includes('<img'), false);
  assert.ok(clean.includes('<b>ok</b>'));
});

test('markdown import converts headings, lists and emphasis', () => {
  const html = markdownToHtml('# Title\n\n- one\n- **two**\n\n1. first\n\nSome *text*');
  assert.ok(html.includes('<h1>Title</h1>'));
  assert.ok(html.includes('<ul><li>one</li><li><strong>two</strong></li></ul>'));
  assert.ok(html.includes('<ol><li>first</li></ol>'));
  assert.ok(html.includes('<em>text</em>'));
});

test('login rejects a wrong password and requires a session', async () => {
  assert.equal((await call('POST', '/api/login', { email: 'ada@example.com', password: 'nope' })).status, 401);
  assert.equal((await call('GET', '/api/docs')).status, 401);
});

test('create, rename, edit and reload a document (persistence + sanitising)', async () => {
  const ada = await login('ada@example.com');
  const { data: created } = await call('POST', '/api/docs', { title: 'Plan' }, ada);
  const put = await call('PUT', `/api/docs/${created.id}`, { title: 'Plan v2', content: '<h2>Goals</h2><p><b>Ship</b><script>x</script></p>' }, ada);
  assert.equal(put.status, 200);
  const { data: doc } = await call('GET', `/api/docs/${created.id}`, undefined, ada);
  assert.equal(doc.title, 'Plan v2');
  assert.equal(doc.role, 'owner');
  assert.ok(doc.content.includes('<h2>Goals</h2>'));
  assert.equal(doc.content.includes('script'), false);
  assert.equal((await call('PUT', `/api/docs/${created.id}`, { title: '   ' }, ada)).status, 400);
});

test('sharing: stranger blocked, viewer read-only, editor can write, lists split owned/shared', async () => {
  const ada = await login('ada@example.com');
  const ben = await login('ben@example.com');
  const cara = await login('cara@example.com');
  const { data: d } = await call('POST', '/api/docs', { title: 'Private' }, ada);

  assert.equal((await call('GET', `/api/docs/${d.id}`, undefined, cara)).status, 404);

  assert.equal((await call('POST', `/api/docs/${d.id}/share`, { email: 'cara@example.com', role: 'view' }, ada)).status, 200);
  assert.equal((await call('GET', `/api/docs/${d.id}`, undefined, cara)).data.role, 'view');
  assert.equal((await call('PUT', `/api/docs/${d.id}`, { content: '<p>x</p>' }, cara)).status, 403);

  await call('POST', `/api/docs/${d.id}/share`, { email: 'cara@example.com', role: 'edit' }, ada);
  assert.equal((await call('PUT', `/api/docs/${d.id}`, { content: '<p>by cara</p>' }, cara)).status, 200);

  assert.equal((await call('POST', `/api/docs/${d.id}/share`, { email: 'ben@example.com', role: 'view' }, cara)).status, 403);
  assert.equal((await call('POST', `/api/docs/${d.id}/share`, { email: 'nobody@example.com', role: 'view' }, ada)).status, 404);
  assert.equal((await call('POST', `/api/docs/${d.id}/share`, { email: 'ada@example.com', role: 'view' }, ada)).status, 400);

  const caraDocs = (await call('GET', '/api/docs', undefined, cara)).data;
  assert.ok(caraDocs.shared.some((x) => x.id === d.id && x.owner_name === 'Ada Lovelace'));
  assert.equal(caraDocs.owned.some((x) => x.id === d.id), false);

  const benDocs = (await call('GET', '/api/docs', undefined, ben)).data;
  assert.ok(benDocs.shared.some((x) => x.title === 'Welcome to the editor'), 'seeded share is visible');

  const cleared = await call('DELETE', `/api/docs/${d.id}/share/${(await call('GET', '/api/me', undefined, cara)).data.id}`, undefined, ada);
  assert.equal(cleared.status, 200);
  assert.equal((await call('GET', `/api/docs/${d.id}`, undefined, cara)).status, 404);
});

test('upload turns .md/.txt into documents and rejects other types', async () => {
  const ben = await login('ben@example.com');
  const md = await call('POST', '/api/upload', { filename: 'notes.md', text: '# Notes\n\n- a\n- b' }, ben);
  assert.equal(md.status, 201);
  const { data: doc } = await call('GET', `/api/docs/${md.data.id}`, undefined, ben);
  assert.equal(doc.title, 'notes');
  assert.ok(doc.content.includes('<h1>Notes</h1>'));
  assert.equal((await call('POST', '/api/upload', { filename: 'a.txt', text: 'Line one\n\nLine <b>two</b>' }, ben)).status, 201);
  assert.equal((await call('POST', '/api/upload', { filename: 'virus.exe', text: 'x' }, ben)).status, 400);
  assert.equal((await call('POST', '/api/upload', { filename: 'x.txt' }, ben)).status, 400);
});
