# Decisions

Close your eyes. Someone opens this project a year from now and asks, "why does it do *that*?" This file is where
the answer is. Where the brief was silent, a choice was made, written here, and tested. Anything that is neither
from the brief, a measurement nor a test is labelled **assumption**.

Each entry: what was decided, why, and the test that pins it.

## Questions for Danyal

These are the entries that need a person who knows the real suit.

| Entry | Question |
|---|---|
| D-09 | What makes held frames on the real suit, and what share of packets are held? At 55 Hz sensor and 32 Hz radio a regular sensor would never produce one. |
| D-11 | Is "a restart looks like identity within 30°" right for the real pods? How long after power-on is the first packet sent? |
| D-07 | Does the browser page shed bytes exactly as rule 4 says, even from a single large read? |
| D-16 | What do the hub's status lines really look like after `I1 ` and `I2 `? |
| D-19 | Does opening the port (DTR/RTS asserted, as `serialport` does by default) reset the hub? |

---

## D-01 — The start-of-session answers (rule 0.2)

The four questions were asked once, at the start. The collaborator had not answered when the work began, so the
session went ahead with these defaults. Each is a one-line change.

| Question | Default taken |
|---|---|
| Operating system and Max version | The code is written for macOS, Windows and Linux. Max is not needed before M5. |
| Hub and pods on hand? | No. Everything was built and tested on the simulator. |
| Repository name, owner, visibility, licence | `mesquite-bridge`; local git only, no remote; GPL-3.0-only (the brief's suggestion), `LICENSE` added. |
| Node.js 20 or newer? | Assumed. The session itself ran on Node 22. |

**This session ran in a cloud Linux workspace, not on the collaborator's machine.** It had no USB port and no Max.

## D-02 — Tools

TypeScript 6 as ES modules, Node ≥ 20, `vitest` for tests, `eslint` with `typescript-eslint`, `serialport` 13,
`ws` 8, `yaml` 2. `osc-min` is a development dependency used only to cross-check the OSC codec. The lock file pins
the versions.

## D-03 — Changes to the interfaces of brief §1.4

The meanings are kept. The changes:

- `Source` gains `done` (a promise that resolves when a finite source has delivered its last chunk) and
  `describe()` (a line for `meta.json`).
- `Rec` is the union of three named types, `PodRec`, `StatusRec`, `PhoneRec`.
- `PodRec.batt` is a fraction 0–1, as the golden vectors give it (0x57 → 0.87). It is −1 for a legacy JSON pod.
- Added: `Health` and `PodHealth` (S4), `OutMsg` and `Sink` (S7).

## D-04 — A record's quaternion is as decoded; S5 normalises

Brief §4 says quaternions are normalised on input; §3.3 says `/raw` is "as decoded". So S3 keeps the decoded value
(int16 / 32767, a hair off unit length), `/raw` publishes it, and S5 normalises before the map. A quaternion that
cannot be normalised (all zero) is not published as `quat`, and is counted (`degenerateQuaternions`).
*Tests:* `parser.test.ts` (golden LeftLeg), `frames.test.ts`, `pipeline.test.ts`.

## D-05 — Time enters the pipeline only through chunks; heartbeats

No stage after the source reads a clock. "Now" is the arrival time of the chunk in hand. When no bytes arrive for
100 ms (`sources.heartbeatMs`, **assumption**), a source sends an empty chunk, so a silent pod still becomes `stale`
and `lost` and a half-received line still stalls out. Heartbeats are recorded in `index.csv` like any chunk. This is
what makes rule 0.7 hold: a replay feeds the same chunks, so it publishes the same bytes.
*Tests:* `pipeline.test.ts` ("is deterministic"), `simulator.test.ts` (heartbeats), `serial.test.ts`.

## D-06 — A record's arrival time is that of the chunk that completed it

A record cut in two by a chunk boundary gets the arrival time of its last byte's chunk.
*Test:* `parser.test.ts` ("stamps each record…").

## D-07 — The 4096-byte buffer rule is implemented literally; the serial source keeps it from biting

Rule 4 says the buffer never holds more than 4096 bytes and the oldest bytes are shed. Read literally, a single
read larger than 4096 bytes loses valid frames. The parser does exactly what the rule says (it must match the
existing page). To keep live data safe, the serial source passes a large read on in pieces of at most 2048 bytes
(`serial.maxChunkBytes`), all with the same arrival time; the parser empties its buffer between pieces, so nothing
is shed. `raw.bin` holds the exact bytes either way.
*Tests:* `parser.test.ts` (the bound), `serial.test.ts` (16,000 bytes in one read, nothing shed).
*Open:* whether the page behaves the same on a single large read.

## D-08 — The edges of the JSON-line rules

- Line length counts from the `{` up to, but not including, the newline: 512 bytes are accepted, 513 overflow.
- The stall clock starts at the chunk in which the line first had to wait, and "more than 2 s" is strict.
- A sync word cut in two by a chunk boundary makes the parser wait one more byte before deciding.
- A line with finite x, y, z, w is the phone when `bone` is `Hips`, a legacy pod when `bone` is a pod name, and
  otherwise dropped and counted (`jsonUnknownBone`).
- A legacy pod sends no battery, count or ms. The parser supplies −1, a per-pod line counter, and the arrival clock
  in milliseconds. S4 detects nothing for such a pod.

*Tests:* `parser.test.ts`, including every chunk split of a mixed stream.

## D-09 — Held frames need a cause the brief does not give (**assumption**; a question for Danyal)

The brief says each pod's sensor produces about 55 samples a second and its radio sends about 32 packets a second,
"so some packets are held frames", and that the simulator's two rates give "held frames naturally". They do not: a
sensor that ticks every 18 ms always has a new sample for a radio that ticks every 31 ms. A test shows it
(`simulator.test.ts`, "held frames come from sensor samples that are never decoded": with a regular sensor, zero
held frames in 60 s).

So the simulator has one more knob, `simulator.sensorDropout`: the share of sensor samples that are never decoded.
At the default 0.2 about 8 % of packets are held (measured on the simulator: 0.1 gives 3.5 %, 0.2 gives 8.5 %,
0.3 gives 15 %). The default is a guess. The real cause (bursty FIFO reads? a
sensor rate lower than 55 Hz in practice?) and the real held share should come from a recording of the suit; the
`health` numbers of any session give the share.

## D-10 — The OSC codec is written here

About a hundred lines in `src/outputs/osc.ts`: float32, int32 and strings out; those plus doubles, booleans and
bundles in. Writing it here keeps the published bytes exactly reproducible and avoids the `osc` package's large
dependency tree. One message per UDP datagram, no bundles; Max's `[udpreceive]` reads both.
*Test:* `osc.test.ts` compares the bytes with `osc-min` in both directions.

## D-11 — The restart rule (thresholds are **assumptions**)

Brief §3.1: "`count` or `ms` jumping backwards outside its wrap window, and an orientation snap to near identity".
Made precise:

- The arrival clock says how far each counter should have moved since the pod's last packet.
- **`count` jumps** when it is further on than 32 Hz allows: more than `Δt × 32 × 1.25 + 8` packets. Going
  "backwards" is exactly that, modulo 65536. Moving *less* than expected is not a jump: the pod just sent less.
- **`ms` jumps** when it disagrees with the arrival clock by more than `250 ms + 0.2 % of Δt`. It is compared
  between *first appearances* of sensor samples, because a held frame repeats an old `ms` while time moves on.
- A jump with the orientation within 30° of identity is a **restart**, flagged on that packet.
- A jump without it is a *suspect*. If the next packet carries on from the suspect, it was a restart (flagged on
  that next packet). If it carries on from before the suspect, the suspect was one corrupt packet: a *glitch*,
  counted, and not also counted as lost.

Why the second step: the 16-byte frame has no checksum, so one corrupt packet must not look like a restart; and a
pod heard again only seconds after its restart is no longer near identity.

All thresholds are in `state.restart` and are **assumptions** until checked on the suit.
*Tests:* `pod_state.test.ts`: wraps of `count` and `ms`; a long silence; a run of held frames; a paused radio;
restarts near and far from identity; one corrupt packet; and simulated streams with planted restarts (every one
found, once, at the first packet after the boot; none invented in 2200 s).

## D-12 — The phone's half turn is off by default

The brief says the page turns the phone's pose half a turn about +Y and to "offer that turn as an option".
`orient.phone.halfTurnY` defaults to `false`: the phone's pose is published as it arrives (normalised).
*Test:* `frames.test.ts`.

## D-13 — When `/state` is published (**assumption**)

For every pod seen so far, each time the chunk clock crosses a multiple of 250 ms (`state.publishMs`). Rates use a
window of 2 s (`state.rateWindowS`). Both are choices; the brief gives the status thresholds (100 ms, 250 ms, 2 s)
but not these.
*Test:* `pipeline.test.ts` ("publishes state for every pod four times a second…").

## D-14 — The digest, and what is outside it

The pipeline keeps a SHA-256 over every published data message (length, arrival time, OSC packet). A clean stop
writes it to `summary.json`; `replay --verify` recomputes it. Replies to control commands are sent to the outputs
but are **not** part of the digest: they depend on what a person did, not on the recorded bytes.
*Tests:* `pipeline.test.ts`.

## D-15 — The session files

`index.csv` has four columns, `offset,length,t_arrival_ns,t_wall_ms`; the brief asks for offset and arrival time,
and length and wall time make a replay exact and a heartbeat visible. `frames.csv` adds S4's `held`, `gap`,
`restart`, `status` to the decoded fields. `summary.json` is extra. Files are opened so that an existing session is
never overwritten.
*Tests:* `recorder.test.ts`.

## D-16 — Simulator choices (**assumptions**)

- Its clock starts at 0 ns, so the same seed gives the same stamps. The wall time starts at the real wall clock,
  or at `simulator.startWallMs` when set.
- Hub status lines are `I1 rx=<packets in the last second>` and `I2 rssi=-52`, alternating every 500 ms. Only
  "two lines a second" and the `I1 rx=` / `I2 rssi=` prefixes are from the brief.
- A restart (brief §2.8): the pod is silent for 1 s (`restartOfflineS`), then its counters start from zero and its
  estimate starts at identity. The error is split into a turn about up (kept: the new heading) and a tilt (decays
  as exp(−t/4.7 s)). With a 60° tilt that gives 2° after 16 s, as measured.
- Packets reach the computer 2–3 ms after transmission; bytes are handed over every 4 ms; 5 % of hand-overs cut a
  record in two.
- A pod that has not restarted starts with a random `count` and a random clock offset, as if long switched on.

*Tests:* `simulator.test.ts`.

## D-17 — Reboot is not implemented in session 1

The session-1 column of brief §1.1 says "ping only". `HubCommands.rebootAllPods()` throws, no control command
reaches it, and a test checks that no module but the protocol definition mentions the reboot command and that only
the hub-command module ever writes to the source. The encoder can still produce the frame, because the golden
vector pins it.
*Test:* `test/control/safety.test.ts`.

## D-18 — Milestones without a remote

There is no GitHub repository yet (D-01), so there are no pull requests. Each milestone is a branch (`m0`, `m1`,
`m2`) merged into `main` with `--no-ff`. When a remote exists, later milestones use pull requests as rule 0.6 says.

## D-19 — Serial port details

- Port choice: `--port`, else `serial.path`, else the remembered port if present, else the only port that looks like
  a hub. The bridge refuses to guess between two.
- The chosen port is remembered in `~/.config/mesquite-bridge/state.json`.
- On Windows every port is `COMn`, so a port "looks like a hub" only by Espressif's USB vendor id (`303a`,
  **assumption**: that the hub reports it).
- The port is opened with the `serialport` defaults. Whether that resets the hub is **untested**.
- The serial code was exercised through a pseudo-terminal (`scripts/fake_hub.py`), not on a hub.

## D-20 — The bridge listens only on localhost

OSC control and the WebSocket bind to `127.0.0.1`. Nothing is reachable from the network unless the configuration
is changed. There are no credentials (rule 0.8).

## D-21 — Network outputs

OSC numbers are float32 (what Max expects). WebSocket numbers are the full doubles. `tNs` is a string, because a
nanosecond count does not fit a JSON number exactly.

## D-22 — Configuration is strict

An unknown key in a configuration file or `--set` is an error, not ignored, so a typing mistake cannot silently do
nothing. Lists are replaced whole; objects merge.
*Test:* `config.test.ts`.
