// Where to send someone after sign-in or registration.
//
// `?next=` comes straight from the URL, so anyone can craft a link to the real
// login page that forwards the visitor to another site once they sign in — a
// ready-made phishing step. Only same-site paths are accepted; anything else
// falls back to the home page.
export function safeNext(raw: string | null | undefined, fallback = '/'): string {
  if (!raw) return fallback;
  // Must be a root-relative path. "//host" and "/\host" are read by browsers
  // as another site, and control characters are stripped before parsing, so
  // "/\t/host" is rejected along with any backslash.
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;
  try {
    const base = 'https://same-site.invalid';
    if (new URL(raw, base).origin !== base) return fallback;
  } catch {
    return fallback;
  }
  return raw;
}
