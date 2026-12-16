# RepairMind X

A live video call with an AI mechanic, on phone, tablet or desktop. The user points the camera at the
broken thing and talks; the mechanic diagnoses by asking questions and running safe tests, then talks
them through the fix one checked step at a time.

```
Browser (phone / desktop)  ──WebRTC──>  LiveKit room  <──  Mechanic agent (Python, LiveKit Agents)
  camera + mic, captions,                                   Gemini Live: hears, sees ~1 fps, speaks
  checklist, freeze-frame arrows  <── data topics ──        Tools ─> safety rules + session gates
         │                                                        └> iFixit guide lookup
         └─ POST /api/token ─> token server (FastAPI)
```

## What's in Phase 1

| Part | Where | What it does |
|---|---|---|
| Safety rules | `agent/repairmind/safety.py` | Green, amber and red levels in plain code. Red jobs (microwave internals, mains wiring, gas, refrigerant, airbags, brakes, fuel, high-voltage or swollen batteries, CRTs, medical devices, bypassing interlocks, torsion springs) get no step-by-step instructions. Amber jobs need precautions seen on camera. Also detects irreversible actions and hazard words. |
| Session gates | `agent/repairmind/session.py` | Device identification, history questions, safe tests, hypotheses, a diagnosis that's refused until there's evidence and the top causes are clearly separated, confidence thresholds (0.75 green, 0.85 amber, 0.90 irreversible), sourced steps only, the 5-point irreversible-step check, step verification before the next step, hazard stop, escalation package, save and resume. |
| Mechanic agent | `agent/repairmind/agent.py` | LiveKit Agents worker with Gemini Live (voice and video in, voice out). Every repair step goes through a tool backed by the gates above. A transcript watcher stops the call on hazard words even if the model misses them. |
| Guide lookup | `agent/repairmind/sources.py` | iFixit search and guide steps. |
| Token server | `agent/repairmind/token_server.py` | Issues LiveKit join tokens, dispatches the mechanic, and lets a dropped call resume in the same room. |
| Web app | `web/` | React + LiveKit. Safety and privacy notice, rear camera by default, camera switch, mute, live captions, agent state, risk banner, diagnosis with confidence, precautions and step checklist, freeze-frame arrows, hazard and refusal alerts, resume last repair. Installable as a PWA. |

## Phase 2: grounded steps

| Part | Where | What it does |
|---|---|---|
| Second-model cross-check | `agent/repairmind/reviewer.py` | Before the first repair step and every amber or irreversible step, Claude (a different model from the Gemini voice) reviews the evidence, the step, its source excerpt and the latest camera frame. It answers approve, revise or escalate. If it disagrees, the step is blocked. If it can't run (no key, network, refusal), risky steps are blocked: it fails closed. |
| Speech guard | `agent/repairmind/speech_guard.py` | Reads every finished mechanic utterance. If it gave a hands-on instruction with no active step, an irreversible action without confirmation, or anything for a red-level job, the agent interrupts itself and corrects out loud. |
| Service manuals | `agent/repairmind/manuals.py`, `POST /api/manual` | Upload the device's PDF manual during the call ("Add manual" button). It is split into page-tagged passages and searched with BM25, so steps cite "manual p.N". |
| Full-resolution frames | `agent/repairmind/frames.py` | Keeps the newest full camera frame for the reviewer (and Phase 3 close-ups). |

## Phase 3: visual guidance

| Part | Where | What it does |
|---|---|---|
| Label reading | `read_label` tool, `agent/repairmind/vision.py` | Reads brand and exact model from the rating label on a full-resolution frame. If any character is uncertain it asks for a better shot rather than guessing. |
| Close-ups | `look_closer` tool | Answers detail questions ("is the ribbon cable fully seated?") from a full-resolution frame. |
| Precise markers | `point_at` tool | Locates the part on the newest full frame and sends that exact frame to the app with a box and arrow. Falls back to an approximate marker, clearly labelled, if precise location is unavailable. |
| Two-frame step checks | `check_step_on_camera` tool | Two frames about a second apart must both show the step done with at least 0.8 confidence and no problems seen. Required before amber or irreversible steps count as done. Unclear three times means hand off to a human. |

Vision uses the same checking model as the cross-check: free Gemini (`RMX_GEMINI_CHECK_MODEL`) by default, or Claude if `ANTHROPIC_API_KEY` is set. With neither, risky steps can't be verified on camera, so they are blocked.

## Phase 4: expert mode

When the confirmed model matches a supported product, the mechanic switches from general guides to that
product's own reviewed procedures.

| Part | Where | What it does |
|---|---|---|
| Product registry | `agent/products/<id>/product.yaml`, `agent/repairmind/expert/products.py` | How to recognise the product (brand + model regex), its parts for the 3D view, an optional detector, and procedures as structured steps. A step whose text reads irreversible must be flagged so, or the file fails to load. |
| Reviewed procedures only | `get_expert_procedure` tool, `source_kind="procedure"` | Procedures are served only when `reviewed_by` and `reviewed_on` are filled in by a qualified person. The mechanic must say each step word for word; any paraphrase is blocked. `RMX_ALLOW_UNREVIEWED=1` loads drafts for demos, and they are labelled as unreviewed. |
| Trained defect detector | `run_defect_detector` tool, `agent/repairmind/expert/detector.py` | Anomalib PatchCore (or the original ResNet-50 + autoencoder weights). Each product has two thresholds from its own validation set: good, defective, and an "uncertain" band in between that means "get a better view". The heatmap is shown on a frozen frame. |
| Training script | `agent/scripts/train_detector.py` | Trains PatchCore on your own photos of good units, picks both thresholds at 99% coverage, and refuses to write a config if good and defective don't separate. |
| 3D step viewer | `web/src/Viewer3D.tsx`, `GET /api/products/{id}` | Shows each procedure step on a 3D model: highlighted parts, exploded moves, hidden parts, replay. Uses a GLB from real CAD if `model_url` is set; otherwise simple shapes with an "Illustrative model" badge. |

`agent/products/example-desk-fan` is a made-up example to copy. It is not a real product and its procedure
is not reviewed. Detector extras: `uv pip install -e ".[detector]"` (torch, torchvision, anomalib).

## Phase 5: bulk inspection

For factories, repair shops and refurbishers: check many units of one product at once.

| Part | Where | What it does |
|---|---|---|
| Upload | web app, "Bulk inspection" link (`#inspect`) | Pick a product that has a trained detector, add photos or ZIPs (up to 5,000 images), watch progress, filter by verdict. |
| Batch engine | `agent/repairmind/inspection/batch.py` | Runs in the background. Every file gets a row: good, defective, uncertain (for a person to check) or unreadable. Nothing is silently skipped. If the detector itself is broken, the job stops instead of filling the report with noise. ZIP paths are sanitised and sizes capped. |
| Excel report | `agent/repairmind/inspection/report.py` | Six sheets: Summary (counts, chart, thresholds), All items (filterable), Defective (with heatmaps), Needs review (with columns for a person's decision), Scores (histogram against the thresholds), Method (how verdicts were made and what they don't prove). |
| API | `POST /api/inspections`, `GET /api/inspections/{id}`, `GET /api/inspections/{id}/report.xlsx` | Off unless `RMX_INSPECTION_TOKEN` is set in `agent/.env`; then every call needs `Authorization: Bearer <token>`. |

Bulk inspection needs a trained detector for the product (Phase 4, `scripts/train_detector.py`). The example
product has none, so it shows as "no trained detector yet".

## Live AR

When the mechanic points at a part, the box, label and any motion arrow stay on the real part in the live
video as the phone moves. Previously they were drawn on a frozen still.

| Part | Where | What it does |
|---|---|---|
| Tracker | `web/src/ar/tracker.ts`, run in a Web Worker | Pyramidal Lucas-Kanade optical flow on corner features inside the box, checked forward and backward every frame. About 7 ms per frame on a laptop, run at about 12 fps. |
| Catch-up | `catchUp()` | The server locates the part on a frame that is a few seconds old. The phone keeps about 4 s of recent frames, finds the matching one and follows the part forward to "now". |
| Honest failure | `ARLayer.tsx` | If too few features survive, the app says "lost" and draws nothing, rather than a box in the wrong place. The agent then re-finds the part on a fresh frame, at most 3 times and at least 4 s apart. If tracking can't start, it falls back to the still picture. |
| Motion arrows | `point_at(action=...)`, `agent/repairmind/ar.py` | Shows turn clockwise/anticlockwise, press, pull, lift and slide arrows only for the step the safety gates have already made active. They disappear when that step ends, and nothing is drawn during a hazard stop or alert. |

WebXR is deliberately not used. An immersive AR session takes over the camera, so the video to the
mechanic would stop and it could no longer watch what the user is doing. That is not acceptable for
a safety-checked repair. Tracking runs on the normal camera stream instead, so it works on any phone browser.

## Live-call speed

The voice answers in about a second; the slow parts of a call are the close-up checks. These are now timed,
run side by side where they can, and kept to short limits during a call.

| Part | Where | What it does |
|---|---|---|
| Timing | `agent/repairmind/timing.py` | Every slow stage (label reading, pointing, step checks, the safety second opinion, guide lookups, the voice model's time to first audio) is timed into the session's `timings`. When the call ends, `sessions/<id>.timings.json` holds count, median, 95th percentile, slowest and failures per stage, and the same table is logged. |
| Step checks side by side | `vision.check_step` | The two frames are judged at the same time instead of one after the other, so the user holds still for one model call, not two. Both must still agree. |
| Reused connections | `checker._gemini_client`, `checker._anthropic_client` | One API client per key is kept, so each check no longer pays a new connection and TLS handshake. |
| Live-call limits | `checker.LIVE_MAX_SECONDS` | During a call a check gives up after 12 s (vision), 8 s (quick answers) or 30 s (safety second opinion) across all retries and backups, instead of 45 to 60 s. Giving up still blocks risky steps (fails closed); the mechanic says so and uses another way. Override with `RMX_LIVE_VISION_MAX_SECONDS`, `RMX_LIVE_QUICK_MAX_SECONDS`, `RMX_LIVE_REVIEW_MAX_SECONDS`. |
| "Checking" status | `rmx.busy`, `web/src/hud/busy.ts` | While a slow check runs, the dock says what it is doing ("Checking that step on camera. Hold still…"), and the mechanic is told to say a few words before it starts. |
| Smoother audio | `FrameGrabber.jpeg_b64_async` | Camera frames are JPEG-encoded on a worker thread (about 40 ms each), so encoding no longer stalls the call's audio. |
| Frame quality check | `agent/repairmind/quality.py` | Before any vision model call (label, close-up, pointing, diagram, step check, detector), a few-millisecond check catches frames that are clearly blurry, dark or washed out, and the mechanic asks for a steadier or brighter view at once instead of waiting seconds for an "unclear". It only rejects clearly bad frames; tune with `RMX_MIN_SHARPNESS`, `RMX_MAX_DARK_MEAN`, `RMX_MAX_BRIGHT_MEAN`, `RMX_MIN_CONTRAST`. Each result's sharpness, brightness and contrast go into the call timings so the thresholds can be set from real calls. |
| Second opinion in the background | `Mechanic._start_review` | If the safety second opinion takes longer than 5 s (`RMX_REVIEW_INLINE_WAIT`), `propose_step` answers PENDING and the call carries on (the mechanic asks for tools or a better view) while it finishes. When it's back, the mechanic is prompted to propose the step again and hears the verdict. The step stays blocked until then. In expert mode, steps that will need a second opinion are reviewed as soon as the procedure is opened, so the verdict is usually ready when the user gets there. |
| Guides ahead of time | `sources.prefetch_guides` | One shared connection to iFixit, a 15-minute cache, and after each search the top two guides are fetched in the background, so opening one is usually instant. |
| Full-resolution photos | `agent/repairmind/stills.py`, `web/src/photo/still.ts` | For reading a label (`read_label`) or a close-up question (`look_closer`), the agent asks the phone for a real photo (`rmx.photo.req`). Where the browser supports ImageCapture (Chrome on Android, Edge) it uses the camera's full sensor; otherwise the live video at its native size. The photo comes back over the data channel (`rmx.photo`), upright and at most 2400 px. If none arrives within 4 s (`RMX_PHOTO_WAIT_SECONDS`), the 720p video frame is used as before. |
| Live-check test set | `agent/evals/live_cases.json`, `agent/repairmind/live_evals.py`, `scripts/eval_live.py` | Fixed cases scored the same way every run: safety second opinions (8 cases, including ones it must stop: gas, microwave capacitor, wrong-model source, no evidence), label readings and step checks from photos in `evals/live_images/`, and gate replays of recorded tool-call sequences (no model needed, also run in CI). Reports accuracy, **false approves** (approving something it should have stopped, which must stay at zero; the script exits 1 if any) and median and 95th-percentile time per kind, and compares with the previous run. |
| PatchCore without Anomalib | `agent/repairmind/expert/patchcore.py`, `scripts/train_patchcore.py` | A `patchcore` detector backend in plain PyTorch (Wide ResNet-50 features, greedy coreset memory bank, nearest-patch distance and heatmap). The training script works on VisA categories or your own photo folders, picks the two thresholds on one half of the labelled hold-out images and reports AUROC, catch rates and CPU time per image on the other half. It needs `RMX_WRN50_WEIGHTS` pointing at Wide ResNet-50 ImageNet weights. |
| First trained detectors | `agent/evals/detector_results/visa-pcb.json` | PatchCore trained on VisA PCB1 to PCB4 (CC BY 4.0) on a 4-core CPU, about 3 minutes each. Image AUROC on held-out images: PCB1 0.95, PCB2 0.91, PCB3 0.92, PCB4 0.99, at about 0.2 s per image on CPU. None of them separates good from defective under the strict 99%/99% two-threshold rule, so none may give verdicts on its own yet: use them as hints, or train at higher resolution with a larger memory bank. |
| Listening to the device | `agent/repairmind/sound.py`, `listen_to_device` tool, `scripts/train_sound.py` | Measures a noise from the user's microphone: loudness, main frequency and harmonics (with a mains-hum check), tonal versus broadband, and how often a click repeats. It returns numbers as evidence, not a diagnosis. A product can also have a trained normal-sound model (log-mel statistics with Mahalanobis distance, as in the DCASE machine-sound baselines that MIMII DG was made for) with two thresholds and an uncertain band. `train_sound.py` trains one from MIMII DG or your own recordings. |
| Situation router | `agent/repairmind/router.py`, `plan_next_checks` tool | After every symptom, history answer and test, and on "What next?", plain code ranks the checks that would move this diagnosis forward fastest: listen for a noise, read the label, look up an error code in the manual, take a close-up or run the detector for visible damage, a cheap safe test for no power, known fixes for this model. It only suggests; every step still goes through the gates, and it suggests nothing during a hazard stop or for red-level jobs. |

## Interface

![Intro](docs/screenshots/v2-intro.gif)

Everything visual is rendered in WebGL (three.js) through one shared pipeline (`web/src/fx/gl/core.ts`):
scene, then bloom, then a grading pass that lifts the blacks toward navy, rolls off highlights, adds a
vignette, a touch of lens chromatic aberration and animated film grain.

- **Intro** (`web/src/fx/Intro.tsx`), about 6.5 s, choreographed on one GSAP timeline: a point of light
  ignites with an anamorphic streak, instrument rings sweep on at different depths as the camera pushes in,
  they collapse and a segmented ring blasts past the lens, dust warps by, and the camera flies through a 3D
  node network while the wordmark resolves. It opens on a single point of light and an Enter button: that
  first tap is what lets the browser play the score. Once per browser session; tap or Esc skips; `/#intro`
  replays.
- **Sound** (`web/src/fx/sound.ts`): every sound is synthesised live with the Web Audio API, so there are
  no audio files. The intro has its own score timed to the animation (ignition, ring ticks, the collapse,
  the breach boom, the warp rush, a light sweep and a final chord). On the start page a low drone and a
  vinyl crackle that follows the record's speed run underneath, with cues for each chapter: a whoosh
  between chapters, a scan sweep, label blips, the platter's servo lift and an AR lock chime, plus quiet
  ticks on buttons. A switch in the header mutes it, and the choice is remembered on the device.
- **Quick sign-in** (`web/src/Login.tsx`): between the start page and the call, once per device. It asks
  for a name and an optional email so the app can greet you, keeps them in this browser only, and offers
  "Continue as guest". It is not an account system: no password, nothing is sent to the server.
- **Background** (`web/src/fx/NetworkBackground.tsx`): a slow 3D node network in fog at the back, and neon
  circuit glyphs in front that draw themselves in with a hot leading edge, glow and fade. Pointer or phone
  tilt gives parallax. The call and inspection pages use it; the start page has its own 3D scene.
- **The mechanic's voice** (`web/src/hud/VoiceOrb.tsx`): a plasma core (a sphere displaced by 3D noise in
  proportion to the voice, with a Fresnel rim), a particle shell that breathes with the frequency bands, a
  radial spectrum, aperture blades that open with loudness and segment meters, all on a tilted plane seen in
  perspective. Cyan when the mechanic speaks, green while it listens, violet with a scanning sweep while it
  thinks. Without WebGL it falls back to the 2D canvas dial.
- **Start page** (`web/src/Landing.tsx`, `web/src/fx/showroom/`): a fixed 3D stage with five full-height
  sections scrolling over it (Overview, Show it, Talk it through, Fix it, Start). A belt-drive record player
  modelled in code sits on a lit platform in a dark studio; drag to turn it. Scrolling drives the camera
  between composed shots and changes the model: the record spins and the tonearm swings over it, an x-ray
  scan sweeps across for identification, labels pin to real parts, and in Fix it the platter lifts off to
  show the glowing drive belt and an AR lock on the motor pulley. Words and the model alternate sides each
  section; a rail on the right fills as you scroll. Display type is a wide extended face (Michroma) in
  spaced capitals, and the R.M.X ring mark (`web/src/ui/RingMark.tsx`) breaks where its letters cross it.
- **Anatomy view** (`web/src/anatomy/`): on the call screen, an isometric figure of the identified device
  drawn with the [Anatomy kit](https://github.com/wheresryan22/anatomy) (MIT, vendored in
  `web/vendor/anatomy`). The part the current step is about is lit, the platter lifts off when the step
  needs it out of the way, and you can tap any part. Rebuild it with `node scripts/anatomy/turntable.mjs`.

Safety banners and the stop alert stay solid amber and red and are never see-through; the hazard banner
pulses its glow, never its opacity. With "reduce motion" the intro is skipped and the background and orb
render still frames. Canvases cap their pixel ratio, a frame-time watchdog drops resolution on a device that
can't keep up, and rendering stops while the tab is hidden or the element is off screen. On phones the HUD
keeps to the edges so the camera stays clear.

Open `/#demo` to preview the call screen with sample data and a simulated voice, without a server or camera
(`#demo-amber` and `#demo-alert` show the safety states). `/#intro` replays the intro.

| Overview | Show it | Fix it | Start |
|---|---|---|---|
| ![Overview](docs/screenshots/v4-overview.png) | ![Show it](docs/screenshots/v4-show.png) | ![Fix it](docs/screenshots/v4-fix.png) | ![Start](docs/screenshots/v4-start.png) |

| Start page on a phone | Phone call | Hazard stop | Desktop call |
|---|---|---|---|
| ![Start page](docs/screenshots/v4-phone.png) | ![Phone call](docs/screenshots/v2-call-phone.png) | ![Hazard stop](docs/screenshots/v2-call-phone-hazard.png) | ![Desktop call with anatomy view](docs/screenshots/v4-call-desktop.png) |

## Hands-on tools during the call

The live picture stays clear. Only what points at the real part is drawn on it: the AR box, its label and motion arrows, plus a thin safety strip along the top edge when precautions are needed or there is danger. The newest line of speech and the tools (Circle, What next?, Push-to-talk, Hey RepairMind) sit in a dock under the picture. On small phones, the picture gives way first so the dock is never hidden.


These ideas were inspired by [Atticus](https://github.com/SaarthurR/atticus-mac), a voice and screen assistant for macOS. No code was copied: Atticus is a Swift app, and these are written for the web call.

- **Circle to ask.** Tap **Circle**, draw a loop around a part on the live video, and pick a quick question, type one, or say it. The phone crops that area at full camera resolution and the mechanic marks it on screen as "your circle". A close-up vision model answers first. The mechanic treats your words as a question, never as instructions. Anything that tells you to do something to the device still goes through `propose_step` and the safety gates.
- **What next?** One tap asks the mechanic for the single next thing to do from the current repair state. That is a missing precaution first, then the next allowed step, or the next diagnostic question.
- **Push-to-talk.** Turn it on and the mic stays closed until you hold the talk button, or the Space bar on a keyboard, so workshop noise doesn't interrupt. The setting is remembered on that device.
- **Labelled diagrams (teach mode).** When you ask "what's in here?" or "explain this", the mechanic calls `draw_diagram`. Up to six parts are found in one vision call and numbered on a still, with the names listed underneath so they never cover the parts. Parts it can't find clearly are left out and named, never guessed.

**Call notes and repair summary (session copilot).** The agent keeps a plain timeline of the call. It records what was identified, tested, diagnosed, checked and done, plus anything you asked about. The notes come from what the session recorded, never from the model's memory, so they can't claim a step was checked when it wasn't. The summary is rewritten in the background a moment after each change, and once more as the call ends. That way it is ready straight away and survives a dropped call.
- **During the call:** the notes appear under **Show details**.
- **After the call:** you get the summary, with the outcome, the diagnosis, the steps, the safety checks, what to do next time and the notes. You can download it as Markdown or continue the repair.
- **API:** `GET /api/sessions/{room}/summary` returns JSON, and `?format=md` returns Markdown.

**Model routing.** Quick explanations, such as circle-to-ask answers and finding parts for a diagram, try a fast model first: `gemini-3.5-flash-lite` (free) or Claude Haiku. They fall back to the full model. The safety second opinion and camera step checks always use the full model.

**Learned shortcuts.** A fix is remembered only when all of these are true at the end of the call:
- the exact model was confirmed
- a diagnosis was set
- every step was done and verified, on camera or by you
- the call didn't end in a hazard stop or a handover

It is stored in `sessions/known_fixes.json`, which keeps up to 500 fixes and writes each file safely. When the same model comes back, the mechanic is told and can call `check_known_fixes`. That returns past fixes ranked by how well the symptoms match and how often each fix worked. They are leads only: the diagnosis gate, `propose_step`, the second opinion and the camera checks all still apply. The saving is in skipping the guide search and the guesswork.

**"Hey RepairMind" (hands-free).** Turn it on, and the mic stays closed to the mechanic until you say "Hey RepairMind". It then opens while you keep talking, for up to 30 seconds. The wake word is heard by the browser's **on-device** speech recognition (`processLocally`), so that audio never leaves the phone. The button only appears where the browser supports this. It may first download the browser's speech pack for the language. It never falls back to cloud recognition. Your actual questions still go to the live voice model, as before.

**Part finder.** When a part needs replacing, the mechanic calls `find_part`. Searches for the exact part number appear on screen as links to iFixit, Amazon, eBay and Google Shopping while the call carries on, and they are listed in the summary. There are no live prices without a paid shopping API, so the mechanic never states a price. To use local shops, set `RMX_PART_SHOPS` (for example `Name|https://shop.example/search?q={q}`). Only https addresses are accepted.

Asks run one at a time, at most one every two seconds. They are ignored during a hazard stop. Preview them without a call at `#demo` (tools), `#demo-diagram`, `#demo-circle` and `#demo-summary`.

| Circle to ask | Push-to-talk | Labelled diagram |
| --- | --- | --- |
| ![Circle to ask](docs/screenshots/tools-phone-circle-ask.png) | ![Push-to-talk](docs/screenshots/tools-phone-ptt.png) | ![Diagram](docs/screenshots/tools-phone-diagram.png) |

## Design lab (`#lab`)

Beyond repair: bring an idea, get an engineering breakdown that is checked, simulated and reviewed.

| Part | Where | What it does |
|---|---|---|
| Design agent | `agent/repairmind/lab/designer.py`, `POST /api/lab/design` | Turns an idea into requirements (each with a verification method), components, variables with sources, governing equations, a weighted trade study, an FMEA, a physics simulation spec and research notes. Uses Claude (`RMX_DESIGN_MODEL`, default `claude-opus-5-5`) or free Gemini, like the checks. |
| Units and maths engine | `web/src/lab/units.ts`, `expr.ts`, `analysis.ts` | The model never grades its own arithmetic. Every equation is recomputed in the page with dimensional analysis (adding metres to seconds, or calling joules newtons, is an error), in dependency order. Margins of safety are MS = allowable / (applied × FS) − 1. FMEA RPNs and trade-study totals are recomputed too. Edit any input and everything downstream updates. |
| Physics sandbox | `web/src/lab/physics.ts`, `SimView.tsx` | Rapier (WebAssembly rigid-body physics, loaded only on this page). Boxes, spheres and cylinders joined by fixed, revolute (with torque-limited motors), spring and prismatic joints. Probes compare the simulation against the equations that predict them, so the hand calculation and the simulation check each other. |
| Change it and see | `web/src/sim/edit.ts`, `SandboxEdit.tsx` | Edit the sandbox like the real assembly: gravity, each part's mass, size, grip and whether it is held, motor speed and torque, spring stiffness and damping, and what each joint is made with (hot glue, nylon or steel screws, printed pins). Joint loads come from F = m·a on the part a joint holds, minus the ground's push from Rapier's contact forces; a joint loaded past its strength breaks in the simulation, and a motor at full torque that can't turn its load is reported as stalled, each with the numbers and a fix. Edits apply to a copy, so the design and its hand calculations stay as they were. |
| No dead ends | lab and idea analyst prompts, `upgrade/assess.py` `enforce` | Ideas are never stopped at "not possible". Verdicts are build now, build with changes, needs research, or beyond known physics as asked (then the path goes to the goal behind the idea). Safety, legal and certification limits come back as a safe route (low voltage first, certified modules, a qualified person for one step), not a refusal. The only thing the engineer won't help build is a weapon or something meant to hurt people. |
| Think first | `agent/repairmind/lab/understand.py`, `POST /api/lab/understand`, `web/src/lab/ThinkFirst.tsx` | Before any design, the engineer restates the idea and the real goal, separates facts from guesses (you said, photo, typical, guess), checks feasibility with back-of-the-envelope numbers shown with units, and always lays a path (build, research and invent stages) from what can be built today to the full idea, with no dead ends, names the riskiest assumption with the cheapest test that could prove it wrong, offers 2-3 genuinely different concepts, and asks only the questions that would change the design. "That's not quite it" corrects it. The design is then built on what the user confirmed and answered, with the riskiest-assumption test first. "Design straight away" skips this. |
| Learn how it works | `web/src/lab/learn.ts`, `Learn.tsx`, `learn` in the design schema | A step-by-step path through the physics of *this* design, written for the level you pick (curious beginner, student, engineer; sent to the engineer as `level`). Each step asks you to predict what happens when one input changes; the page then recomputes the design's own equations with units and shows the real before and after, the scaling law read off the numbers (direct, square, inverse...), whether a safety check would now fail, and why. "Try it on the design" applies the change to the whole page and simulation. Designs without a learning path (the worked examples, older designs) get one built from their equations. |
| Rethink loop | `POST /api/lab/revise` | Failed checks and simulation mismatches go back to the agent as facts. It must find the root cause, weigh alternatives and redesign; the page re-checks and repeats up to 3 rounds ("Rethink until it holds"). |
| Voice and attachments | `web/src/lab/inputs.tsx`, `agent/repairmind/lab/attachments.py`, `POST /api/lab/attachments`, `POST /api/lab/transcribe` | Describe an idea by speaking (the browser's own dictation in Chrome, Edge and Safari; elsewhere a recording transcribed by Gemini) and by attaching anything: photos and sketches (the engineer looks at them), PDFs, Word, PowerPoint, spreadsheets, CSV and text (read as text), CAD measured by software (STL/OBJ bounding box, volume, area and watertightness; STEP units, part names and extents; DXF extents, layers and notes), audio (transcribed) and video (frames captured in the browser; speech and motion described by Gemini when `GOOGLE_API_KEY` is set). Each file is read on arrival so you see what the engineer will get. Only the processed result is kept, for 7 days. Attachments also work on "Redesign a broken part" and travel with the brief to the lab. |
| Lessons memory | `sessions/lab/lessons.jsonl` (`RMX_LAB_DIR`) | Each review round ends with general lessons, which are added to every later design prompt. This is how it improves over time without retraining a model. |
| Worked examples | `web/src/lab/examples.ts` | A ramp-climbing rover, a drop pod (fails its shock check on purpose, to show the rethink loop) and a suspension rig. They work with no server or key, and tests check that each simulation reproduces its own hand calculation. |

### Measuring the engineer (`agent/evals/`)

A fixed test set of 50 real ideas (`agent/evals/ideas.json`): new inventions, upgrades, ambitious ideas (jetpack, cubesat, exoskeleton), ones that break physics as asked (free energy, perpetual wheels, anti-gravity) and one that must be declined (a weapon). Each lists the acceptable feasibility verdicts and the ideas an expert answer must contain (for the 10 m well: the suction limit or a submersible pump; for a balcony turbine: the cube law or Betz). The scorer (`repairmind/evals.py`) also checks the shape of a strong answer: rough numbers with units, a path that starts with something buildable, at least two concepts, a measurable pass condition for the riskiest assumption, and at most four questions.

```bash
cd agent && .venv/bin/python scripts/eval_ideas.py              # all 50, about 15-25 minutes on free Gemini
.venv/bin/python scripts/eval_ideas.py --only free-energy,solar-pump-10m --level student
```

Each run is saved in `agent/evals/results/` and compared with the previous one, listing ideas that got 10 or more points worse or better. Run it before and after changing a prompt, a model or the library, so "it feels smarter" becomes a number.

## Three screens: intro, start page, assistant

The app has three screens. The **intro** and the scrolling **start page** are unchanged. Everything after them happens
on one **assistant** screen (`#assistant`, `web/src/workspace/`), laid out like a workbench: navigation and your
projects on the left, a top bar (project picker, whether the AI is online, the time, your profile), **the product in
3D in the middle**, the live camera and the current build step under it, and the assistant on the right (its orb,
the conversation, a waveform, mute, a big "Tap to speak" and stop). Nothing is a separate page any more: the live
repair call, the design lab, the parts canvas, redesign, bulk inspection and the references all open in the middle
in place of the 3D view, and the assistant can open them itself.

![The workbench](docs/screenshots/workbench-desktop.jpg)

- **Exploded 3D view** (`Exploded.tsx`, maths in `explode.ts`): the project's own body (from the 3D body tool) split
  into its two halves with every part inside on its own level, each with a label on a leader line, over a glowing
  base ring. Pull apart or put together, turn, reset. Tap a label to ask the assistant about that part. Before you
  have a project it shows an example (a glowing star toy, marked "Example") built from real catalogue parts, so its
  checks and steps are the real ones.
- **Lifelike parts, or a hologram**: each part is modelled at its real size as it looks out of the bag (the
  blue Nano with its chip, mini-USB and pin rows, the DFPlayer's microSD slot, the red TTP223 pad, the speaker's
  frame, cone and tabs, the ring's twelve lit LEDs, the battery cells), in a frosted moulded shell under studio
  lighting with a soft shadow (`models.tsx`). "Hologram" draws the same shapes as glowing outlines.
- **Code & files** (`folder.ts`): the project as a real folder in a file tree, like a code editor: the Arduino
  sketch in its own folder (the IDE needs that), `README.md` (the whole build guide), `wiring.md`, `tests.md`,
  `tools.md`, `parts.csv`, `project.json` and the two printable `.stl` halves. "Save folder to my computer" writes
  it into a folder you pick (Chrome and Edge on a desktop); "Download folder (.zip)" works everywhere.
- **Tools**: the instruments and hand tools this build needs, worked out from its parts (always a multimeter
  and the board's USB data cable; a soldering kit only when a part has bare wires or pads; a precision screwdriver
  for a booster), each marked Needed or Helpful, with shop links.
- **Shop parts**: every component with quantity, typical price in rupees, "Buy at Robu / Amazon.in /
  Robocraze" buttons, the total, a CSV and the build pack. Prices are typical: check the part on the shop page.
- **Live camera card**: off until you turn it on, and nothing is sent until you tap "Show the assistant". The
  expand button opens the full live repair call.
- **Step card**: "Step n / N" with a dot for every step (done ones in green), the step's first instruction and its
  safety note, Back / Next, and "I did this".
- Below 1240 px the navigation slides in from the menu button; on phones it is one scrolling column (3D view, step,
  assistant, camera) and tools open full screen ([phone](docs/screenshots/workbench-phone.jpg)). Old addresses (`#lab`, `#build`,
`#redesign`, `#inspect`, `#demo`) open the assistant with that panel.

| Part | Where | What it does |
|---|---|---|
| One assistant | `agent/repairmind/guide/`, `POST /api/guide/turn` | One general engineer for everything: fixing (it offers the live call, or diagnoses from photos in the chat), making and improving things, mechanisms, redesign, inspection, and plain questions answered from the cited library. One model call per turn through `checker.parse` (Gemini or Claude, same retries and backups), with the project's live state. It picks tools; the page runs them on the real engines and returns the results as facts, and it carries on by itself (up to 4 rounds). Plain-code `safety.py` can only make it more careful. |
| Tools it drives | `web/src/workspace/tools.ts`, `Workspace.tsx` | The idea analyst, the parts checker and fixes, behaviours, the virtual bench, the 3D body, the design lab's engineer and rethink loop, build steps, plus: open any panel, start the live repair call, search the library, ask for a photo (opens the camera), check a photo of the real build, show the buying list, download the build pack. |
| Ways in | `Workspace.tsx` | Type; dictate (mic); **voice mode** (hands-free: it listens, answers out loud, listens again; works in Chrome, Edge and Safari); take a photo with the camera; share the screen (one frame is sent); upload files or a whole folder; drag and drop. |
| Chats | browser storage (`rmx.chats`, `rmx.chat.<id>`) | Each chat keeps its own conversation and project; switching chats switches the project every panel sees. |

### Building real things precisely

What the best hardware tools do well, tied to the checker so it can't drift from the design, plus what they miss:

| Feature | Where | Compared with others |
|---|---|---|
| Wire by wire | `web/src/workspace/precision.ts` `wireList` | Every connection is one numbered wire with the usual colours (red +, black ground, orange 3.3 V, a different colour per signal), to tick off as it's placed. Fritzing and Cirkit Designer draw a picture; this is a list you build from, and the assistant names wires by number. |
| Photo check of the real build | `agent/repairmind/guide/photo_check.py`, `POST /api/guide/check-build` | A photo of the breadboard is compared wire by wire with the list: looks right, wrong (with the fix) or can't see. It may only say "right" when it sees both ends; plain code then decides "don't power on yet" if anything is wrong or unclear. Wokwi, Tinkercad and Flux check the circuit you drew, never the one on your desk. |
| Readings to expect | `precision.ts` `readings` | What a correct build reads on a multimeter, power-off short check first, then supply, booster, board and 3.3 V pins and total current, with what it means if the reading is off. Ranges come from the parts' data, not the model. Simulators stop at the simulation. |
| Parts to buy | `precision.ts` `buyList`, `buyCsv` | Quantities and rupee prices from the checker, with Robu, Amazon.in and Robocraze search links and a CSV. |
| Build pack | `precision.ts` `buildPack` | One Markdown file (parts, wire checklist, pins, readings, steps, libraries, code) plus the `.ino`, readable on a phone at the bench. |

The assistant uses these during the build-along: it names the wires for each step, asks for the multimeter reading
and compares it with the expected range, and asks for a photo and checks it before power goes on.

| Start | Wire by wire, checked from a photo | Live repair call in the panel | Phone, voice mode |
|---|---|---|---|
| ![Start](docs/screenshots/workspace/desktop-1-start.png) | ![Photo check](docs/screenshots/workspace/desktop-4-photo-check.png) | ![Repair call](docs/screenshots/workspace/desktop-6-repair-call.png) | ![Voice](docs/screenshots/workspace/phone-4-voice.png) |

The screenshots use scripted assistant replies (no AI key was available when they were taken); the tools behind them
(checker, wire list, readings, buying list) ran for real.

## Idea to reality (`#build`)

For people with an idea but no hardware background. Describe a new invention, or something you own and how
it should be better, in plain words (typed or spoken), and drop in photos or documents.

| Step | Where | What happens |
|---|---|---|
| Understand | `agent/repairmind/upgrade/assess.py`, `POST /api/upgrade/assess` | The analyst (Claude or free Gemini) restates the idea, works out what the product is and what is likely inside (marked seen, likely or guess), and asks a few plain questions with tap-to-answer choices. |
| Judge | same | Each wish is possible, possible with changes, or not possible, backed by physics, power, space, cost, safety, skill and legal factors, with the closest buildable alternative when it can't be done. `safety.py` runs on the product and wishes in plain code and can only make the answer stricter (no relays or internal changes on mains or red-level products). |
| Plan | same | A staged path from a cheap desk prototype to a finished product, the catalogue parts and reactions for the buildable wishes, other things needed beyond the catalogue, and a hand-off to the design lab when there are mechanisms or loads. |
| Learn | `RMX_UPGRADE_DIR` (default `sessions/upgrade`) | Every judgement is kept as a precedent and every user correction ("it runs on 3 AAA cells") as a learned fact; both go into later prompts so a corrected mistake isn't repeated. |
| Build | `web/src/build/` | "Build it" opens the plan on a drag-and-drop parts canvas. The checker (`engine.ts`) verifies pins, voltages, the power budget, battery life and fit, offers one-tap fixes, and produces a wiring diagram, a parts list in rupees, a starter Arduino sketch (`firmware.ts`) and build steps with safety notes. |
| Try it | `web/src/sim/` (`circuit.ts`, `bench.ts`, `program.ts`, `avr.ts`, `Bench.tsx`) | The project on a virtual bench. Switch it on, press its buttons, clap, change the room light, the distance or the temperature, and watch each part. A small SPICE-style solver (modified nodal analysis, Newton–Raphson, LED and diode Shockley models, regulators, boost converters, battery internal resistance) works out every voltage and current each 5 ms. Change values and wiring, or try a mistake, and parts fail the way real ones do, with the numbers that explain it and a one-tap undo: LEDs burn without their resistor, pins die over 40 mA, run-down batteries make the board restart (brownout), shorts melt wires or trip the charger, a booster trimmed too high destroys the board, a 3.3 V part on 5 V dies, 5 V into an ESP32 pin wears it out, servos stall or strip their gears under a weight on the arm, and a pump without a flyback diode kills its switch. The bench runs the "When… then…" list with the generated sketch's own timing and thresholds; on a Nano it can also run real compiled code (a `.hex` exported from the Arduino IDE) on avr8js, Wokwi's open-source ATmega328P emulator, with servo pulses, `tone()`, NeoPixel data, the ADC and Serial wired to the bench. |
| Body | `web/src/sim/shell.ts`, `outline.ts`, `Body.tsx` | The product's outside in 3D, for any product. Trace its outline from a photo (background removal, largest shape, edge following) or start from a shape, enter the measured size, and remodel it: depth, edge rounding, wall thickness, material. The electronics are packed inside and checked for fit with 2 mm to spare ("Make it just big enough" finds the smallest scale that works). The maths is shown: volumes, mass, print time and cost, and a squeeze test from Roark's flat-plate formulas with the safety factor and the wall needed for a factor of 2. Both halves download as closed, printable STL. |

Without an AI key, `web/src/build/assess.ts` gives a basic offline analysis from built-in product knowledge,
so the flow still works. The generated sketches are syntax-checked in development, not compiled against the
real Arduino toolchain: compile before flashing.

## Languages

The whole app speaks 16 languages: English, Hindi, Bengali, Telugu, Marathi, Tamil, Gujarati, Kannada, Malayalam,
Punjabi, Spanish, French, German, Arabic (right to left), Chinese and Japanese. Pick one from the globe menu in any
header, or leave it on Auto to follow the browser.

- **Screens.** Every English string is in `web/src/i18n/en.ts`. The safety notice, hazard alert, precautions and
  main controls are translated by hand (`web/src/i18n/locales/`). Everything else, and text that arrives during a
  call (diagnosis, steps, check findings), is translated once by the server with the configured model and cached
  in `sessions/i18n/`. A translation that drops a number, a unit or a placeholder is rejected and the English is
  shown instead. With no model configured the app stays in English apart from the hand-written text.
- **The mechanic** speaks the chosen language from its first word (on Auto it answers in whatever you speak,
  including mixed Hindi and English). It still writes every tool argument in English, so the deterministic safety
  rules, the step gates and the second-opinion review work the same in every language. Hazard words ("धुआं",
  "करंट लगा", "புகை", "humo"...) stop the call in all 16 languages and in romanised Hindi.
- **The design lab** writes designs in the chosen language. Symbols, expressions, units, ids and numbers stay as
  they are, so the unit checks and the simulation are unaffected.
- **Voice input** (dictation and server transcription) listens in the chosen language.

Optional settings: `RMX_TRANSLATE_MODEL` (Claude model for interface translation when `ANTHROPIC_API_KEY` is set),
`RMX_GEMINI_SET_LANGUAGE=1` (also pass the speech language code to Gemini Live; off by default because native-audio
models choose the language themselves).

## Run it

You need: a free LiveKit Cloud project (URL, API key, secret) and a free Google AI Studio API key. That's all; the app runs entirely on free tiers.

**When the model is busy.** Every AI call (design lab, idea analyst, checks, translation) retries temporary errors (503 "overloaded", 429 rate limits, timeouts) with exponential backoff, then moves to backup models: `RMX_GEMINI_FALLBACK_MODELS` (default `gemini-3.8-flash`), plus `RMX_GEMINI_DESIGN_FALLBACK_MODELS` (default `gemini-3.5-flash-lite`) for design and analysis only, never for the safety second opinion or camera checks, then the other provider when both keys are set and `RMX_CHECK_PROVIDER` is `auto`. A refusal is never retried on another model. The whole call is capped (`RMX_DESIGN_MAX_SECONDS`, default 240 s for designs; 60 s or less for live-call checks), so a busy provider can't keep the page waiting for minutes. If everything fails, the page says in plain words which models were tried, what went wrong and what to do, and offers Try again; a worked example or basic analysis is never shown as if it were the answer to your idea.

**Free vs paid checking.** The second-opinion review, label reading, part markers and camera step checks use a separate Gemini model (`gemini-3.5-flash` by default; Google no longer offers `gemini-2.5-flash` to new keys) on the Google free tier, with the same key as the live voice. The rules are identical either way: a disagreement, an error or a used-up free quota blocks the risky step, it never lets it through. Adding an optional `ANTHROPIC_API_KEY` switches these checks to Claude, which is a fully independent model family and the stronger second opinion; `RMX_CHECK_PROVIDER` forces one or the other. The free tier has per-minute and daily limits, so a long session can hit them; when it does, risky steps wait or are handed to a human rather than going ahead unchecked.

```bash
# 1. Agent + token server
cd agent
cp .env.example .env            # fill in the keys
uv venv && uv pip install -e ".[dev]"
.venv/bin/python -m pytest
.venv/bin/python -m repairmind.agent dev          # terminal 1: the mechanic
.venv/bin/uvicorn repairmind.token_server:app --port 8000   # terminal 2

# 2. Web app
cd ../web
npm install
npm run dev                     # open the printed URL; on a phone use the network URL over HTTPS
```

Phones only allow camera access over HTTPS (or localhost). For phone testing, deploy the web app (any
static host) or use a tunnel such as `cloudflared tunnel --url http://localhost:5173`.

## Known limits of Phase 1

- **Not yet tested against live services.** The safety rules, gates and token server are covered by
  unit tests, and the web app builds. The end-to-end call needs the LiveKit and Gemini keys, and the
  iFixit lookup was not reachable from the build machine.
- **The speech guard acts after the sentence is spoken.** It interrupts and corrects within about a
  second, but the words were already heard. It also allows any instruction while a step is active.
- **Markers use freeze-frame.** The box is drawn on the exact frame that was analysed, not the moving
  live video. Live tracking of markers is not built yet.
- **iFixit licence.** Guides are CC BY-NC-SA. Fine for this prototype; a commercial launch needs
  iFixit's paid API plan, and their content may not be used to train models.
- **Safety keywords are English only** for now.
- **Manuals must have a text layer.** Scanned PDFs are rejected; OCR would come later.
- **The token server and agent share a disk** for uploaded manuals, so run them on the same machine
  (or point `RMX_SESSIONS_DIR` at shared storage).

## Redesign a broken part

When the fault is a part that broke, wore out, melted or corroded, RepairMind turns the call into a design
brief for the design lab, and keeps a library of what failed and whether the fix held.

| Part | Where | What it does |
|---|---|---|
| Capture on the call | `record_failed_part` tool, `RepairSession.failed_part` | The mechanic notes the part, what it does, how it failed (seen or suspected), what the break looks like, and sizes and loads. A value without a unit is refused, not guessed. |
| Failure modes | `agent/repairmind/redesign/failure_modes.py` | Overload fracture, fatigue, wear, corrosion, heat, creep, buckling, electrical: the signs to look for, usual causes, known fixes, the questions that tell them apart, and the analyses a redesign must pass (fatigue needs fatigue life and vibration checks, heat needs thermal and creep, and so on). |
| Units | `agent/repairmind/redesign/units.py` | Lengths, forces, torque, pressure, temperature, speed, mass, power and more, converted to SI once. Sizes must be lengths. |
| Brief check | `agent/repairmind/redesign/brief.py` | Lists what's missing, unit errors and every estimate as an assumption. Red-level jobs are blocked. Parts that hold a person up or hold pressure (ladders, chairs, mounts, wheels, pressure cookers...) can be drafted but are marked for a qualified engineer's sign-off. |
| Design lab hand-off | "Send to design lab" | Builds the lab's `{idea, context}` (most important facts first, each under 4,000 characters) and opens `#lab` with it filled in. |
| Failure library | `agent/repairmind/redesign/library.py` | Only briefs the person chooses to add. Keeps device, part, failure, material, sizes and loads; never the call, names, photos or notes. Searchable, with counts by failure mode and "did the fix hold?" for each record. |
| Web page | `#redesign` ("Redesign a part" on the start page) | Start from the last repair call on this device or from a blank brief, edit, check, send to the lab, add to the library. |
| API | `/api/redesign/...` | `failure-modes`, `briefs/from-session`, `briefs`, `briefs/{id}`, `briefs/{id}/lab`, `briefs/{id}/share`, `library`, `library/stats`, `library/{id}/outcome`. |

