# Mesquite Bridge Step 2 team assignments

Step 2 turns the Bridge foundation into a service that can drive several objects from one pod. Each object can use its own zero, sensitivity and rotation filter. A simulator or recording goes through the same pipeline as the live USB hub. Max receives the results over OSC while other clients can use WebSocket.

Use [STEP2_MASTER_PROMPT.md](STEP2_MASTER_PROMPT.md) as the implementation brief and [BRIDGE_MASTER_PROMPT.md](BRIDGE_MASTER_PROMPT.md) for the original pipeline and wire protocol. This plan assigns ownership for Bridge M3–M4. The Mesquite ML project has its own Step 2, the relative-heading geometric estimator. Danyal can use that work for the research below. [Mesquite ML geometry brief](../ml_class/STEP2_MASTER_PROMPT.md)

## Shared starting point

1. Get the collaborator's Bridge repository and agree on the commit to start from. Open `docs/NEXT_SESSION.md`, inspect the existing Node scripts and run the foundation checks. The simulator should reach OSC and WebSocket, and recording followed by replay should reproduce the same decoded records. File any missing M0–M2 dependency before integrating code that needs it.
2. Use separate branches from the same commit. Agree on the channel input and output, filter reset behavior, effective sample time and OSC/WebSocket control schema before connecting modules. Record shared decisions in the Bridge's `docs/DECISIONS.md`.
3. Start with synthetic input. Each owner supplies a test or reproducible check and a short `docs/WORKLOG.md` entry with the commit, command, result and open items. Keep raw suit captures and private research data out of shared commits.

| Owner | Responsibility | First deliverable | Reviewer |
|---|---|---|---|
| Danyal | System math, rotation filters, SVD and learned-filter research | One worked rotation and filter example with expected outputs | Avita reviews measurements. Arsh reviews the filter interface. |
| Arsh | Orientation, per-object mapping and live controls | Two independent `none` channels driven by one simulated pod | Danyal and Seyoung |
| Kev | Replay, fixed-rate scheduling and integration tests | Reproducible fixture with a sustained spin, held frames, wrap and restart | Arsh and Avita |
| Avita | Filter evaluation and the DMP experiment plan | Repeatable test inputs and measurement procedure | Danyal and Kev |
| Seyoung | OSC/WebSocket receiver and Max compatibility | Receiver smoke test for one pod driving two channels | Arsh and Kev |

## Danyal — System math and filters

- Trace a quaternion from the pod's six-axis DMP through the binary hub, recorder, state tracking, app-frame conversion, channel and output. Use a single hand-computable example to check `[x,y,z,w]` ordering, units, composition, the Z-up to Y-up conversion and zero. Put the walkthrough and derivations in the Bridge's `docs/MATH.md`. [Mesquite sensing and orientation theory](../mesquite_theory/02_sensing_orientation_and_inertial_theory.md)
- Own `src/channels/filters/` and the SVD tools. Implement and test time-based SLERP and rotation One-Euro first. Then derive and implement the multiplicative error-state Kalman filter with a nominal unit quaternion, angular velocity, a three-dimensional tangent-space attitude error and its joint covariance with angular velocity. Document what the fused orientation measures, how prediction and update work, what `Q` and `R` represent and what a reset clears.
- Check quaternion sign equivalence, unit norm, behavior across sample rates, stable covariance, angular-velocity convergence on known spins and reset after a simulated restart. Use SVD or the corresponding eigensolver to test quaternion reference averaging, rigid alignment and principal motion axis. Give Arsh and Kev the final filter API, units, prediction behavior, golden cases and reset semantics.
- Own the learned-filter research in the separate `ml_mesquite` experiments checkout. Start by reproducing one existing baseline and tracing the data through the `twin_v1` model kit and scorer. Study or extend one causal temporal model for relative heading, such as TCN-J or TCN-P. State the target and available inputs, use subject-separated splits and compare against the appropriate geometry or phone baseline. Keep this experiment independent of the Bridge merge gate and record its claim limits. The Bridge filter smooths or predicts a pod's reported rotation. A learned relative-heading experiment instead asks what can be inferred between pods or relative to the phone. [Build-your-own TCN guide](../ml_class/BUILD_YOUR_MESQUITE_TCN.md)

## Arsh — Orientation, channels and controls

- Own `src/orient/`, the channel and mapping code in `src/channels/`, and control integration in `src/control/`. Reuse the existing frame conversion. Implement zero, box heading registration and absolute or delta output, with references tied to the appropriate pod and capture context. Start by wiring the existing `none` filter.
- Implement per-object gain, axis lock, swing-only, invert, clamp, offsets and scalar output with an explicit operation order consistent with the master prompt. Verify two channels on one pod keep independent settings and state. Cover invalid input and unavailable references with clear command outcomes.
- Route OSC and WebSocket commands through the same typed handlers. Agree with Kev on deterministic ordering and replay of accepted control changes. Agree with Seyoung on channel names, creation, acknowledgment, argument types, defaults and error behavior. Document working commands and examples in `docs/PROTOCOL.md`.
- Hand off an integrated demo command and a command sequence that creates two channels, zeros one, changes its gain and reads both outputs. The raw stream and existing pod outputs remain available to existing clients.

## Kev — Replay, fixed-rate scheduling and integration

- Own the scheduler and fixture-based integration checks around `src/pipeline.ts`, replay and output timing. Start with the existing parser, recorder and state code. Add or extend a seeded fixture with known rotations, jitter, a held run, a packet gap, counter wrap and a restart.
- Drive time from the source or replay clock. Verify `on-arrival` compatibility, delayed fixed-rate interpolation with valid bracketing samples, and bounded prediction through Danyal's filter API. Agree on explicit gap and restart behavior before connecting fixed-rate publishing.
- Test deterministic serialized output for a recorded session and its replay at different playback speeds under the same configuration and control timeline. Include a live filter switch, a restart and a zero command. Use local OSC and WebSocket receivers to exercise the full path from a simulated hub to a client.
- Hand Avita the fixture, ground-truth timeline and repeatable replay command. Hand Seyoung a stable simulator command and the receiver test hooks. Report any unverified serial behavior separately from the simulated test results.

## Avita — Filter evaluation and DMP measurements

- Own the measurement setup and evidence for `docs/FILTERS.md`. Use identity, step, still-with-noise and constant-spin fixtures, plus a fixture with loss and restart. Compare `none`, SLERP, One-Euro and Kalman on identical input. Record configuration, sample rate, random seed, error in degrees, step response time, jitter or steady-state noise and restart behavior. Report processing cost separately from filter lag.
- Check conditions that matter to the suit, including quaternion sign flips, held frames and reset during a still interval. Use Kev's ground truth and give Danyal a compact table or plot that shows the noise-versus-lag tradeoff before choosing defaults. Label simulated observations and hardware results by source.
- Prepare the DMP operator worksheet for static drift, box spread, restart settling, controlled turns and capture health. If the hub and pods are available, coordinate a short capture with one Bridge process owning USB. Preserve the raw log, firmware revision and settings for later analysis. Keep any bias, calibration score or temperature fields that need extra instrumentation marked accordingly. [DMP bench procedure](../mesquite-hardware/DMP_orientation_offset_and_drift/05_bench_and_session_procedure.md)
- Hand the team a reproducible measurement command, results and the worksheet. Session 3 can use them to implement the full test bench and its reports.

## Seyoung — Receiver compatibility and the Max handoff

- Own the receiving-client check. Start with a local receiver that verifies documented OSC addresses and types, WebSocket message shape, channel identity and `[x,y,z,w]` order. Replay the same known rotations over both transports and compare the orientations within their serialization precision.
- Use the simulator to test two output channels from one pod with different gains and filters. If Max is available, route one channel into a minimal Jitter scene via the existing OSC interface. Check a known +Y-up axis rotation, re-zero, per-object sensitivity and a live filter switch. Record the Max version, patch steps, observed output and discrepancies. A recorded simulator run is enough for this check.
- Give Arsh a concrete trace for any protocol mismatch and give Kev the receiver regression case. Hand Session 3 a working receiver check and step-by-step Max demo instructions. The distributable package, help patchers and full examples belong to M5.

## Integration order and finish line

1. **Foundation check.** Kev and Seyoung reproduce the existing simulator-to-client path. Arsh and Danyal agree on the channel and filter interfaces. Avita records the fixtures and measurements the group will use.
2. **M3.** Arsh lands registration, per-object channels and live controls using `none`. Seyoung verifies both clients. Kev runs the replay and control checks before the filter work is integrated.
3. **M4.** Danyal connects the filters and SVD tools. Kev integrates fixed-rate output and verifies deterministic replay. Avita runs the same fixture suite across filters and records the results. Seyoung repeats the receiver demonstration with the final protocol and settings.
4. **Handoff.** Run the project's build, type-check and test commands from the shared commit. Record the configuration, one reproducible demo and the status of hardware or Max checks in `docs/NEXT_SESSION.md`. Carry the full Max package and bench automation into M5–M6. Danyal's learned-model experiment can continue alongside that work.
