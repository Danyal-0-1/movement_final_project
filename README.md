# Mesquite Bridge

Close your eyes. Fifteen watches are strapped to a person, one per body segment. Each watch knows which way it is
turned, and radios that to a USB stick, the **hub**, about 32 times a second. The hub pours every watch's packets
into one stream of bytes on the computer's USB port.

**Mesquite Bridge** sits on that port. It cuts the stream into frames, notes when each arrived, writes it to disk,
and hands clean orientation data to whoever asks: Max, a browser, Python, TouchDesigner. When there is no suit, a
recording or a simulator pours the same bytes in, so everything can be built and tested without hardware.

```text
 pods ──radio──► hub ──USB bytes──►┌──────────────── Mesquite Bridge ────────────────┐
                                   │ source: serial | replay | simulator             │
                                   │   └─► parser ─► per-pod state (fresh/held/lost) │
                                   │         ├─► raw log (every byte + arrival time) │
                                   │         └─► orientation (map to +Y up)          │
                                   └──► OSC (UDP) ──► Max, TouchDesigner, …
                                    └──► WebSocket ──► browser, Python, anything
```

**State: session 1 of 4 (milestones M0–M2).** The foundation is complete and tested: sources, recorder, parser,
pod state, and data flowing end to end to OSC and WebSocket. Filters, zeroing, the Max package, the test bench and
the dashboard come in later sessions. See [`docs/NEXT_SESSION.md`](docs/NEXT_SESSION.md) and
[`docs/REPORT.md`](docs/REPORT.md).

## Install

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
npm ci           # install the dependencies
npm run build    # compile to dist/
npm test         # optional: run the 174 tests
```

Below, `mesquite-bridge` stands for `node dist/src/cli.js`. (Or run `npm link` once, and the short name works.)

## First run, with the simulator

No hardware needed. In one terminal, start the bridge on a simulated suit of 15 pods:

```sh
node dist/src/cli.js serve --source simulate
```

It prints where it publishes, then a status line every two seconds:

```text
OSC out → 127.0.0.1:9000
OSC control ← 127.0.0.1:9001
WebSocket ws://127.0.0.1:8765/frames  /raw  /control
pods 15: 15 fresh, 0 held, 0 stale, 0 lost | 480 packets/s | 75417 bytes | dropped 0
```

In a second terminal, run the test client. It listens like any consumer and checks every message:

```sh
node dist/src/cli.js check --seconds 4 --pods 15
```

It should end with `CHECK OK: quat, raw and state arrived for 15 pods over OSC and 15 over WebSocket`.
(Close Max first if it is listening on port 9000: only one program can listen on a UDP port.)

Stop the bridge with Ctrl-C. It has recorded the run in `sessions/<date>-simulate/`. Replay it and prove that the
replay publishes exactly what the live run published:

```sh
node dist/src/cli.js replay sessions/<that folder> --verify
```

### Reading it in Max

Max needs nothing but built-in objects to read the bridge:

```text
[udpreceive 9000]
|
[route /mesquite/pod/LeftHand/quat]
|
[prepend quat]
|
[jit.gl.gridshape @shape cube]        (in a patch with a jit.world)
```

The four numbers are x y z w in Jitter's own frame (right-handed, +Y up), so they go straight into an object's
`quat` attribute. *This patch has not been opened in Max yet;* the Max package and its step-by-step checklist arrive
in M5.

## Then, with the suit

1. Plug in the hub. Close every other program that uses its port (the browser page too): only one program can open
   a serial port, and the bridge is that program.
2. List the ports, and start the bridge:

   ```sh
   node dist/src/cli.js list-ports
   node dist/src/cli.js serve                      # picks the only port that looks like a hub
   node dist/src/cli.js serve --port /dev/cu.usbmodem14101     # or name it (Windows: COM7)
   ```

   The chosen port is remembered for next time.
3. Switch the pods on. The status line should show them `fresh`.
4. Stop with Ctrl-C, then check the recording: `node dist/src/cli.js replay sessions/<folder> --verify`.

The bridge **never** flashes anything and never sends anything on its own. The only thing it can send to the hub in
this version is a *ping*, and only when you ask (`/mesquite/hub/ping` on the control port). The *reboot pods* command
is deliberately not implemented yet: it erases every pod's learned calibration and heading.

**The serial path has not been tested on a real hub.** It was tested with a fake port and through a
pseudo-terminal. See [`docs/REPORT.md`](docs/REPORT.md) for what to run first and what to send back.

## Commands

| Command | What it does |
|---|---|
| `serve` | read a source (`--source serial\|simulate\|replay`), record it, publish over OSC and WebSocket |
| `record` | like `serve`, without the network outputs |
| `replay <dir>` | replay a session through the pipeline; `--verify` compares with the live run; `--publish` also sends it out |
| `simulate` | write a simulated session to disk as fast as possible: `--duration 60 --out <dir>` |
| `list-ports` | list the serial ports |
| `check` | the test client: listen to a running bridge and check every message |
| `bench`, `report` | the sensor test bench (arrives in M6) |

Every command takes `--config my.yaml` and `--set path=value`, for example
`--set osc.targets.0.port=9100` or `--set simulator.lossPercent=5`. Every default is in
[`config/default.yaml`](config/default.yaml).

## Where to read more

| File | Contents |
|---|---|
| [`docs/PIPELINE.md`](docs/PIPELINE.md) | the stages, one by one: how a frame travels from the USB port to Max |
| [`docs/PROTOCOL.md`](docs/PROTOCOL.md) | the byte stream, the OSC addresses, the WebSocket paths, the session files |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | every choice the brief left open, and every assumption |
| [`docs/WORKLOG.md`](docs/WORKLOG.md) | what was done and tested, milestone by milestone |
| [`docs/REPORT.md`](docs/REPORT.md) | what works, with the evidence; what is untested; what to run first with the suit |
| [`docs/NEXT_SESSION.md`](docs/NEXT_SESSION.md) | where the next session starts |
| [`docs/brief/BRIDGE_BRIEF.md`](docs/brief/BRIDGE_BRIEF.md) | the brief this project is built from, unchanged |

## Licence

GPL-3.0-only, proposed to match Mesquite and awaiting the owner's confirmation (decision D-01). This project
contains no code from the Mesquite repository.
