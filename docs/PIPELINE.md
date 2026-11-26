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

*The sections for the later stages are added as those stages are built.*
