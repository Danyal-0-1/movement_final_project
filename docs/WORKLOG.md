# Worklog

Close your eyes. A builder leaves a note on the bench at the end of each day: what was built, how it was checked,
what is still open. This file is those notes, one per milestone, newest last.

---

## Session 1 — 2026-11-25 — the foundation (M0, M1, M2)

Where it ran: a cloud Linux workspace, Node 22, no USB port, no Max. See decision D-01.

### M0 — layout, CI, core, encoder, golden vectors

**Done**
- Saved the brief unchanged as `docs/brief/BRIDGE_BRIEF.md`; wrote `CLAUDE.md` with the rules of §0.
- The repository layout of brief §1.2, with every folder in place.
- CI (`.github/workflows/ci.yml`): lint, type-check, tests and build, on Linux, macOS and Windows, Node 20 and 22.
- S0: shared types (§1.4), quaternion mathematics (§4), clocks, the configuration loader with
  `config/default.yaml`, a seeded random generator.
- The encoder of §2.2 and §2.3, and the golden vectors as `test/fixtures/golden.hex`.

**Tested** (33 tests)
- The four golden vectors encode exactly; ping encodes as `AA 55 FC 02 00 02`.
- Truncation toward zero (−0.5 → −16383).
- The encoder refuses every command but ping and reboot.
- The quaternion conventions: Hamilton, right-handed, a ⊗ b applies b first, inverse = conjugate, shortest arc,
  log/exp near zero, twist and swing.
- Every default in `config/default.yaml` against the numbers of the brief.

**Open**
- CI has not run: there is no remote repository yet. The same commands pass locally.

### M1 — parser, simulator, replay, recorder, pod state

**Done**
- S3: the parser, exactly by the rules of §2.2, with a counter for everything it drops.
- S1: the simulator (§3.9) with the truth it plants, and replay.
- S2: the recorder (`meta.json`, `raw.bin`, `index.csv`, `frames.csv`, `summary.json`).
- S4: held frames, loss, restart detection, status, health.

**Tested** (86 more tests; 119 in all)
- Every parser case of brief §6, including records split across chunks at every possible byte boundary.
- simulate → record → replay gives identical chunks; → parse gives identical records.
- A crashed session (index cut mid-row) replays up to its last complete chunk.
- On simulated streams with known truth, S4 finds exactly the planted held frames and lost packets, and every
  planted restart once; wraps of `count` and `ms` are not taken for restarts (2200 s, `count` wraps).
- The simulator reproduces §2.8: after a restart the orientation is identity, the heading is re-zeroed, and the
  tilt error decays with τ = 4.7 s (60° → 22° at 4.7 s → under 2.1° at 16 s).

**Found on the way**
- **Held frames.** With a regular 55 Hz sensor and a 32 Hz radio there are no held frames at all; the brief expects
  some. The simulator got a `sensorDropout` setting to make them. Decision D-09; a question for Danyal.
- **The buffer rule.** Read literally, rule 4 loses frames from a single read larger than 4096 bytes. The parser
  follows the rule; the serial source passes large reads on in pieces. Decision D-07.
- **One corrupt packet** would have looked like a restart, because the 16-byte frame has no checksum. The restart
  rule got a second step. Decision D-11.

**Open**
- All restart thresholds are assumptions until checked on the suit.

### M2 — the walking skeleton, the serial source, health

**Done**
- S5 as a pass-through: normalise, then the app-frame map of §2.7, with per-pod `conjugate` and map override.
- S6 as a pass-through: one channel per pod with the `none` filter.
- S7: OSC over UDP, the WebSocket paths `/frames`, `/raw` and `/control`, the control listener; ping only.
- `src/pipeline.ts`, which wires S1 → S7 and keeps a SHA-256 of everything published.
- The serial source: stamping, pieces, heartbeats, reconnect; behind an interface, tested with a fake port.
- The command line: `serve`, `record`, `replay`, `simulate`, `list-ports`, `check`.
- Typed interfaces and `TODO`s for the later stages: zero, registration, filters, mappings, SVD tools.
- The documentation set: `README.md`, `PIPELINE.md`, `PROTOCOL.md`, `DECISIONS.md`, `REPORT.md`,
  `NEXT_SESSION.md`.

**Tested** (55 more tests; 174 in all, lint and type-check clean)
- The gate of M2: a test client receives **every** message from the simulator over OSC and over WebSocket and
  checks each one; every pod's `quat`, `raw` and `state` arrives.
- The map has determinant +1 and takes pod +Z to app +Y; mirrors are rejected.
- A replay of a recorded session publishes the same bytes as the live run (rule 0.7).
- The OSC codec agrees with the `osc-min` library byte for byte.
- Safety: ping writes exactly `AA 55 FC 02 00 02`; nothing can send reboot; a reconnect writes nothing.

**Checked by hand, from the command line**
- `serve --source simulate` in one process and `check --pods 15` in another: `CHECK OK`, 4598 OSC messages and
  4577 WebSocket messages in 4 s, 0 problems.
- `replay --verify` of that live session: `VERIFY OK`, 10,260 messages.
- The real serial code through a pseudo-terminal (`scripts/fake_hub.py`): 100,879 bytes received, identical to
  what was sent; the only bytes the bridge wrote were the ping that was asked for; the recorded session verified.
- Performance (`npm run perf`, 17 pods at 32 Hz plus the phone at 60 Hz, 60 s): median 15.6 µs per record,
  p99 81 µs. The brief asks for a median under 1 ms.

**Open**
- **Nothing has run against a real hub.** No 10-minute live session yet (the second half of the M2 gate).
- **Nothing has been opened in Max.**
- The four start-of-session questions are unanswered (D-01).
- No remote, so no pull requests; milestones are `--no-ff` merges (D-18).

---

## 2026-12-03 — Max: background music steered by two pods

**Done**
- `bridge_starter.maxpat`: new panel 5 "Sound". `sfplay~ 2` plays `background_music.mp3`, added beside
  the patch, on a loop.
- LeftFoot's sideways tilt X drives a stereo balance (left −1, centre 0, right +1); RightLeg's drives a stereo
  `lores~` low-pass cutoff (222 Hz … 2000 Hz … 18 kHz, exponential). Tilt right makes the value larger.
- `[p triangles]` and `[p squares]` gained a third outlet `tilt_xyz` = steered position − home, taken before the
  wander and the smash. "Center movement" sets its zero. Existing outlets and connections are unchanged.
- Documented in `docs/MAX.md` ("Sound: background music (panel 5)").

**Tested**
- A script checked every patch line: both ends exist, outlet and inlet numbers are in range. The file is valid JSON
  and, apart from the additions, differs from the previous version only in the window width, the subtitle and the
  description.
- The mapping, worked out by hand: tilt −1 / −0.5 / 0 / 0.5 / 1 gives pan gains L 1/1/1/0.54/0, R 0/0.54/1/1/1 and
  cutoffs 222/667/2000/6000/18000 Hz.

**Open**
- **Not opened in Max yet**: listen with the suit or the simulator, and tune the numbers in panel 5 (all of them
  `assumption`: range 1.0, cutoff 2000 Hz ×/÷ 9, resonance 0.3, 30 ms smoothing, volume 0.7).
