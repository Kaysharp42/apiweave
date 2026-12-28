# Web Interface

*Use APIWeave in your own browser, on the computer it runs on. Off by default; you turn it on in Settings › Web interface.*

## Prerequisites

- The desktop app is running. It can be hidden in the tray: see [Background settings](app-tour.md#background-settings).
- Chrome, Edge or Firefox, or Safari on macOS 26 or later.

## Table of Contents

- [Turn it on](#turn-it-on)
- [The address](#the-address)
- [What works in the browser](#what-works-in-the-browser)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Turn it on

1. In the desktop app, open **Settings › Web interface** and turn on **Enable the web interface**.
2. Click **Open in browser**. This opens your default browser and signs it in for 30 days.
3. From then on, type `apiweave.localhost` in that browser.

While the interface is on, the tray menu has **Open in browser** too.

To sign in to another browser or profile on this computer, click **Copy sign-in link** and paste it into that browser’s address bar within one minute. Keep the link private. It works once and signs that profile in for 30 days. **Copy address** copies only the address for browsers already signed in.

### Skip sign-in temporarily

On a trusted computer, turn off **Require sign-in** in the desktop app and confirm **Allow without sign-in**. Open the address directly in any local browser. Other local programs can also use the full app, including running commands as you. On Windows and macOS this includes other users of the computer.

Turn **Require sign-in** back on to disconnect temporary sessions. Quitting APIWeave or stopping the web interface also restores the requirement. Closing the window to the tray leaves access open. Previously signed-in profiles keep their normal sessions until they expire or you turn off the web interface.

What was changed while sign-in was off stays, such as settings, agents or a token for MCP that was read, so look through them if somebody else could have used it.

## The address

APIWeave takes the first of these it can get, and shows the result under **Address**:

| Address | When |
| --- | --- |
| `http://apiweave.localhost` | Port 80 is free. This is usual on Windows. macOS and Linux normally reserve port 80 for administrators. |
| `http://apiweave.localhost:47280` | Port 80 is taken or not allowed. |
| `http://apiweave.localhost:<port>` | Both are taken. APIWeave remembers the port and tries it again next time. |

It chooses again each time it starts. If the address changed, a notice names the new one and every browser has to be signed in again.

If another program has port 80, `apiweave.localhost` without a port opens that program. **Open in browser** always opens the right address.

## What works in the browser

Everything the desktop window does: workflows, runs, projects, environments and secrets, version history and branches, coding agents and their terminals, recording, OAuth sign-in and every Settings page.

The desktop window and the browser can be open together. Runs, workflow edits, git status, branch changes and agent sessions show up in both as they happen. Other changes, such as a new environment, may need a page reload in the other one.

A few things differ, because the page is in a browser:

- **File and folder pickers** open on the desktop and may appear behind the browser. So does the browser window a recording opens.
- **Some shortcuts** belong to the browser, such as `Ctrl+N`, `Ctrl+T` and `Ctrl+W`.
- **A recording** stays with the page that started it. The other one shows the steps once they are saved.
- **An agent's terminal** open in both takes the size of the one you clicked last.
- **Turning off the web interface** from the browser disconnects the page. Turn it on again in the desktop app.

## Security

- **This computer only.** APIWeave listens on `127.0.0.1` and `::1`, so other devices on your network cannot reach it.
- **Your user only, on Linux.** Other users of the computer can read the sign-in link in the process list while the browser starts, so APIWeave answers only programs that run as you (or as root). It asks the system who is at the other end of each connection.
- **No such check on macOS and Windows.** There APIWeave does not look at which user is connecting. What protects you is the sign-in: another user of the computer who gets hold of the link in its one minute, before your browser uses it, is signed in. If you share the computer with people you do not trust, leave the web interface off.
- **Close its tabs before you quit APIWeave on a shared computer.** A tab that is still open keeps trying to reach the port. If another program has taken the port meanwhile, the tab sends it the sign-in, which may still be good when APIWeave starts again.
- **Sign-in is required by default.** The database keeps a hash of each sign-in, never the sign-in itself. When you allow access without sign-in, temporary sessions stay in memory.
- **The sign-in stays at this address.** The browser keeps it in the page's own storage, which other ports of `apiweave.localhost` cannot read, not in a cookie, which it would send to them. Clearing the site's data in the browser signs it out.
- **Other websites are refused.** Requests must carry the interface's own address as their host and origin.
- **Secret values are never shown**, as in the desktop app.
- **MCP access alone** gives agents no access to git accounts, terminals or settings. With sign-in off, any program that can reach the local interface can use those features directly.
- **Turning it off** closes every connection and signs out every browser.

Anyone who can use your signed-in browser profile can do everything you can in the app: run workflows that send your secrets, push to your git repositories, change settings, and start agents, which run commands on this computer. Browser extensions that can read every site can do the same.

## Troubleshooting

- **If the browser says it is not signed in**, use **Open in browser** or copy a fresh sign-in link from **Settings › Web interface**. Sign-ins end after 30 days, when the address changes, when you turn the interface off, and once with the update that moved them out of cookies.
- **If the browser says "APIWeave answers only programs of the user it runs as"**, the browser runs as another user, or this Linux system hides `/proc/net/tcp`. Start the browser as the user who runs APIWeave.
- **If the page says "Not connected to APIWeave"**, start the app. The page reconnects by itself.
- **If another program can't use port 80, or `localhost` shows a message from APIWeave**, turn the interface off, start that program, then turn it on again. APIWeave moves to another port.
- **If Safari can't find the address**, use Chrome, Edge or Firefox. Safari only resolves `.localhost` names on macOS 26 or later.

## Related

- [Tour of the App](app-tour.md)
- [Environments and Secrets](environments-and-secrets.md)
- [Architecture](../reference/architecture.md)
