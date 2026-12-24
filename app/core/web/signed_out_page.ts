export const SIGNED_OUT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

/** What a browser that is not signed in gets instead of the app. */
export const SIGNED_OUT_PAGE = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Sign in to APIWeave</title>
    <style>
      :root { color-scheme: light dark; }
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif; }
      main { max-width: 26rem; padding: 1.5rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { margin: 0; }
    </style>
  </head>
  <body>
    <main>
      <h1>This browser is not signed in</h1>
      <p>In the APIWeave desktop app, go to <strong>Settings › Web interface</strong> and click <strong>Open in browser</strong>.</p>
    </main>
  </body>
</html>
`