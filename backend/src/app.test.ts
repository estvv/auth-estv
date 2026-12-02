import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { openDatabase, type DB } from './db/index.js';

let db: DB;
let app: ReturnType<typeof createApp>;

async function addUser(username: string, password: string, { admin = false, apps = [] as string[] } = {}) {
  db.prepare('INSERT INTO users (username, password_hash, is_admin, apps, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(username, await hashPassword(password), admin ? 1 : 0, JSON.stringify(apps), Date.now());
}

async function login(username: string, password: string) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0] ?? '';
  return { res, cookie, token: /estv_session=([^;]+)/.exec(cookie)?.[1] ?? '' };
}

beforeEach(async () => {
  db = openDatabase(':memory:');
  app = createApp(db);
  await addUser('estv', 'admin-password', { admin: true });
  await addUser('ami', 'friend-password', { apps: ['piano', 'music'] });
});

describe('sign-in', () => {
  it('rejects a wrong password the same way as an unknown account', async () => {
    const wrong = await request(app).post('/api/auth/login').send({ username: 'ami', password: 'nope' });
    const unknown = await request(app).post('/api/auth/login').send({ username: 'nobody', password: 'nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('sets an http-only session cookie and answers /me', async () => {
    const { res, cookie } = await login('AMI', 'friend-password');
    expect(res.status).toBe(200);
    expect(cookie).toMatch(/HttpOnly/);
    const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(me.body.data).toMatchObject({ username: 'ami', apps: ['piano', 'music'] });
  });

  it('signs out', async () => {
    const { cookie } = await login('ami', 'friend-password');
    await request(app).post('/api/auth/logout').set('Cookie', cookie);
    const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(me.body.data).toBeNull();
  });
});

describe('/internal/session (asked by the apps)', () => {
  it('gives the account for an app it may open', async () => {
    const { token } = await login('ami', 'friend-password');
    const res = await request(app).get('/internal/session?app=piano').set('X-Estv-Session', token);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ username: 'ami', is_admin: false });
  });

  it('refuses an app the account may not open', async () => {
    const { token } = await login('ami', 'friend-password');
    expect((await request(app).get('/internal/session?app=notes').set('X-Estv-Session', token)).status).toBe(403);
  });

  it('lets an admin open every app', async () => {
    const { token } = await login('estv', 'admin-password');
    expect((await request(app).get('/internal/session?app=notes').set('X-Estv-Session', token)).status).toBe(200);
  });

  it('waits for a password given by the admin to be changed', async () => {
    db.prepare("UPDATE users SET must_change_password = 1 WHERE username = 'ami'").run();
    const { token } = await login('ami', 'friend-password');
    expect((await request(app).get('/internal/session?app=piano').set('X-Estv-Session', token)).status).toBe(401);
  });

  it('answers 401 without a valid session, and for a disabled account', async () => {
    expect((await request(app).get('/internal/session?app=piano').set('X-Estv-Session', 'forged')).status).toBe(401);
    const { token } = await login('ami', 'friend-password');
    db.prepare("UPDATE users SET disabled = 1 WHERE username = 'ami'").run();
    expect((await request(app).get('/internal/session?app=piano').set('X-Estv-Session', token)).status).toBe(401);
  });
});

describe('admin', () => {
  it('creates an account with a generated password to change', async () => {
    const { cookie } = await login('estv', 'admin-password');
    const res = await request(app).post('/api/admin/users').set('Cookie', cookie).send({ username: 'new', apps: ['notes'] });
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ username: 'new', must_change_password: true, apps: ['notes'] });
    const signed = await login('new', res.body.data.password);
    expect(signed.res.status).toBe(200);
  });

  it('is closed to other accounts', async () => {
    const { cookie } = await login('ami', 'friend-password');
    expect((await request(app).get('/api/admin/users').set('Cookie', cookie)).status).toBe(403);
  });

  it('signs a disabled account out everywhere', async () => {
    const admin = await login('estv', 'admin-password');
    const friend = await login('ami', 'friend-password');
    const id = (db.prepare("SELECT id FROM users WHERE username = 'ami'").get() as { id: number }).id;
    await request(app).patch(`/api/admin/users/${id}`).set('Cookie', admin.cookie).send({ disabled: true });
    db.prepare("UPDATE users SET disabled = 0 WHERE username = 'ami'").run();
    expect((await request(app).get('/internal/session?app=piano').set('X-Estv-Session', friend.token)).status).toBe(401);
  });
});

describe('password', () => {
  it('changes it, clears must_change_password and keeps this session only', async () => {
    db.prepare("UPDATE users SET must_change_password = 1 WHERE username = 'ami'").run();
    const other = await login('ami', 'friend-password');
    const here = await login('ami', 'friend-password');
    const res = await request(app).post('/api/auth/password').set('Cookie', here.cookie).send({ current: 'friend-password', next: 'a-new-password' });
    expect(res.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set('Cookie', here.cookie)).body.data.must_change_password).toBe(false);
    expect((await request(app).get('/internal/session?app=piano').set('X-Estv-Session', other.token)).status).toBe(401);
  });
});
