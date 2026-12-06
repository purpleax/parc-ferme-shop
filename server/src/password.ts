import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

// Password hashing.
//
// New hashes use scrypt from node:crypto, which runs on libuv's thread pool.
// The previous scheme (bcryptjs) is pure JavaScript: every hash or compare
// spent ~70ms on the main thread, so a few dozen logins a second stalled every
// other request. That is exactly the login/registration flood this app exists
// to demonstrate, so the work has to stay off the event loop.
//
// Stored format: scrypt$<N>$<r>$<p>$<salt>$<hash>  (salt and hash base64url).
// Hashes written before this change are bcrypt ("$2a$..."); they still verify
// (on the main thread, as before) and are replaced with scrypt on the next
// successful login — see needsRehash().

const SCRYPT_N = 16384; // CPU/memory cost: 16 MiB and tens of ms per hash
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const PREFIX = 'scrypt';

// The thread pool (4 threads by default) is shared with file reads, so hashing
// may never occupy all of it or static files and images queue behind a login
// flood. Extra requests wait their turn here instead.
const MAX_CONCURRENT_HASHES = Math.max(1, Math.floor(Number(process.env.PASSWORD_HASH_CONCURRENCY) || 2));
let activeHashes = 0;
const waiting: (() => void)[] = [];

function acquireSlot(): Promise<void> {
  if (activeHashes < MAX_CONCURRENT_HASHES) {
    activeHashes++;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiting.push(resolve));
}

function releaseSlot() {
  // Hand the slot straight to the next waiter so the limit is never exceeded.
  const next = waiting.shift();
  if (next) next();
  else activeHashes--;
}

function scryptAsync(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LENGTH, { N: n, r, p }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

async function scryptLimited(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  await acquireSlot();
  try {
    return await scryptAsync(password, salt, n, r, p);
  } finally {
    releaseSlot();
  }
}

function encode(salt: Buffer, key: Buffer): string {
  return [PREFIX, SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_LENGTH);
  return encode(salt, await scryptLimited(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P));
}

// Blocking variant for the seed script and reseed, which insert a handful of
// accounts inside synchronous database code.
export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(SALT_LENGTH);
  return encode(salt, crypto.scryptSync(password, salt, KEY_LENGTH, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }));
}

export function needsRehash(stored: string): boolean {
  return !stored.startsWith(`${PREFIX}$`);
}

interface StoredScrypt {
  salt: Buffer;
  expected: Buffer;
  n: number;
  r: number;
  p: number;
}

function parseStored(stored: string): StoredScrypt | null {
  const [, n, r, p, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash ?? '', 'base64url');
  const cost = [Number(n), Number(r), Number(p)];
  if (expected.length !== KEY_LENGTH || !salt || cost.some((v) => !Number.isInteger(v) || v < 1)) return null;
  // Never spend more than the current cost on a stored value, however it got there.
  if (cost[0] > SCRYPT_N || cost[1] > SCRYPT_R || cost[2] > SCRYPT_P) return null;
  return { salt: Buffer.from(salt, 'base64url'), expected, n: cost[0], r: cost[1], p: cost[2] };
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (needsRehash(stored)) return bcrypt.compare(password, stored);
  const parsed = parseStored(stored);
  if (!parsed) return false;
  const actual = await scryptLimited(password, parsed.salt, parsed.n, parsed.r, parsed.p);
  return crypto.timingSafeEqual(actual, parsed.expected);
}

// Blocking variant, for the seed only (see hashPasswordSync).
export function verifyPasswordSync(password: string, stored: string): boolean {
  if (needsRehash(stored)) return bcrypt.compareSync(password, stored);
  const parsed = parseStored(stored);
  if (!parsed) return false;
  const actual = crypto.scryptSync(password, parsed.salt, KEY_LENGTH, { N: parsed.n, r: parsed.r, p: parsed.p });
  return crypto.timingSafeEqual(actual, parsed.expected);
}
