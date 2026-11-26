# The pipeline

Close your eyes. Fifteen watches are strapped to a person, one per body segment.

- Inside each watch, a sensor chip fuses its gyroscope and accelerometer into an orientation, about 55 times a second.
- The watch radios that orientation to a USB stick, the **hub**, about 32 times a second.
- The hub pours every pod's packets into one byte stream on the computer's USB port.

The bridge sits on that port. It cuts the stream into frames, notes when each arrived, writes it to disk, cleans it,
and hands it to whoever asks. When there is no suit, a recording or a simulator pours the same bytes in.

```text
 pods ──radio──► hub ──USB bytes──►┌──────────────── Mesquite Bridge ────────────────┐
                                   │ source: serial | replay | simulator             │
                                   │   └─► parser ─► per-pod state (fresh/held/lost) │
                                   │         ├─► raw log (every byte + arrival time) │
                                   │         ├─► orientation tools (map, zero, align)│
                                   │         ├─► filters (on rotations, per channel) │
                                   │         └─► test bench (drift, restarts, …)     │
                                   └──► OSC (UDP) ──► Max package ──► Jitter objects
                                    └──► WebSocket ──► browser, Python, anything
```

## How a frame travels from the USB port to Max

Follow one packet from the left hand.

1. **S1, source.** Sixteen bytes arrive on the USB port, perhaps glued to other pods' bytes, perhaps cut in two.
   The source stamps the whole read with the computer's clock and passes it on as a **chunk**.
2. **S2, recorder.** The chunk goes to disk exactly as it came, before anything can change it.
3. **S3, parser.** The parser finds the sync bytes `AA 55`, reads the id (5 = LeftHand), and decodes the quaternion,
   the battery, the packet counter and the pod's millisecond clock. That is a **record**.
4. **S4, pod state.** The bridge compares the record with the previous one from that pod. Same millisecond clock?
   Then it is a *held* frame: the pod had nothing new. A jump in the counter? Packets were lost in the radio.
   Counters starting again from zero? The pod restarted. That is a **sample**.
5. **S5, orientation.** The pod's world has +Z up; Max has +Y up. The quaternion is normalised and its components
   are moved, `(x, y, z, w) → (y, z, x, w)`. Now it is **oriented**.
6. **S6, channel.** Each pod has one pass-through channel for now. Later, filters and per-object sensitivity live
   here.
7. **S7, outputs.** The bridge sends `/mesquite/pod/LeftHand/quat x y z w` as an OSC message over UDP to port 9000,
   and as JSON to every WebSocket client.
8. **Max.** `[udpreceive 9000]` hands the message to the patch, and the four numbers go into a Jitter object's
   `quat` attribute.

The whole trip, S2 to S7, takes about 16 microseconds (median, measured; see `docs/REPORT.md`).

## Two rules that hold everywhere

**One input, one output.** Each stage is one module. It takes one typed input and gives one typed output
(`src/core/types.ts`). `src/pipeline.ts` wires the stages together and does nothing else. A stage never reaches
past its neighbours.

**Only the source reads a clock.** Every chunk carries its arrival time, and every later stage takes "now" from the
chunk in hand. When no bytes arrive, the source sends an empty chunk, a **heartbeat**, so time still moves: a
silent pod can become `stale` and then `lost`. Because of this rule, replaying a recorded session publishes exactly
what the live run published, byte for byte. `mesquite-bridge replay <dir> --verify` proves it for any session.

## The stages

| Stage | What it does | Module | In | Out | State after session 1 |
|---|---|---|---|---|---|
| **S0** core | clock, quaternion math, config, shared types | `src/core/` | — | used by every stage | **complete** |
| **S1** source | delivers bytes, each chunk stamped with its arrival time | `src/sources/` | the port, a log, or a seed | `Chunk` | **complete**; serial untested on a real hub |
| **S2** recorder | taps every chunk to disk | `src/log/` | `Chunk` | `raw.bin`, `index.csv`, `meta.json` | **complete** |
| **S3** parser | cuts the stream into records | `src/protocol/` | `Chunk` | `Rec`, drop counters | **complete** |
| **S4** pod state | freshness, held frames, loss, restarts, health | `src/state/` | `Rec` | `PodSample`, `Health` | **complete** |
| **S5** orientation | the app-frame map, zero, heading registration | `src/orient/` | `PodSample` | `Oriented` | **map only** (pass-through) |
| **S6** channels | filters and mapping per object | `src/channels/` | `Oriented` | `ChannelOut` | **interface + `none` filter** |
| **S7** outputs and control | OSC, WebSocket, control and hub commands | `src/outputs/`, `src/control/` | `ChannelOut`, `Health`, records | network messages | **pod quat/raw/state, phone, hub status; ping only** |
| **S8** consumers | the Max package, the test bench, the dashboard | `max/`, `src/bench/`, `web/` | OSC, WS, sessions | patches, reports, a page | **README stubs only** |

---

### S0 — core (`src/core/`) — complete

**Job.** The things every stage shares.

| File | Contents |
|---|---|
| `types.ts` | the typed inputs and outputs of every stage (brief §1.4) |
| `quat.ts` | quaternion mathematics; owns the conventions of brief §4 |
| `time.ts` | the clock interface, the system clock, a manual clock for tests |
| `config.ts` | loads `config/default.yaml`, merges a file and `--set` overrides, validates, hashes |
| `rng.ts` | a small seeded random generator, for the simulator |
| `version.ts` | the bridge version, written into every session |

**The quaternion conventions**, pinned by `test/core/quat.test.ts`:

- Hamilton quaternions, stored and sent as (x, y, z, w).
- `mul(a, b)` is a ⊗ b: it applies b first, then a.
- The inverse of a unit quaternion is its conjugate.
- q and −q are the same rotation; `slerp` and `log` take the shortest arc.
- `log` gives a rotation vector θ·u; `exp` is its inverse; both use series near θ = 0.
- `twist(q, u)` is the part of q that turns about the unit axis u; `swingTwist` gives q = swing ⊗ twist.

**Tests.** 25: the conventions above; the configuration defaults against the brief; overrides, unknown keys and bad
values; the hash; the clocks; the random generator.

### S1 — sources (`src/sources/`) — complete

**Job.** Deliver bytes, each chunk stamped with its arrival time. Three sources share one interface (`Source`).

```ts
interface Chunk { bytes: Uint8Array; tArrivalNs: bigint; tWallMs: number }
interface Source {
  start(onChunk: (c: Chunk) => void): Promise<void>;
  stop(): Promise<void>;
  write?(bytes: Uint8Array): Promise<void>;   // serial only; used by the hub commands
  readonly done: Promise<void>;               // a finite source has delivered its last chunk
  describe(): string;
}
```

**`simulator.ts`** produces the exact byte stream of the hub with the encoder the tests pin. Picture each pod as
two metronomes: the sensor decodes a sample about 55 times a second, and the radio sends the newest sample about
32 times a second. The simulator keeps its own clock, so the same seed gives the same chunks with the same stamps.
It also keeps the truth it planted, so that tests can check what later stages recover.

What can be set (`simulator:` in the configuration, or `--set simulator.…`):

| Setting | Meaning |
|---|---|
| `seed` | the same seed gives the same bytes |
| `pods` | `null` for ids 0–14, or a list: `{ id, motion, orientation, driftDegPerMin, noiseDegRms, lossPercent, sensorDropout }` |
| `motion` | `{kind: still}`, `{kind: swing, axis, amplitudeDeg, periodS}`, `{kind: turn, axis, rateDegPerS}`, `{kind: csv, path}` (rows of `t_s,x,y,z,w`) |
| `sensorHz`, `txHz` | 55 and 32 |
| `sensorDropout` | the share of sensor samples never decoded; this is what makes held frames (decision D-09) |
| `lossPercent`, `noiseDegRms`, `driftDegPerMin` | radio loss, noise, heading drift |
| `restarts` | `[{ id, atS, offlineS }]`; the pod behaves as brief §2.8 says |
| `battery`, `hubStatus`, `phone` | battery decay, the hub's two status lines a second, the phone line at 60 Hz |
| `chunkMs`, `splitProb` | how bytes are handed over, and how often a hand-over cuts a record in two |

**`replay.ts`** reads `raw.bin` and `index.csv` of a session and feeds the same bytes back, in the same chunks, with
the same stamps. The speed (`1`, a factor, `max`, or stepped by hand) changes only how long it takes.

**`serial.ts`** is the live hub. It stamps every read at once, passes large reads on in pieces of at most 2048
bytes, sends heartbeats while the line is quiet, and reconnects by itself after an unplug. A reconnect never sends
anything. The only bytes it ever writes are those handed to `write()` by the hub commands. The port sits behind a
small interface, so all of this is tested with a fake port.

**Tests.** 32 (replay is tested with the recorder, under S2): the simulator's stream is clean and repeatable;
rates; held frames, loss, drift, the restart behaviour of §2.8 (jump to identity, heading re-zeroed, tilt back with
τ = 4.7 s, within 2° after 16 s), battery, motions; the serial source's stamps, pieces, heartbeats, reconnect,
renamed port, and that it never writes on its own.

### S2 — recorder (`src/log/`) — complete

**Job.** Tap every chunk to disk before anything can change it. One folder per run:

| File | Contents |
|---|---|
| `meta.json` | bridge version, the full configuration and its hash, the source, the start time |
| `raw.bin` | the exact bytes as received |
| `index.csv` | `offset,length,t_arrival_ns,t_wall_ms` for each chunk, heartbeats included |
| `frames.csv` | one decoded row per record, with what S4 found (written by the pipeline) |
| `summary.json` | on a clean stop: counters, health, and the SHA-256 of everything published |

The files are append-only and flushed to disk every second, so a crash loses at most the last second. A crashed
session still replays up to its last complete chunk.

**Tests.** 15, recorder and replay together. The proof asked for by the brief: **simulate → record → replay → parse
gives identical records**, and identical chunks, bytes and stamps; replay at every speed, stepped, and after a
crash.

### S3 — parser (`src/protocol/`) — complete

**Job.** Cut the stream into records by the rules of brief §2.2, exactly. The rules are written out in
`docs/PROTOCOL.md`. The parser never guesses: when it cannot decide yet, it waits for more bytes; everything it
drops, it counts (`ParserCounters`).

```ts
type Rec =
  | { kind: 'pod'; id; name; batt; q; count; ms; legacy?; tArrivalNs }
  | { kind: 'status'; text; tArrivalNs }
  | { kind: 'phone'; q; pos?; tArrivalNs };
```

`encode.ts` is the other direction: it builds pod frames, status records and JSON lines for the simulator and the
tests, and command frames for the hub. It refuses any command but ping and reboot.

**Tests.** 40: the four golden vectors; 10,000 random quaternions round-trip within 1/32767; truncation toward zero;
a false sync skips exactly one byte; a bad id does not consume 16 bytes; a JSON line is abandoned at a sync word,
even one cut in two by a chunk boundary; the 512-byte line limit (512 accepted, 513 not); the 2 s stall; the
4096-byte buffer bound; and a stream with every kind of record and trouble, split at **every possible byte
boundary**, decodes identically.

### S4 — pod state (`src/state/`) — complete

**Job.** Say what the bridge knows about each pod packet, and about each pod over time.

```ts
interface PodSample { rec; held: boolean; gap: number; restart: boolean; status: 'fresh'|'held'|'stale'|'lost' }
```

- **held**: the same `ms` as the pod's previous packet. The pod had no new sensor sample.
- **gap**: packets missing from `count`. They were lost in the radio.
- **restart**: the pod's counters jumped, and its orientation snapped to near identity. The arrival clock tells how
  far `count` and `ms` should have moved; a counter that is somewhere else, beyond what its wrap explains, has
  jumped. If the orientation is near identity the restart is flagged at once; otherwise the next packet decides
  between a restart and a single corrupt packet (a *glitch*). The rule is spelled out in decision D-11.
- **status**: `fresh` (a new sample in the last 100 ms), `held` (packets, but no new sample), `stale` (no packet for
  250 ms), `lost` (no packet for 2 s).

`Health` gives, per pod: packets/s, unique samples/s, held fraction, loss fraction (over the last 2 s), battery,
and totals of packets, held frames, lost packets, restarts and glitches.

**Tests.** 21: by hand (wraps of `count` and `ms` are not restarts; a long silence is loss; a run of held frames is
not a restart; a restart near identity; a restart seen late; one corrupt packet), and on simulated streams with
known truth: the tracker finds **exactly** the planted held frames and lost packets, and every planted restart
once, at the first packet after the boot; no false restarts over 2200 s (where `count` wraps) or under heavy loss.

### S5 — orientation (`src/orient/`) — map only

**Job.** Turn a pod quaternion into what an application wants.

- `frames.ts` — **built.** Normalises the quaternion and maps it to the app frame, `(x, y, z, w) → (y, z, x, w)`,
  with a per-pod override (any proper rotation; mirrors are rejected) and a per-pod `conjugate` switch. The phone
  passes through, with an optional half turn about +Y.
- `zero.ts` — **interface only.** TODO(M3, brief §3.4): the world delta D = q ⊗ q_ref⁻¹.
- `register.ts` — **interface only.** TODO(M3, brief §3.4): heading registration at a "box" moment.

**Tests.** 13: the map has determinant +1 and takes pod +Z to app +Y; it is a true change of basis; all 24 proper
signed permutations are accepted and all 24 mirrors rejected.

### S6 — channels (`src/channels/`) — interface and the `none` filter

**Job.** The processing chain for one object: `pod → (map → zero / registration) → filter → mapping`.

- `channel.ts` — **built as pass-through.** Every pod has one channel, named after the pod, with the `none` filter.
- `filters/none.ts` — **built.**
- `filters/slerp.ts`, `oneeuro.ts`, `kalman.ts` — **interface only.** TODO(M4, brief §3.5).
- `mapping.ts` — **interface only.** TODO(M3, brief §3.6): gain, axis-lock, swing-only, invert, clamp, offset, value.
- `svd_tools.ts` — **interface only.** TODO(M4, brief §3.7): averaging, alignment, principal axis.

**Tests.** 3.

### S7 — outputs and control (`src/outputs/`, `src/control/`) — pod quat/raw/state; ping only

**Job.** Publish, and take commands. The addresses are in `docs/PROTOCOL.md`.

- `osc.ts` — **built.** A small OSC codec (cross-checked against the `osc-min` library), a UDP sender to any number
  of targets, and the control listener on port 9001.
- `ws.ts` — **built.** `/frames` (JSON, with the arrival time), `/raw` (the byte stream, unmodified), `/control`.
- `control/commands.ts` — **ping only.** The commands of later milestones are recognised and answered
  "not implemented yet". TODO(M3).
- `control/hub_commands.ts` — **ping only.** Reboot is deliberately not implemented: nothing in the bridge can put a
  reboot frame on the wire, and a test checks that. TODO(M5): the guarded button.

**Tests.** 25: the codec; UDP; the hub-command safety checks; and the **walking skeleton**: simulator → pipeline →
OSC and WebSocket → a test client that receives *every* message on both transports and checks each one; the `/raw`
path byte for byte; `/control`; and the determinism check on the published bytes.

### S8 — consumers — README stubs only

- `max/Mesquite/` — the Max package. M5, brief §3.10.
- `src/bench/` — the sensor test bench. M6, brief §3.8.
- `web/` — the dashboard. M7, brief §3.11.
