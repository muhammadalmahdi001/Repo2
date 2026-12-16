// Accounts and sessions for the hosted app. Nothing here runs CAD or simulation.
import { scrypt, randomBytes, timingSafeEqual, createHmac, createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const scryptAsync = promisify(scrypt);
const b64u = (value) => Buffer.from(value).toString('base64url');

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function signToken(payload, secret) {
  const body = b64u(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `v1.${body}.${sig}`;
}

export function verifyToken(token, secret, now = Date.now()) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const expected = createHmac('sha256', secret).update(parts[1]).digest();
  let given;
  try {
    given = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    return payload.exp > now ? payload : null;
  } catch {
    return null;
  }
}

export class Limiter {
  constructor(max, windowMs, now = () => Date.now()) {
    Object.assign(this, { max, windowMs, now, hits: new Map() });
  }
  recent(key) {
    const cutoff = this.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }
  blocked(key) {
    return this.recent(key).length >= this.max;
  }
  hit(key) {
    const list = this.recent(key);
    list.push(this.now());
    this.hits.set(key, list);
  }
  reset(key) {
    this.hits.delete(key);
  }
}

const digest = (text) => createHash('sha256').update(String(text)).digest();
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export class Auth {
  constructor({
    dataDir,
    secret,
    accessCode = '',
    registration = 'open',
    maxUsers = 500,
    sessionDays = 30,
    now = () => Date.now(),
  } = {}) {
    this.dataDir = dataDir;
    this.secretFromEnv = Boolean(secret);
    this.secret = secret || randomBytes(32).toString('hex');
    this.accessCode = accessCode;
    this.registration = registration;
    this.maxUsers = maxUsers;
    this.sessionMs = sessionDays * 86400000;
    this.now = now;
    this.users = new Map();
    this.persistent = false;
    this.decoy = null;
  }

  async init() {
    this.decoy = `${randomBytes(16).toString('hex')}:${randomBytes(32).toString('hex')}`;
    if (!this.dataDir) return this;
    try {
      await mkdir(this.dataDir, { recursive: true });
      this.file = join(this.dataDir, 'users.json');
      try {
        const list = JSON.parse(await readFile(this.file, 'utf8'));
        for (const user of list) this.users.set(user.email, user);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      this.persistent = true;
    } catch (error) {
      console.warn(`accounts are kept in memory only (${error.message})`);
    }
    return this;
  }

  async save() {
    if (!this.persistent) return;
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify([...this.users.values()], null, 1));
    await rename(tmp, this.file);
  }

  async hash(password, salt = randomBytes(16)) {
    const key = await scryptAsync(password, salt, 32);
    return `${salt.toString('hex')}:${key.toString('hex')}`;
  }

  async check(password, stored) {
    const [salt, key] = stored.split(':');
    const candidate = await scryptAsync(password, Buffer.from(salt, 'hex'), 32);
    const expected = Buffer.from(key, 'hex');
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  }

  session(user, mode) {
    const iat = this.now();
    const payload = { sub: user.id, name: user.name, email: user.email ?? null, mode, iat, exp: iat + this.sessionMs };
    return { token: signToken(payload, this.secret), user: { id: user.id, name: user.name, email: user.email ?? null, mode } };
  }

  async register({ email, password, name }) {
    if (this.registration === 'closed') throw new HttpError(403, 'Registration is closed on this server');
    email = String(email ?? '').trim().toLowerCase();
    name = String(name ?? '').trim();
    password = String(password ?? '');
    if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address');
    if (name.length < 1 || name.length > 60) throw new HttpError(400, 'Enter a name of 1 to 60 characters');
    if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Use a password of 8 to 200 characters');
    if (this.users.has(email)) throw new HttpError(409, 'That email is already registered');
    if (this.users.size >= this.maxUsers) throw new HttpError(403, 'This server has reached its account limit');
    const user = { id: randomUUID(), email, name, password: await this.hash(password), created: this.now() };
    this.users.set(email, user);
    await this.save();
    return this.session(user, 'account');
  }

  async login({ email, password }) {
    email = String(email ?? '').trim().toLowerCase();
    const user = this.users.get(email);
    // Hash against a decoy for unknown emails so timing does not reveal which emails exist.
    const ok = await this.check(String(password ?? ''), user ? user.password : this.decoy);
    if (!user || !ok) throw new HttpError(401, 'Wrong email or password');
    return this.session(user, 'account');
  }

  async loginWithCode({ name, code }) {
    if (!this.accessCode) throw new HttpError(404, 'This server has no access code');
    name = String(name ?? '').trim();
    if (name.length < 1 || name.length > 60) throw new HttpError(400, 'Enter a name of 1 to 60 characters');
    if (!timingSafeEqual(digest(code ?? ''), digest(this.accessCode))) throw new HttpError(401, 'Wrong access code');
    const id = `code-${digest(name.toLowerCase()).toString('hex').slice(0, 16)}`;
    return this.session({ id, name }, 'code');
  }

  authenticate(req) {
    const header = req.headers.authorization ?? '';
    const payload = verifyToken(header.replace(/^Bearer\s+/i, ''), this.secret, this.now());
    if (!payload) throw new HttpError(401, 'Please sign in');
    return payload;
  }
}
