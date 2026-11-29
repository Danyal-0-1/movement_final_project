# Next session

Close your eyes. You walk into a workshop where someone else stopped yesterday. This page is the note they left by
the door: what stands, what comes next, and the first thing to do.

## The first commands to run

```sh
npm ci
npm run lint && npm run typecheck && npm test        # expect 174 tests passing
npm run build
node dist/src/cli.js simulate --duration 20 --out /tmp/mb-check
node dist/src/cli.js replay /tmp/mb-check --verify   # expect VERIFY OK
```

If all of that passes, the foundation is as session 1 left it. Then read `CLAUDE.md` (the rules) and the sections
of `docs/brief/BRIDGE_BRIEF.md` named below.

## Before building anything: three things to ask the collaborator

1. **The four start-of-session questions were never answered** (decision D-01): operating system and Max version;
   whether a hub and pods are on hand; the repository's name, owner, visibility and licence; the Node version.
   Ask again, and update D-01, `package.json` and `LICENSE` if the answers differ from the defaults.
2. **Is there a remote repository now?** If so, push `main`, and use pull requests from here on (rule 0.6).
3. **Is there a recording from the real suit?** If Danyal or the collaborator has run the steps of
   `docs/REPORT.md` ("What to run first with the suit"), ask for the session folder. Replay it first:
   `node dist/src/cli.js replay <folder> --verify`. Then look at `summary.json`: the parser's drop counters, each
   pod's held fraction (decision D-09) and any restarts or glitches (decision D-11). Fix what it shows before M3.

## The exact state of every stage

| Stage | Module | State | Notes |
|---|---|---|---|
| S0 core | `src/core/` | complete | conventions pinned by `test/core/quat.test.ts` |
| S1 simulator | `src/sources/simulator.ts` | complete | plants held frames, loss, drift, restarts; keeps the truth |
| S1 replay | `src/sources/replay.ts` | complete | 1×, faster, max, stepped |
| S1 serial | `src/sources/serial.ts` | complete, **untested on a hub** | tested with a fake port and through a pseudo-terminal |
| S2 recorder | `src/log/` | complete | |
| S3 parser | `src/protocol/` | complete | every case of brief §6 |
| S4 pod state | `src/state/` | complete | thresholds in `state.restart` are assumptions |
| S5 orientation | `src/orient/frames.ts` | map only | `zero.ts`, `register.ts`: interface + TODO(M3) |
| S6 channels | `src/channels/channel.ts` | pass-through | one channel per pod, `none` filter |
| S6 filters | `src/channels/filters/` | `none` only | `slerp`, `oneeuro`, `kalman`: interface + TODO(M4) |
| S6 mapping, SVD | `mapping.ts`, `svd_tools.ts` | interface only | TODO(M3), TODO(M4) |
| S7 outputs | `src/outputs/` | pod quat/raw/state/restart, phone, hub status | `/mesquite/channel/…` comes with M3 |
| S7 control | `src/control/` | ping only | later commands answer "not implemented yet" |
| S8 Max package | `max/Mesquite/` | README stub | M5 |
| S8 test bench | `src/bench/` | README stub | M6; `bench` and `report` on the command line say so |
| S8 dashboard | `web/` | README stub | M7 |

## What is next: M3 (session 2)

Brief §5: *S5 zero and registration, S6 channels and mapping, S7 control messages. Gate: the control round-trip
works; the mapping tests of §6.* Read brief §3.3, §3.4, §3.6 and §4.

A suggested order, each step tested before the next:

1. **Zero** (`src/orient/zero.ts`, brief §3.4 item 2). D = q ⊗ q_ref⁻¹ in the app frame. Start with a single-sample
   reference; the averaged reference needs the SVD tools of M4.
2. **Heading registration** (`src/orient/register.ts`, §3.4 item 3). K_i = twist_up(q_ref,box ⊗ q_i,box⁻¹), "up"
   being +Y in the app frame. `twist` is in `src/core/quat.ts`.
3. **Absolute or delta output**, per pod (§3.4 item 4). Fill `Oriented.delta`.
4. **Mappings** (`src/channels/mapping.ts`, §3.6): gain, axis-lock, swing-only, invert, clamp, offset, value.
   `pow` and `swingTwist` are in `src/core/quat.ts`.
5. **Named channels** in `ChannelBank`: many channels per pod, each with its own zero, filter and mappings.
   Publish them as `/mesquite/channel/<channel>/quat` and `/…/value`.
6. **Control** (`src/control/commands.ts`): implement the commands listed in `docs/PROTOCOL.md` §2.2 over OSC and
   over the WebSocket `/control` path, and fix their exact arguments there.

Things to keep in mind while doing it:

- **Determinism (rule 0.7).** Control commands change what is published, so they must become part of the record.
  The simplest way: log every accepted control command with the arrival time of the chunk it took effect at, in a
  new session file (`control.csv`), and have replay apply them at the same chunk. Until then `replay --verify`
  holds only for sessions without control commands. Decide, write it in `DECISIONS.md`, and test it.
- **A restart resets things.** `ChannelBank` already resets a pod's channel on a restart. A zero and a heading
  registration are also invalid after a restart, because the pod's heading is re-zeroed (brief §2.8). Decide what
  the bridge does then (clear the zero and say so on `/state`?), and test it with the simulator's planted restarts.
- **The reboot command stays unbuilt** until M5, where it gets its confirmation step.
  `test/control/safety.test.ts` will fail if anything else mentions it. That is intended.

After M3 comes M4 in the same session: filters, SVD tools, latency measurement, fixed-rate output (brief §3.5,
§3.7, and the filter and SVD checks of §6).

## Open questions carried forward

See the table at the top of `docs/DECISIONS.md` ("Questions for Danyal"), and "Every assumption still open" in
`docs/REPORT.md`.
