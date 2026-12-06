import fs from 'node:fs';
import path from 'node:path';

// Append-only JSON-lines log file with a size cap.
//
// Every API request is logged, so on a busy demo this file grows by hundreds
// of megabytes an hour. It lives in the container's writable layer, and a full
// disk takes the database down with it — so the file is rotated at `maxBytes`,
// keeping one previous file (`<file>.1`). Worst-case disk use is 2 × maxBytes.
//
// A logging failure (read-only or full disk, bad path) must never take the API
// down: the first error turns file logging off and says so once on stderr.
export interface RotatingLog {
  write(line: string): void;
  close(): void;
}

export function createRotatingLog(file: string, maxBytes: number): RotatingLog {
  let stream: fs.WriteStream | null = null;
  let bytes = 0;
  let disabled = false;

  const disable = (err: unknown) => {
    if (!disabled) {
      console.error(`[request-log] file logging disabled: ${err instanceof Error ? err.message : String(err)}`);
    }
    disabled = true;
    stream = null;
  };

  const open = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      bytes = fs.statSync(file).size;
    } catch {
      bytes = 0; // no file yet
    }
    // Opened synchronously so the file exists before the first write returns;
    // rotate() renames it and must not race an asynchronous open.
    const next = fs.createWriteStream(file, { fd: fs.openSync(file, 'a') });
    // Without a listener, a stream error is an uncaught exception.
    next.on('error', disable);
    return next;
  };

  const rotate = () => {
    stream?.end();
    stream = null;
    // The old stream keeps its file handle, so anything still buffered lands
    // in the renamed file rather than being lost.
    fs.renameSync(file, `${file}.1`);
  };

  return {
    write(line: string) {
      if (disabled) return;
      try {
        if (!stream) stream = open();
        const size = Buffer.byteLength(line);
        if (bytes > 0 && bytes + size > maxBytes) {
          rotate();
          stream = open();
        }
        stream.write(line);
        bytes += size;
      } catch (err) {
        disable(err);
      }
    },
    close() {
      stream?.end();
      stream = null;
      disabled = true;
    },
  };
}
