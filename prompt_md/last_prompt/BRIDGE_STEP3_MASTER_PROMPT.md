# Step 3 master prompt — the Max package, the sensor test bench and the first live suit

*For the team continuing Mesquite Bridge after Step 2 (M3–M4) has merged. Open Claude Code at the root of the Bridge
repository (`movement_final_project`) and paste everything below the line. Claude first saves it as
`docs/brief/BRIDGE_STEP3_BRIEF.md`. The order of all steps is in [BRIDGE_ROADMAP.md](BRIDGE_ROADMAP.md), and the roles
are in [TEAM_TASKS.md](TEAM_TASKS.md). When this step is done, run [BRIDGE_TEACHER_PROMPT.md](BRIDGE_TEACHER_PROMPT.md).*

---

You are continuing **Mesquite Bridge**, the TypeScript/Node service that owns the Mesquite hub's USB port.

| Step | Milestones | State |
|---|---|---|
| 1 | M0–M2: the foundation | done |
| 2 | M3–M4: channels, controls, filters, SVD tools, fixed-rate output | done |
| **3** | **M5**: the installable Max package; **M6**: the sensor test bench; the first live session with the real suit | your assignment |

The roles follow `prompt_md/TEAM_TASKS.md`:

| Who | Owns in this step |
|---|---|
| Seyoung | the Max package |
| Avita | the bench measurements and the operator worksheet |
| Kev | replay, timing and integration tests |
| Arsh | the stability of the control protocol |
| Danyal | the system math and the live hardware |

By the end of this step:
- a Max user installs the package, opens a demo, chooses a pod and turns a 3D object with it;
- the team runs five bench recipes and gets reports;
- Danyal has run the first live session with the hub and pods, recorded it and replayed it.

## 0. Start from the merged Step 2

1. **Read everything first:**
   - the rules: `CLAUDE.md`, `docs/NEXT_SESSION.md`;
   - the briefs in `docs/brief/`;
   - the docs: `PROTOCOL.md`, `PIPELINE.md`, `DECISIONS.md`, `WORKLOG.md`, `FILTERS.md`, `MATH.md`;
   - the team plan: `prompt_md/TEAM_TASKS.md`.
2. **Prove the baseline.** Install, lint, type-check and test, then rerun the M3 and M4 gates exactly as
   `NEXT_SESSION.md` describes. Record the base commit.
   - If a gate fails, fix it before building on it. Write down who owns the fix.
3. **Keep every rule of the earlier briefs:**
   - the bridge alone owns the port;
   - nothing is sent to the hub except as §1.2 allows;
   - reboot only by explicit human action, with a confirmation;
   - listeners on loopback by default;
   - replay must be deterministic;
   - no firmware changes.

## 1. Facts from the Mesquite code that answer Step 1's open questions

Session 1 left five questions for Danyal in `docs/DECISIONS.md`. The answers below are read from the Mesquite
firmware's binary hub and pod (`mesquite-mocap`, binary pod firmware at commit `87d7c3b`). Use them, record each in
`DECISIONS.md` with the label `from the Mesquite firmware`, and keep them testable.

### 1.1 The hub's status lines (D-16)

The binary hub's default build sends **two status records every second**:

```text
N rx=<17 comma-separated counts>, lost=<17 comma-separated counts>,
Q depth=<d> high=<h>/128 dropped=<n> pushed=<n> popped=<n> peerFail=<n> cmd(ok=<n> badsum=<n> badlen=<n> rst=<n>) heap=<bytes> ws=<clients>
```

How to read them:
- The `rx` and `lost` lists are per pod id, 0–16, and **cumulative since the hub booted**. Each number is followed by a
  comma, so each list ends with one.
- `lost` counts holes in each pod's packet `count`, as the hub sees them:
  - a forward jump of 2–999 adds the missing packets;
  - a repeat is a duplicate;
  - a small backward jump is reordering;
  - a jump of 1000 or more is a pod restart, a "resync", and adds nothing.
- `Q` describes the hub's USB queue, which holds 128 records of at most 96 bytes. `dropped` counts records the hub
  threw away because that queue was full.

**Events**, as they happen:

```text
POD <abbr> (<id>) LOST after <ms> ms          a pod silent for more than 5 s
CMD ping                                      the reply to a ping
CMD reset_fleet accepted (#<n>)               a fleet reboot was obeyed
CMD unknown id=0x<hh> ignored
WS connect #<n> from <ip>     WS disconnect #<n>     the phone's WebSocket
```

The abbreviations, by id 0–16, are HD SPN HIP LUA LFA LH RUA RFA RH LUL LLL LF RUL RLL RF LS RS.

**Instrumented hub builds only** add two more lines a second:

```text
I1 rx=<per-second counts>, drop=<len>/<sync>/<id> wr_us(mean/max)=<m>/<M> sta=<n> heap=<n> ws=<n> rst=<n> peerFail=<n>
I2 rssi=<17 mean dBm>, batt=<17 percent>,
```

What to change:
- **The simulator.** Its default status lines must become `N` and `Q`, plus events. Keep `I1`/`I2` as an option for
  an instrumented hub.
- **A tolerant status parser.** Parse these lines into a `HubHealth` record, and publish it as `/mesquite/hub/health`.
- **Name each loss by where it happened:**

  | Loss | Where it happened | Measured by |
  |---|---|---|
  | radio | between pod and hub | the hub's `lost` |
  | hub queue | inside the hub's USB queue | `Q dropped` |
  | parser | inside the bridge | the parser's drop counters |
  | transport | between hub and bridge | the bridge's count gaps minus the hub's `lost` |

### 1.2 Which hubs may receive bytes, and the ping reply

**Older Mesquite hubs rebooted the whole suit on any byte they received.** The binary hub accepts only checksummed
command frames. So:
- **Stay read-only by default.** Send nothing until the stream has shown a `Q depth=` line containing `cmd(ok=`. That
  line proves the hub has the framed-command parser.
- **Check a ping.** It works when a `CMD ping` status line comes back and the `cmd(ok=…)` count goes up by one.
- **Keep reboot as it is:** human action only, with a confirmation. The hub never reboots the pods by itself; only
  that command does.

### 1.3 Does opening the port reset the hub? (D-19)

The hub is an ESP32-S3 built with "USB Mode: Hardware CDC and JTAG" and "USB CDC On Boot: Enabled". Flashing tools
reset such chips with DTR/RTS signal patterns. Whether the `serialport` defaults do too is unknown.

**The test.** Open the port. If the hub restarted, two things show:
- its `N rx=` counts start again near zero;
- every pod goes silent for a second or more right after the open.

Try the default open first, then an open that sets DTR and RTS low. Keep the option that never resets, and record the
result.

A hub reset does not reboot the pods, but it loses data.

### 1.4 Where held frames come from (D-09)

- **What a held frame is.** The pod's radio task sends on its own grid of about 31 ms. When the sensor task has
  published nothing new since the last send, the radio task repeats the last sample.
- **Why the sensor task falls behind.** Besides draining the sensor's FIFO, the same task:
  - polls the touch screen and the button on every loop;
  - reads the battery chip and redraws the battery display every 3 s;
  - sleeps about 10 ms plus one tick whenever the FIFO is empty.
- **So held frames should come in bursts**, around those stalls, not uniformly. Their real share is unknown. An
  instrumented pod build prints its own held count every second.

What to change:
- **The simulator:** add a stall model (a stall about every 3 s, with a configurable length distribution, and rare long
  stalls), labelled `assumption`.
- **The first live recording:** measure the real share with the `health` recipe, then set the simulator from it.

### 1.5 Restarts (D-11)

- **Every pod boot starts the DMP from identity.** The firmware resets the sensor chip and uploads its DMP program again,
  so the first samples after any restart are near identity in the pod frame. The tilt then returns to gravity, with a
  time constant of about 4.7 s (measured).
- **The time from power-on to the first packet is unknown.** The firmware waits about 0.5 s for the bus, retries the
  sensor with backoff if it fails, uploads about 14 kB to the chip, then starts the radio. The `restart` recipe measures
  it.
- **A fleet reboot restarts every pod at once.**

### 1.6 Shedding bytes on a large read (D-07)

The Mesquite browser page's parser adds each read to its buffer and then sheds the oldest bytes beyond 4096. So the
page loses data on a single read larger than 4096 bytes. The bridge splits large reads. That is an improvement; keep
it, and note the difference.

### 1.7 Which firmware the live tests need

The live tests need the **binary pod firmware** (`mesquite-mocap` at commit `87d7c3b`) and the binary hub. The current
`main` of `mesquite-mocap` holds a JSON-based register-check sketch in the pod file. Danyal reflashes the pods from
`87d7c3b` before any live session, and records the firmware commit in every live report.

## 2. M5 — The installable Max package (Seyoung)

Build §3.10 of `docs/brief/BRIDGE_BRIEF.md` on the protocol that Step 2 fixed in `docs/PROTOCOL.md`.

- **Package.** `max/Mesquite/`, with:
  - `package-info.json`;
  - abstractions in `patchers/`;
  - help files in `help/`;
  - `examples/`;
  - `docs/`.

  It targets Max 8.6+ and Max 9. Record the tested version.
- **Abstractions:**
  - `[mesquite.connect]`: ports, status, the bridge version, and ping;
  - `[mesquite.pod <name>]`: the pod's quaternion, status, battery and restart;
  - `[mesquite.object <channel> <pod>]`: creates its channel through the control protocol and outputs `quat x y z w`.
    Inlets set the filter, gain, axis lock, zero, invert and output mode;
  - `[mesquite.value <channel> <pod> <kind>]`: one number from a channel;
  - `[mesquite.calibrate]`: zero all, and box registration;
  - the guarded reboot button, with a two-step confirmation. It lives only in `mesquite.connect`, and its help explains
    what a reboot erases.
- **Examples:**
  1. one pod turns one cube;
  2. fifteen pods turn fifteen shapes laid out like a body;
  3. a filter comparison: one pod, three channels side by side (none, One-Euro, Kalman);
  4. an elbow-bend value driving a sound.
- **A version handshake.** The package checks the bridge's version on connect and warns when they do not match.
- **Verification.**
  - Claude cannot run Max, so it validates the patcher JSON: object classes from the verified Cycling '74 reference,
    connection indices and attribute names.
  - It writes `docs/MAX_CHECKLIST.md`: every click, and what Seyoung should see.
  - Seyoung runs the checklist with the simulator and with a recorded replay, and the fixes follow.
- **Handoff to Danyal:**
  - the package version;
  - the matching bridge commit;
  - install steps;
  - a ready-to-open demo patch;
  - the live checklist of §4.

## 3. M6 — The sensor test bench (Avita and Danyal)

Implement the recipes of brief §3.8 in `src/bench/`, on recorded sessions. Every recipe:
- prints operator instructions;
- records a session;
- writes `report.md`, CSV files and SVG plots into the session folder.

Every number in a report carries its unit, its method and its interval.

| Recipe | Measures | Method |
|---|---|---|
| `health` | per pod: packets/s, unique samples/s, held fraction and how it clusters in time, loss by place (§1.1), arrival jitter, battery. Per hub: queue depth, high-water mark, drops, command counters | counts over the session and in windows; held runs as a histogram |
| `static` | heading drift (°/min) and tilt change per pod | heading = twist about up (ψ = 2·atan2(q_z, q_w) in the pod frame), unwrapped; a robust slope (Theil–Sen) with a 95 % bootstrap interval; the largest excursion |
| `box` | each pod's heading relative to the reference pod over time; the spread at 45 s and at 3 min | the same heading; the spread as the range and the standard deviation |
| `restart` | detection, time from power-on to the first packet, tilt settling time constant, time to within 2°, heading jump | an exponential fit to the tilt angle; restarts made by the pod's own power button, never by fleet reboot unless a person chooses it with the confirmation |
| `turns` | error per turn, by direction and by mounting axis | unwrapped heading change against N known turns, back to a mechanical stop |

- **The pass marks** are the proposals of the DMP study, printed as proposals: static < 0.1°/min once calibrated; box
  spread < 2° at 45 s; turn error < 1.8° per turn.
- **The truth check.** Each recipe recovers the values the simulator planted (brief §6) before it is run on hardware.
- **A second analysis in Python.** Provide `scripts/bench/analyse.py`, which reads the same session CSVs and reproduces
  the headline numbers of each report within a stated tolerance. If the Python laboratory from the teacher prompt
  exists (`lab/python/`), use it.
- **The operator worksheet**, `docs/BENCH_WORKSHEET.md` (Avita): one page per recipe. What to set up, what to do, how
  long it takes, what to write down: firmware commit, pod ids, room temperature, start and end times.
- **The pod's own serial port, during bench work.** If a pod is plugged in by USB, the bridge can log its text lines
  as a second source on the same clock. Parse `[INSTR] key=value` lines, and `[DMPCAL]` lines if a future firmware sends
  them. Mark this input optional and label its formats. Plugging a pod into USB restarts it, so do this only between
  recipes.

## 4. The first live session (Danyal, with Avita)

Write `docs/LIVE_SESSION_1.md` as an exact procedure, then help Danyal run it. Record the results in the same file.

1. **Flash.** Reflash the pods with the binary firmware at `87d7c3b`, and the hub with the binary hub firmware. Write
   both commits down.
2. **Identify the hub.** Start the bridge in read-only mode, see `N rx=` and `Q depth=` lines, and confirm the hub may
   receive bytes (§1.2).
3. **The DTR test of §1.3.** Settle the port options.
4. **Health.** Ten minutes with all pods still in the box: `health`, then record and `replay --verify`. This completes
   the second half of the M2 gate.
5. **Static.** Twenty minutes, still.
6. **Box.** A cold boot in the box, recorded for 3 minutes.
7. **Restart.** Three pods, each restarted by its power button while still.
8. **Turns.** One pod on a board, turned 10 times each way, in three mountings.
9. **Max.** Seyoung's demo, live:
   - the right pod turns the right object;
   - zero, gain and filter changes work;
   - a recording replays into the same demo.

Keep every session folder outside git. Put the reports, with their commands and versions, in `docs/live/`.

## 5. Documentation and the end of Step 3

- **Update** `README.md`, `docs/PROTOCOL.md` (the hub health record, the version handshake) and `docs/PIPELINE.md`.
  Write `docs/MAX.md`, `docs/MAX_CHECKLIST.md`, `docs/TEST_BENCH.md` and `docs/BENCH_WORKSHEET.md`.
- **Record** every assumption, measurement and decision in `DECISIONS.md` and `WORKLOG.md`. Label each result
  *simulated* or *hardware*.
- **Write `docs/NEXT_SESSION.md` for Step 4:**
  - the base commit;
  - what passed live and what failed;
  - the measured held share and losses, fed back into the simulator;
  - the open Max issues;
  - the first tasks of M7.

**Finish when:**
- M5 passes Seyoung's checklist;
- M6 recovers the simulator's planted values;
- the live session is either done or recorded as pending, with the exact reason.

Then the team runs the teacher prompt for topics 16–18.
