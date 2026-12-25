# Run videos: watch a run and review what was tested

Status, 2026-12-24: phases 1, 2, 3, 5 and 6 are built. Phase 4 is not started.

## 1. Goal

After a run, click **Watch** and see a short video of what was tested, what worked
and what did not. Save it as a file for a review, a ticket or a release meeting. It
must work for browser workflows, API-only workflows and workflows that mix both.

It is made for **testers and reviewers**: they know what a status code is, and they
want to see what was sent where, what was checked, and why a step failed.

First one workflow, then a whole project as one release video.

## 2. The main idea: build the video from the run, don't film the screen

Filming works for a browser. It does not work for APIs: ten requests finish in two
seconds, and a screen capture of that is a flicker of green boxes.

APIWeave already stores what is needed to tell the story afterwards: each step's
start time, duration, status, checks, extracted values and, for browser steps, a
screenshot. So the video is **drawn from the stored run** when someone clicks
**Watch**, at a speed a person can follow.

What this gives us:

- **API videos take no extra disk space.** Nothing is saved until you export a file.
- **Any run still in history can be watched**, not only the last one.
- Only moving browser footage takes space, and at most two runs per workflow keep it (D4).
- Improving the design later improves the videos of old runs too.
- The player and the exported file use the same drawing code, so they match.

## 3. What the viewer sees

```text
┌───────────────────────────────────────────────────────────────┐
│ Checkout · staging · 24 Dec 2026                  Step 3 of 9 │
│ ▬▬▬▬▬▬ ▬▬▬▬▬▬ ▬▬▬▬▬▬ ────── ────── ────── ────── ────── ────── │
│                                                               │
│   STAGE                                                       │
│   Browser step: the page in a browser window, with its        │
│   address and the pointer                                     │
│   API step: the request card, and its checks beside it        │
│                                                               │
│ ▶ Create order · POST /orders · 201 in 240 ms        APIWeave │
└───────────────────────────────────────────────────────────────┘
```

1. **Opening card**: workflow, the result with its counts, environment, date, duration.
2. **The steps**, one scene each, with a caption under each and one piece of the strip each.
3. **Closing card**: what worked, what failed and why in one line, what was
   **not reached**, the checks that passed, the duration and the slowest step, beside
   the page a browser step failed on. Steps that did not run are never shown as working.
### Ideas for the API scenes

| Idea | What it shows | Verdict |
|---|---|---|
| **The journey** | The request travels from the step to a box named after the service and comes back with its status and time | Build: this replaces the browser page on the stage |
| **The checklist** | Checks tick one by one as they were evaluated. A failed one stops the video and shows expected against received | Build: this is what a reviewer looks for |
| **Follow the value** | `orderId` leaves "Create order" and flies into "Pay order" and "Refund order". It proves the steps really work together, which a list of green ticks does not | Build in phase 4: the strongest idea, and only a workflow tool can show it |
| **Slow motion on failure** | Passing steps go by quickly; a failing one gets the time and the detail | Build: part of the pacing |
| **Before and after** | "Last release: 9 of 11 worked. This one: 11 of 11" | Later, with release videos |
| **Spoken narration** | A voice reads the sentences | Later: captions already work with the sound off |
| **An invented app screen** for API steps | Looks like a real product being used | Rejected: it would show managers something that never happened |

### Captions, without AI

A caption is a fill-in-the-blanks sentence. Every blank is a fact the run or the
workflow already holds, so a caption cannot invent anything, and the same run always
gives the same text.

| Step | Pattern | Example |
|---|---|---|
| API request | name · method and path · status in time | Create order · POST /orders · 201 in 240 ms |
| Browser step | the title the canvas already shows (`browserStepLabel`) | Click Sign in |
| Check, passed | field, rule, value | total equals 42.00 |
| Check, failed | field, expected, received | status: expected 201, received 500 |
| Saved value | saved name from step | Saved orderId from Create order |
| Not reached | name, reason | Refund order did not run: Pay order failed |

- A step with a good name gives a good caption. An unnamed request falls back to its method and path.
- Why a check failed comes from `assertionFailureMessage`, which the canvas already uses.
- The stored check holds no values. The expected one is read from the workflow version that ran, the received one from the stored, masked response. If that response was cut short, the caption says only that the check failed.

### Pacing

Real time is wrong in both directions: requests are too fast and waits too slow.

- Each step gets at least about 1.5 s on screen; long waits are shortened. The real
  duration is always written on screen.
- A passed browser step that took a second or less and checks nothing gets about 1.2 s.
- A failed step gets about 5 s.
- A run's video always plays every step. Grouping a long run's passed steps was built and
  removed: a passed browser run of 110 steps became one still scene.
- A project's video is an overview: a workflow's passed steps share a scene, and
  **Every step** turns that off.

## 4. Where it goes in the app

The bar on the right is the **right panel**, and its tab is **Runs**.

- The run view's header gets a **Watch** button, and each finished row a **Watch** item in its `⋯` menu.
- It opens a large dialog with play, pause, a scrubber with one mark per step
  (red for failures), speed, and **Save video**.
- Later, the project page's **Latest run** card gets the same button.

Do not call it "Recording". The **Record** button already means recording browser
steps, and two meanings would confuse people. Use **Watch** and **Video**.

## 5. What was checked

Tested on this Windows PC, 2026-12-24, with Playwright 1.66.0 and Electron 44.12.2.

| Question | Result |
|---|---|
| Can we get browser frames without a download? | Yes. `page.screencast` with `onFrame` works in headless Chrome and Edge with no ffmpeg |
| Can we use Playwright's normal `.webm` video? | No. It fails without Playwright's own ffmpeg, which users would have to download |
| How many frames come? | About 90 per second while the page moves (185 in 2 s, 2 MB, on a very simple page), so they must be thinned |
| Can the app make an MP4 itself? | H.264 encoding works. A simple 30 s, 1280×720 test clip took 1.3 s and 750 KB. Writing the MP4 file was not tested |

Not tested: macOS, Linux, Firefox frames, real heavy pages, and playing the file in
PowerPoint or Teams.

## 6. Decisions

| # | Decision |
|---|---|
| D1 | **The video is drawn from the stored run.** One function draws the frame for a given time; the player and the export both call it. |
| D2 | **The scene list is built in core** (`runs.film`), so the request and response bodies never reach the video code. It holds names, captions, methods, paths, statuses, times and checked values. It is not published to MCP agents. |
| D3 | **Method, path, status and checked values are shown. Bodies, headers and query strings are not.** The HTML report already withholds those because it leaves the app, and a video leaves it too. In the app, a paused scene can open its step on the canvas, where the full detail is. |
| D4 | **Moving browser footage is kept for two runs of each workflow: the last finished one and the last one that passed.** Often they are the same run. Other runs fall back to their screenshots. |
| D5 | **Export is MP4 (H.264), or WebM (VP9) where H.264 is missing.** WebCodecs encodes and `mediabunny` writes the file (MPL-2.0, no native code). Remotion is ruled out by its company licence, and bundling ffmpeg by its size and packaging. |
| D6 | **The graph is the version that ran**, read from the run's workflow revision, not today's canvas. If that version is gone, the steps are shown without the map. |
| D7 | **Load runs have no video.** A data-driven run has one per iteration. |
| D8 | **A video has one look, the dark theme's, in every theme** (`FILM_STYLE`), and `APIWeave` in its corner. It is sent to people who never open the app, so two videos must not differ by who saved them. |
| D9 | **The whole page stays in view.** Moving in on the pointer was built and removed: it cut a message in the page's corner out of the picture. The clicked element is outlined instead. |

### Secrets in browser footage

This is the hardest part of the feature. Screenshots are painted over before they are
taken. Moving frames cannot be: they show whatever was on the page at that moment,
such as a token typed into a normal text field.

So a step's footage is kept only if the page showed no secret **before and after** the
step, using the check screenshots already do, and the step typed no secret. Otherwise
the video uses the masked screenshot for that step. If the check cannot be completed,
the footage is dropped.

What remains: a secret that appears and disappears within one step would be kept. The
docs must say so, and **Save video** must remind people to watch it before sharing.

## 7. Phases

Each phase works on its own and is committed separately.

### Phase 1: Watch one run (built)

Covers API and browser workflows. Browser steps use the screenshots already stored.

1. `shared/types/RunFilm.ts` and `RunFilmStep.ts`: the steps with their outcome, caption, checks and optional screenshot id.
2. `core/services/run_film_service.ts`: run + revision → film, with called workflows and steps that did not run.
3. `core/services/run_film_steps.ts`: the caption patterns from section 3, and what a check may show. Pacing is in `src/utils/filmTimeline.ts`.
4. `runs.film` handler in `core/ipc/handlers/runs.ts`, with the same workspace check as `runs.get`.
5. `src/utils/drawFilm.ts`: draws the film at time `t` on a canvas: cards, stage, step list, caption. Colours come from the theme tokens.
6. `RunFilmDialog` with the player controls, **Show on canvas** for the current step, keyboard support, and cuts instead of motion under reduced motion.
7. **Watch** in the run view header and in the row menu.
8. Called workflows play their steps in the place of their call.
9. Docs: `runs.md` and the design system inventory.

Tests: a passed, a failed and a partly reached run give the right scenes and captions; no body or
header text appears in a film; a run of another workspace is refused.

### Phase 2: Save as a video file (built)

1. Add `mediabunny`. Check how much it adds to the bundle.
2. `src/utils/exportFilm.ts`: draw each frame, encode, write. Show progress and allow cancel.
3. Choose H.264 or VP9 from what the machine supports.
4. Save through the existing download path, extended from text to binary.
5. Still to do by hand: play the file in PowerPoint, Teams, QuickTime and Windows Media Player, and save one on macOS and Linux.

Measured on this PC in Electron 44: a 57 s video at 1920×1080 and 30 frames per second takes
8.6 s to save and is 1.8 MB. `ffprobe` reads it as H.264 High, yuv420p, and it decodes
without errors. `mediabunny` is loaded only when someone saves.

Tests: format choice; cancelling leaves no file. The encoding itself is checked by hand.

### Phase 3: Moving browser footage (built)

1. Measure frame sizes and run slowdown on a real browser workflow **before** choosing limits. Starting point: 8 frames per second, 50 MB per run, then screenshots only.
2. Start the screencast in `BrowserSession`, and drop repeated frames.
3. Apply the secret rule from section 6.
4. Store one `footage` item per step in `run_artifacts`, so it is deleted with its run.
5. Keep the last finished and the last passed run. The screenshot retention queries do not filter by kind today, so they must, or they would count and delete footage as screenshots.
6. Store where each step clicked, and draw the pointer in the video.
7. A switch and a "Videos" line in Settings › Storage.
8. Skip load runs, replays and inspections.

Built differently from the plan in three places. The recorder is its own file, `core/runner/browser/footage.ts`,
because the secret check needs the start and end of each step. A step's first picture is the previous
step's masked screenshot, since a still page sends none. Playwright's `fps` does not slow what it hands
to `onFrame`, so pictures are thinned here, to 12 per second and at most 60 per step (8 and 40 before phase 6).

Measured on this PC, on a six-step shop page: 47 to 97 KB for a quick click, about 520 KB for a 5 s wait on a moving
page (1.1 MB in Firefox), and no measurable difference in run time. Chrome, Edge and Firefox all send pictures and
click positions. Called workflows' footage is stored with the calling run; for-each calls keep none.

Tests: a step that types a secret keeps no footage; a failed run keeps the last passed
run's footage; a new passed run removes the older footage but not the screenshots;
footage failure never fails a step.

### Phase 4: Follow the value

1. Find where each extracted value is used later, from the extractors and placeholders.
2. Draw it travelling between steps. Show its name, and its value only if a check shows it.
3. Limit it to the few most reused values, or the picture becomes noise.

### Phase 5: Release video for a project (built)

1. **Watch** on the project's **Latest run** card.
2. Opening card with a title you can type, such as "Release 2.4".
3. One short part per workflow; failed ones get more time.
4. Closing scoreboard: worked, failed with the reason, not reached.
5. Pick which workflows to include. The closing card names those left out with their results, so a failure is never hidden.

A project's film has the same shape as a run's (`RunFilm`), with its workflows as `parts`, so the player, the drawing and the
export are shared. `projects.runFilm` builds it, off the MCP whitelist like `runs.film`. The title and the picked workflows are not stored.
Browser steps with footage play one by one there too, unless their workflow has more than 40 steps.

Tests: a passed, a failed, a skipped and a deleted run in one project; a left-out failure is named; **Watch** only on a finished run.

### Phase 6: A look made for sharing (built)

The first videos read as a moving test report: the pointer started each step in the middle of the page, the page took
two thirds of the frame, the same facts were written three times on an API scene, and the cards said little.

1. The pointer carries on from where the last step left it. The recorder stores that place and the clicked element's box with each step's footage.
2. A browser step plays in a browser window with the page's address (host and path), and the clicked element is outlined.
3. An API step is one card: method, path, host, status with its name, time against the run's slowest request, retries and saved names, beside its checks.
4. The step list became a strip in the header, one piece for each step or workflow.
5. The first card gives the result and its counts. The last adds checks, duration, the slowest step and the page a browser step failed on.
6. One look in every theme (D8), and the file is named after the workflow and the day.

Measured on this PC at 12 pictures a second, on a made-up shop: 90 to 185 KB for a click or a page load, and 420 KB for 1.5 s of typing.
Example videos are in `docs/media/run-videos/`. They were made by a script outside the repository, which runs the footage recorder on that shop,
builds the steps with `executedStep`, and saves them with `exportFilm`; their requests are scripted, not sent.

Tests: a step's footage starts where the step before it clicked and holds the clicked element; a step carries its status text and attempts; the file name.

### Later

Comparison with the previous release, narration, a video from
`apiweave run` in CI, sentences rewritten by an agent, a GIF for chat.

## 8. Answers

| Question | Answer (2026-12-24) |
|---|---|
| Keep the last passing run's footage too? | Yes |
| Who is it for? | Testers and reviewers |
| May checked values, such as `total equals 42.00`, appear? | Yes |
| Record browser footage on every run? | Yes, with a switch in Settings |
| Moving footage or the release video first? | Moving footage |
| Silent video with captions? | Yes, and the captions use no AI |

Phases 1 to 3, 5 and 6 are built. What comes next is not decided.
