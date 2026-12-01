# Mesquite Bridge — every step to the finished project

## The picture

Close your eyes. The pods on a body send their orientations through the hub into one USB cable. The **bridge** is
the program on the other end of that cable. It:
- records everything;
- cleans the data with filters you can tune;
- hands it to Max, to a dashboard, and to a test bench that measures the sensors.

Beside the software grows a **course**. After every step, a teacher session writes lessons on the math and the code
that the step built. By the end, the project is finished, and you can explain every line of it.

```text
Step 1 ──► Step 2 ──► Teach ──► Step 3 ──► Teach ──► Step 4 ──► Teach (final)
foundation  channels   topics    Max +      topics    dashboard   topics 19–20
(done)      filters    00–15     bench +    16–18     worn suit   whole course
            SVD                  live suit            release, report, demo
```

## The steps

| Step | Prompt | Builds | Owners (from [TEAM_TASKS.md](TEAM_TASKS.md)) | Done when |
|---|---|---|---|---|
| 1 | [BRIDGE_MASTER_PROMPT.md](BRIDGE_MASTER_PROMPT.md) | M0–M2: source, recorder, parser, pod state, walking skeleton | the collaborator | **done**: 174 tests, `movement_final_project` at `4e781f1` |
| 2 | [STEP2_MASTER_PROMPT.md](STEP2_MASTER_PROMPT.md) and [TEAM_TASKS.md](TEAM_TASKS.md) | M3–M4: zero, registration, channels, mapping, controls; slerp, One-Euro and error-state Kalman filters; SVD tools; fixed-rate output; filter comparison | Arsh, Danyal, Kev, Avita, Seyoung | the M3 and M4 gates pass |
| T1 | [BRIDGE_TEACHER_PROMPT.md](BRIDGE_TEACHER_PROMPT.md) | the course, topics 00–15, and the Python laboratory written the *Fluent Python* way, proven equal to the TypeScript | Danyal runs it | every implemented topic has its math file, code file, exercises and verified references |
| 3 | [BRIDGE_STEP3_MASTER_PROMPT.md](BRIDGE_STEP3_MASTER_PROMPT.md) | M5: the installable Max package. M6: the test bench (`health`, `static`, `box`, `restart`, `turns`). The first live session. The answers to Step 1's hardware questions | Seyoung (Max), Avita and Danyal (bench, live), Kev (replay), Arsh (protocol) | the Max checklist passes; the bench recovers the simulator's planted truth; the live session is done or pending with a reason |
| T2 | [BRIDGE_TEACHER_PROMPT.md](BRIDGE_TEACHER_PROMPT.md) | topics 16–18: networking, Max and Jitter, the bench's statistics | Danyal | as T1 |
| 4 | [BRIDGE_STEP4_MASTER_PROMPT.md](BRIDGE_STEP4_MASTER_PROMPT.md) | M7: the dashboard. A worn-suit session. Release v1.0.0, one-command reproduction, the final report, demo and slides | everyone | the final gate of Step 4 §5 |
| T3 | [BRIDGE_TEACHER_PROMPT.md](BRIDGE_TEACHER_PROMPT.md) | topics 19–20 and a final pass over the whole course | Danyal | the course is complete |

## How to run any step

1. **Pull, and branch.** Pull `main` of `movement_final_project`. Start a branch: `step-N` for a build step, or
   `learn-N` for a teaching run.
2. **Copy the prompt** into the repository's `prompt_md/`, as was done for Step 2.
3. **Paste it.** Open Claude Code at the repository root and paste everything below the prompt's first line of dashes.
4. **Answer once.** Each session asks its questions once, at the start.
5. **Merge, and carry on.** Each session ends with a pull request, a `docs/WORKLOG.md` entry and an updated
   `docs/NEXT_SESSION.md`. Merge, then start the next step from that `NEXT_SESSION.md`.

## Before Step 3: the hardware has to be binary again

The live tests need the binary pod firmware and the binary hub.

| Repository state | What the pods run | Which hub can read them |
|---|---|---|
| `main` of `mesquite-mocap` today | the JSON register-check sketch (`7781508`) | the JSON dongle only |
| commit `87d7c3b` | the binary pod firmware | the binary hub |

So, before the first live session:
1. **Restore the binary pod sketch** in `mesquite-mocap`:
   `git checkout 87d7c3b -- new_device_code/Pod_Watch_Binary/Pod_Watch_Binary.ino`.
   Keep the register check as its own sketch if you still want it.
2. **Flash every pod and the hub.** Follow `new_device_code/Pod_Watch_Binary/FLASHING.md`. Write down both firmware
   commits.
3. **Change nothing else in the firmware** until the bench has measured this baseline. A baseline is what later
   changes are judged against.

## What you learn at each step

| After | You can explain |
|---|---|
| T1 | how 16 bytes become a rotation; quaternions and why q equals −q; Log and Exp and slerp; zero and heading registration; how a low-pass filter, the One-Euro filter and the Kalman filter work, from a scalar g-h filter up to the error-state filter on rotations; the SVD as rotate–stretch–rotate, and its three uses here; how to measure a filter fairly |
| T2 | how OSC and WebSocket carry the numbers; how Jitter turns an object; how the bench turns a recording into drift rates, time constants and errors per turn, with intervals |
| T3 | the whole path of one sample from the pod's sensor to a Jitter cube, with every error source and its size |

## In parallel: the research track

The learned relative-heading work (TCN-J and TCN-P) stays in `ml_mesquite`, under `mesquite_explained/ml_class/`. It
does not block the bridge.
- The bridge's recordings can become real-suit data for that work.
- The bridge's Kalman filter is a different estimator: it smooths one pod's reported orientation. Relative heading asks
  what can be inferred *between* pods. The course's topic 12 explains the difference.
