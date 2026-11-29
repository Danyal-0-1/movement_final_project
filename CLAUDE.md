# Rules for every session in this repository

This project is **Mesquite Bridge**. The full brief is `docs/brief/BRIDGE_BRIEF.md`; it is saved unchanged and must
stay unchanged. Start every session by reading `docs/NEXT_SESSION.md`, then the sections of the brief it points to.

## The rules (brief §0)

1. **Keep the records.** `docs/WORKLOG.md` gets one entry per milestone: what was done, what was tested, what is
   still open. Choices the brief leaves open go in `docs/DECISIONS.md`, with a test.
2. **Ask once, at the start of a session, then work.** The answers so far are in `docs/DECISIONS.md` (D-01).
3. **Never touch the firmware.** Never flash a device.
   - Only two commands may ever be sent to the hub: *ping* (`0x02`) and *reboot all pods* (`0x01`), brief §2.3.
   - **Reboot is sent only on an explicit human action, with a confirmation step.** Never automatically, never on
     connect, never in a test against real hardware. A reboot erases every pod's learned sensor calibration and its
     heading.
   - A reconnect never sends anything.
4. **One owner of the port.** The bridge opens the serial port; every consumer reads from the bridge.
5. **Every number comes from the brief, a measurement or a test.** Anything else is labelled `assumption` in the docs
   and in `config/default.yaml`.
6. **Work in milestones** (brief §5). Each ends with a branch, a pull request (a `--no-ff` merge while there is no
   remote), passing tests and a WORKLOG entry.
7. **Determinism.** Replaying a log reproduces the published output byte for byte, given the same configuration.
   Time enters the pipeline only through chunks (`tArrivalNs`, `tWallMs`). No stage reads a clock.
8. **No secrets.** The bridge uses only USB and localhost. Never log credentials.

## Working conventions

- Never copy code from `github.com/Danyal-0-1/mesquite-mocap`. It may be read to cross-check a detail.
- A stage is one module with one typed input and one typed output (`src/core/types.ts`). `src/pipeline.ts` wires the
  stages and nothing else. A stage never reaches past its neighbours.
- A stage starts only when the stages below it pass their tests.
- Every default value lives in `config/default.yaml`.
- Quaternion conventions are owned by `src/core/quat.ts` and pinned by `test/core/quat.test.ts` (brief §4).
- Where only a person can act (hardware, Max, the suit), stop and give exact steps.

## Commands

```sh
npm ci              # install
npm run lint        # eslint
npm run typecheck   # tsc --noEmit
npm test            # vitest
npm run build       # compile to dist/
npm run bridge -- serve --source simulate    # run from source
```
