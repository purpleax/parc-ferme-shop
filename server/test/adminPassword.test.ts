import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

// Own file: production mode is read once, when config.ts is first imported.
process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = 'test-only-jwt-secret-0123456789abcdef0123456789';
process.env.DATABASE_PATH = ':memory:';
delete process.env.ADMIN_PASSWORD;

const ADMIN = 'admin@parcferme.dev';
let app: Express;
let generated: string;

const login = (password: string) => request(app).post('/api/auth/login').send({ email: ADMIN, password });
const generatedPasswords = (calls: unknown[][]) =>
  calls.map((c) => /Generated admin password for \S+: (\S+)/.exec(String(c[0]))?.[1]).filter(Boolean) as string[];

beforeAll(async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const { db } = await import('../src/db.js');
  const { seedDatabase } = await import('../src/seed.js');
  const { createApp } = await import('../src/app.js');
  seedDatabase(db); // first seed: nothing to keep, so a password is generated
  [generated] = generatedPasswords(log.mock.calls);
  log.mockRestore();
  app = createApp();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ADMIN_PASSWORD;
});

describe('admin password in production', () => {
  it('generates one on the first seed, never the demo password', async () => {
    expect(generated).toBeTruthy();
    expect((await login(generated)).status).toBe(200);
    expect((await login('Admin123!')).status).toBe(401);
  });

  it('keeps it when Reset demo data is pressed', async () => {
    const token = (await login(generated)).body.token;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    const reseed = await request(app).post('/api/admin/reseed').set('Authorization', `Bearer ${token}`);
    expect(reseed.status).toBe(200);
    expect(generatedPasswords(log.mock.calls)).toEqual([]); // no replacement issued

    expect((await login(generated)).status).toBe(200); // same password still signs in
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
  });

  it('applies ADMIN_PASSWORD on a reset when it is set', async () => {
    const token = (await login(generated)).body.token;
    process.env.ADMIN_PASSWORD = 'Chosen-By-Operator-42';
    await request(app).post('/api/admin/reseed').set('Authorization', `Bearer ${token}`);
    expect((await login('Chosen-By-Operator-42')).status).toBe(200);
    expect((await login(generated)).status).toBe(401);
  });

  it('does not carry the demo password over from a database seeded outside production', async () => {
    const { adminPasswordHash } = await import('../src/seed.js');
    const { hashPasswordSync, verifyPasswordSync } = await import('../src/password.js');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    const demoHash = hashPasswordSync('Admin123!');
    const replaced = adminPasswordHash({ env: 'production', existingHash: demoHash });
    expect(replaced).not.toBe(demoHash);
    expect(verifyPasswordSync('Admin123!', replaced)).toBe(false);
    expect(generatedPasswords(log.mock.calls)).toHaveLength(1);

    const ownHash = hashPasswordSync('Something-Else-99');
    expect(adminPasswordHash({ env: 'production', existingHash: ownHash })).toBe(ownHash);
  });
});
