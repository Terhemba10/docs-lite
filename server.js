'use strict';
// Lightweight collaborative document editor: zero-dependency Node server,
// SQLite storage (node:sqlite), cookie sessions, owner/viewer/editor sharing.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { sanitizeHtml, textToHtml, markdownToHtml } = require('./lib/content');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 2 * 1024 * 1024; // 2 MB
const MAX_UPLOAD_CHARS = 500000;
const ALLOWED_UPLOADS = ['.txt', '.md', '.markdown'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

function openDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      salt TEXT NOT NULL, password_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS shares (
      document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('view','edit')),
      PRIMARY KEY (document_id, user_id));
  `);
  seed(db);
  return db;
}

function seed(db) {
  const count = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (count > 0) return;
  const add = db.prepare('INSERT INTO users (email, name, salt, password_hash) VALUES (?,?,?,?)');
  for (const [email, name] of [['ada@example.com', 'Ada Lovelace'], ['ben@example.com', 'Ben Carter'], ['cara@example.com', 'Cara Singh']]) {
    const salt = crypto.randomBytes(8).toString('hex');
    add.run(email, name, salt, hashPassword('demo1234', salt));
  }
  const now = new Date().toISOString();
  const doc = db.prepare('INSERT INTO documents (owner_id, title, content, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run(1, 'Welcome to the editor', '<h1>Welcome</h1><p>This document is owned by <b>Ada</b> and shared with <b>Ben</b> (can edit).</p><ul><li>Try <b>bold</b>, <i>italic</i> and <u>underline</u></li><li>Rename the document from the title box</li></ul>', now, now);
  db.prepare("INSERT INTO shares (document_id, user_id, role) VALUES (?,?, 'edit')").run(doc.lastInsertRowid, 2);
}

function createApp({ dbPath = path.join(__dirname, 'data', 'app.db') } = {}) {
  const db = openDb(dbPath);
  const q = {
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    userBySession: db.prepare('SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?'),
    addSession: db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)'),
    delSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
    doc: db.prepare('SELECT d.*, u.name AS owner_name FROM documents d JOIN users u ON u.id = d.owner_id WHERE d.id = ?'),
    share: db.prepare('SELECT role FROM shares WHERE document_id = ? AND user_id = ?'),
    owned: db.prepare('SELECT id, title, updated_at FROM documents WHERE owner_id = ? ORDER BY updated_at DESC'),
    shared: db.prepare(`SELECT d.id, d.title, d.updated_at, u.name AS owner_name, s.role
      FROM shares s JOIN documents d ON d.id = s.document_id JOIN users u ON u.id = d.owner_id
      WHERE s.user_id = ? ORDER BY d.updated_at DESC`),
    sharesFor: db.prepare('SELECT s.user_id, s.role, u.email, u.name FROM shares s JOIN users u ON u.id = s.user_id WHERE s.document_id = ?'),
  };

  const iso = () => new Date().toISOString();

  function access(docId, userId) {
    const d = q.doc.get(docId);
    if (!d) return { doc: null, role: null };
    if (d.owner_id === userId) return { doc: d, role: 'owner' };
    const s = q.share.get(docId, userId);
    return { doc: d, role: s ? s.role : null };
  }

  function need(docId, user, level) {
    const { doc, role } = access(docId, user.id);
    if (!doc || !role) throw new HttpError(404, 'Document not found');
    const rank = { view: 1, edit: 2, owner: 3 };
    if (rank[role] < rank[level]) throw new HttpError(403, level === 'owner' ? 'Only the owner can do this' : 'You have view-only access');
    return { doc, role };
  }

  function cleanTitle(t) {
    const title = String(t == null ? '' : t).trim();
    if (!title) throw new HttpError(400, 'Title cannot be empty');
    if (title.length > 120) throw new HttpError(400, 'Title must be 120 characters or fewer');
    return title;
  }

  function createDoc(userId, title, content) {
    const now = iso();
    const r = db.prepare('INSERT INTO documents (owner_id, title, content, created_at, updated_at) VALUES (?,?,?,?,?)')
      .run(userId, title, content, now, now);
    return Number(r.lastInsertRowid);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(new HttpError(400, 'Invalid JSON')); }
      });
      req.on('error', reject);
    });
  }

  function cookieToken(req) {
    const m = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
    return m ? m[1] : null;
  }

  function send(res, status, body, headers = {}) {
    const isStr = typeof body === 'string';
    res.writeHead(status, { 'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(isStr ? body : JSON.stringify(body));
  }

  async function api(req, res, url) {
    const method = req.method;
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
    const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? await readBody(req) : {};

    if (method === 'POST' && parts[0] === 'login') {
      const user = q.userByEmail.get(String(body.email || '').trim().toLowerCase());
      const ok = user && crypto.timingSafeEqual(Buffer.from(hashPassword(String(body.password || ''), user.salt)), Buffer.from(user.password_hash));
      if (!ok) throw new HttpError(401, 'Wrong email or password');
      const token = crypto.randomBytes(24).toString('hex');
      q.addSession.run(token, user.id, iso());
      return send(res, 200, { id: user.id, email: user.email, name: user.name }, { 'Set-Cookie': `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800` });
    }
    if (method === 'POST' && parts[0] === 'logout') {
      const t = cookieToken(req);
      if (t) q.delSession.run(t);
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
    }

    const t = cookieToken(req);
    const user = t ? q.userBySession.get(t) : null;
    if (!user) throw new HttpError(401, 'Please sign in');

    if (method === 'GET' && parts[0] === 'me') return send(res, 200, user);

    if (parts[0] === 'upload' && method === 'POST') {
      const filename = String(body.filename || '');
      const ext = path.extname(filename).toLowerCase();
      if (!ALLOWED_UPLOADS.includes(ext)) throw new HttpError(400, `Unsupported file type. Allowed: ${ALLOWED_UPLOADS.join(', ')}`);
      const text = body.text;
      if (typeof text !== 'string') throw new HttpError(400, 'File has no text content');
      if (text.length > MAX_UPLOAD_CHARS) throw new HttpError(400, 'File is too large (max 500,000 characters)');
      const html = sanitizeHtml(ext === '.txt' ? textToHtml(text) : markdownToHtml(text));
      const title = cleanTitle(path.basename(filename, ext).slice(0, 120) || 'Imported document');
      return send(res, 201, { id: createDoc(user.id, title, html) });
    }

    if (parts[0] !== 'docs') throw new HttpError(404, 'Not found');

    if (parts.length === 1) {
      if (method === 'GET') return send(res, 200, { owned: q.owned.all(user.id), shared: q.shared.all(user.id) });
      if (method === 'POST') {
        const title = body.title == null ? 'Untitled document' : cleanTitle(body.title);
        return send(res, 201, { id: createDoc(user.id, title, '<p><br></p>') });
      }
    }

    const id = Number(parts[1]);
    if (!Number.isInteger(id)) throw new HttpError(404, 'Not found');

    if (parts.length === 2) {
      if (method === 'GET') {
        const { doc, role } = need(id, user, 'view');
        const out = { id: doc.id, title: doc.title, content: doc.content, role, owner_name: doc.owner_name, updated_at: doc.updated_at };
        if (role === 'owner') out.shares = q.sharesFor.all(id);
        return send(res, 200, out);
      }
      if (method === 'PUT') {
        const { doc } = need(id, user, 'edit');
        const title = body.title === undefined ? doc.title : cleanTitle(body.title);
        let content = doc.content;
        if (body.content !== undefined) {
          if (typeof body.content !== 'string') throw new HttpError(400, 'Content must be a string');
          content = sanitizeHtml(body.content);
        }
        const updated = iso();
        db.prepare('UPDATE documents SET title = ?, content = ?, updated_at = ? WHERE id = ?').run(title, content, updated, id);
        return send(res, 200, { id, title, updated_at: updated });
      }
      if (method === 'DELETE') {
        need(id, user, 'owner');
        db.prepare('DELETE FROM documents WHERE id = ?').run(id);
        return send(res, 200, { ok: true });
      }
    }

    if (parts[2] === 'share') {
      need(id, user, 'owner');
      if (parts.length === 3 && method === 'POST') {
        const email = String(body.email || '').trim().toLowerCase();
        const role = body.role === 'edit' ? 'edit' : body.role === 'view' ? 'view' : null;
        if (!email) throw new HttpError(400, 'Enter an email address');
        if (!role) throw new HttpError(400, 'Role must be "view" or "edit"');
        const target = q.userByEmail.get(email);
        if (!target) throw new HttpError(404, 'No user with that email (try ben@example.com or cara@example.com)');
        if (target.id === user.id) throw new HttpError(400, 'You already own this document');
        db.prepare('INSERT INTO shares (document_id, user_id, role) VALUES (?,?,?) ON CONFLICT(document_id, user_id) DO UPDATE SET role = excluded.role').run(id, target.id, role);
        return send(res, 200, { shares: q.sharesFor.all(id) });
      }
      if (parts.length === 4 && method === 'DELETE') {
        db.prepare('DELETE FROM shares WHERE document_id = ? AND user_id = ?').run(id, Number(parts[3]));
        return send(res, 200, { shares: q.sharesFor.all(id) });
      }
    }
    throw new HttpError(404, 'Not found');
  }

  function serveStatic(req, res, url) {
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const file = path.join(PUBLIC_DIR, name);
    if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return send(res, 404, 'Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      return serveStatic(req, res, url);
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      console.error(err);
      return send(res, 500, { error: 'Something went wrong on the server' });
    }
  });

  return { server, db };
}

module.exports = { createApp };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'app.db');
  createApp({ dbPath }).server.listen(port, () => console.log(`Docs app running on http://localhost:${port}`));
}
