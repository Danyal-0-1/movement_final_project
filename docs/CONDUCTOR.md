# Conductor: finishing Mesquite Bridge

This page is the conductor's logbook. The conductor is the session that runs the project's step prompts in order, as
phases. A new session reads this page first and carries on from **Next action**.

Last updated: 2026-12-02 11:30. Phases 1 and 2 run side by side: Step 2's last five leaf modules, and the course.

## The phases

| # | Phase | Its law | Branch | Pull request | State |
|---|---|---|---|---|---|
| 1 | Step 2: M3 and M4 | `prompt_md/STEP2_MASTER_PROMPT.md` with `prompt_md/TEAM_TASKS.md` | `main` (was `step-2`) | [#1](https://github.com/Danyal-0-1/movement_final_project/pull/1), merged | **in progress**: the last five leaf modules, since 2026-12-02 11:20 |
| 2 | Teaching, run 1: topics 00–15 and the Python laboratory | `prompt_md/last_prompt/BRIDGE_TEACHER_PROMPT.md` | `main` | | **in progress**, alongside phase 1 |
| 3 | Step 3: M5 the Max package, M6 the test bench, the first live session | `prompt_md/last_prompt/BRIDGE_STEP3_MASTER_PROMPT.md` | `main` | | not started |
| 4 | Step 4: M7 the dashboard, the worn-suit session, the release, the report | `prompt_md/last_prompt/BRIDGE_STEP4_MASTER_PROMPT.md` | `main` | | not started |
| 5 | Teaching, runs 2 and 3: topics 16–20 and a final pass over the course | the teacher prompt | `main` | | after phase 4 |

The map of all steps is `prompt_md/last_prompt/BRIDGE_ROADMAP.md`.

**How the order was settled, 2026-12-01.**
- 14:40. Kev: "do not run the teacher prompt, after the whole thing is done, you can run it ... teacher prompt is only
  a secondary thing." Teaching moved behind every build step.
- 15:50. Kev, while the Step 2 build was running: "After this is done tell it go ahead and give it the teacher
  prompt." Read as: run the teacher prompt as soon as Step 2 is done (topics 00–15, whose code Step 2 finishes), then
  Steps 3 and 4. That is the roadmap's own order. The lessons on code that Steps 3 and 4 build (topics 16–20) come
  after Step 4. **The conductor confirms this with Kev in the Step 2 report before teaching starts.** If he meant after
  Step 4, phase 2 moves to the end.
- The teacher prompt asks for a `learn-<step>` branch and a pull request. Kev's one-branch rule (see "Branches") is
  newer, so teaching works on `main` too.
- 21:45. Kev pasted the whole teacher prompt, and the Step 2 run `step2-leaves-finish` stopped (by Kev or by the app)
  before any of its agents reported. Read as: start teaching now. The teacher prompt's own rule sets the scope: "Write
  only the topics whose code exists at this run." Code counts when it is committed on `main` with its tests passing.
  So run 1 teaches topics 00–04, 06, 07, 10 and 11 and builds the Python laboratory. Topics 05, 08, 09 and 12–15 wait
  for Step 2's modules, and a second run writes them. Phase 1 resumes when Kev says so.
- 2026-12-02 11:10. Kev asked to run the teacher prompt again "now that it's all complete". It was not: the five leaf
  modules were still uncommitted, and the course's first stage had stopped when the session closed. Asked once, Kev
  chose **both at once**: finish, review and commit the five modules while the course is written; the lessons on those
  modules (topics 05, 08, 09 and 12–14) are written as soon as each lands. Topic 15 waits for Step 2's integration.

## The conductor's rules

1. Each step prompt is the law for its phase. A phase ends only when that prompt's gate passes. A test is never
   weakened to pass a gate.
2. One branch: `main` (Kev, 2026-12-01; see "Branches"). Fetch first and build on teammates' work. A piece of work is
   committed only when its checks pass, and pushed to GitHub only when the whole suite passes in a clean clone, so
   `main` on GitHub stays green. Unfinished work stays uncommitted on this computer. Never force-push, and never
   overwrite anyone's work.
3. Never flash firmware. Never send the reboot command. Send nothing to a hub that has not been identified.
4. Never copy private notes or `mesquite-mocap` code into this public repository.
5. Every result is labelled **simulated** or **hardware**. A check no person has done is **pending**, never passed.
6. Stop only for what needs a person: Max checks, reflashing pods (Danyal, with the binary firmware at `87d7c3b`),
   live sessions with the suit. While waiting, do the work that does not depend on that check.
7. After each phase, report in a few lines: what is done, what is pending for people, what is next.
8. The project's own rules in `CLAUDE.md` hold in every phase.

## Phase 1: Step 2 (M3 and M4)

**Where it starts.** Branch `m3` at `8d5ac6e` holds the Step 2 contract (`docs/STEP2_INTERFACES.md`, version 2), the
shared types, the configuration and a stub for every module. Branch `step-2` is `m3` with `main` merged in (the
prompts of `prompt_md/last_prompt/`). `m3` itself is left as it is.

**The baseline, measured on 2026-12-01 (simulated).** Windows 11, Node 24.21.0, AMD Ryzen 5 5600H.

| Check | Committed `m3` (`8d5ac6e`) |
|---|---|
| `npm run lint`, `npm run typecheck`, `npm run build` | clean |
| `npm test` | 173 of 173 tests pass |
| `simulate --duration 20`, then `replay --verify` | 22827 messages, SHA-256 `ddb1dfa3…c1616` (the anchor), `VERIFY OK` |
| `serve --source simulate` with `check --pods 15` | `CHECK OK`: 4568 OSC and 4582 WebSocket messages, 0 problems |

**Work found uncommitted.** On 2026-11-29 a background build of the eight leaf modules was cut off when its session
closed. Its partial files were still in the working tree: 18 files, about 2,400 lines, type-check and lint clean,
204 of 205 tests passing (the one failure: `config/scenarios/` was not written yet). A copy is kept in the local ref
`refs/backup/m3-wip-2026-12-01`. Phase 1 finishes this work; it does not start again.

**The plan**, following the work packages of `docs/STEP2_INTERFACES.md` §1:

| Stage | Work | State |
|---|---|---|
| 1a | M3 leaf modules: L1 calibration, L2 mapping, L3 control parsing, L4 sample clock and simulator. Each: finish, two reviews, one fix pass | three committed; calibration finished and checked, its commit is running (table below) |
| 1b | M4 leaf modules: L5 filters, L6 Kalman, L7 rotation tools, L8 scheduler. Same chain | running in `step2-leaves-finish` (table below) |
| 2 | M3 integration: C1 channels and control handler, C2 pipeline, records, replay and transports; then C3 the M3 gate as tests; a three-lens review; one fix pass | waits for 1a |
| 3 | M4 integration: fixed-rate output and filter switching in the channels, the filter comparison, the Kalman worked example, performance, the Max smoke recipe | waits for 1b and 2 |
| 4 | Documents: `README.md`, `PIPELINE.md`, `PROTOCOL.md`, `FILTERS.md`, `MATH.md`, `DECISIONS.md` (D-23 to D-40), `WORKLOG.md`, `NEXT_SESSION.md` | waits for 3 |
| 5 | The gates of M3 and M4 run from a clean clone; push | waits for 4 |

**The leaf modules on 2026-12-01 at 21:45** (all results *simulated*; no module has run on a hub):

| Module | Owner | State |
|---|---|---|
| S6 mapping and scalar values | Arsh | committed `9e35703`, on GitHub: 37 tests; reviews "fix" and "fix", 5 findings fixed |
| S7 control parsing | Arsh with Seyoung | committed `d2c2958`, on GitHub: 256 tests; reviews "ship" and "ship" |
| S4b sample clock, S4 fixes, simulator, scenarios | Kev | committed `8ef717d`, on GitHub: 116 tests, the anchor among them |
| S5 calibration | Arsh | finished, not committed: reviews found 1 major and 3 minor (2 fixed, 2 rejected with evidence); 85 of 85 tests. Its commit agent refused only because its instructions named the deleted `step-2` branch |
| S6 rotation tools | Danyal | built (62 tests), not committed. Both reviewers found the same blocker: `alignPods` returns a wrong rotation when the two directions are opposite. Also 1 major, 6 minor. Not fixed yet |
| S6 Kalman filter | Danyal | built, not committed; both reviews were stopped by the limit, and again at 21:40 |
| S6 filters | Danyal | built, not committed; reviews "ship" and "ship" with 7 minor findings. A fix was half done when the run stopped |
| S6/S7 scheduler | Kev | not committed; its build was stopped twice, the second time half done |

**The stopped run, 2026-12-01 21:40.** `step2-leaves-finish` (run `wf_ee8869a4-217`) had started six agents: the fix
of the rotation tools, the build of the scheduler, the commit of calibration, two Kalman reviews and the fix of the
filters. None reported. The filters' fix and the scheduler's build had begun editing files (`filters/deadband.ts`,
`index.ts`, `oneeuro.ts`, `slerp.ts`, `scheduler.ts` and their tests: 11 files, about 360 lines). Those edits are
unverified. The rotation tools were untouched. The whole working tree at 21:45 is kept in the local ref
`refs/backup/step2-finish-stopped-2026-12-01`. The tree before the run is `refs/backup/pre-pull-2026-12-01`, so the
run's edits are exactly the difference between the two (apart from this logbook).

**The last run of the leaf modules, from 2026-12-02 11:20** (`step2-leaves-final`, run `wf_7f811a1a-56a`). It starts
from the stopped run's working tree, unchanged overnight, and adds a third, adversarial-testing reviewer:
- calibration: an independent recheck of the first run's fix decisions (the major and both rejections), then the commit;
- rotation tools: the fix of the 9 recorded findings, a recheck of the blocker and the major, then an adversarial
  tester, a fix of what it finds, and the commit;
- Kalman: three reviews (maths and numerics; contract and edge cases; adversarial tests), a fix, a recheck, the commit;
- filters: finish the half-done fix of the 7 minor findings, an adversarial tester, a fix, then the commit after
  Kalman, which the factory calls;
- scheduler: finish the build, three reviews, a fix, a recheck, the commit.

Commits go one at a time on `main`, subject `Step 2: <module>`. They are local until a clean-clone check passes.

**The usage limit, 2026-12-01 about 14:30.** All eight leaf builders were stopped by the plan's 5-hour usage limit
(reset at 18:20 Phoenix time) before any of them reported. Their files stayed in the working tree: about 5,300 new lines,
including the six scenario files, `src/core/eigen.ts`, most of `mapping.ts`, and tests for parsing, calibration,
zero and registration, linalg and the scheduler. At 14:58: 571 of 572 tests pass (one linalg tolerance test fails), the
type-check has two errors in `eigen.ts`, lint is clean. A copy is kept in the local ref
`refs/backup/step2-leaves-limit-2026-12-01`. Still missing: the tests of mapping, the sample clock, the S4 changes and
the simulator; the slerp, One-Euro, deadband and factory tests; `kalman.test.ts` and `scripts/kalman_example.ts`;
all of `svd_tools.ts` and its tests. Nothing of this is verified by a reviewer yet.

**What changes after it.** Smaller units of work, a few at a time, each committed as soon as its checks pass, so a
limit costs at most the units in flight.

**The usage limit again, 2026-12-01 about 19:30.** The relaunched build (`step2-leaves-pool`, three modules at a time)
ran 2 h 23 min and used about 7.6 million subagent tokens. It finished 27 of its 35 agents before the limit (reset
19:50) stopped the last 8. Each finished agent's result is kept in the run's journal, so nothing finished was lost. The
recorded results, module by module, were written to notes files for the next run (see **Next action**).

## Phase 2: Teaching, run 1

**Its law and its plan.** The law is the teacher prompt. This run's plan is `docs/learn/PLAN.md`: what is taught now
and what waits, where the run departs from the prompt and why, and the conventions that let a script check every
number and every code quote in the lessons.

**Where it works.** In a separate git worktree of `main` (`learn-wt`, in this machine's session scratchpad), so the
uncommitted Step 2 work can neither leak into the course's commits nor break its checks. Commits made there are
fast-forwarded into `main` here after each stage. The Python laboratory runs in a virtual environment in the same
scratchpad: Python 3.12, numpy, matplotlib, pytest, mypy.

| Stage | Work | State |
|---|---|---|
| 1 | The foundation: the lab package, the `Quaternion` and the frame map proven equal to the bridge on shared fixtures, the example, figure and lesson checkers, `NOTATION.md`, the course map, the CI job `lab-tests` | running again (`learn-foundation-finish`, run `wf_10ef4724-a34`). The first build (`wf_7da588d2-b23`) stopped half done when the session closed on 2026-12-01 at 22:35; this run finishes it, then three reviewers, a fixer and a verifier |
| 2 | Topics 03 and 04, the quaternion lessons, which set the model for the rest | waits for 1 |
| 3 | Topics 10, 11, 02, 06, 07, 01 and 00 | waits for 2 |
| 4 | Topics 05, 08, 09, 12, 13 and 14, each as soon as its Step 2 module is on `main` | waits for 2 and for phase 1 |
| 5 | Glossary, references with every link checked, open questions, study plan, the README's study paths, WORKLOG; a last check of the whole course against the teacher prompt; every check in a clean clone; push | waits for 3 and 4 |

Each topic: one author writes the lab module, the worked examples, the figures, both lessons and the solutions. Three
independent reviewers read it, one each for the mathematics, the truth of what it says about the code, and the
teaching standards with the links. A fixer applies their findings; a last verifier re-runs every check and commits.

## Branches

On 2026-12-01 Kev asked to merge every branch into `main`, and then to keep only `main`.
- `step-2` already held `m3` and `main`, so `main` was fast-forwarded to `step-2` (`7d5450c`). Nothing was
  overwritten, and GitHub marked pull request #1 as merged.
- Then `m3` and `step-2`, both wholly inside `main`, were deleted on GitHub and on this computer (`2d38c93`).
- From then on every phase works on `main`. Verified modules are committed there as they pass, and pushed after the
  whole suite passes in a clean clone.

## Teammates' work that reached `main`

**Danyal's Max commits, 2026-12-01.** Danyal pushed `ba0ca8c` ("the_update_patch", 19:37) and `f52d576` ("changed
environment", 19:55). They rework `max/Mesquite/patchers/bridge_starter.maxpat` in Max and add two HDR environment
images beside it: `mesquite-neon-desert.exr` (3.3 MB) and `rogland_sunset_4k.exr` (96.9 MB). Kev pulled them the same
evening. The pull's merge was finished at 21:45 as `de9e690`, which holds only Danyal's two commits; the uncommitted
Step 2 work stayed out of it. In a clean clone `de9e690` passed every check (lint, type-check, 561 tests, build, and
the anchor: 22827 messages, SHA-256 `ddb1dfa3…c1616`, `VERIFY OK`, all *simulated*), and it was pushed to GitHub.
Two points follow, each with the default the conductor works by until Danyal answers:

| Point | Default in force |
|---|---|
| `scripts/make_max_starter.py` says "Edit this script, not the .maxpat". The patch is now edited by hand in Max, so running the script would overwrite Danyal's work | Danyal's patch is the source. Nobody runs the script over it, and Step 2's Max smoke check uses his patch. A patch written by the script goes to a new file name |
| `rogland_sunset_4k.exr` is 96.9 MB, close to GitHub's limit of 100 MB per file, and every clone and every CI run downloads it. The patch loads it with `@edge_length 1024`. `mesquite-neon-desert.exr` is no longer referenced by the patch | Left as it is: the images are Danyal's call. A suggestion for him: a 2k image, or Git LFS |

## Findings carried from the audit of 2026-11-28

An audit of session 1's code, run before it was pushed, found no blocker: no secret, no personal data, safe to run,
the reboot rule holds. It left these points, each with the phase that deals with it.

| Finding | Dealt with in |
|---|---|
| The reboot guard is tested by name only; no test checks the bytes written to the port | phase 1: `test/integration/safety_runtime.test.ts` checks the bytes |
| `docs/NEXT_SESSION.md` uses `/tmp` and `&&`, which fail in Windows PowerShell | phase 1: the new `NEXT_SESSION.md` uses commands that run in PowerShell and in Git Bash |
| `DECISIONS.md` (D-01, D-18) and `REPORT.md` still say the repository has no remote | phase 1: D-23 and D-40 |
| CI runs Node 20, and the locked `vitest` 5 states Node 22.12 or newer. The Node 20 jobs pass today | phase 1: a decision in `DECISIONS.md` |
| The WebSocket control path does not check the browser's `Origin` header. Any local page could send a command | phase 3, before a reboot command exists (M5), and phase 5 (the dashboard) |
| `.gitignore` lacks `.env`, `Thumbs.db`, `desktop.ini`, `.vscode/` | phase 1 |
| Seven commit messages of session 1 carry a link to the cloud session that wrote them. It is not a credential and it is public history now | nothing to do; never rewrite pushed history |

## Checks that need a person

| Check | Who | For | State |
|---|---|---|---|
| The Max interoperability smoke of Step 2 (`docs/MAX.md`): open the starter patch in Max 9 and run its checklist | Kev, or Seyoung | Step 2 §4 | pending: the checklist is written when stage 3 ends |
| The human team review of the contract (`docs/STEP2_INTERFACES.md`, version 2) | the team | Step 2 §1.4 | pending |
| A live read-only recording with the hub | Danyal | Step 2 §4, "hardware readiness" (optional) | pending: no hub at this computer |

## The questions of 2026-12-01, and the defaults in force

The conductor asked these once and did not wait. A default holds until a person answers.

| # | Question | Default in force |
|---|---|---|
| 1 | Which branch for Step 2? | **Answered by Kev, 2026-12-01:** one branch, `main`. The side branches were merged and deleted |
| 2 | Who merges? | **Answered by Kev, 2026-12-01:** all the code goes into `main`. Verified work is fast-forwarded into `main` as it lands |
| 3 | How are pull requests opened, with no GitHub CLI here? | Through GitHub's API with the Git sign-in saved on this computer; if that fails, a one-click link for a person |
| 4 | Is a teammate writing Step 2 code now? | No. The conductor builds every work package and names its owner as reviewer |
| 5 | Is hardware at hand? | No. Every hardware result stays pending; exact procedures are written for Danyal |
| 6 | Who runs the Max checks? | Kev, in Max 9 on this computer, from a click-by-click checklist |
| 7 | What does the course ask of the final deliverables? | A Markdown report, a five-minute demo script, a twelve-slide outline, an optional video script, no dates |
| 8 | May recordings be committed? | No real-suit recording goes into the public repository; simulator fixtures only |
| 9 | May later phases install tools? | A project-local Python environment for the laboratory; Playwright and its browser for the dashboard test |
| 10 | Who publishes v1.0.0? | The conductor prepares it and pushes the tag only after a person confirms the human checks |

## Next action

Two background workflows run side by side (started 2026-12-02 about 11:20):
- **Phase 1:** `step2-leaves-final` (run `wf_7f811a1a-56a`) finishes and commits the five leaf modules on `main`
  here, one at a time.
- **Phase 2:** `learn-foundation-finish` (run `wf_10ef4724-a34`) finishes stage 1 of the course in the worktree.

When the foundation reports: commit it in the worktree, rebase the worktree's commits onto `main` if `main` has moved,
fast-forward `main`, run the whole suite and the lab's checks in a clean clone, push, and launch stage 2 (topics 03
and 04). Each topic of stage 4 starts when its module is on `main`.

When the leaf modules report:
1. Check every new commit and the whole suite in a clean clone (lint, type-check, tests, build, the anchor), then push.
2. Decide the engineers' requests about the shared files (`src/core/types.ts`, `src/core/config.ts`,
   `config/default.yaml`, `src/channels/filters/common.ts`). For example, the mapping's ε constants and the rotation
   tools' thresholds belong in `config/default.yaml` (CLAUDE.md: every default lives there).
3. Start stage 2 of phase 1 (M3 integration). Its workflow script is drafted in the session scratchpad
   (`wf_m3_integrate.js`, updated for `main` and told never to regenerate Danyal's patch).

**If either run is cut off:** `git log` shows what is committed; each commit was checked first. Files written but not
committed stay in the working tree or the worktree: back them up to a `refs/backup/...` ref and look at them before
relaunching. Each module's recorded reviews are in this machine's session scratchpad (`s2/notes/<module>.md`); the
saved workflow scripts are in the Claude session folder (`workflows/scripts/`).

## How to resume in a new session

1. Read this page, then `CLAUDE.md` and `docs/NEXT_SESSION.md`.
2. `git fetch`, then look at `git status` on `main`. Uncommitted files there are work in flight: finish them, do not
   discard them. Local commits that GitHub does not have yet are verified modules waiting for the clean-clone check.
3. A background workflow does not survive the session that started it. Look at what its engineers left in the working
   tree, check it against the contract, and carry on from the stage table above.
4. Update this page whenever a stage ends, a person answers, or a check changes state.
