# Browser Steps

*Drive a web page in a real browser as part of a workflow: open a URL, log in, click, type and check what the page shows, one node per step, mixed freely with HTTP nodes. For anyone who wants a check of a web page after a merge, against a dev environment, in the same workflow as their API checks.*

## Prerequisites

- [The Canvas](canvas.md) for the canvas, edges and running a graph.
- An environment holding the addresses and the test account you use, such as `BASE_URL` and `TEST_EMAIL`, and the account's password in a secret. See [Environments and Secrets](environments-and-secrets.md).
- Google Chrome, Microsoft Edge, or Playwright's own Chromium or Firefox build on the machine that runs the steps. [Settings > Browser](#settings--browser) says which one is used. Playwright's Firefox is a separate download (choose **Install** in Settings → Browser, or run `npx playwright@1.66.0 install firefox`), not the Firefox you browse with; an ordinary Firefox cannot be used.

## Table of Contents

- [What Browser Steps Are](#what-browser-steps-are)
- [A Worked Example](#a-worked-example)
- [Recording Steps](#recording-steps)
- [Fixing One Step](#fixing-one-step)
- [Needs review](#needs-review)
- [Actions](#actions)
- [Finding an Element](#finding-an-element)
- [Placeholders and Secrets](#placeholders-and-secrets)
- [How a Run Uses the Browser](#how-a-run-uses-the-browser)
- [Language and Time Zone](#language-and-time-zone)
- [Graph Rules](#graph-rules)
- [When a Step Fails](#when-a-step-fails)
- [Agents](#agents)
- [Settings > Browser](#settings--browser)
- [On the CLI](#on-the-cli)
- [Limitations](#limitations)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## What Browser Steps Are

A `browser` node is **one step in a web page**. It carries one `action` — open a page, click, type into a field, check some text — and the runner turns it into one Playwright call against a real Chrome, Edge, Playwright Chromium or Playwright Firefox on your machine.

One node per step is deliberate. The canvas then reads as the list of things a person would do on the page, and each step has its own result, its own error and its own place to fix, instead of one opaque script to debug. A workflow can mix those steps with its HTTP nodes on one graph, so a single run can check the API and the page that uses it.

Add one from the **Add nodes** panel: the **Browser** section has presets for **Open a page**, **Click**, **Type into a field**, **Check text** and **Save a value**. The node editor's action picker offers all thirteen actions below.

Browser steps check what a person sees, which an HTTP check cannot reach: that the form rendered, that the button is enabled, that the signed-in page shows the account's name. They are not a substitute for API tests — the same request sent through a page tells you less about the response than a request node does.

## A Worked Example

The flow this feature is built for: after a merge, sign in to the dev environment and check that the dashboard loaded. Five browser steps:

```json
[
  { "nodeId": "b1", "type": "browser", "config": { "action": "navigate", "url": "{{env.BASE_URL}}/login" } },
  { "nodeId": "b2", "type": "browser", "config": { "action": "fill", "locator": { "kind": "role", "role": "textbox", "name": "Email" }, "value": "{{env.TEST_EMAIL}}" } },
  { "nodeId": "b3", "type": "browser", "config": { "action": "fill", "locator": { "kind": "role", "role": "textbox", "name": "Password" }, "value": "{{secrets.TEST_PASSWORD}}" } },
  { "nodeId": "b4", "type": "browser", "config": { "action": "click", "locator": { "kind": "role", "role": "button", "name": "Sign in" } } },
  { "nodeId": "b5", "type": "browser", "config": { "action": "expect-text", "locator": { "kind": "role", "role": "heading", "name": "Dashboard" }, "text": "Dashboard", "match": "contains" } }
]
```

| Node | What it does |
| --- | --- |
| `b1` | The first browser step starts the browser and loads the login page. `{{env.BASE_URL}}` comes from the run's environment, so the same workflow points at staging or a local server without an edit |
| `b2` | Types the test account's email, also from the environment |
| `b3` | Types the password from a secret. The value never enters the workflow, a stored result or an export |
| `b4` | Clicks **Sign in** by its accessible name, not by position or styling |
| `b5` | Waits up to 10 seconds for the dashboard heading. A miss fails the run with the text it found last |

On the canvas the chain is:

```text
[ Start ] -> [ Open /login ] -> [ Fill Email ] -> [ Fill Password ]
          -> [ Click Sign in ] -> [ Expect Dashboard text ] -> [ End ]
```

To run it, put `BASE_URL` and `TEST_EMAIL` in the environment selected in the toolbar, and store `TEST_PASSWORD` as a secret once. Nothing else is needed: there is no test script to write.

## Recording Steps

The canvas toolbar has a **Record** button beside the Run controls, marked with a red dot. It opens a dialog titled **Record browser steps** and asks for a start address, then opens a real browser window on that address with Playwright's recorder toolbar inside the page: click and type through the flow, and the recorder saves what it captures on the canvas as `browser` nodes. The address is prefilled with `{{env.BASE_URL}}/` when the selected environment, or a base environment it inherits from, defines `BASE_URL`, and with `https://` otherwise; typing `{{` suggests references, as in a node. `{{env.*}}` placeholders are filled from the selected environment and `{{variables.*}}` from the workflow's stored variables; a variable that a step extracts has no value yet, and a secret is refused because the address is saved in the step. The address must start with `http://` or `https://`.

**Start recording.** Starting saves pending edits first; if the save fails, no browser opens. The button opens a window in the browser chosen in [Settings > Browser](#settings--browser), with a fresh, empty profile and the same 1280×720 page a run uses. Recording does not execute the workflow, but it acts on the real site: the clicks, submissions and navigations you make happen there. Recorded steps are added to the workflow on the canvas and run only when you click **Run**.

Wait for the Recording bar (the recording toolbar) to appear before acting:

- Starting, and attaching after a replay for **Re-record from here** or **Record after this step**, wait up to 5 seconds for the Recording bar. It appears once Playwright's recorder is listening in the page; busy page scripts can delay it.
- If it has not appeared, a toast says once per recording "The recorder took a long time to start; actions made before the Recording bar appeared may not be recorded." Recording continues, but input sent before the Recording bar appears may be missed.
- A page that never shows the Recording bar waits the full 5 seconds. If the page closes, crashes or the browser disconnects during the wait, the wait ends promptly.
- The 5-second wait is only for starting and attaching. After you navigate to another page while recording, wait for the Recording bar to appear again before acting.

![Recording browser steps: each click and typed value lands in the Recording frame on the canvas](https://apiweave.app/media/docs/browser-record-loop.webp)

**While it records.** The canvas toolbar reads **Recording — N steps** and carries a **Stop** button. One recording runs at a time in the whole app, so **Record** is disabled while another workflow is being recorded, while a run is in progress, and while the workflow is loading.

**What becomes a step.** The recorder adds nodes live as you act:

| What you do | The step |
| --- | --- |
| Load a page | **Open a page** |
| Click an element | **Click** |
| Type into a field | **Type into a field**, one step per field, updated as you type |
| Tick or untick a box | **Tick a checkbox** / **Untick a checkbox** |
| Choose an option | **Choose an option** |
| Press Enter, Tab, Escape, an arrow or a shortcut | **Press a key**, with its modifiers: `ControlOrMeta+Enter` |
| Click **Assert visibility** in the recorder toolbar | **Check it is visible** |
| Confirm **Assert text** in the recorder toolbar | **Check text**, `contains` the confirmed text |
| Click **Assert value** on a form field | **Check a field's value** |

Clicking into a field before typing into it is not a step of its own. Letters and digits typed into a field are part of its **Type into a field** step, not separate key presses.

A navigation the page starts itself is not a step: when a choice or another action submits its own form and reloads the page, the recording keeps the action and does not add an **Open a page** after it. When that navigation changes the path, the recording checks the new path with one address check and no landmark check. If the dropped navigation had no Referer and was no POST, so it was dropped only because it came within 1 second of the action, the recording warns once: "An address opened right after another action was not recorded. If you opened it yourself, add an Open a page step." An address that changed in place does not warn. Recordings made before this change may hold an extra **Open a page** right after a choice that submits its form; delete that step, or re-record that part. A person who opens an address within 1 second of a choice or tick loses that **Open a page** step; after a click, key press or typing it can be lost for up to 5 seconds, without a warning, because Playwright itself treats it as caused by the action. A choice that saves for more than 1 second and then reloads the page records an extra **Open a page** step.

A key that does not edit text (Escape, Tab, Enter, an arrow, Home, End, Page Up, Page Down or F1–F12, alone or with Shift) pressed while nothing on the page is focused is recorded with no element, so the run sends it to the page's keyboard. A key that loads a new page keeps the element the recorder named.

Moving the pointer is never recorded. A menu that opens only on hover records the click on its item but not the hover that opened it, so the step fails when it runs: add a **Hover** step on the menu before that click.

**How a step is named.** Each recorded step is titled after what it acts on: **Fill Email**, **Click Continuer**, **Open /login**, **Choose Plan**, **Expect Total visible**. A placeholder in that name reads as the variable or secret it stands for — `{{variables.client}}` is shown as `client`, and `{{secrets.TEST_PASSWORD}}` as `TEST_PASSWORD` — never as its raw braces. A title you rename is yours and is not overwritten by later edits or recordings.

**Checks the recording adds.** After a click or key press that changes the page, the recording normally waits for the page to stop changing (at most 1.5 s) and compares it with the page before that action. When it finds a clear new path, landmark or message, it adds one check after the action so a run waits for the change before the next step acts — a single-page app that swaps the form for its next step without changing the address does not race ahead:

- **The address's path changed**: **Check the page address**, `match: "contains"` the new path, such as `/offers/new`. The query and fragment are left out, and so is the root path `/`, which every address contains.
- **Otherwise, a landmark appeared**: **Check it is visible** on the best one — an alert or status message first, then a dialog, then the highest-level heading — as a role and exact name, or a message's text when it has no name: `Expect Step 2 visible`, `Expect Offre envoyée visible`.
- **Nothing changed**: no check.

Automatic checks are best effort: a check can be omitted when you stop or close the window soon after the action, although one navigation check can still be added as the recording ends. A check is added only when its locator finds exactly one element, and never when its text is a secret or holds a value typed or chosen during the recording, since that is test data. The page is read only for these landmarks; nothing else of it is kept. Add an explicit expect step to verify the final outcome you need, and delete a check you do not want like any other step.

**Checks.** The toolbar's assert buttons record a check on the element they name:

- **Assert visibility** records **Check it is visible**.
- **Assert text** opens a small box inside the page, prefilled with the element's text and editable. Confirming it with ✓, or with Ctrl+Enter — Enter adds a new line — records **Check text** with `match: "contains"` and the confirmed text. When Playwright reports a whole-text check, `match` is `equals`.
- **Assert value** on a form field records **Check a field's value** with the field's current value.

The expected text goes through the same substitution as a typed value:

- **Text equal to a variable of the selected environment becomes `{{env.NAME}}`** when the variable's value is four characters or more.
- **A check cannot hold `{{secrets.*}}`.** A check whose expected text is a secret of any length, or contains one, is not recorded, and a toast says "A step was not recorded because it contained a secret value."
- **A value check on a password field is not recorded**, and a toast says "A check on a password field was not recorded: it would have stored the password."

**Dialogs.** Every `alert()`, `confirm()` and `prompt()` the recorded page shows is answered with **OK**, and a `prompt()` is answered with empty text rather than the default the page offered — the run does the same, so a flow that relies on the default value does not get it. The click or key press that opened it is recorded with `dialog: "accept"`, shown in the step's panel as **If the page asks for confirmation: Click OK**, so the run does what the recording did. A toast says so once per recording and names the step to change. The recording itself always clicks OK: to record the Cancel path, record the flow, set that step to **Click Cancel**, then re-record or edit the steps after it.

If a dialog follows a step that cannot answer one — a page load, typing, a check — or appears long after the last step, as one a page raises on a timer does, a toast says that dialog is cancelled when the workflow runs.

**Where the steps go.** They are collected in a new frame named `Recording <date and time>`, placed below the selected node when exactly one node is selected and it is not a frame, or below Start, and the steps are chained after that node. That node stays the starting point if the window reloads or the app quits before the steps are saved, even if the selection changes. Whatever that node was connected to follows the last recorded step, so recording after Start in a Start → End workflow gives Start → steps → End. If the workflow has no End and the step the recording starts after leads nowhere, one is added after the frame with the first step, in the same edit. That splice happens only when the node has exactly one outgoing connection; otherwise the steps are added as an extra branch. Steps are saved by auto-save like any other edit, and **Undo** removes them. A step deleted while recording stays deleted.

**Values.** The recorder never stores a value it can name instead.

- **A typed value equal to a variable of the selected environment becomes `{{env.NAME}}`.** Typing the test email that `TEST_EMAIL` holds gives `{{env.TEST_EMAIL}}`, and a page address that starts with an environment variable's URL becomes `{{env.BASE_URL}}/login`. A workflow variable used in the start address is kept the same way, as `{{variables.site}}/login`.
- **A typed value equal to a secret of the workspace or the selected environment becomes `{{secrets.NAME}}`**, and a secret inside longer text is replaced by its placeholder.
- **Text typed into a password field (`<input type="password">`) that matches no secret becomes `{{secrets.UNSET_PASSWORD_1}}`**, numbered, never reusing a name already in scope or in the workflow. The typed value is discarded and is never sent to the canvas, not even partly typed. The node shows a **needs secret** badge, and its **Text to type** field says the secret is not set, with a **Save as secret** button that opens the workspace secret form with that name filled in; or type `{{` in the field to pick an existing secret. Until it is set, a run that would read it is refused before its first step, and the **Missing environment variables and secrets** dialog lists it; save it there or with **Save as secret**.
- **Text that ends in the beginning of a stored secret is held back** once it matches four characters or more, until it either completes the secret or stops matching. A recording that ends while text is still held back gives the step a placeholder secret, `{{secrets.UNSET_SECRET_n}}`.
- **A page address that contains a secret is not recorded, and neither is a step whose element locator would show one, or the start of one.** Playwright shortens an element's name to a unique prefix when it builds a locator, so a locator that shows a secret or ends in the first four or more characters of one is not recorded. A password typed during the recording counts as a secret here too, also when a page shows it half masked. A toast says so.

The element the recorder picked becomes the same structured locator the node editor edits: role and name, label, placeholder, text, alt, title, test id, CSS, with **inside** parents, `hasText`, `has`, `under`, `nth` and iframe. When nothing identifies it alone, or it is in an iframe inside another iframe, it becomes a **Needs review** step instead (see [Finding an Element](#finding-an-element)).

**How a recording chooses an element.** The recorder decides how to find the element while the click or typing is still happening, before the page can change. It accepts a way of finding the element only when it finds that exact element and no other. What the page gives no reason to trust makes the step stricter, never looser.

For a control inside a row, list item or card, the recorder reads what that record shows and stores its lasting details, at most four, each in its place:

- The record's **own number** is enough by itself. A number is the record's own when its column header says so (`Order`, `Invoice no.`, `ID`, `Ref`) or a card's text starts with it (`Order A02`), and no other record shows it. If the record also shows a date (`3 Dec`, `24.12.`), the date is stored too, so that two payments of one order differ. Short numbers that look like a date, such as `3/12` or `12.10`, count as one. A date in a status-like column, such as `State` or `Updated`, is not stored.
- Without its own number, dates and amounts are stored too, beside names and numbers. A customer number, a name and a city can all belong to that customer's next order.
- With only one lasting text, a status is stored as well. One lasting text beside nothing but a passing time such as "5 min ago" becomes a **Needs review** step with reason `ambiguous-target`.
- A name that every record shows is stored last, if there is room: it can say which list this is. Other text that every record shows is left out. A number that is only the record's place in the list, counted down, up or on from an earlier page, is left out whatever its header. A prefix with a number (`P1`) is stored beside the title, so when it moves the step fails.
- In a card or dialog, a count (`12`, `3 items`) is never stored. When it is the only one on the page, its dates, amounts and statuses are not stored either.
- A record that shows only changing texts (dates, prices, statuses, counts, ranks) becomes a **Needs review** step with reason `ambiguous-target`.

**What counts as a record.** A table row always counts. A list item, card or dialog counts when it is one of a list or says what it is, even when there is only one today:

- its element says so: `li`, `article`, `details`, `tr`, dialog, or the matching role;
- a sibling of the same kind is only hidden;
- its class ends in a word like `card`, `item` or `row`, or its parent's ends in `list`, `results` or `queue`;
- it shows its own number.

Otherwise it is a plain part of the page. A button there is found by its own name. The heading above it (`Under heading`) is stored only when the page has several such buttons, because a heading can hold a month, a count or a greeting that changes.

**A list's own count is never stored.** A text such as `1 - 10 sur 312`, `Showing 1 to 10 of 312 entries` or `Page 2 of 14` says which part of a list is shown, and changes with every new record. A button beside it is found by its own name; one without a name that looks like others on the page becomes a **Needs review** step.

**Custom dropdowns.** A button that has no other lasting detail is found by the field it belongs to, when the smallest box around it, or the button itself, holds exactly one field with a `name`, `id` or placeholder of its own. The option shown in it can then change.

**Tabs and grids.** Tabs whose parts are the same kind of box are told apart by their texts, even while the others are hidden. A control in a tab panel always gets the panel. In a grid of divs, a list item or card can be found by which part it is, by number from 1, when all records have the same number of parts and no heading.

**Text that looks like a secret is not stored** in a name, text, hint or link address. The recorder leaves out:

- keys with a known prefix, and long random-looking words;
- serials, licence codes and keys written in groups (`k7f2-99ab`, `4F7K-92QX`). A UUID and a short commit hash of 7 to 12 hex characters are kept;
- whatever stands in a column headed password, token, PIN or the like, and six digits under `Code`;
- in a row or card, a single word of five or more characters right after a text ending in such a word (`Password`, `Client secret:`), even when it is really a name (`Reset password`, `ann.lee`); an email address is kept;
- a text that says "password", "code" or "PIN" together with a value that has digits;
- an address with a password in it, and a link address with a random-looking part, or under `/reset`, `/invite`, `/verify`, `/share` and the like with a code.

The words are known in English, French, German and Spanish. Any other secret is stored like ordinary text. If too little is left to tell the record apart, the step becomes **Needs review**.

If none of these finds exactly one element, the action becomes a **Needs review** step with reason `ambiguous-target`. Its description says which of the look-alike elements you used and a text beside it, such as `Recorded on match 2 of 6 for this element on the page, near "Model".`, so you or an agent can find it again; the text is left out when it may stand beside a secret. The recorder never uses a position, a shortened name, a generated id or class, a hidden field, a typed value or rich-text content.

When a record has its own number, a changed price, status or count does not matter, but a changed date, or a number that looks like one, makes the step fail. Without its own number, the prices, dates and other numbers beside its names are stored too, and with only one name also the status. If one of those changes, the step fails instead of guessing. If a record's lasting details change (for example a name is edited) or the record is gone, the step fails with "found nothing". It can act on another record only when that one shows all the same stored details. A click on day "15" in a calendar is recorded as "15" and clicks the 15th of whichever month is shown; it is not tied to that month.

![A recorded password step marked needs secret, with its Save as secret action](https://apiweave.app/media/screens/browser-needs-secret.webp)

**Saved for review.** An interaction the recorder cannot capture safely is saved as a **Needs review** step instead of dropped, with a warning toast once per recording. Examples include popups, file uploads, unsupported toolbar checks, unmeasured canvas clicks, unsupported actions, early input and an uncertain end; all reasons and repairs are in [Needs review](#needs-review). The gap stays visible on the canvas, after reopening, and in exports and Git.

**Input before the recorder is ready.** If you click or press a key on the top-level page before the Recording bar appears, the recording saves one **Needs review** step without a target, with reason `input-before-recorder`, for that page load, and warns once per recording. The step stores no target, keys or typed text; its place among the steps is approximate around a navigation and can be conservative. The warning can appear even if the field later ends up holding the full typed text: typing that starts before the Recording bar appears can still be captured once the recorder is listening, but the first input was not seen. Input inside a frame or a popup may be missed. Wait for the Recording bar before acting.

**Saving a value.** The recorder toolbar has no save-a-value mode. Right-click any browser step on the canvas that acts on an element — it has a locator, is not already an extract, and does not tick or untick a checkbox, whose element has no text and whose value is not its state — and its menu offers **Turn into extract**. It asks for a variable name, suggesting one made from the element's name: an element named "Order number" suggests `orderNumber`. The step keeps its element and becomes **Save a value** (`extract`): a form field — one a step typed into, chose an option in, or checked the value of — is read for its value, any other element for its text. The step's own fields are dropped — the typed text, the expected text, the click options, the dialog setting — while its `description`, `timeoutMs` and `continueOnFail` stay, and its title becomes **Save a value** unless it was renamed. Anything other than an unaccented letter A–Z, a digit or `_` is dropped from the name typed — accented letters included — and a name with no letter A–Z is refused. **Undo** takes the change back. Later steps read the value as `{{variables.NAME}}`. This works on a recorded step and on one added by hand.

**Making a value a variable.** A step that holds a literal can move it into a workflow variable instead. The step's menu offers **Make value a variable** for a fill's text, a select's option, an expected text or value (`Expected text`, `Expected value`, `Option`), or the text that finds its element (`Element name (button)`, `Element label`, `Element text filter`); it is not offered for an empty field, one already holding a placeholder, or a fill whose element looks like a password field. The dialog suggests a name from the step's target (`Search client` → `searchClient`), reuses a variable already holding the same value, and refuses a name holding another value. When other steps hold exactly the same text, **Also replace the same value in N other steps** rewrites them too. Value fields and locator fields are separate families, so a fill typing `Search` never rewrites the button named `Search`. The variable and every rewritten step are applied together, and **Undo** takes them back. Later steps read the value as `{{variables.NAME}}`. This is different from **Turn into extract**: that reads a value off the page, while this moves a value the step already holds.

**Finishing.** Press **Stop**, or close the browser window.

- Steps already received are handled in order, the latest typing update for a field is kept, and the browser closes after them.
- **Stop** waits up to 2 seconds for a click still on its way. If the page does not answer, the recording ends with a **Needs review** step.
- Closing soon after a click or a navigation — including pressing Enter to submit — can add a conservative `delivery-unproven` **Needs review** step even when the action was recorded.
- An uncertain end — a fast close, a recording failure, a page crash or browser disconnect, or running out of time while finishing — ends with one last blocking `delivery-unproven` **Needs review** step without a target.
- The frame stays on the canvas as ordinary steps: edit, move, run, or undo the recording. Recording is a desktop-app feature only — an agent cannot record over MCP and the CLI cannot record — and it never writes a workflow itself: the canvas inserts the steps.

**Reloads, quitting and recovery.**

- If the app window reloads while recording, recording continues. Unsaved steps are put back on the canvas when you return to the workflow, after the node the recording started from — the selected node when exactly one non-frame node was selected, or Start, or the named step for **Record after this step** — even if the selection has changed. If some of the recording's steps were already saved, the unsaved ones continue from the recorded steps still in the graph, and edits you made to saved steps are kept.
- If the app window reloads while a recording is starting, it is picked up when it starts successfully: **Stop** is available again, though you may need to reopen the workflow. A failed start leaves no partial steps on the canvas.
- If a save conflict offers **Load latest**, recording steps still awaiting save are put back after the saved version loads. An unsaved **Re-record from here** replacement is applied only if the original chain, the steps connected at either end and the actions of the steps it replaces are still as they were; otherwise it is not applied.
- If the node the pending steps follow is gone, the original chain changed or it is unclear where pending steps belong, APIWeave does not guess, remove the old steps or append the new steps beside them. The pending steps remain and a warning says so. Restore the intended graph and retry, or explicitly discard that workflow's pending recording; there is no separate save for pending steps.
- While steps from the last recording are still awaiting save, a new recording is refused: "The steps of the last recording are not saved yet. Open its workflow and let it save, then try again."
- On a normal quit, APIWeave waits up to 3 seconds in total for the recording to open, stop and save. If the recording is still opening or its end cannot be confirmed when that wait runs out, it keeps the pending recorded steps on this machine and adds one final **Needs review** step without a target, with reason `delivery-unproven`, even if no step reached the canvas. If the recording stopped cleanly and only confirmation that the steps were saved is missing, the unsaved steps are kept without an extra step.
- Quitting while secrets are still being looked up or the start is still being prepared, before a browser launch has been attempted, during a replay, while picking an element or after an intentional **Discard** of that workflow does not add the `delivery-unproven` step. If a browser launch or recorder opening has already been attempted and is still unresolved when the wait runs out, the step is added.
- Choosing **Discard** for that workflow when closing discards its pending recording without restoring it and removes its recovery copy. **Cancel** stops the close and keeps the app open with the changes.
- The recovery copy holds the pending steps and the information needed to put them back in the workflow; it stays on this machine and is not included in exports or Git. Once restored and saved, the steps are ordinary workflow steps and are included like any other. A forced app kill can still lose steps that were not saved.

## Fixing One Step

A page changes: a button is renamed, a field moves. A single step can then be fixed without recording the whole flow again. A browser step's action menu — right-click it or use its **⋯** button, both open the same menu — offers **Re-pick element**, **Re-record from here** and **Record after this step**, beside **Run from here**, **Turn into extract** and **Make value a variable**.

**The replay.** All three save the canvas first, then replay the workflow up to the step, not including it, as an ordinary run — **Record after this step** runs the step too: it appears in run history and on the canvas, uses the selected environment and its secrets, and opens a visible window in the browser chosen in [Settings > Browser](#settings--browser). The toolbar reads **Replaying the steps…** with a **Cancel** button; **Cancel** stops the run and closes the window, and nothing changes. The steps before must pass. If one fails, a toast says "The steps before this one did not pass, so there is no page to continue from. The run is in the run history: fix the step that failed first. If the earlier steps were recorded in a different language or time zone, set the language and time zone in Browser for this workflow and try again." When no browser step before it opens a page, a toast says so and suggests **Record**. All three are offered only on a step a run reaches from Start, through connections: on a step nothing leads to from Start, a replay would never get there. A replay that ends without reaching the step anyway — a condition took the other branch — fails, and the run history says "The run ended without reaching <step>, where it was to stop". One of these runs at a time in the whole app, sharing the slot with **Record**, so none of these actions is offered while a recording, a re-pick or a re-record is in progress, while a run is in progress, or while the workflow is loading. A dialog answer set on the last replayed step (**If the page asks for confirmation**) that no dialog used is dropped before the page is handed over, so it cannot answer a dialog you open. All three are desktop-app features only: an agent cannot do any of them over MCP, and the CLI cannot.

**Re-pick element.** Offered on a step that acts on an element, when a browser step before it opens a page. After the replay the toolbar reads **Click the element in the browser**, with **Cancel**. In the browser window, moving the pointer highlights elements and shows their locator; clicking picks an element **without clicking it**, so picking a Delete button deletes nothing. The step's element is replaced by the one picked. Its action, its value, its options, its description and its timeout stay, no other step changes, the window closes, and a toast says "The step now uses the element you picked". **Undo** takes it back, and **Cancel** or closing the window changes nothing. An element is not saved when its locator would show a secret or the start of one (toast: "The element you picked shows a secret value, so its locator was not saved. Pick an element near it instead."), or when Playwright cannot describe it as a locator (the toast says to pick another one or edit the step's element by hand). Re-pick changes only the element: to change what a step does, edit it, or use **Re-record from here**.

![Re-pick element replaying the earlier steps, then picking the renamed button in the live browser window](https://apiweave.app/media/docs/browser-repick-loop.webp)

**Re-record from here.** Offered on a step when a browser step before it opens a page, the step has exactly one incoming connection, that connection comes from a node that leads only to this step — not from one of a condition's branches — and the step has at most one outgoing connection. After the replay, recording starts on the page exactly as the replay left it, without reloading it, so the first step recorded is your first action. The toolbar reads **Recording — N steps** with **Stop**, and everything in [Recording Steps](#recording-steps) applies: checks, dialogs, typed values and secrets.

![Re-record from here replaying the earlier steps, then recording the changed actions into a Re-recorded frame](https://apiweave.app/media/docs/browser-rerecord-loop.webp)

**What is replaced.** When the first new step arrives, it takes the place of the step and every browser step after it in a straight line, in one edit, so **Undo** puts the old steps back. The line stops at:

- a step of another kind, such as an HTTP request;
- a step with more than one way out;
- a step that two connections lead into.

The new steps go back into the recording frame the replaced step was in, on the cells the replaced steps leave, and the frame keeps its name and any steps still in it. If the workflow has no End and the step before the replaced line leads nowhere, one is added after the recording in the same edit. A group you made yourself is never written into: the new steps get a fresh `Re-recorded <date and time>` frame, and the group goes only if the replacement leaves it empty. Stopping before anything is recorded leaves the steps as they were, and a toast says "Nothing was re-recorded, so the steps are unchanged". If a re-recording ends uncertainly before any step was reliably captured, the single `delivery-unproven` **Needs review** step takes the place of the replaced steps, runs are blocked, and **Undo** brings the originals back. The replacement is checked against the original chain, the steps connected at either end and the actions of the steps it replaces, including after **Load latest**. If the step before them is gone, the chain changed or it is unclear where they belong, the new steps are not placed: nothing is removed or appended. The new steps stay pending with a warning; restore the intended graph and retry, or explicitly discard that workflow's pending recording.

**Record after this step.** Adds steps without replacing any: use it to carry a flow on from its last step, or to insert steps in the middle of one. Offered on any step a run stops after — not Start or End — when that step or a browser step before it opens a page, and the step has at most one outgoing connection, and not from a condition's or an assertion's outputs. HTTP and other steps after a page is opened offer it too. The replay runs every step up to and including this one and nothing after it; recording then starts on the page the step left, and the toolbar reads **Recording — N steps** with **Stop**. The new steps go into a new frame named `Recording <date and time>`, connected between the step and whatever followed it, so `open → delete → End` becomes `open → new steps → delete → End`; on a step with nothing after it, they are appended. The whole insert is one edit that **Undo** takes back. Stopping before anything is recorded changes nothing, and a toast says "Nothing was recorded, so the steps are unchanged". The named step is kept as the starting point across reloads and quits before the steps save; if it is gone or the graph changed so the insert cannot be placed cleanly, the new steps stay pending with a warning (see [Recording Steps](#recording-steps)). The new steps are never added as a parallel branch: a run drives every branch on one page, one step at a time, so a second branch of browser steps would act on whatever page the first left.

## Needs review

A **Needs review** step is a recorded interaction the recorder could not capture safely. Instead of dropping it or guessing, the recording saves it as a `needs-review` step so the gap stays visible on the canvas, after reopening, and in exports and Git. The step stores its reason and, when safe to keep, the element's locator. It stores no typed text, value, file name or page address; the `delivery-unproven` and `input-before-recorder` steps store no target, keys or text.

A Needs review node keeps a **Needs review** badge on the canvas. The toolbar summary counts it among the recorded steps, for example `12 steps recorded · 1 needs review`. Click the summary to frame the first Needs review step on the canvas.

| Reason | What happened |
| --- | --- |
| `upload` | A file upload opened the file chooser. No file name is stored |
| `image-map` | A click landed on an `<area>` of an image map |
| `popup` | An action happened in a new window or tab. No locator is stored |
| `unsupported-check` | A recorder toolbar check APIWeave has no step for, such as checkbox state or an ARIA snapshot |
| `click-unmeasured` | A canvas click whose position could not be measured |
| `processing-error` | A recorded action could not be processed. Re-record from here, or replace it with a step |
| `unsupported-action` | APIWeave cannot replay this action, such as clearing all choices in a multi-select or a single click action with a `clickCount` above three. Use **Replace with step**, or **Delete** if the action is unnecessary |
| `ambiguous-target` | Nothing lasting tells this element apart from others like it, or a record shows only dates, prices, statuses or counts, or only a name beside a passing time. Re-pick the element, edit the step to name a lasting detail such as an ID, name or heading, or delete it if it was a stray click |
| `delivery-unproven` | The recording ended before it could confirm every action was captured, such as after a quick close, a crash, a disconnect or a finishing deadline. One step without a target is added last |
| `input-before-recorder` | Trusted pointer or key input reached the top-level page before the recorder was listening. One step without a target per affected page load; it stores no keys, text or target, and its place can be approximate or conservative around a navigation |

When processing an action received from Playwright fails, the recorder adds a blocking `processing-error` step and warns once per recording; a failure while editing a recorded step replaces the partial fill.

**Runs refuse a Needs review step.** Both the desktop app and `apiweave run` (CI) stop before the first step with the error diagnostic `browser_needs_review`, which names the step and its reason: `Needs review (<reason>): <label>. Repair or delete it before running.` On the CLI, the run exits with code 1.

**Repairing one.** Select the step and open its panel. The reason is read-only. There are four repairs, each a single edit that **Undo** takes back:

| Repair | What it does |
| --- | --- |
| **Replace with step** | Replaces the Needs review step with a real step you choose, keeping its locator when it has one |
| **Re-pick element** | Picks a new element for the step, keeping its reason, action and position. Not offered for `popup`, `delivery-unproven` or `input-before-recorder`, which have no captured element. The step stays Needs review until it is replaced |
| **Re-record from here** | Replays the earlier steps and records new steps in place of this one (see [Re-record from here](#fixing-one-step)) |
| **Delete** | Removes the step |

For `delivery-unproven` and `input-before-recorder`, there is no captured element, so **Re-pick element** is not offered. Compare the steps with what you did before repairing: use **Re-record from here** to capture the affected part again, or **Replace with step** when you know what the step should do. **Delete** only when you are sure the missing action is not needed.

## Actions

Each node has exactly one `action`. The table lists the action name as the workflow stores it, its fields, and what it does.

| Action | Fields | What it does |
| --- | --- | --- |
| Open a page (`navigate`) | `url` | `page.goto(url, { waitUntil: "load" })`. The URL must be an absolute `http://` or `https://` address. Default timeout 30 seconds |
| Click (`click`) | `locator`, optional `position`, `button` (`left`, `right`, `middle`), `clickCount` (1 to 3; 2 is a double-click), `modifiers` (`Alt`, `Control`, `ControlOrMeta`, `Meta`, `Shift`), `dialog` and optional `scrollTo` | Clicks the element; with a measured canvas `position`, clicks that point inside the canvas |
| Type into a field (`fill`) | `locator`, `value`, optional `scrollTo` | Replaces the field's contents with `value`; empty clears it. The only field on any step that accepts `{{secrets.*}}` |
| Press a key (`press`) | `key`, optional `locator`, `dialog` and optional `scrollTo` | Presses a Playwright key name such as `Enter`, `Tab`, `Escape`, `ArrowDown`, or a chord such as `Control+A`. With a locator the element is focused first; without one the page's keyboard is used |
| Choose an option (`select`) | `locator`, `values`, optional `scrollTo` | Selects one option by its value or its visible label. Several values select several options of a multi-select |
| Tick a checkbox (`check`) | `locator`, optional `scrollTo` | Checks the box |
| Untick a checkbox (`uncheck`) | `locator`, optional `scrollTo` | Unchecks the box |
| Hover (`hover`) | `locator`, optional `scrollTo` | Moves the pointer onto the element, for a menu that opens on hover |
| Check it is visible (`expect-visible`) | `locator`, optional `visible` (default `true`) | Waits until the element is visible, or with `visible: false` until it is hidden or gone |
| Check text (`expect-text`) | `locator`, `text`, optional `match` | Waits until the element's text matches. The check that a page loaded correctly |
| Check a field's value (`expect-value`) | `locator`, `value` | Waits until a form field holds exactly this value, for a prefilled form |
| Check the page address (`expect-url`) | `url`, optional `match` | Waits until the page's address matches, for a redirect after a sign-in |
| Save a value (`extract`) | `from` (`text`, `value`, `attribute`, `url` or `title`), optional `locator` and `attribute`, `variable` | Reads something off the page into a workflow variable, which later nodes read as `{{variables.<variable>}}` |

**Scrolling to an element first.** Click, fill, press on an element, check, uncheck, select and hover take an optional `scrollTo`: a place in the window from `0` (top) to `1` (bottom). Before acting, the step scrolls the element's middle there, lets the page draw a frame, then acts. The recorder sets it when you scrolled a box or the page before using something in it, so a dropdown whose list closes on scroll stays open. For an older recording, turn on **Scroll to it first** in the step's **Element** card — on the step that opens the list, never on the option — which stores `0.5`. If it is on for something inside a list that closes on scroll, the list closes and the step fails, or a key press passes without picking anything. Sideways scrolling is not noted. A field that is `display:none` or missing until you scroll is still not found (one hidden with `visibility:hidden` is found). A scroll of the page around an iframe is not noted for steps inside it. A closed shadow root is not seen.

A recorded step can also be `needs-review`; it is not offered in the action picker and never runs. See [Needs review](#needs-review).

Every step also takes these three fields:

| Field | What it does |
| --- | --- |
| `timeoutMs` | The longest the step keeps trying, in milliseconds (100 to 300000). Default 10000, or 30000 for **Open a page** |
| `description` | Free text for the reader. A recorded step is titled after its action and target (`Fill Email`, `Click Continuer`); a step added by hand uses its label or the action's own words. A placeholder in the title reads as the variable or secret name |
| `continueOnFail` | Whether a failed step lets the run continue down its outgoing edge. The run is still marked failed |

**Clicking a canvas.** A click on a `<canvas>` records the point it landed on relative to the canvas's padding box, in CSS pixels: `{ "status": "measured", "x": 20, "y": 50, "width": 200, "height": 100 }`. Replay clicks that point instead of the centre; a click with no `position` still clicks the centre. A positioned click is read-only: change its target with **Re-record from here**, and **Re-pick element** is unavailable for canvas clicks.

Replay requires the recorded `width` and `height` within 1px. A resized, transformed or CSS-zoomed canvas, or one with a fractional padding-box origin, is refused because the point would drift. When the recorder cannot measure the point, it saves the click as a [Needs review](#needs-review) step with reason `click-unmeasured` instead of guessing. The graph check reports `browser_needs_review` as an error and a run refuses to guess. To change a canvas target, use **Re-record from here** with no CSS transform or zoom.

**Waiting.** Playwright waits for the element to exist, become visible and become clickable before acting, so a step does not need a Delay in front of it. `expect-*` steps keep reading the page until the condition holds or `timeoutMs` runs out, then fail with what was expected and what the page showed last.

**Text comparison.** Runs of whitespace in both texts are collapsed and the ends trimmed, so line breaks in the markup do not matter. `match` decides the rest:

| `match` | Passes when |
| --- | --- |
| `contains` (the default) | The element's text contains the expected text |
| `equals` | The two texts are the same |
| `matches` | The expected text is a JavaScript regular expression that matches. It runs in the same sandbox as the `matches` assertion operator, so a runaway pattern is stopped after 100 ms |

**Dialogs.** An `alert()`, `confirm()` or `prompt()` a step opens is **cancelled** unless the step says otherwise, which means a `confirm()` flow stops the way a person clicking Cancel would. Set `dialog` to `accept` on the `click` or `press` that opens it to click OK instead, or to `dismiss` to be explicit. In the node editor this is **If the page asks for confirmation**. A [recording](#recording-steps) answers dialogs with OK and records `accept` on the step that opened them.

## Finding an Element

A locator says which element a step acts on. It is structured rather than a string, so the node editor edits it field by field and it survives a restyle.

| `kind` | Finds | Playwright method |
| --- | --- | --- |
| `role` | An element by its accessible role, and optionally its accessible name | `getByRole(role, { name })` |
| `label` | A form field by its label | `getByLabel` |
| `placeholder` | An input by its placeholder text | `getByPlaceholder` |
| `text` | An element by its visible text | `getByText` |
| `testId` | An element by its test id, usually `data-testid` | `getByTestId` |
| `alt` | An image by its alt text | `getByAltText` |
| `title` | An element by its title attribute | `getByTitle` |
| `css` | An element by a CSS selector | `locator` |
| `selector` | A raw Playwright selector, produced by the recorder when nothing better exists | `locator` |

**Pick a role and a name first.** It is what the page exposes to a screen reader, it is what a person reads on the button, and it does not change when the layout does. Then `label` for a form field, then `testId` when the page has one, then `placeholder`, `text`, `alt` or `title`. `css` is the fallback when nothing names the element. `selector` exists so a recording never loses a step; do not write one by hand, and the graph check raises a notice when a step has one.

A role without a name is usually ambiguous — most pages have several `button` elements. Useful roles include `button`, `textbox`, `heading`, `link`, `checkbox`, `combobox`, `radio`, `tab`, `dialog`, `listitem`, `row`, `navigation` and `main`. The ARIA snapshot of a failed step lists the roles and names the page actually has.

`exact` is off by default, so `name` and the text kinds match case-insensitively as a substring. Set `exact: true` to require the whole string.

Six modifiers narrow a locator further:

| Modifier | What it does |
| --- | --- |
| `hasText` | Keeps only elements whose text contains this. Placeholders work in it |
| `has` | **Record shows**: keeps only a row, list item or card that shows every one of these texts. A table row's text can name its column by header or number from 1; a list item or card's text can name which part it is by number from 1 (`[{ "text": "A02", "column": "Order" }]`) |
| `under` | **Under heading**: keeps only elements whose nearest heading above is this text |
| `nth` | Picks one match by zero-based index. `-1` is the last one |
| `within` | Searches inside a parent locator: the button in one specific table row |
| `frame` | The CSS selector of an iframe; the rest of the locator is searched inside its content |

They apply outside-in: `frame`, then `within`, then the kind, then `hasText`, then `has`, then `under`, then `nth`. A delete button in a named row:

```json
{
  "kind": "role",
  "role": "button",
  "name": "Delete",
  "within": { "kind": "role", "role": "row", "has": [{ "text": "{{variables.orderId}}", "column": "Order" }] }
}
```

In the step panel, **Record shows** lists the texts a row, item or card must all show, with an optional column (for a table row, its header name or its number from 1 when the table has no header; for a list item or card, which part it is by number from 1). **Under heading** finds a control by the nearest heading above it. Both are kept when you change how the element is found.

When more than one element matches and the step cannot tell them apart, it fails with a message that says how to fix it: `matches 3 elements; narrow it with within or hasText`. The node editor and the canvas display a locator as the Playwright code it becomes, such as `getByRole('button', { name: 'Save' })`.

## Placeholders and Secrets

Placeholders work in every text field of a step: the URL, a fill's value, expected text, expected values, the options of a select, and every locator value and `hasText`.

| Namespace | Where it resolves from | Example |
| --- | --- | --- |
| `{{env.*}}` | The environment selected for the run | `{{env.BASE_URL}}/login` |
| `{{variables.*}}` | A workflow variable, from the workflow's own definitions or an `extract` step | `{{variables.orderId}}` |
| `{{prev.*}}` | The result of the previous node | `{{prev.response.body.id}}` |
| `{{secrets.*}}` | The local secret store. **Only in a fill's value** | `{{secrets.TEST_PASSWORD}}` |

- **A secret anywhere else fails the step** before the page is touched: `{{secrets.*}} is only allowed in a fill step's value`. A page address, a locator or an expected text cannot reference one.
- **An unresolved placeholder fails the step** instead of being typed or navigated to — a workflow variable, `{{prev.*}}`, a direct node reference such as `{{order.response.body.id}}`, or a function the run does not know. An unset `{{env.*}}` or `{{secrets.*}}` stops the run before its first step; see [Before a run: missing variables and secrets](environments-and-secrets.md#before-a-run-missing-variables-and-secrets).
- **A password belongs in a secret.** A literal typed into a password field is masked in the run's stored results anyway, and password boxes are painted over in screenshots, but a literal in the node travels in `.aweproject` exports and git.
- **`extract` is how a page value reaches the rest of the workflow.** `Save a value` writes `{{variables.<variable>}}`, which a later HTTP node, assertion or `expect-text` reads like any other variable. It also counts as that variable's producer, so the graph check does not report it missing.

```json
{ "nodeId": "b6", "type": "browser", "config": { "action": "extract", "from": "text", "locator": { "kind": "role", "role": "heading", "name": "Order" }, "variable": "orderTitle" } }
```

## How a Run Uses the Browser

- **One browser per run.** The first browser step launches it, every later browser step of the run uses its page, and the run closes it at the end, whether the run passed, failed or was cancelled. A workflow with no browser steps never starts one. The run is recorded complete before the browser finishes closing, so a headed window can linger for a few seconds after the run reads finished; `apiweave run` waits for the close before it exits.
- **One step at a time.** Steps run in graph order on one page, so each acts on what the earlier ones left behind. Two steps cannot run at the same time (see [Graph Rules](#graph-rules)).
- **A fresh, empty profile.** The browser starts with no cookies and no signed-in account: your own profile, logins and extensions are never touched, so each run starts signed out.
- **Call workflow shares the page.** A sub-workflow's browser steps run on the caller's page, so a login sub-workflow leaves the caller signed in. A call therefore belongs to the browser chain: two calls with browser steps must not sit on parallel branches (see [Graph Rules](#graph-rules)). A **For each** with a `concurrency` above 1 refuses a target that has browser steps, because its iterations would fight over one page; `concurrency: 1` shares the page like any other call.
- **The browser's cookies are its own.** The run's HTTP nodes keep using the run's cookie jar, not the browser's. Signing in on the page does not sign in an HTTP node, and signing in through an HTTP node does not sign in the page — carry a value across with `extract` when a request needs it.
- **Each run and each data-driven iteration gets its own browser**, launched fresh, so no two of them share a signed-in state.
- **A step waits for requests that begin during or after it.** After a click, key press, choice, tick, untick or fill ends, the run waits up to 5 seconds — or the step's own timeout, if that is shorter — for the `document`, `fetch`, `xhr` and `script` requests that began during or after the action to finish and for 50 ms with none open. Requests started by scrolling to the element first count too. An older request still hanging does not hold it. A request the old page started is forgotten once a new document commits there. If a request never ends, the step passes when the limit is reached and its evidence note says `The page was still waiting for the server when this step ended.` A link to a page that keeps a request open all the time (long polling) takes those 5 seconds and passes with that note. A request the page starts more than 50 ms after the action, such as a debounced search, is not waited for; the next step's own wait usually covers it. A button that does nothing until the page is ready passes unless a check follows it.
- **A rerun reaches back to the first browser step.** A page cannot be restored from an earlier run, so rerunning from a node that leads to a browser step replays the chain from its first step, while everything before it keeps the earlier run's results.
- **Load runs refuse a workflow with browser steps**, in the app and on the CLI: each iteration would start a real browser, and the load run would measure this machine rather than the service.

## Language and Time Zone

A workflow can store the language and time zone its pages see, so a check recorded on a French desktop passes on an English CI machine. Choose **More actions → Browser for this workflow…** on the canvas toolbar and set **Language** (for example `fr-FR`) and **Time zone** (for example `Europe/Paris`). Empty fields mean the browser's own defaults. **Apply** sets the canonical form on the canvas; the normal auto-save (or **Ctrl+S**) stores it, and clearing both fields saves the workflow with no settings.

- **First recording.** Starting a recording saves the workflow first; if that save fails, the recording does not start. While that save runs the Record button is disabled and reads **Opening browser…**, a second press does nothing, and leaving the canvas cancels the start. When a recording places its first step on a workflow that stores neither value, it adopts the desktop's own language and time zone. A toast says what was adopted; when the workflow already has browser steps, it also says those older steps now run in that language and time zone too and where to change it. Values already stored are used as they are and are never changed by recording; if only one field is stored, a recording fills only the missing one. A recording clears nothing. If the values the recording used still differ from the stored values at the first placement (for example because the workflow was changed while recording), a warning names both and says to record again or change the setting; the stored values are never replaced silently. When the language comes only from the desktop and the chosen browser refuses it, the recording starts in `en-US` instead, keeps the time zone, warns naming the desktop language, and the workflow adopts `en-US`; the same fallback applies to a re-record or record-after replay, where the desktop language is checked in the chosen browser before the replay is queued so earlier steps run once. A language stored on the workflow is still refused.
- **Plain runs, re-picks and inspections** with neither value stored use the browser's own defaults, exactly as before.
- **Re-record and record after** start with the stored values, falling back to the desktop's own for a missing field, because the recording will adopt those values with its first new step. **Re-pick** records nothing, so with neither value stored its replay uses the browser's own defaults, like a plain run. If a replay fails, the message says that earlier steps recorded in a different language or time zone may be why; set the language and time zone in **Browser for this workflow** and try again.
- **Runs that call other workflows** have one browser, so one value per field: the root workflow's value if set, else the value the called workflows agree on. A called workflow's settings count only when it, or a workflow it calls at any depth, has a browser step — so a workflow in the middle that only calls one counts, while an HTTP-only branch changes nothing and warns about nothing. If they disagree and the root sets neither, the run is refused before its first step.
- **Unsupported values** are checked in two places. A value this machine does not know, or a malformed value, is refused before the first step (`apiweave run` exits `1`; a malformed value in an imported file is an import error, exit `2`). A language this machine knows but the chosen browser cannot format in — Playwright Firefox lacks many, and Chrome-family browsers lack some — is refused when the browser starts, before its first page: a run or recording fails, or a replay fails, and the error names the language and says to choose another under **Browser for this workflow** or use another browser. Earlier HTTP steps in the same run may already have run by then. Language support differs by browser: some languages work in one browser and not in another. A browser that spells a valid language differently is accepted (Firefox writes `zh-TW` as `zh-Hant-TW`), but a language it cannot format in is refused rather than silently using a neutral fallback. There is no environment override, CLI flag or placeholder: the values describe how the checks were recorded, and changing them per environment would break them.
- **Exports, `.aweproject` bundles, Git sync and MCP** carry the values. A workflow without them writes the same file as before.

The graph check reports the settings diagnostics in [Graph Rules](#graph-rules).

**Limits.** Native date, time and number inputs, validation messages and the browser's own button text follow the browser's own UI language rather than this setting — the machine's in Chrome, Edge and Chromium, and always English in Playwright Firefox — so check your page's text rather than those. Firefox service workers keep the machine's language and zone, and in Chromium a dedicated web worker still reports `navigator.language` as `en-US` (its dates and time zone follow the setting). A site that chooses its language from the IP address is not affected by the setting.

## Graph Rules

Browser steps share one page, so they must form **one ordered chain**: any two browser steps in a workflow are connected by a path. HTTP, assertion, delay and merge nodes may branch around them freely; the browser steps themselves cannot. A **Call workflow** node whose target has browser steps, directly or through further calls, drives the same page, so it is part of the chain too: two such calls on parallel branches, or one beside a browser step, are the same error.

The graph check reports nine things. An agent sees them from `workflow_diagnose`, and from the `diagnosis` member of every graph write.

| Code | Severity | Meaning |
| --- | --- | --- |
| `browser_parallel_branches` | error | Two page-driving nodes are on parallel branches, so neither reaches the other. Connect them into one chain. Counts `browser` steps and Call workflow nodes whose target has browser steps |
| `browser_chain_starts_without_navigate` | warning | The first browser step is not **Open a page**, so it runs on a blank page. Add a navigate step, or ignore it when a Call workflow before it opens the page |
| `browser_selector_fallback` | notice | A step finds its element with a raw recorder `selector`, which breaks easily. Replace it with a role, label or test id locator. Positioned canvas clicks are exempt — re-record to change the target |
| `browser_chain_without_check` | notice | The last browser step is an action rather than a check (`expect-*` or `extract`), and no assertion follows it, so the run passes as long as that action does not error. Add an expect step that proves the outcome |
| `browser_fill_file_path` | warning | A fill's value is the browser's file-input placeholder path, captured by the recorder for a file upload. Browser steps cannot upload files, so delete the step |
| `browser_needs_review` | error | A step is marked Needs review because the recorder could not capture an interaction safely. Runs refuse until it is repaired or deleted. See [Needs review](#needs-review) |
| `browser_settings_unsupported` | error | The workflow's language or time zone is not supported: a value this machine does not know refuses the run before the first step, and a language the chosen browser lacks refuses it when the browser starts, before its first page. Change or clear it in **Browser for this workflow** |
| `browser_settings_conflict` | error | Called workflows need different languages or time zones, and the root sets neither. Runs refuse before the first step |
| `browser_settings_overridden` | warning | A called workflow stores another language or time zone than runs from here use; its text checks may fail |

Steps on the **pass** and **fail** sides of one assertion are allowed. A run takes one side of the assertion, so those steps never run together; the check knows the difference between that and a genuine parallel branch.

The runner refuses the same graph before any node runs, with a value-free error starting with `Browser step:`, so a run cannot interleave two calls on one page just because the graph was edited over MCP or in the JSON editor.

The `diagnosis` member of every graph write can see the called workflows, so it also reports a Call workflow node beside another page-driving node. A diagnosis run from the canvas cannot read other workflows, so it compares `browser` steps only; the runner still refuses the graph when it starts.

## When a Step Fails

A failed step's error is one value-free sentence starting with `Browser step:` that names the action and the locator as Playwright code, for example `Browser step: the text of getByRole('heading', { name: 'Dashboard' }) did not contain the expected text within 10s`. Page content and resolved values are not in it. A timeout says `was not found within 10s` only when the element never matched; when it matched but never became ready, it says `did not become ready in time` instead. A failed **navigate** gives the browser's network code (such as `net::ERR_CONNECTION_REFUSED` or `NS_ERROR_UNKNOWN_HOST`) or a short reason (such as `it did not finish loading within 30s` or `the address starts a download instead of opening a page`) and has no Playwright message, because that message quotes the filled-in address. When the browser cannot open a page or an embedded frame, APIWeave replaces the browser's own error page with the sentence `The browser could not open this page.`, because the original can quote the address. Nothing on it counts as part of the site, so steps that read it, check it or act on an element in it fail, and so does a check that something is hidden. They wait for their timeout first and pass if the page loads in that time; only extracting the page address fails at once.

**On the canvas.** Expand a browser node with the chevron in its header (or **Expand** in its menu) to see the page the last run left behind without opening anything: the screenshot, the page address, the error, and for an `expect-*` step what it expected and what it found (for `extract`, the value read). Expand several steps to read a run's pages side by side. The node keeps showing the latest result while a run is in progress. Click the screenshot, or **Full result**, to open the node editor, whose result pane also has the page structure and Playwright's message.

The step's result pane carries the evidence, kept for every step, pass or fail, so a passed step's pane shows the same page address, structure and screenshot:

| Item | What it holds |
| --- | --- |
| Expected and found | For `expect-*`, what the step waited for and what the page showed last. A missing element reads as nothing found |
| Page address and title | Where the page was after the step. The title is empty while a page is loading. The address is kept as the page had it — path, query and fragment — so the filters a step applied read as they were; only a login embedded in the address (`user:password@`) is dropped. A value the run took from a secret reads `<SECRET>`, but a value the site put in the address itself (a sign-in code, a signed download link, a session id) is stored as it was. A report file shows the address without its query and fragment. An agent reading over MCP gets every address — this one, a URL check's expected and found, an extracted URL — without its fragment and with the value of each query parameter named like a credential (such as `access_token`) withheld |
| Playwright's message | Playwright's own account of the failure: which element matched, which action it waited on. Absent for a failed `navigate`, and shows `<address>` where it named a page being opened (such as a navigation a click started). The value a step typed reads `<SECRET>` in it when it is a secret or went into a password field. Playwright also quotes the element it found, shortened, and that can still show part of a long secret, or a value under four characters, when the page displays it |
| Page structure | The page's ARIA (accessibility) tree, capped at 64 KB — what the page offered to a locator, role by role |
| Screenshot | A JPEG of the viewport, with password fields, every field a secret was typed into and every element showing a masked value painted over. Click it to open it full size, fitted to the window; Escape closes it and returns to the editor |
| Note | Present when part of the evidence could not be captured, for example when the page was gone before the screenshot |

![A failed step's evidence: expected €80.10, found €72.09, the page address and the screenshot](https://apiweave.app/media/screens/browser-evidence.webp)

The page is read once it settles after the step, so a click that starts a transition stores the page it produced. While the page finishes loading, the step keeps the best snapshot and page address it has captured instead of replacing them with an empty read.

**Masking.** Secrets and every value typed into a password field are replaced with `<SECRET>` in the stored result, the ARIA snapshot included. A value shorter than four characters is hidden where the step itself reports what it typed, but not where the page shows it, such as the page structure: masking it everywhere would garble ordinary text. The screenshot is taken with every password field painted over, every field a fill typed a secret into — an API key box, say — and every element that shows a masked value painted over too, because an image cannot be masked after it is taken. A step has no screenshot when the app sees that it cannot paint such a value over, for example on a moving element, and its note says why. A filled password field shows only dots, so it does not cost the screenshot.

**The screenshot is stored with the run**, shown in the step's result pane, and deleted when the run is deleted. It is taken after every step, pass or fail, is at most 1 MB, and is dropped with a note when it is larger. It is not part of an export. On the CLI, `--evidence-dir` writes each step's screenshot and ARIA snapshot to disk, and the reports link them. The reports show the expected and found values and the page's address under a failed step, in the app's own export too.

**One limitation worth knowing.** Pixels are covered, not masked. Password fields, and any element showing a value the run masks — a secret, a typed password, an OAuth token — are painted over before the JPEG is taken. Other sensitive text the page displays is not, and a value can stay visible, for example, in an image, a canvas, a video or a closed shadow root, when it is encoded or only partly shown, or as a copy that a style draws. See [Known Limitations](../reference/known-limitations.md#browser-steps).

## Agents

An agent connected over MCP can build and repair browser steps by looking at the page, instead of guessing locators from the frontend code.

- **`browser_inspect`** runs the workflow headless up to a browser step — or the whole workflow when no step is given — and returns the page it left open: address, title and the page's accessibility tree, with secrets masked. When Firefox does not answer the address check, `url` is empty and `note` says the page did not answer. The tree is scoped with `scope` (`auto` by default, else `dialog`, `main` or `page`) and can be windowed with `maxBytes`, `start` and `end`. The agent reads role and label locators from that tree, which is the same one Playwright's own recorder picks locators from. It sends real traffic and records a run, like `runs_create`, and asks before sending secrets (`deniedByUser: true` when the user refuses, which the agent must report without retrying). The wait is bounded (`waitMs`, default 10 s, max 30 s): on deadline it returns `terminal: false` with the run id, and another call with `runId` keeps waiting without starting a run or asking again; a timeout or disconnect never cancels the run. A finished page is not consumed by reading it: it stays readable by that run id for 10 minutes after its last read, so re-reading it — another scope, another byte window — costs no second run and no second approval. There is no way to open an arbitrary address: add an **Open a page** step and inspect after it.
- **Step evidence** reaches the agent from `runs_getNodeResult` with `sections: ["browser"]`: the expected and found values, the page address and title, and the masked accessibility snapshot after the step, kept for a passed step too. The snapshot is scoped the same way (`scope`, default `auto`: the open dialog, else the main content, else the whole page) and windowed with `start`/`end`/`maxBytes`; the section reports which scope was applied. A failed step adds Playwright's message, and `workflows_debugContext` carries a failed step's evidence in one read. The screenshot is opt-in (`screenshot: true` with one step) and arrives as an image rather than text.
- **The loop.** Write the page address and the login steps, inspect the page, add the next steps from what it shows, and run. A browser step written without a label is named after its action, so the canvas, reads and run reports show a name. On a failure, patch only the failing step and rerun: a rerun that reaches a browser step replays the chain from its first step.

Agent runs are always headless, and a run that sends secrets is confined to the hosts the user approved for it — see [Agent runs](#settings--browser) and [MCP Integration](mcp-integration.md).

## Settings > Browser

**Settings > Browser** decides which browser runs the steps. It is per machine, like the network settings, and is never part of a workflow, a project bundle or an export.

| Setting | What it does |
| --- | --- |
| Browser | **Automatic** (the default) launches the first of Chrome, Edge and Playwright's Chromium that starts on this machine. Or pick one explicitly, including **Playwright Firefox**. Automatic never picks Firefox, and an explicit choice is never replaced. The page marks a browser it could not start as **not found** |
| Show the browser during runs | Off by default. When on, runs you start from the app open a visible window so you can watch the steps. Runs an agent starts always stay hidden |

If the chosen browser is missing, the step fails with a message naming it: `Microsoft Edge was not found on this machine. Choose another browser in Settings → Browser, or pass --browser to apiweave run.` Playwright Firefox's message names its install command, and **Settings > Browser** shows it with a copy button and an **Install** button when Firefox is chosen without starting.

**Installing Playwright Firefox.** Nothing is downloaded unless you click **Install**. It downloads about 120 MB from Playwright's servers and uses about 310 MB of disk in `<userData>/browsers/` (see [Where Things Live](../getting-started/installation.md#where-things-live)); the page shows the download percentage and **Cancel**, and at 100% becomes **Unpacking and checking Firefox…**. A cancelled, cut-off or interrupted download is never used. If a complete copy of ours is already present it is started once before anything is removed: if it starts, nothing downloads; if it fails because system libraries are missing, that error is shown without downloading again; any other failure removes it and downloads a fresh copy. After a download the new copy is started once before success is reported; a copy that cannot start (for example with missing Linux libraries) reports the launch error and its fix. Install the missing libraries, then choose **Check again**. The download goes to `cdn.playwright.dev`, which redirects to `playwright.download.prss.microsoft.com`: allow both hosts through a firewall that filters outbound traffic. A proxy and trusted certificate authorities set in **Settings → Network** apply to the download (and override inherited proxy variables); a proxy sign-in is sent by the app's loopback relay, so its password is never in another process's environment. Without proxy settings, `PLAYWRIGHT_DOWNLOAD_HOST` in the app's environment selects a mirror. A new version of Playwright needs a new Firefox revision: the old one stops being found and the next install removes it.

**Agent runs.** A run an agent starts over MCP is always headless, whatever this setting says, so no window opens on your screen. Such a run is also confined to the hosts you approved for it: a `navigate` step to another host, or a secret typed into a page — or into an iframe — on another host, fails with `… was refused: this run may only reach the hosts approved for it`.

## On the CLI

`apiweave run` runs browser steps with the same runner as the app, under plain Node:

```bash
apiweave run api.aweproject --env Staging --browser msedge
apiweave run api.aweproject --env Staging --headed
```

| Option | What it does |
| --- | --- |
| `--browser <chrome\|msedge\|chromium\|firefox>` | Which browser to drive. Default: the first of `chrome`, `msedge`, `chromium` that starts. Automatic never picks `firefox`; choose it explicitly |
| `--headed` | Show the browser window while the steps run |
| `--evidence-dir <dir>` | Write each step's screenshot and ARIA snapshot to this folder, which the reports link |

The machine needs Google Chrome or Microsoft Edge installed, or Playwright's Chromium or Firefox at the version the CLI uses (`npx playwright@1.66.0 install --with-deps chromium` or `npx playwright@1.66.0 install --with-deps firefox`). Playwright's Firefox is separate from an ordinary Firefox. A missing browser exits with an error naming it; for Playwright Firefox the message names the install command. The console, JUnit and HTML reports carry the step's error like any other node's, and every report shows what a failed step expected, what it found and the page's address. With `--evidence-dir` the CLI also writes each step's screenshot and ARIA snapshot to disk, and the reports link them. The network settings reach the browser too: `--proxy` or `HTTPS_PROXY` is its proxy, with `NO_PROXY` for the hosts that bypass it; `--client-cert` presents a client certificate to the exact host it names; and `--insecure` accepts an untrusted certificate. Trusted CAs (`--ca-cert`, `--use-system-ca`) do not reach it. In the app, **Settings > Network**'s proxy and client certificates apply to browser steps, recording, re-pick and re-record. See [Run APIWeave Tests in CI](../guides/ci.md#browser-steps) for the flags, the evidence layout, a GitHub Actions job and a GitLab CI job.

## Limitations

- **Chrome, Edge, and Playwright's Chromium and Firefox.** Firefox means the build Playwright downloads, not the one you browse with. Safari and WebKit are not supported.
- **Firefox's own limits.** A `NO_PROXY` entry with a port is not honoured, and that page uses the proxy. An error answer with an empty body (a bare 404 or 500) opens as a blank page: the navigate step passes, run history keeps the address, and a check that something is not visible passes there. A frame that failed to load is painted over in the screenshot, so the screenshot keeps the rest of the page. Settings shows Playwright Firefox as not found before installing both when it is missing and when its system libraries are missing (detection reports only which browsers start); after an Install that cannot start it shows the launch error, and a run's error names the missing-libraries command.
- **One page.** Popups and new tabs are not supported: a step that opens one closes it and fails with "the step opened a new tab or window". A window that opens while the step's evidence is being taken fails that step too, and one that opens later stops the next step before it acts. When a window cannot be closed, later steps do not run until it is gone; a window that opens after the last step's final check is not reported.
- **A crashed cross-site iframe ends the step.** In Chromium, when an iframe from another site crashes (an advert, for instance), the page stops answering and the step fails with `the page crashed`.
- **No files.** Uploading and downloading files, and drag and drop, are not supported.
- **No visual diffs.** Steps compare text, values and visibility, not pixels.
- **No saved login state.** Every run starts signed out, so sign in with steps, ideally once, in a sub-workflow called through **Call workflow**.
- **The proxy and client certificates reach the browser; trusted CAs do not.** `Settings > Network`'s proxy and client certificates are used by browser steps, recording, re-pick and re-record. A certificate is presented only to the exact host it names: without a port it covers port 443, and a wildcard host entry is skipped, so narrow one to its host. Trusted CAs are not passed to the browser, which uses its own trust store, so a dev server with a private CA needs that CA installed there, or `--insecure` on the CLI. A client certificate does not make the browser trust that CA either. A configured proxy login is sent only to the proxy (Basic only, like HTTP nodes), and a wrong login fails with `Browser step: the proxy refused its login. Check Settings → Network, or --proxy.`
- **Recording covers one page.** Actions in a popup or a new tab are not supported; they and other interactions the recorder cannot capture safely become Needs review steps and warn once per recording. In Firefox a recorded navigation to a page that did not open, or did not answer in time, becomes a `processing-error` Needs review step with no address. See [Needs review](#needs-review).
- **Stable locators depend on the page's lasting details.** If a record's name or identifier is edited between runs, the step fails with "found nothing". A record with only changing texts (dates, prices, statuses, counts) or true copies of another becomes `ambiguous-target`. A single name in a plain box with no list, card, heading or number is not seen as a record. A calendar click on day "15" finds the 15th in another month. Closed shadow roots become a gap, a page with its own `window.playwright` gives a gap on every click, and very large pages stay slow to record. See [Known Limitations](../reference/known-limitations.md#browser-steps).
- **Early input is best effort.** A trusted click or key press before the Recording bar appears saves one step without a target per affected page load on the top-level page; input in frames or popups may be missed. A site that calls or replaces Playwright's private recorder functions can hide an `input-before-recorder` gap, and forged recorder signals can force a Needs review step.
- **Stopping and closing are best effort.** Automatic checks may be omitted while stopping; add an explicit expect step for the final outcome. An uncertain end — a fast close, a recording failure, a page crash or browser disconnect, or running out of time — leaves a last `delivery-unproven` step without a target. Closing soon after a click or navigation, including pressing Enter to submit, can add one conservatively. See [Needs review](#needs-review).
- **Recovery is local.** Reloads, **Load latest** and a normal quit restore unsaved recording steps after their original starting point — the selected node or Start for an ordinary recording, or the named step for **Record after this step** — and continue from recorded steps already saved without overwriting edits to them. A re-record replacement is applied only if its original chain, the steps connected at either end and the actions of the replaced steps are unchanged; otherwise the pending steps stay pending with a warning, and nothing is guessed, removed or appended. Restore the intended graph and retry, or explicitly discard that workflow's pending recording. A reload during a start picks up a successful recording, with **Stop** available again though the workflow may need reopening; a failed start leaves no partial steps on the canvas. A forced app kill can lose steps; **Discard** drops that workflow's recovery copy. The recovery copy is not in exports or Git; once restored and saved, the steps are ordinary workflow steps. See [Recording Steps](#recording-steps).
- **A normal quit waits up to 3 seconds.** If the recording is still opening or its end cannot be confirmed at the deadline, pending steps are kept locally with one final **Needs review** step without a target, with reason `delivery-unproven`, even if no step reached the canvas; if only confirmation that the steps were saved is missing, the unsaved steps are kept with no extra step. Quitting while secrets are still being looked up or the start is still being prepared, before a browser launch has been attempted, during a replay, while picking an element or after an intentional **Discard** of that workflow does not add the `delivery-unproven` step; a browser launch or recorder opening already attempted and unresolved at the deadline does add it.
- **A recording always clicks OK on a dialog.** Record the flow, then set the step that opened the dialog to **Click Cancel** and re-record or edit the steps after it.
- **Re-record replaces a straight line of browser steps.** It stops at another kind of step, a branch or a merge; the steps after that are kept. The new steps go back into the recording frame the replaced step was in; a step in a group you made gets a fresh `Re-recorded …` frame, and the group goes if the replacement leaves it empty. The replacement is checked against the original chain, the steps connected at either end and the replaced actions; if they changed, nothing is removed or appended and the new steps stay pending with a warning.
- **A re-pick, re-record or record-after needs the steps it replays to pass.** Fix or re-pick the failing step first, from the first failure.
- **Record after this step inserts; it never branches.** On a step with more than one way out it is not offered, because a run interleaves parallel branches' browser steps on its one page. The named step stays the starting point across reloads and quits before the steps save; if it is gone or the graph changed so the insert cannot be placed cleanly, the new steps stay pending with a warning.
- **Re-pick changes only the element.** To change what the step does, edit it, or use **Re-record from here**.
- **Only `<input type="password">` fields are treated as passwords.** Text typed into any other field is stored as typed, unless it matches an environment variable or a secret. Save a value as a secret before recording and it is recorded as `{{secrets.NAME}}`.

The [Known Limitations](../reference/known-limitations.md#browser-steps) page keeps the same list with the rest of the product's boundaries.

## Troubleshooting

- **If a step shows `needs secret`**, its typed password matched no secret. Set it with **Save as secret**, or type `{{` in **Text to type** to pick one; until then, a run that would read it is refused before it starts and the **Missing environment variables and secrets** dialog lists it.
- **If Record is disabled**, another workflow is being recorded, a run is in progress, or the workflow is loading. Stop the other recording or wait for the run to finish.
- **If starting a recording says the last recording's steps are not saved yet**, open that workflow and let its steps save, then try again.
- **If a warning says the recorder took a long time to start**, wait for the Recording bar before acting; recording continues, but input sent before it appears may be missed. Busy page scripts can delay it, and a page that never shows it waits the full 5 seconds.
- **If you acted before the Recording bar appeared, or a click or key press right after a page loads seems missing**, compare any `input-before-recorder` step with what you did. Not every missed action is marked: input in frames or popups may be missed. See [Needs review](#needs-review).
- **If a recording ends with a last `delivery-unproven` Needs review step**, compare the steps with what you did, then re-record or delete the step only when safe. See [Needs review](#needs-review).
- **If a normal quit adds a final `delivery-unproven` Needs review step**, the recording was still opening or its end could not be confirmed when the 3-second wait ended. It can appear even if no step reached the canvas; compare the restored steps with what you did, then re-record or delete the step only when safe. A missing save confirmation alone adds no step.
- **If a reload during starting hid Stop**, the recording is picked up when it starts successfully; **Stop** is available again, though you may need to reopen the workflow. A failed start adds no partial steps.
- **If steps from before a reload or quit are missing or block a new recording**, open that workflow and let its steps save. If a warning says the node the pending steps follow is gone, the chain changed or the pending steps cannot be placed, restore the intended graph and retry, or explicitly discard that workflow's pending recording; nothing is guessed, removed or appended. See [Recording Steps](#recording-steps) for reload, **Load latest** and quit recovery.
- **If Re-pick element or Re-record from here is missing from a step's menu**, nothing leads to the step from Start, or no browser step on the way there opens a page; for **Re-pick element**, the step does not act on an element; for **Re-record from here**, the step is reached from a condition's branch or from a node that also leads elsewhere, two connections lead into it, or it has more than one way out; or a recording, a run or a re-pick is in progress.
- **If Record after this step is missing from a step's menu**, nothing leads to the step from Start, neither the step nor a browser step on the way there opens a page, the step is Start or End, it has more than one way out or its way out is a condition's or an assertion's output, or a recording, a run or a re-pick is in progress.
- **If the replay stops with "The steps before this one did not pass"**, open the run in the **Runs** tab, fix the first failing step — a re-pick on it may be the fix — then try again.
- **If a recorded check was not recorded**, its expected text would have held a secret or a password field's value. A checkbox-state or ARIA snapshot check is saved as a Needs review step (`unsupported-check`) instead. Add an expect step by hand, reading the value from `{{env.*}}` or `{{variables.*}}`, then replace or delete the Needs review step.
- **If Turn into extract is missing from a step's menu**, the step has no element — a page load, or a key press without one — or is already an extract, or ticks or unticks a checkbox (its element has no text, and its value is not its state), or its element is half-filled in.
- **If Make value a variable is missing from a step's menu**, the step holds no literal to move: every value field is empty or already a placeholder, or it is a fill whose element looks like a password field.
- **If the recording could not start**, the toast names the reason: the browser was not found, so choose another one in **Settings → Browser**, or the start page did not load.
- **If a step fails with `no supported browser was found on this machine`**, install Google Chrome or Microsoft Edge, or run `npx playwright@1.66.0 install chromium` (the version must match the app's), then pick it in **Settings > Browser**.
- **If a step fails with `Playwright Firefox was not found on this machine`**, choose **Install** in **Settings > Browser** or run the command in the message (`npx playwright@1.66.0 install firefox`), then choose **Check again** in **Settings > Browser**.
- **If a step fails with `… was not found on this machine`**, the chosen browser is not installed. Choose another one, **Automatic**, or pass `--browser` on the CLI.
- **If a step fails with `matches N elements; narrow it with within or hasText`**, the locator is not specific enough. Scope it to a parent with `within`, or add the visible text with `hasText`.
- **If a step fails with `{{…}} is not set`**, a workflow variable or a direct node reference could not be resolved: the value was not set earlier in the run, the node it names has not run yet, or the function is unknown. Check the spelling and the namespace it reads from. An unset `{{env.*}}` or `{{secrets.*}}` stops the run before its first step instead.
- **If a step fails with `{{secrets.*}} is only allowed in a fill step's value`**, the secret is in a URL, a locator or a check. Move the value into a fill, or read the page's value with an `extract` step instead.
- **If a click times out because another element covers it**, a banner, a cookie notice or a modal is on top. Add the step that dismisses it before the click.
- **If `browser_parallel_branches` appears**, two things that act on the page — browser steps, or calls into workflows with browser steps — are on branches that never meet. Join them into one chain.
- **If a run is refused with `Browser step: these nodes drive the run's page but are on parallel branches`**, the graph check found the same thing at run time: chain the named nodes one after another.
- **If `browser_chain_starts_without_navigate` appears**, the first browser step acts on a blank page. Add **Open a page** at the start of the chain.
- **If `browser_chain_without_check` appears**, the flow ends on a click or a typed value, so a run passes even if the page did not do what it should. Add **Check it is visible** on the confirmation the page shows, or **Check the page address** of the page it lands on.
- **If `browser_fill_file_path` appears**, the step holds the browser's file-input placeholder value that the recorder captured for a file upload. Browser steps cannot upload files, so delete the step; there is no browser step that adds a file to a file input.
- **If `browser_needs_review` appears**, a recorded interaction could not be captured safely and is saved as a Needs review step. Open its panel and use **Replace with step**, **Re-pick element** (not offered for `popup`, `delivery-unproven` or `input-before-recorder`), **Re-record from here** or **Delete**. For `delivery-unproven` and `input-before-recorder`, compare the steps with what you did, then re-record or delete the step only when you are sure nothing is missing. For a canvas click, use **Re-record from here** with no CSS transform or zoom; **Re-pick element** is unavailable.
- **If a load run is refused with `A load run cannot run a workflow with browser steps`**, run the workflow normally or from the CLI; load runs are for HTTP timing.
- **If a For each node fails with `a for-each with concurrency above 1 cannot call a workflow with browser steps`**, set its concurrency to 1, or move the browser steps out of the target.
- **If a step passed on your machine and fails in CI**, the page content differs, not the browser: run with `--headed` locally to watch the same steps, and check the environment the CI run selects. If a page shows dates, amounts or translated text differently, check the workflow's **Browser for this workflow** language and time zone: they are stored with the workflow and apply in `apiweave run` too, and changing them changes what pages show.

## Related

- [Node Reference](nodes/README.md): the `browser` node beside the other node types, and how a run moves through a graph.
- [Environments and Secrets](environments-and-secrets.md): the environment a step's `{{env.*}}` reads and the secret store behind `{{secrets.*}}`.
- [Placeholders](../reference/placeholders.md): the namespaces and the substitution order.
- [Known Limitations](../reference/known-limitations.md#browser-steps): the browser boundary, beside every other one.
- [Run APIWeave Tests in CI](../guides/ci.md#browser-steps): `--browser` and `--headed` in a pipeline.
