import { WEB_SESSION_STORAGE_KEY } from "@shared/constants/webInterface"
import { appName } from "@shared/utils/appName"

export const SIGNED_OUT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const DESKTOP_SIGN_IN = `<p>In the APIWeave desktop app, go to <strong>Settings › Web interface</strong> and click <strong>Copy sign-in link</strong>. Paste it into this browser’s address bar within 1 minute.</p>
      <p>For your default browser, click <strong>Open in browser</strong>.</p>`

/** What a browser that is not signed in gets instead of the app. `instructions` is plain text; absent, the desktop app's. */
export function signedOutPage(instructions?: string, endsWithHost?: boolean): string {
  const lasts = endsWithHost ? `when ${asText(appName())} stops, after 30 days at the latest` : "after 30 days, when the address changes, and with some updates"
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Sign in to ${asText(appName())}</title>
    <style>
      :root { color-scheme: light dark; }
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif; }
      main { max-width: 26rem; padding: 1.5rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { margin: 0 0 0.75rem; }
    </style>
  </head>
  <body>
    <main>
      <h1>This browser is not signed in</h1>
      ${instructions === undefined ? DESKTOP_SIGN_IN : `<p>${asText(instructions)}</p>`}
      <p>A sign-in ends ${lasts}. <a href="/">Try again</a></p>
    </main>
  </body>
</html>
`
}

export function asText(text: string): string {
  return text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`)
}

/** Keeps the new session where only this address can read it, then opens the app. The token is base64url. */
export function signedInPage(token: string, nonce: string): { readonly csp: string; readonly html: string } {
  return {
    csp: `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    html: `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${asText(appName())}</title>
    <script nonce="${nonce}">
      localStorage.setItem("${WEB_SESSION_STORAGE_KEY}", "${token}");
      // The "#…" of the link is a place inside the page. Behind "/" it can name no other address.
      location.replace("/" + location.hash);
    </script>
  </head>
</html>
`,
  }
}
