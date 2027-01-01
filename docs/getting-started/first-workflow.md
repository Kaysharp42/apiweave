# Your First Workflow

*Build and run a real workflow in five minutes using a public, auth-free test endpoint.*

## Prerequisites

- [Installation](installation.md) completed and the APIWeave app open.
- [Concepts](concepts.md) for the basic vocabulary (workflow, node, edge, run, environment).
- No login required. With no workflow open, the app shows Home, with **New workflow**, **Open from git…** and **Start tutorial**.

## Build and Run in Four Steps

1. Click **New workflow** from the sidebar or the Home button. A **Start** node and an **End** node are placed and connected.
2. Click the plus on the line between them and choose **GET request**. The request is put on the line, connected to both, and its editor opens. Set the URL to `https://httpbin.org/get` (a public, auth-free endpoint that answers 200 for `/get` when it is reachable) and close the editor with `Escape`.
3. Point at the line from the request to **End**, click its plus and choose **Assertion**. It is put between the two and goes on to **End** from its **Pass** output. In its editor, set **Source** to **Status code**, **Operator** to `equals`, and **Expected value** to `200`, then close it.
4. Click **Run**. This endpoint needs no environment, so you can leave the toolbar's environment selector on **No environment**. Within a second or two the request and the Assertion turn green. Double-click the request node to read its response body and the Assertion node to read its rule result. The status bar reports **Last run passed** and **Saved**.

You can also build it by hand: drag steps from the **Add nodes** panel (the plus button at the bottom-right of the canvas) and connect them by dragging from one handle to the next. Then delete the direct Start → End edge (select it and press `Delete`), so a run has to go through the request.

The app auto-saves your workflow about 700ms after the last edit, so the database already has the latest version when you run. **Save** on the toolbar, or `Ctrl+S`, flushes immediately.

![Clicking New workflow, dragging GET request from Add nodes and connecting it to Start on the canvas](https://apiweave.app/media/docs/first-workflow-add.webp)

![Clicking Run, watching the request and Assertion turn green and the status bar report the result](https://apiweave.app/media/docs/first-workflow-run.webp)

The captures show the ShopFlow demo workspace used for the product's screenshots. The steps above use the public `https://httpbin.org/get` endpoint, so your request URL and response will look different.

The finished workflow looks like this on the canvas:

```text
[ Start ] -> [ GET https://httpbin.org/get ] -> [ Assertion: status equals 200 ] --pass--> [ End ]
```

![The Assertion node's Rules tab with Source set to Status code and Expected value 200](https://apiweave.app/media/screens/first-workflow-assertion.webp)

## What Just Happened

- The canvas auto-saved your workflow about 700ms after the last edit. The next time you open the workflow, it loads the same shape.
- Clicking **Run** sent a typed IPC call to the main process. The `RunScheduler` picked up the run, the `WorkflowExecutor` walked the graph from Start, and progress events streamed back to the renderer over IPC.
- The green check on the Assertion node confirms the status rule passed: the response code equaled `200`, which is what `https://httpbin.org/get` returns.

## Adding Your First Secret

Once you have the happy path running, store a real API key in the local encrypted secret store and reference it in a second workflow. This is the canonical secret flow.

1. Open **Settings → Secrets** in the sidebar.
2. Click **Add secret**. In the **Add workspace secret** dialog, enter a **Secret name** such as `HTTPBIN_AUTH`, then enter the key in the **Secret value** field. There is no scope picker: the secret is stored in the workspace you are in.
3. Click **Add secret**. The renderer encrypts the value against the install's public key with a Libsodium sealed box before the write request leaves.
4. Click the new row. The details card shows **Workspace**, **Key name**, **Status** `Set · encrypted and write-only`, **Created**, **Updated**, and **Key ID** — never the value or the ciphertext.
5. Drop a second HTTP request node on the canvas, point it at `https://httpbin.org/headers`, and add a header `Authorization: Bearer {{secrets.HTTPBIN_AUTH}}`. Type `{{` in the value field and an autocomplete list pops up with your variables, environment values, and secret names (secret values are never shown) — pick `secrets.HTTPBIN_AUTH` from it instead of typing the full path by hand. Run it. The header reaches the upstream service with the decrypted value, and the value never appears in the run history because the masking layer scrubs it before persistence.

![Typing {{ in a header value opens the autocomplete list of variables, environment values and secret names](https://apiweave.app/media/docs/first-workflow-autocomplete.webp)

The full secret model lives in [Environments and Secrets](../features/environments-and-secrets.md).

## Troubleshooting

- **If Home shows no workflows and you expected existing work**, they belong to another workspace, or none have been created yet. Use the workspace switcher, or click **New workflow** to get started.
- **If Run does nothing**, the main process is not responsive. Quit the app and relaunch. If the issue persists, look for stack traces in the log file: **Settings → Updates → Show update log** opens the folder with today's `apiweave-main-YYYY-MM-DD.log` selected (see [Where Things Live](installation.md#where-things-live) for the path).
- **If the HTTP node turns red with a connection error**, your local network may have blocked the outbound call, or the endpoint may be unavailable. Check the URL and your proxy, then try again.
- **If the Assertion node turns red**, the status code did not match. Click the node to see the actual status, then update the assertion or use a different endpoint.
- **If the environment selector reads No environment**, the workflow is not using an environment. Open **Settings › Environments**, create one if the workspace has none, then pick an environment in the toolbar. The environment you pick is remembered on this machine and preselected for new workflows.
- **If a run stops before anything is sent with the Missing environment variables and secrets dialog**, a `{{secrets.X}}` key is not declared in any scope visible to the selected environment or the workspace, or an `{{env.X}}` key is not defined there. Click **Add secret** or **Set value** to save the secret, or use **Edit “<name>”** to add the environment variable, then run again. See [Before a run: missing variables and secrets](../features/environments-and-secrets.md#before-a-run-missing-variables-and-secrets).

## Related

- [Installation](installation.md)
- [Concepts](concepts.md)
- [The Canvas](../features/canvas.md)
- [Node Reference](../features/nodes/README.md)
- [HTTP Request Node](../features/nodes/http.md)
- [Environments and Secrets](../features/environments-and-secrets.md)
