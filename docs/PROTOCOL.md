# The protocol

Close your eyes. A radio packet from a pod reaches the hub. The hub writes sixteen bytes onto the USB cable. Right
behind them come sixteen more from another pod, then a line of text from a phone, then a status note from the hub
itself. All of it is one stream of bytes with no gaps. The bridge has to find where each record starts.

This document gives both sides of the bridge: what comes **in** from the hub (part 1), and what goes **out** to
applications (part 2). Part 3 is the files on disk.

---

## Part 1 — from the hub to the computer

### 1.1 Pods and their ids

| id | name | id | name | id | name |
|---:|---|---:|---|---:|---|
| 0 | Head | 6 | RightArm | 12 | RightUpLeg |
| 1 | Spine | 7 | RightForeArm | 13 | RightLeg |
| 2 | HipsAlt (the pelvis pod) | 8 | RightHand | 14 | RightFoot |
| 3 | LeftArm | 9 | LeftUpLeg | 15 | LeftShoulder |
| 4 | LeftForeArm | 10 | LeftLeg | 16 | RightShoulder |
| 5 | LeftHand | 11 | LeftFoot | | |

The ids are 0–16; a full suit usually uses 0–14. An optional phone, worn on the hips, sends its own pose under the
name `Hips`.

### 1.2 The three kinds of record

Two of them begin with the sync bytes `0xAA 0x55`.

**Pod pose, 16 bytes, little-endian:**

| Offset | Size | Field | Meaning |
|---:|---:|---|---|
| 0 | 1 | sync0 | 0xAA |
| 1 | 1 | sync1 | 0x55 |
| 2 | 1 | id | 0..16 |
| 3 | 1 | batt | battery, 0..100 percent |
| 4 | 2 | qx | int16 = trunc(x × 32767) |
| 6 | 2 | qy | int16 |
| 8 | 2 | qz | int16 |
| 10 | 2 | qw | int16 |
| 12 | 2 | count | uint16, incremented once per *transmitted* packet, wraps at 65535 |
| 14 | 2 | ms | uint16, low 16 bits of the pod's own millisecond clock when the *sensor sample* was decoded |

- **The encoding truncates toward zero.** −0.5 encodes as −16383, not −16384. Decode by dividing by 32767.
- **Two consecutive packets from one pod with the same `ms` carry the same sensor sample.** That is a *held* frame.
- **A gap in `count` means packets lost in the radio.**
- **`ms` wraps every 65.536 s and shares no epoch with any other pod.** The only clock shared across pods is the
  computer's arrival time.

**Hub status:** `0xAA 0x55 0xFE len`, then `len` ASCII bytes. Some hub builds send two lines a second, for example
`I1 rx=…` and `I2 rssi=…`; others send none. The bridge logs and publishes them verbatim and does not parse them.

**Phone pose:** one ASCII JSON line ending in `\n`:

```json
{"bone":"Hips","x":0.01,"y":0.70,"z":0.02,"w":0.71,"px":0.12,"py":1.02,"pz":-0.30}
```

`px`, `py`, `pz` are in metres and may be missing. Valid JSON here is 7-bit ASCII, so the bytes 0xAA 0x55 can never
occur inside a well-formed line.

**Legacy JSON pods** (an older firmware, through a different hub): a JSON line whose `bone` is a pod name, with
x, y, z, w rounded to two decimals. The bridge accepts it as a pose marked `legacy` (resolution about 1°). Such a
line carries no battery, counter or clock, so the bridge reports battery −1 and cannot detect held frames, loss or
restarts for it.

### 1.3 The parser rules

1. **The sync word.**
   - `0xAA` not followed by `0x55`: count a *false sync* and skip one byte.
   - `0xAA 0x55 0xFE`: a status record. Wait until all `4 + len` bytes are present.
   - `0xAA 0x55` followed by an id of 17 or more (other than 0xFE): count a false sync and skip **one** byte. Do not
     consume 16.
   - Otherwise: a 16-byte pose. Wait until all 16 bytes are present.
2. **`{` starts a JSON line**, which ends at `\n`.
   - If `0xAA 0x55` appears before the newline, abandon the line and resume parsing at that sync word.
   - Abandon a line longer than 512 bytes, or one left unterminated for more than 2 s. Then step past the `{` and
     rescan.
   - Try `JSON.parse`. Count failures. Drop lines whose x, y, z or w is not finite.
3. **Any other byte** is junk: count it and skip it.
4. **The buffer never holds more than 4096 bytes.** Shed the oldest bytes, and count them.
5. **The bytes 0xFF and 0xFC in the id position** are reserved for control traffic and never appear in this direction.

How this bridge reads the edges of those rules (decisions D-06 to D-08):

- A line's length counts from the `{` up to, but not including, the newline. 512 bytes are accepted; 513 are not.
- The 2 s run from the chunk in which the line first had to wait. "More than 2 s" is strict.
- A record's arrival time is that of the chunk that completed it.
- When a sync word inside a line is cut in two by a chunk boundary, the parser waits for the next byte.
- The serial source passes large reads on in pieces of at most 2048 bytes, so rule 4 never sheds live data.

Everything dropped is counted, and the counters are written to `summary.json`:
`falseSyncs`, `reservedIds`, `junkBytes`, `shedBytes`, `jsonParseErrors`, `jsonNonFinite`, `jsonUnknownBone`,
`jsonAbandonedAtSync`, `jsonOverflows`, `jsonStalls`.

### 1.4 Golden vectors

Pinned in `test/fixtures/golden.hex`.

| Bytes (hex) | Decodes to |
|---|---|
| `AA 55 05 57 00 00 00 00 00 00 FF 7F 02 01 34 12` | LeftHand, battery 0.87, q = (0, 0, 0, 1), count 258, ms 4660 |
| `AA 55 0A 64 01 C0 FF 3F 01 C0 FF 3F FF FF 00 00` | LeftLeg, battery 1.00, q = (−16383, 16383, −16383, 16383) / 32767, count 65535, ms 0 |
| `AA 55 FE 05 68 65 6C 6C 6F` | status "hello" |
| `AA 55 FC 01 00 01` | (computer → hub) reboot all pods |
| `AA 55 FC 02 00 02` | (computer → hub) ping |

### 1.5 Commands from the computer to the hub

The frame is `0xAA 0x55 0xFC cmd len payload… xor`. `xor` is the XOR of `cmd`, `len` and every payload byte; `len`
is 0–16. The hub acts only on a complete frame with a correct checksum.

| cmd | Meaning | Rule | In this version |
|---|---|---|---|
| 0x02 | ping | safe | sent on `/mesquite/hub/ping` |
| 0x01 | reboot all pods | **human action only**, with a confirmation | **not implemented**; nothing can send it |

A reboot erases every pod's learned sensor calibration and its heading. The bridge never sends it automatically,
never on connect, and never in a test against real hardware. A reconnect never sends anything.

### 1.6 The serial port

- The hub is an ESP32-S3 on native USB. The baud setting is ignored; the port is opened at 115200 (configurable).
- Typical names: `/dev/cu.usbmodem*` (macOS), `/dev/ttyACM*` (Linux), `COM*` (Windows).
- `mesquite-bridge list-ports` lists the ports. The chosen one is remembered in
  `~/.config/mesquite-bridge/state.json`.
- Without `--port`, the bridge takes the remembered port if present, else the only port that looks like a hub
  (a typical name, or Espressif's USB vendor id `303a`). It refuses to guess between two.
- After an unplug the bridge reconnects by itself, also when the hub comes back under another name.

### 1.7 Timing

- Each pod transmits on its own grid of about 32 Hz. Its sensor produces about 55 samples per second.
- Pods are not synchronised with each other.
- So every record is stamped with the computer's monotonic clock at arrival, plus wall-clock time.
- The pod's `ms` is kept too. It shows sample freshness, not when the sample was taken.

### 1.8 What a pod quaternion means

- It is the sensor chip's 6-axis "game rotation vector": gyroscope and accelerometer, no magnetometer.
- Its world frame is right-handed with **+Z up**. X and Y are horizontal, but their direction is arbitrary: each pod
  fixes its own heading when it boots.
- It is taken to rotate sensor coordinates into world coordinates. That is an `assumption`, so each pod has a
  `conjugate` switch (`orient.pods.<name>.conjugate`).
- The pod rebuilds w ≥ 0. q and −q are the same rotation, so every blend takes the shortest arc.
- The resolution is 1/32767 per component.

### 1.9 From the pods' frame to Y-up applications

Max/Jitter and three.js are right-handed with **+Y up**. The same rule converts every pod quaternion:

```text
(x, y, z, w)_pod  →  (y, z, x, w)_app        a proper rotation that takes pod +Z (up) to app +Y (up)
```

It is the default for all pods (`orient.podToApp`), with a per-pod override (`orient.pods.<name>.map`, three rows
of three numbers). An override must have determinant +1; mirrors are rejected.

The phone's pose is already +Y up (ARKit). The existing browser page also turns it half a turn about +Y,
(x, y, z) → (−x, y, −z). That turn is offered as `orient.phone.halfTurnY` (off by default).

---

## Part 2 — from the bridge to applications

### 2.1 OSC over UDP

Default: to `127.0.0.1:9000`, configurable (`osc.targets`), any number of targets. One message per datagram.
Numbers are OSC float32; quaternions are x y z w.

| Address | Arguments | In this version |
|---|---|---|
| `/mesquite/pod/<name>/quat` | x y z w: unit, app frame, after the pod's channel | **yes** (the channel is pass-through) |
| `/mesquite/pod/<name>/raw` | x y z w: as decoded, pod frame, not normalised | **yes** |
| `/mesquite/pod/<name>/state` | status string, battery 0–1, packets/s, held fraction | **yes**, every 250 ms for every pod seen |
| `/mesquite/pod/<name>/restart` | none; sent once, when a restart is detected | **yes** |
| `/mesquite/phone/quat`, `/mesquite/phone/pos` | x y z w; px py pz | **yes** |
| `/mesquite/hub/status` | the status line, verbatim | **yes** |
| `/mesquite/control/reply` | command, `ok` or `error`, message | **yes** |
| `/mesquite/channel/<channel>/quat`, `/…/value` | a processed channel | M3 |

`<name>` is a pod name of table 1.1, for example `/mesquite/pod/LeftHand/quat`. Status is one of `fresh`, `held`,
`stale`, `lost`. Battery is −1 for a legacy JSON pod.

Per pod frame the order is: `raw`, then `restart` (if detected), then `quat`.

### 2.2 Control over OSC

The bridge listens on `127.0.0.1:9001` (`osc.controlPort`). Replies go to the OSC targets as
`/mesquite/control/reply <command> <ok|error> <message>`.

| Command | Arguments | Meaning | In this version |
|---|---|---|---|
| `/mesquite/hub/ping` | — | send a ping frame to the hub | **yes** |
| `/mesquite/channel/create` | name pod | create a channel that reads a pod | M3 |
| `/mesquite/channel/<name>/filter` | kind params… (e.g. `oneeuro mincutoff beta`) | set the channel's filter | M3 / M4 |
| `/mesquite/channel/<name>/gain` | g | scale the rotation angle | M3 |
| `/mesquite/channel/<name>/axis-lock` | x y z | keep only the twist about an axis | M3 |
| `/mesquite/channel/<name>/swing-only` | x y z | remove the twist about an axis | M3 |
| `/mesquite/channel/<name>/invert` | 0/1 | use D⁻¹ | M3 |
| `/mesquite/channel/<name>/clamp` | degrees | limit the angle | M3 |
| `/mesquite/channel/<name>/offset` | x y z w | a fixed rotation applied last | M3 |
| `/mesquite/channel/<name>/value` | kind | twist, tilt, speed or energy as a number | M3 |
| `/mesquite/channel/<name>/zero` | — | zero this channel | M3 |
| `/mesquite/channel/<name>/delete` | — | remove the channel | M3 |
| `/mesquite/pod/<name>/zero` | — | capture the pod's orientation as its reference | M3 |
| `/mesquite/zero` | — | zero all pods | M3 |
| `/mesquite/register` | `box` | heading registration at a box moment | M3 |
| `/mesquite/hub/reboot` | — | reboot all pods; human action only, with a confirmation | M5 |

The commands marked M3–M5 are recognised now and answered `error` / `not implemented yet: M3`. Their exact
arguments are proposals from the brief and are fixed when they are built.

### 2.3 WebSocket

One server on `ws://127.0.0.1:8765` (`ws.host`, `ws.port`), three paths:

| Path | Direction | Content |
|---|---|---|
| `/frames` | bridge → client | one JSON text message per OSC message: `{"addr":"/mesquite/pod/LeftHand/quat","args":[x,y,z,w],"tNs":"123456789"}` |
| `/raw` | bridge → client | the raw byte stream from the hub, unmodified, as binary messages |
| `/control` | both | send `{"addr":"/mesquite/hub/ping","args":[]}`; receive `{"reply":"/mesquite/hub/ping","ok":true,"message":"ping sent"}` |

- `tNs` is the arrival time in nanoseconds on the bridge's monotonic clock, as a string (it does not fit a JSON
  number exactly). Numbers in `args` are full double precision, not rounded to float32.
- Replies on `/control` carry the command they answer; their order is not promised.
- A client that reads too slowly (more than 4 MB waiting) is skipped rather than allowed to hold the bridge up.

### 2.4 Output timing

`on-arrival` (the default, and the only mode in this version): one message per received frame. `fixed N Hz` arrives
in M4.

The bridge binds only to `127.0.0.1`. To publish to another machine, add its address to `osc.targets`.

---

## Part 3 — the session files

One folder per run, `sessions/<UTC date>-<source>/`:

| File | Format |
|---|---|
| `meta.json` | `bridgeVersion`, `configHash`, `config` (complete), `source`, `startedAt`, `platform`, `node` |
| `raw.bin` | the exact bytes as received |
| `index.csv` | `offset,length,t_arrival_ns,t_wall_ms`: one row per chunk; a row with length 0 is a heartbeat |
| `frames.csv` | one row per record, see below |
| `summary.json` | on a clean stop: `chunks`, `bytes`, `published`, `publishedSha256`, the parser counters, the health of every pod |

`frames.csv` columns:

```text
t_arrival_ns,t_wall_ms,kind,id,name,batt,qx,qy,qz,qw,count,ms,legacy,held,gap,restart,status,px,py,pz,text
```

`kind` is `pod`, `status` or `phone`. `held`, `gap`, `restart` and `status` are what S4 found for a pod row.
`text` is the hub status line, in double quotes.

`publishedSha256` is the SHA-256 over every published data message: a 4-byte length, the 8-byte arrival time, then
the OSC packet. `mesquite-bridge replay <dir> --verify` recomputes it from `raw.bin` and `index.csv` and compares.
