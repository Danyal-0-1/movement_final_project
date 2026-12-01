# Step 4 master prompt — the dashboard, the worn-suit session, and finishing the project

*For the team after Step 3 (M5–M6 and the first live session) has merged. Open Claude Code at the root of the Bridge
repository (`movement_final_project`) and paste everything below the line. Claude first saves it as
`docs/brief/BRIDGE_STEP4_BRIEF.md`. The order of all steps is in [BRIDGE_ROADMAP.md](BRIDGE_ROADMAP.md), and the roles
are in [TEAM_TASKS.md](TEAM_TASKS.md). When this step is done, run [BRIDGE_TEACHER_PROMPT.md](BRIDGE_TEACHER_PROMPT.md)
one last time for topics 19 and 20.*

---

You are finishing **Mesquite Bridge**.

| Step | What it built |
|---|---|
| 1 | the foundation |
| 2 | channels, controls and filters |
| 3 | the Max package, the sensor test bench, and the first live session |
| **4** | **M7, the local dashboard; a worn-suit session; the project made finished, reproducible and presentable** |

This project is also the team's final project for a computing course. So "finished" means three things:
1. the software is released;
2. the results can be reproduced with one command;
3. the report, the demo and the presentation are ready.

## 0. Start

1. **Read the repository.** Read `CLAUDE.md`, `docs/NEXT_SESSION.md`, every brief in `docs/brief/`, `prompt_md/TEAM_TASKS.md`,
   `docs/live/`, `docs/TEST_BENCH.md`, `docs/MAX.md`, `docs/FILTERS.md`, `docs/MATH.md` and `docs/learn/README.md`.
2. **Prove the baseline.** Rerun every gate from M0 to M6, and record the base commit.
3. **Ask the team once**, then work. Ask:
   - the course's requirements for the final deliverables: format, length, due dates, presentation time, and whether
     a demo video is required;
   - which live results they trust and which need repeating;
   - whether small recordings may be committed as public fixtures. They are orientation data only, with no names,
     but ask anyway.
4. **Keep every earlier rule:**
   - one owner of the port;
   - read-only for unknown hubs;
   - reboot only by human action, with a confirmation;
   - deterministic replay;
   - no firmware changes;
   - loopback by default.

## 1. M7 — The local dashboard

A web page served by the bridge on `http://127.0.0.1:<port>`. Brief §3.11 describes it.

- **Pods:**
  - every pod as a small 3D axes gizmo, drawn in the app frame (+Y up), with its status, rate, held share, battery
    and restarts;
  - the hub's health record, with loss by place (Step 3 §1.1).
- **Channels:**
  - every channel's settings, with live controls: filter and its parameters, gain, axis lock, zero, output mode;
  - a live plot of the raw angle against the filtered angle for one chosen channel, so the effect of a filter can be
    seen.
- **Bench:** start a recipe, follow its instructions on screen, and read its report.
- **Sessions:** list recorded sessions, replay one at 1× or faster, and verify it.
- **The machinery behind the page:**
  - the page reads only the bridge's WebSocket, and sends only the documented control commands;
  - the reboot button keeps the two-step confirmation;
  - three.js is pinned and served from a local copy, so the page works offline.
- **Tests:**
  - a headless browser test (Playwright) loads the page against the simulator, checks that 15 gizmos move and that a
    filter change reaches the bridge;
  - a test of the bridge serving the page.

## 2. The worn-suit session (Danyal, with Avita)

Write `docs/LIVE_SESSION_2.md` as a procedure, help Danyal run it, and record the results:

1. **Prepare.** The binary firmware is on every pod. Charge all pods. Use no USB during the session.
2. **Warm-up and box step.** Use the routine of the DMP study: warm up, the box step, the T-pose.
3. **Movements.** Five minutes of set movements, with still breaks:
   - arm raises forward and sideways;
   - elbow bends;
   - leg swings;
   - knee bends;
   - turning on the spot.
4. **Run three things side by side:** the bridge, the dashboard, and Seyoung's Max demo with a 15-pod body example.
5. **Afterwards.** Replay the recording. Run `health` and the filter comparison on it. Compare drift while worn with
   the still sessions of Step 3.

Each result is labelled *hardware*, with the firmware commit, the bridge commit and the settings.

## 3. Finishing the software

- **Fix what Step 3 found.** Work through every open item in `NEXT_SESSION.md` and in `docs/learn/OPEN_QUESTIONS.md`,
  and close or explain each one.
- **Release `v1.0.0`:**
  - a `CHANGELOG.md`, from the WORKLOG;
  - a version tag;
  - release notes: what works, what was tested on hardware, and the known limits.
- **Install guide.** Clear steps for macOS and Windows: Node, the bridge, the Max package, the first run with the
  simulator, then the suit. Include screenshots the team takes.
- **Reproducibility.** `npm run reproduce` regenerates every figure and table in the final report:
  - from the committed fixtures and simulator seeds;
  - and from any recordings the team agreed to publish.

  It prints a checksum of every output.
- **A clean repository.** Delete dead code. Every module has a header comment. `README.md` opens with the picture and
  runs end to end on a new machine.

## 4. The final report and the presentation

Put everything in `docs/final/`. Fill it with the team's real results, not placeholders, and label each claim *tested
in simulation* or *tested on hardware*.

| File | Contents |
|---|---|
| `REPORT.md` | **Abstract.** **The problem:** inertial pods, their orientations, and making them usable in creative software. **The system:** the pipeline S0–S8 with its picture. **The methods:** the frames, zero and registration; the filters (slerp, One-Euro, error-state Kalman) with their math in brief; the SVD tools. **The evaluation:** filter comparison (jitter, lag, tracking error) on fixtures and on hardware; bench results (health, static, box, restart, turns); performance. **Limitations**, with numbers: no heading reference, held frames, drift. **Future work:** the Mesquite page reading the bridge's raw WebSocket, learned relative heading, firmware DMP calibration. **References** |
| `DEMO.md` | a five-minute live demo script, minute by minute, with a fallback: if the suit fails, replay a recording through the same demo |
| `SLIDES_OUTLINE.md` | one line per slide, with the figure each slide uses |
| `CONTRIBUTIONS.md` | who built what, from `TEAM_TASKS.md` and the git history |
| `VIDEO_SCRIPT.md` | if the course asks for a video: shot list and narration |

Figures come from `npm run reproduce` and from `scripts/learn/`.

## 5. The end of the project

- **Close the records.** Write the last `WORKLOG.md` entry. Turn `docs/NEXT_SESSION.md` into a short "how to continue"
  page for whoever picks the project up next. Finish `DECISIONS.md`.
- **Gate:**
  - every test passes;
  - `npm run reproduce` matches its checksums;
  - the dashboard test passes;
  - the Max checklist passes on the released package;
  - the final documents are complete.
- **Then** the team runs the teacher prompt one last time, for topics 19–20 and a final pass over the whole course.

Report what is released, where everything is, what was tested on hardware, and what remains open.
