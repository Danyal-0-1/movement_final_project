# Report — after session 1 (M0–M2)

Close your eyes. A simulated person wears fifteen pods. Their bytes pour into the bridge; the bridge writes them to
disk, works out which pods are fresh and which went quiet, turns each orientation to face Max's way up, and sends it
out. A test client on the other side counts every message and finds none missing and none wrong. Then the recording
is played back, and the bridge says exactly the same thing again, byte for byte.

That is what exists and has been shown to work. **None of it has met a real hub, a real pod, or Max.**

## What works, with the evidence

| What | Evidence |
|---|---|
| The whole foundation | `npm test`: **174 tests pass** in 13 files. `npm run lint` and `npm run typecheck` are clean. `npm run build` compiles. |
| The golden vectors of brief §2.2 | `test/protocol/golden.test.ts`, `parser.test.ts`: encode and decode, exactly. |
| Every parser case of brief §6 | `test/protocol/parser.test.ts`, 32 tests. A stream with every record kind and every kind of trouble decodes identically when split at every byte boundary. |
| simulate → record → replay is byte-identical | `test/log/recorder.test.ts`: identical chunks (bytes and stamps), identical records. |
| Held frames, loss and restarts are detected | `test/state/pod_state.test.ts`: on simulated streams the counts match the planted truth; every planted restart is found once; none is invented over 2200 s, where `count` wraps. |
| The app-frame map | `test/orient/frames.test.ts`: determinant +1; pod +Z → app +Y; mirrors rejected. |
| The walking skeleton (the M2 gate, simulator half) | `test/pipeline.test.ts`: a test client receives every published message over OSC and over WebSocket, and every pod's `quat`, `raw` and `state`. |
| Determinism (rule 0.7) | `test/pipeline.test.ts`: a replay publishes the same bytes. From the command line: `replay --verify` → `VERIFY OK` on a simulated session (22,762 messages), on a live real-time simulation (10,260), and on a session received through the serial code (9,172). |
| Two processes, real sockets | `serve --source simulate` and `check --pods 15` side by side: `CHECK OK`; 4598 OSC and 4577 WebSocket messages in 4 s; 0 problems. |
| The serial code itself | Through a pseudo-terminal (`scripts/fake_hub.py`): 100,879 bytes in, identical to what was sent; the port closing was noticed and the pods went `stale`; the bridge wrote nothing but the one ping that was asked for (`AA 55 FC 02 00 02`). |
| Safety (rule 0.3) | `test/control/safety.test.ts`, `test/sources/serial.test.ts`: only ping can be sent; nothing can send reboot; a reconnect writes nothing. |

No screenshots exist yet: the collaborator has not run anything. The first ones should come from the steps below.

## The measured performance

`npm run perf`: the whole pipeline (recorder, parser, pod state, map, channel, OSC over UDP, WebSocket with one
client) on 17 pods at 32 Hz plus the phone at 60 Hz, 60 simulated seconds, 36,354 records.

| | Per record |
|---|---|
| median | **15.6 µs** |
| 90th percentile | 30.7 µs |
| 99th percentile | 81.4 µs |
| worst | 1.3 ms (one record) |

The brief asks for a median under 1 ms. Measured on the cloud Linux machine of session 1 with Node 22; run
`npm run perf` on your own machine for its numbers.

**Latency added by filters:** none yet. The only filter is `none`. The step-response measurements of brief §3.5
come with the filters in M4.

## What is untested on real hardware

Everything that touches the hub or the pods. In particular:

- **Opening the real port.** Whether the port names are found, and whether opening the port disturbs the hub
  (decision D-19).
- **The real stream.** Whether it parses with zero drops; whether status lines appear, and what they look like.
- **Held frames.** How many there really are, and why (decision D-09).
- **Restart detection** on real pods (decision D-11).
- **Unplug and replug** of the real hub.
- **Ping:** what, if anything, the hub answers.
- **A 10-minute live session, recorded and replayed identically.** This is the second half of the M2 gate.
- **Legacy JSON pods** (brief §2.9): accepted by the parser, never seen from a real device.

And nothing has been opened in **Max**. The small patch in the README is written from the Max documentation as
remembered, not checked.

## Every assumption still open

| Assumption | Where | Decision |
|---|---|---|
| A pod quaternion rotates sensor coordinates into world coordinates (from the brief) | `orient.pods.<name>.conjugate` | brief §2.6 |
| Held frames come from sensor samples that are never decoded; 20 % of them | `simulator.sensorDropout` | D-09 |
| Restart thresholds: 25 % + 8 packets on `count`; 250 ms + 0.2 % on `ms`; identity within 30° | `state.restart` | D-11 |
| A restarting pod is silent for 1 s | `simulator.restartOfflineS` | D-16 |
| `/state` every 250 ms; rates over a 2 s window | `state.publishMs`, `state.rateWindowS` | D-13 |
| A heartbeat every 100 ms of silence | `sources.heartbeatMs` | D-05 |
| Reconnect attempts every 1 s | `serial.reconnectMs` | D-19 |
| The hub reports Espressif's USB vendor id (used to recognise it on Windows) | `src/sources/serial.ts` | D-19 |
| Opening the port with default DTR/RTS does not reset the hub | `src/sources/serial.ts` | D-19 |
| The browser page sheds bytes exactly as rule 4 says | `src/protocol/parser.ts` | D-07 |
| The simulator's radio delay (2–3 ms), hand-over interval (4 ms), noise (0.02°), battery decay, status-line text | `simulator.*` | D-16 |
| GPL-3.0-only, repository name `mesquite-bridge` | `package.json`, `LICENSE` | D-01 |

## What to run first with the suit

The suggested order of the brief is `health` → `static` → `box` → `restart` → `turns`. Those are test-bench recipes
and arrive in M6. What can be run **now** gives the `health` numbers and a recording that every later recipe can be
developed against.

**You need:** the hub, some pods, Node 20 or newer, this repository built (`npm ci && npm run build`).

1. **Close everything else that uses the hub's port**, the browser page included. Only one program can open it.
2. **List the ports.**
   ```sh
   node dist/src/cli.js list-ports
   ```
   *You should see* the hub's port marked `(looks like a hub)`. If it is not marked, note its name and its
   `usb xxxx:yyyy` numbers, and pass the name with `--port`.
3. **Start the bridge**, pods still off.
   ```sh
   node dist/src/cli.js serve
   ```
   *You should see* `serial: <port> open`, then every two seconds a line beginning `pods 0:`.
   *Watch the hub:* if it restarts or its light changes at the moment the port opens, write that down.
4. **Switch the pods on**, lying still on a table, all facing the same way.
   *You should see* `pods N: N fresh, 0 held, 0 stale, 0 lost | about 32×N packets/s | … | dropped 0`.
   Take a screenshot.
5. **Leave it for 10 minutes.** In the last minute, switch one pod off and on again, once.
6. **Stop with Ctrl-C.** The last lines give the session folder, the number of messages and a `sha256`.
7. **Replay it.**
   ```sh
   node dist/src/cli.js replay sessions/<the folder> --verify
   ```
   *You should see* `VERIFY OK`. Take a screenshot.
8. **Send back** the whole session folder as a zip (`frames.csv` is the large file, some tens of MB before
   zipping), the two screenshots, and what you saw in step 3.

What that one session answers:

| In `summary.json` | Answers |
|---|---|
| `parser`: all drop counters 0? | Does the real stream match the rules of §2.2? |
| each pod's `packetsPerS`, `samplesPerS`, `held`, `packets` | The real rates, and the real share of held frames (D-09). |
| each pod's `lost` | Radio loss on the table. |
| `restarts` = 1 for the pod you switched off and on, 0 for the others; `glitches` = 0 | Does restart detection work on real pods (D-11)? |
| `hub.lastText` | What the status lines look like (D-16). |
| `VERIFY OK` | The live half of the M2 gate. |

**Do not send any command to the hub during this run.** The bridge sends none on its own. A ping
(`/mesquite/hub/ping` on port 9001) is safe and can be tried in a separate, short run; note whether a new status
line appears after it.
