/**
 * The renderer document's policy, sent with index.html by the app:// handler.
 *
 * - Scripts and workers are same-origin only. Monaco is bundled and its workers
 *   are served from app://local; `blob:` workers remain for the dev bundle.
 *   'wasm-unsafe-eval' lets libsodium's wasm build instantiate without
 *   granting eval. The one inline script is the pre-paint theme bootstrap in
 *   index.html; it is allowed by its sha256 hash, never by 'unsafe-inline', and
 *   the hash below must be regenerated with the script's exact text (the test
 *   in web_security.test.ts recomputes it and fails if they drift).
 * - Styles need 'unsafe-inline': Monaco, xterm and the motion library inject
 *   <style> elements at runtime. Fonts are bundled and served from app://local,
 *   so no third-party host is needed.
 * - Images take data:/blob: for response and upload previews and https: for
 *   account avatars.
 * - connect-src has no remote hosts: the renderer makes no network requests
 *   of its own — HTTP runs and update checks all live in main,
 *   outside this policy.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self' app:",
  "script-src 'self' app: 'wasm-unsafe-eval' 'sha256-sAUg3uSe8SGKlAJARTV/cYn9oMzgdBXXw5rJw97m6Ho='",
  "worker-src 'self' app: blob:",
  "style-src 'self' app: 'unsafe-inline'",
  "font-src 'self' app: data:",
  "img-src 'self' app: data: blob: https:",
  "connect-src 'self' app: data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ")

/** The same policy for the web interface, where no `app:` origin exists. */
export const WEB_CONTENT_SECURITY_POLICY = CONTENT_SECURITY_POLICY.replaceAll(" app:", "")
