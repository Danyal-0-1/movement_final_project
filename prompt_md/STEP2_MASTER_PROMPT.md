# Step 2 master prompt — Mesquite Bridge channels and rotation filters

*Give this to the collaborator continuing Mesquite Bridge in Claude Code. Open the Bridge repository that contains the
Session 1 implementation. Provide `docs/brief/BRIDGE_BRIEF.md` and `docs/NEXT_SESSION.md` if they are missing from that
checkout, then paste everything below the line or ask Claude to read this file. The original Bridge brief is
[BRIDGE_MASTER_PROMPT.md](BRIDGE_MASTER_PROMPT.md). The team assignments are in [TEAM_TASKS.md](TEAM_TASKS.md).*

*The Mesquite ML project uses the same step numbers. Its Python geometry estimator is already released as `step2`
in `ml_mesquite`, with a Step 3 twin and model kit also present. The
[ML Step 2 prompt](../ml_class/STEP2_MASTER_PROMPT.md) and [results](https://github.com/Danyal-0-1/ml_mesquite/blob/step2/docs/RESULTS_STEP2.md)
document that work. This file continues the Bridge implementation described in the Max/MSP plan.*

---

You are continuing **Mesquite Bridge**, the standalone TypeScript/Node service that reads Mesquite pods through their
USB hub. Danyal Khorami and his team are using it to connect the pods to Max/MSP and to compare filters against the
original sensor stream. Session 1 is the foundation, milestones M0–M2. Your assignment is **M3 and M4**.

By the end of this session, a teammate can run a simulator or replay a recording, zero a pod, create several channels
for the same pod, and set independent gain, axis and filter parameters. A receiver gets a usable quaternion or a
bounded scalar over OSC and WebSocket. The team can replay the same input through `none`, `slerp`, `oneeuro` and
`kalman`, and reproduce a comparison of jitter, tracking error and delay. This gives the next session a tested interface
for the Max package and DMP test bench.

```text
Session 1: source → raw recorder → parser → pod health/freshness
                                                    │
Session 2:                                     map → register
                                                    │
              ┌── channel A → optional zero → none     → full rotation ───┐
              ├── channel B → optional zero → One-Euro → half gain ────────┼→ OSC + WebSocket
              └── channel C → optional zero → Kalman   → twist or scalar ──┘

Raw path: original input → raw recording and existing raw outputs → repeatable replay
```

## 1. Start from the existing code and prove the baseline

1. Read `CLAUDE.md`, `README.md`, `package.json` and its lockfile, `docs/brief/BRIDGE_BRIEF.md`, `docs/NEXT_SESSION.md`,
   `docs/PIPELINE.md`, `docs/PROTOCOL.md`, and the tests and interfaces in `src/`. Record the checkout, base commit, local
   changes, package scripts and any differences from the planned layout. Preserve existing worktree edits. Reuse its
   package manager, scripts, module names and public contracts. Save this session brief as `docs/brief/BRIDGE_STEP2_BRIEF.md`.
2. Confirm this is the Bridge checkout. The `mesquite-mocap` browser/firmware repo and the `ml_mesquite` Python research
   repo are separate projects. Build from the Bridge code and protocol brief. If the Bridge checkout is missing,
   request its path or a clone and identify the exact prerequisite. Keep any design work portable until the real
   interfaces are available.
3. Run the install, lint, type-check and tests using the checkout's documented commands. Run the Session 1 simulator
   smoke with actual OSC and WebSocket receivers. Verify pod `quat`, `raw` and `state`, and a simulate → record → replay
   round trip. Record failures with commands and output. Repair an in-scope foundation regression before changing the
   affected stage. Use the simulator and mock transport wherever hardware is unavailable.
4. Publish the intended module boundaries and check them with the team before parallel implementation. Use one branch or
   worktree per independent change when Git is available. Keep the saved brief, build evidence and results in the Bridge
   repo. Commit and share changes according to the repository's agreed workflow and the collaborator's authorization.

### Working rules

- The bridge owns the hub serial connection. All clients use OSC or WebSocket. Use the existing source interface for
  live, replay and simulator. Keep the recorder before parsing and processing, including for bad bytes. Maintain the
  original `raw.bin`/`index.csv` replay contract and all existing raw transport semantics.
- Keep binary as the main path and preserve any existing legacy JSON and phone support. Keep firmware, hub byte
  protocol and commands unchanged. Use mocks for command tests. Calibration, channel controls, reconnect and recovery
  generate zero serial writes. Preserve the existing ping path for a hub confirmed to support framed commands.
  Use read-only serial with legacy or unknown hubs because an older hub can treat incoming bytes as a reset. Keep
  the original brief's explicit human confirmation requirement for any hardware reboot path already present.
- Keep listeners on loopback by default. Bound time horizons and queues, validate config and control inputs before
  applying them, and record default units and sources. Use seeded fixtures and a controllable clock. Store private or
  hardware recordings in ignored session folders and use small synthetic fixtures in tests.
- Max installation, the full Max package, DMP bench recipes and reports, the dashboard and learned-model deployment are
  later work. This session delivers a protocol smoke for Max and a filter comparison that those consumers can reuse.

## 2. M3 — Orientation, channels and controls

### S5 orientation and calibration

Use one quaternion module for normalisation, composition, inverse, log/exp, SLERP, swing–twist and rotation comparison.
Use Hamilton `(x,y,z,w)`, with `a ⊗ b` applying `b` first. Treat `q` and `−q` as the same orientation. Normalise valid
measurements before rotation math, keep the raw values available and handle malformed or near-zero input through the
existing health path. Store radians and seconds internally. Put units in config names and protocol docs.

- **Frame mapping.** Keep the Session 1 pod-to-app map `(x,y,z,w) → (y,z,x,w)`, which takes pod +Z to app +Y. Validate
  overrides as proper rotations and preserve the documented per-pod conjugation convention. Keep phone handling on its
  existing path. Add positive-axis fixtures with expected rotations of explicit basis vectors so sign and order are
  pinned independently of the function under test.
- **Box registration.** With the operator's pods in a common orientation, capture a bounded still window of fresh
  mapped samples for the chosen pods and reference. Use the configured stillness and timing checks. Let `q_box,i` be
  the representative rotation for pod `i` before registration. Compute `K_i = twist_+Y(q_box,ref ⊗ inv(q_box,i))`
  and use `q_reg,i = K_i ⊗ q_app,i`. The reference gets identity. Reject missing, stale, moving or ambiguous inputs
  with a reason and apply registration atomically for the requested set. Start with a valid representative rule for M3
  and use the quaternion mean from M4 for a still window. Test that a +Y correction leaves the measured tilt unchanged
  in the sense that `R(q_reg,i)^T up = R(q_app,i)^T up`.
- **Zero and output mode.** Capture `q_zero` in the current registered frame. In delta mode emit
  `D = q_reg ⊗ inv(q_zero)`. `D ⊗ q_rest` is the orientation of an object with initial orientation `q_rest`. In
  absolute mode emit `q_reg`. A delta channel may use the pod's default zero or capture its own zero for one object.
  Make reference acquisition and staleness visible. Keep the Session 1 default pod stream compatible. Reset affected
  filter and interpolation state when the effective zero, registration, a pod assignment or the input frame changes.
  Invalidate references on restart or calibration changes where the stored frame no longer applies. Surface that
  recalibration is required and wait for a usable sample or a new zero as appropriate for the mode.

### S6 channels and mapping

- Each named channel binds to one pod and owns its orientation mode, filter instance, mapping config and state.
  The chain is **calibrated absolute or delta quaternion → filter → per-object mapping → output**. Keep `none` as
  the default. A control change to one channel must have no effect on another channel reading the same pod.
- Apply rotation gain as `Exp(g Log(D))` relative to a defined reference. For motion mapping default to delta mode.
  An absolute orientation at the `none` defaults passes through. Keep the transform order explicit, with an example
  such as invert → twist/swing selection → gain → clamp → offset. Document how the offset is composed and the frame
  of every axis. Handle the swing–twist singularity and the sign/branch choice near 180° explicitly. Return unit
  quaternions. Test identity and offset, gains 0, 0.5, 1 and 2, axis lock, swing-only, inverse and clamp.
- Support optional scalar mappings for twist, tilt, angular speed and motion energy using documented units, bounds
  and saturation for 0–1 or 0–127. Keep defined values finite. Derive speed only from new, valid samples on the chosen
  timeline and reset its baseline across calibration changes and discontinuities. Document unavailable values and
  the wrap policy for cyclic angles. Include a deterministic fixture for the scalar mappings.

### S7 OSC and WebSocket controls

- Route both transports into the same validated command handler. Cover channel create, inspect, update and remove,
  pod and channel zero, and box registration. Preserve any shipped address or
  schema, including `/mesquite/channel/<name>/quat` and `/mesquite/channel/<name>/value`. Keep the first brief's defaults
  of OSC output 9000, OSC control 9001 and WS 8765 where Session 1 has not selected another value.
- Specify command shapes, argument order, units, useful errors and acknowledgement routing. Use request IDs where
  the message envelope supports them. Validate names, pod IDs, enum values, finite values, nonzero axes and allowed
  ranges. Failed commands leave state intact. Test success and failure through both transports with receivers on
  isolated ports. Keep old pod, phone, status, and raw consumers working through the same tests.

**M3 gate.** Run the simulator. Create two channels for one pod. Zero the pod facing a known orientation, set one
channel to unit gain and set the other to half gain with a known axis. An OSC client and a WebSocket client observe the
same expected 90° and 45° turns, within transport precision. Re-zero one channel while the pod is turned and verify
that only its delta returns to identity. Show that an invalid command changes neither channel, that their filter
states are independent, and that raw bytes and existing receiver output fixtures still pass.

## 3. M4 — Filters, rotation tools and fixed-rate output

### Sample timing and filter lifecycle

Use S4's freshness and restart flags. In binary logs the 16-bit `count` tracks sends and the 16-bit pod `ms` tracks
local decode time, with separate wraps and epochs. When available, use validated per-pod unwrapped decode-time
differences within a boot epoch for filter `dt`. Use the existing monotonic event timeline for replay, scheduling and
output age. Mark any fallback to monotonic arrival intervals, such as for legacy JSON. Document where these clocks
are used. Freshness is measured separately from packet arrival. A held or duplicate binary frame produces zero
measurement updates and zero new velocity estimates. Large gaps, restart and reconfiguration use explicit reset or
bounded propagation policies. The next valid update has a well-defined `dt`. Test wrap, repeated times, delayed chunks,
loss, stale/lost and restart with a virtual clock.

| Filter | Implementation and tunable quantities |
| --- | --- |
| `none` | Validated orientation pass-through. Use this as the processing reference in comparisons. |
| `slerp` | Quaternion exponential smoothing with `alpha = 1 − exp(−dt / tau_s)` and shortest-arc interpolation. |
| `oneeuro` | A rotation-space adaptation. Derive speed in rad/s from the shortest log of the change between consecutive fresh input rotations divided by `dt`, low-pass that speed at `d_cutoff_hz`, then use `f_c = min_cutoff_hz + beta * speed` to compute `alpha = 1 / (1 + 1 / (2π f_c dt))` for SLERP. State the units of `beta` and the initialisation rule. |
| `kalman` | A multiplicative error-state filter with orientation and angular velocity, described below. Configure measurement noise, process noise, covariance initialization and a maximum prediction horizon. |
| deadband and hold guard | Define the deadband as a geodesic-angle threshold with a clear reference. Hold guard keeps repeated samples out of derivative and filter measurement updates. Expose health even when a channel emits a held estimate. |

Keep one stateful filter per channel and expose a typed filter result for output scheduling, including angular
velocity when supported. A `dt` outside its documented range is handled before any derivative or covariance update.
On filter changes, initialize from a defined valid orientation and start with fresh state. Make the user-visible
behaviour deliberate. In steady state identity stays identity and a fixed nonidentity orientation is preserved.

### Error-state Kalman implementation and Danyal's worked example

Use the incoming fused quaternion as the attitude observation. One consistent design uses a nominal quaternion `q_hat`,
world-frame angular velocity `omega_hat_rad_s`, and a six-dimensional perturbation `(dtheta_rad, domega_rad_s)` with
a left attitude error `q_true = Exp(dtheta_rad) ⊗ q_hat`. A working alternative is fine if all products, Jacobians,
covariance frames and fixtures agree with its convention.

```text
Predict q_pred = Exp(omega_hat * dt) ⊗ q_hat and propagate the 6×6 covariance.
Choose the sign of q_meas for the shortest rotation to q_pred.
Form r = Log(q_meas ⊗ inv(q_pred)), in radians, with local observation H = [I 0].
Compute the correction from innovation covariance using a linear solve.
Inject dtheta on the left, add domega to velocity, normalize q and reset the error state.
```

Derive the discrete transition and process covariance for the chosen angular-acceleration model. Specify the units of
the acceleration noise or its spectral density and of attitude measurement variance, and how these are scaled by `dt`.
Account for perturbation transport at a nonzero turn rate or justify and test a bounded small-step approximation.
Use a numerically stable covariance update such as Joseph form, apply the covariance reset Jacobian for the chosen
injection, and check finite and positive semidefinite covariance within numerical tolerance. Cover near identity,
small and rapid movements, persistent loss, large innovations and reinitialization in tests. Bounded output prediction
reads a copy of state so future measurement updates remain tied to the original sample timeline.

In `docs/MATH.md`, include one concrete predict/update example with radians, angular velocity, an innovation, a Kalman
gain, an injected correction and the change in uncertainty. Show how the same filter reacts to changing `Q` and `R`,
swapping `q` for `−q`, and missing observations. Single-pod quaternions provide neither an external heading reference
nor direct DMP calibration telemetry. Treat this filter as a smoother/predictor for the reported pose, with heading
registration and multi-pod relative-heading research handled as separate estimation problems. Use the model's
assumptions when interpreting jitter and drift. [Solà, Quaternion kinematics for the error-state Kalman filter](https://arxiv.org/abs/1711.02508)

### Rotation tools

- **Quaternion average for a still window.** Take the principal eigenvector of `sum(w_i * q_i q_i^T)` with valid
  nonnegative weights. Give it a deterministic output sign and check the eigenvalue gap or equivalent concentration
  before replacing a calibration reference. Pin sign invariance and recovery of a symmetric noisy cluster.
- **Wahba/Kabsch SVD.** From paired, time-matched non-collinear direction vectors, recover a proper fixed rotation.
  State the source → target convention, include the determinant correction, and report residual and degeneracy.
  Test both mapping directions explicitly, known alignment and rank-deficient inputs. [Kabsch, 1976](https://doi.org/10.1107/S0567739476001873)
- **Principal motion axis.** Run SVD on a documented window of relative rotation vectors. Give axis and dominance,
  identify low motion and ambiguous axes, and use a deterministic sign where one is needed. Test clean hinge motion
  and a window with two equally strong axes. Put these tools where calibration and offline comparisons can use them.

### Fixed-rate scheduler and replay

- Keep `on-arrival` as the default. Add opt-in fixed-rate channel output with a shared monotonic scheduling grid and
  `rate_hz`, `delay_s` and bounded `max_predict_s` as appropriate. For interpolation evaluate the pose at the delayed
  target using shortest-arc SLERP between valid, buffered rotations from the same calibration and boot epoch. Both
  endpoints must have arrived by the evaluation tick. Apply gain and scalar mapping after sampling the filtered pose.
- With prediction enabled, extrapolate a Kalman channel from the last valid state within its horizon. Define the
  fallback for insufficient samples or exhausted horizon, such as holding the last pose and reporting stale status.
  Use bounded buffers. Keep the raw stream on arrival. Document the output estimate time, emission time and validity
  wherever these metadata are part of the interface.
- Order time ties deterministically across samples, controls and ticks. Replay at the original event times with an
  injected clock regardless of playback speed. For comparisons that change controls midstream, replay the same
  timestamped control trace or preset and state which one is used. Prove equivalent outputs for the same input,
  config and controls. Check that changing a future input leaves every previously emitted result identical.

## 4. Verification, measurements and the Max handoff

Use the existing full suite plus focused regression tests. For each new test or measurement document the command,
fixture and observed result. Use a geodesic angle for rotation differences so `q` and `−q` compare as equal.

| Area | Evidence required |
| --- | --- |
| Calibration and contracts | Golden positive-axis poses, valid and rejected overrides, insensitive tilt, atomic registration failure, correct zero multiplication order, calibration resets, stable raw outputs, OSC/WS parity. |
| Filters | Identity, fixed pose, sign-flip invariance, irregular timestamps, held frames, restart and bounded stale prediction. Test SLERP's step response against its formula at 30, 32 and 60 Hz. Test Kalman innovation/covariance and velocity convergence on a noiseless constant-spin fixture, then measure error and lag on a noisy spin. |
| Rotation tools | Quaternion mean recovery, SVD recovery of known proper rotation and rank degeneracy, hinge principal axis recovery. Declare tolerances and use fixtures with known truth. |
| Integration and replay | Real OSC/WS receivers on simulator output, byte-identical original replay, deterministic channel trace in both modes, fixed-rate timing, and consistent cleanup on exit. |
| Filter comparison | One documented command exercises `none`, `slerp`, `oneeuro` and `kalman` on the same seeded stationary, step and moving sessions. Export settings and a CSV/plot of RMS jitter or tracking error, step lag (50% and 90% crossing), and error during hold/loss/restart scenarios. Include processing p50 and p95 for the 17-pod × 32 Hz plus phone × 60 Hz load, machine details and number of channels. Treat median processing under 1 ms per frame as the original brief's target and report what was achieved. |

Keep fixture truth available to the scorer. Feed only received orientations, timestamps and flags to online filters.
Separate computation time, scheduling delay and smoothing lag in the report. Report end-to-end latency only with
evidence that measures both physical motion and client output. Use a common scoring grid and alignment policy when
comparing modes. A lower jitter score alone cannot establish better tracking or a
reduction in DMP heading drift. Put each assumption, fixture limit and runtime observation next to the result it affects.

**Max interoperability smoke.** Provide exact simulator and receiver commands and a tiny patch or reproducible patching
recipe for two channels on one asymmetric Jitter object each. Route a documented `/mesquite/channel/<name>/quat`
message from `udpreceive` to `quat x y z w`. Verify identity and known +90° axes with an orientation marker, then show
two gains and a filter change. Write the expected messages and visuals and a checklist for a teammate to run in Max.
Record the Max version, patch result and any receiver quirks once a teammate runs it. Treat local OSC/WS smoke as
automated evidence and record a separate pending hardware or Max GUI check when appropriate.
[Cycling ’74 `udpreceive`](https://docs.cycling74.com/reference/udpreceive/), [Cycling ’74 `jit.gl.gridshape`](https://docs.cycling74.com/reference/jit.gl.gridshape/)

**Hardware readiness.** With a human operator and agreed binary firmware already installed, optionally record a live
read-only session using the same hub. Label firmware, pod IDs, source, sample counts and conditions. Confirm that the
bridge can replay the recording and that raw and filtered channels can be inspected side by side. Describe where next
session's `health`, `static`, `box`, `restart` and `turns` recipes will tap the raw sample stream. Distinguish stream
observations from tests requiring extra telemetry or physical references. Keep hardware results labelled pending until
someone runs them. Use an explicit simulator stall to plant held frames when the sample clock is faster than the send
clock.

## 5. Documentation and completion

- Update `README.md`, `docs/PIPELINE.md` and `docs/PROTOCOL.md` with actual runnable commands, channel/control examples,
  units, calibration semantics, reset rules and output timing. Include an example that sends two channels from one pod
  over OSC and WebSocket and shows the output.
- Write `docs/FILTERS.md` and `docs/MATH.md` with the filter comparison, tuning knobs, step-response plot, log/exp,
  swing–twist, Kabsch, and the worked Kalman example. Keep links or vendor references with the relevant claims. Use the
  [original One-Euro algorithm](https://gery.casiez.net/1euro/) as the source for the adaptive cutoff and describe the
  rotation-space adaptation.
- Record unresolved assumptions, interface choices, commit references and verification in `docs/DECISIONS.md` and
  `docs/WORKLOG.md`. Where a person must run something, give the exact commands or patch steps and success condition.
- Update `docs/NEXT_SESSION.md` with the base commit, working entry points, Max smoke procedure, and the first M5 and
  M6 tasks. Include the path from Bridge recording → replay → bench metric and the open physical validation tasks.
- Leave Bridge model integration for a later session. Document the offline experiment Danyal can run in `ml_mesquite`
  with frozen subject splits and signed heading or geodesic metrics as appropriate. Use only deployable features for
  inference, keep simulated truth on the scoring side, and compare learned relative heading against B1 and GEO-ID on
  shared splits. Compare live attitude smoothing with its own common-input `none`/SLERP/One-Euro/Kalman evaluation.

Finish after M3 and M4 pass their gates. Report the base and final status, changed paths, full check and demo commands,
measured filter tradeoffs, the Max and hardware checks that were run or remain pending, and the concrete Session 3
starting point. Keep the earlier experiment and Bridge briefs intact so each remains available as a project reference.
