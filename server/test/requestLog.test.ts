import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRotatingLog } from '../src/requestLog.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-request-log-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const line = (n: number) => `${String(n).padStart(4, '0')} ${'x'.repeat(94)}\n`; // 100 bytes
const linesIn = (file: string) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);

describe('request log file', () => {
  it('appends lines, creating the directory if needed', async () => {
    const file = path.join(dir, 'nested', 'api.log');
    const log = createRotatingLog(file, 10_000);
    for (let n = 0; n < 5; n++) log.write(line(n));
    log.close();
    await vi.waitFor(() => expect(linesIn(file)).toHaveLength(5));
    expect(fs.existsSync(`${file}.1`)).toBe(false);
  });

  it('rotates at the size cap and keeps only one previous file', async () => {
    const file = path.join(dir, 'api.log');
    const log = createRotatingLog(file, 1000); // ten 100-byte lines per file
    for (let n = 0; n < 35; n++) log.write(line(n));
    log.close();

    // 35 lines = three full files and five lines; the two oldest files are gone.
    await vi.waitFor(() => {
      expect(linesIn(file)).toHaveLength(5);
      expect(linesIn(`${file}.1`)).toHaveLength(10);
    });
    expect(linesIn(file)[4]).toMatch(/^0034 /);
    expect(linesIn(`${file}.1`)[0]).toMatch(/^0020 /);
    expect(fs.statSync(file).size).toBeLessThanOrEqual(1000);
    expect(fs.statSync(`${file}.1`).size).toBeLessThanOrEqual(1000);
    expect(fs.readdirSync(dir).sort()).toEqual(['api.log', 'api.log.1']);
  });

  it('counts what is already in the file when the process restarts', async () => {
    const file = path.join(dir, 'api.log');
    fs.writeFileSync(file, line(0).repeat(9));
    const log = createRotatingLog(file, 1000);
    log.write(line(1)); // fills the existing file
    log.write(line(2)); // goes to a fresh one
    log.close();
    await vi.waitFor(() => {
      expect(linesIn(`${file}.1`)).toHaveLength(10);
      expect(linesIn(file)).toHaveLength(1);
    });
  });

  it('turns itself off instead of throwing when the file cannot be written', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const blocker = path.join(dir, 'not-a-directory');
    fs.writeFileSync(blocker, '');
    const log = createRotatingLog(path.join(blocker, 'api.log'), 1000);
    expect(() => {
      log.write(line(0));
      log.write(line(1));
    }).not.toThrow();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0][0])).toContain('file logging disabled');
  });
});
