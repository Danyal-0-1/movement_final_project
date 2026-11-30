# Step 2 interfaces: the module boundaries of M3 and M4

This page is the agreement that the parallel work of step 2 is built on. It says which module does what, the types
that cross each boundary, and the choices that more than one module depends on. The types are in
`src/core/types.ts`; the fixed function signatures are in the stub of each module. The brief is
`docs/brief/BRIDGE_STEP2_BRIEF.md`; the original brief is `docs/brief/BRIDGE_BRIEF.md`.

**Version 2.** Version 1 was reviewed from five roles (math and filters; channels and controls; timing and replay;
evaluation; protocol and safety). This version answers all 46 findings. The review asked for a version check with
the team; the human team review is open (docs/NEXT_SESSION.md).

**Base commit:** `38c4571` on `main` (session 1 merged at `4e781f1`). Session 1 passes: 174 tests, lint and
type-check clean, `simulate → replay --verify` gives `VERIFY OK`, and the live check ends `CHECK OK` for 15 pods.

**The anchor of compatibility.** `node dist/src/cli.js simulate --duration 20` with the default configuration
publishes 22827 messages with SHA-256 `ddb1dfa3858bcacc35e4072582af0b887f419376c2f680511ef064ac764c1616`. With no
named channel, no registration and no control message, step 2 publishes exactly the same bytes. A test pins it.

## 1. Stages, files and owners

```text
S1 source ─chunk─► S2 recorder ─► S3 parser ─► S4 pod state ─► S4b sample clock
                                                                     │
                       S5 map (frames.ts) ─► S5 calibration (registration, pod zero) ─► Oriented
                                                                     │
   S6 the pod's own channel (absolute, none) ─────────────► /mesquite/pod/<pod>/quat   (session 1, unchanged)
   S6 named channel: mode/zero → filter → mapping ────────► /mesquite/channel/<name>/quat, /value, /state
   S7 control: OSC 9001 and WS /control ─► Pipeline.submit ─► parse ─► queue ─► Control.apply at the next chunk
```

| Work package | Files (the owner may create tests beside them) | Role (TEAM_TASKS.md) | Milestone |
|---|---|---|---|
| L1 calibration | `src/orient/zero.ts`, `register.ts`, `calibration.ts` | Arsh | M3 |
| L2 mapping | `src/channels/mapping.ts` | Arsh | M3 |
| L3 control parsing | `src/control/parse.ts` | Arsh, Seyoung | M3 |
| L4 sample clock and simulator | `src/state/sample_clock.ts`, `pod_state.ts`, `restart.ts`, `src/sources/simulator.ts`, `config/scenarios/` | Kev | M3 |
| C1 channels and control handler | `src/channels/channel.ts`, `src/control/commands.ts`, `hub_commands.ts` | Arsh | M3 |
| C2 pipeline, records, replay, transports | `src/pipeline.ts`, `src/log/`, `src/sources/replay.ts`, `src/outputs/`, `src/cli.ts`, `src/tools/check_client.ts` | Kev, Seyoung | M3 |
| C3 gate and integration tests | `test/integration/` | Seyoung, Kev | M3 |
| L5 filters | `src/channels/filters/index.ts`, `none.ts`, `slerp.ts`, `oneeuro.ts`, `deadband.ts` | Danyal | M4 |
| L6 Kalman filter | `src/channels/filters/kalman.ts`, `src/core/linalg.ts`, `scripts/kalman_example.ts` | Danyal | M4 |
| L7 rotation tools | `src/core/eigen.ts`, `src/channels/svd_tools.ts` | Danyal | M4 |
| L8 fixed-rate scheduler | `src/channels/scheduler.ts` | Kev | M4 |
| M4 integration and evidence | channel fixed-rate and filter switching, the comparison, docs | all | M4 |

The session lead owns `src/core/types.ts`, `src/core/config.ts`, `src/core/quat.ts`, `config/default.yaml`,
`src/channels/filters/common.ts` and `docs/`.

## 2. Time (D-25)

Two timelines, each with one job.

- **The arrival timeline** (`tArrivalNs`, monotonic, shared by all pods). It orders events and drives replay,
  fixed-rate ticks, the still window and output age. It is the only "now" in the pipeline: no stage reads a clock
  (rule 0.7). In a simulation it is the simulation clock.
- **The sample timeline** of each pod (`SampleTiming.tSampleS`, seconds within a boot epoch). It gives a filter's Δt
  and angular speed. It comes from the pod's own decode clock `ms`, free of radio and USB jitter.

`SampleClock.step(sample)` gives one `SampleTiming` per pod packet. The first matching row wins. "The reference" is
the packet that Δms and Δt_arrival are measured from.

| # | Case | `fresh` | `dtS` | `dtSource` | `tSampleS` | reference |
|---|---|---|---|---|---|---|
| 1 | first sight, or `sample.restart` (even when also held) | true | null | `none` | 0 (epoch + 1 on a restart) | this packet |
| 2 | `sample.held` or `sample.suspect` | false | 0 | `none` | unchanged | kept |
| 3 | a legacy JSON pod | true | arrival interval since the reference (may be 0) | `arrival` | + dtS | this packet |
| 4 | binary, the check passes and the unwrapped Δms > 0 | true | Δms / 1000 | `pod-ms` | + dtS | this packet |
| 5 | any other binary packet (duplicate, out of order, contradicted) | false | 0 | `none` | unchanged | kept |

- **The check** is one-sided, because a late delivery can only make `ms` lag the arrival clock:
  `−(tol + maxDelayMs) ≤ Δms − Δt_arrival ≤ tol`, with `tol = msTolMs + msTolFraction · Δt_arrival`
  (`state.restart`). The number of 65536 ms wraps is the one that puts Δms − Δt_arrival in that window.
- **S4 changes (L4).** `PodSample.suspect` is set on the packet S4 holds as a suspect. `restart.ts` uses the same
  one-sided window (`state.restart.maxDelayMs`, 2 s), so a host stall that delivers a burst late is not a restart.
  `isNearIdentity` is false for a quaternion that cannot be normalised (norm below 1e−6), so an all-zero packet
  becomes a suspect instead of an instant restart.
- `count` (transmissions) is not used for time.

## 3. Calibration (D-26)

`Calibration.orient(mapped, timing, restart)` is called for every packet the mapper accepts, in stream order.

- **A restart** is applied when `restart` is true or when `timing.epoch` differs from the epoch held for the pod
  (so a restart flagged on a packet the mapper dropped still takes effect). For that pod only: its registration and
  its default zero become `recal`, its K becomes identity (qReg = qApp) until it is registered again, its still
  window is emptied, and `frameGen` and `zeroGen` increase. Nothing is ever sent to the hub.
- **Still window.** Per pod, the fresh mapped samples (`timing.fresh`) of the current epoch with
  `now − windowS ≤ tArrivalNs ≤ now`, bounded by time and by a fixed capacity. A capture is refused when the pod is
  unknown, or when its newest fresh sample is older than `maxAgeS` (`stale`). *Still* means at least `minSamples`
  samples, every one within `stillDeg` of the representative, and a concentration of at least `minConcentration`.
- **Representative.** A function `(qs) → { q, concentration }`. M3: the sign-aligned normalised mean (aligned to the
  newest sample), concentration |Σq|/n. M4 passes `averageQuaternions` of `svd_tools.ts`, concentration = its gap.
- **Zero.** `D = q_reg ⊗ q_zero⁻¹` (`deltaFrom`). The reference is stored in the mapped frame, `q_zero,app`, and
  used as `q_zero = K ⊗ q_zero,app`, so a zero survives a new registration: D becomes K·D_app·K⁻¹, the same physical
  rotation in the new world frame. A pod zero taken while the pod moves uses its newest fresh sample and the reply
  says so, unless `zeroRequireStill`.
- **Registration.** `K_i = K_ref ⊗ twist_+Y(q_box,ref ⊗ q_box,i⁻¹)`, where K_ref is the reference's current K
  (identity when unregistered; then this is the brief's formula). The reference keeps its K. Registration is atomic:
  every requested pod is registered, or nothing changes and the reply names the first pod that failed and why
  (`missing`, `stale`, `moving`, `ambiguous`). *Ambiguous*: the swing angle φ of q_box,ref ⊗ q_box,i⁻¹ about +Y
  (the angle between the two pods' up directions) exceeds `maxTiltDeg` (30°): the pods are not in a common
  orientation, and near 180° the twist is undefined. A reference whose registration is `recal` is accepted only when
  every registered pod is in the requested set.
- **Generations.** `frameGen` increases when a pod's registration is applied, cleared or lost to a restart.
  `zeroGen` increases when the pod's default zero is captured or invalidated.

## 4. Filters (D-32 to D-35)

One stateful instance per channel. `Filter.step({ q, dtS, fresh })` returns `{ q, omega?, action }`.

- **`none` is exempt from every rule below.** It returns its input unchanged on every packet, sign included, and
  ignores `dtS` (action `init` with no state, otherwise `update` when fresh and `hold` when not). So each pod's own
  stream stays byte-identical to session 1, and `none` is the comparison's reference input.
- **The shared timing rule** (`decideStep` in `src/channels/filters/common.ts`), applied before any derivative or
  covariance update: no state → `init` (any input, fresh or not, is taken as the estimate); not fresh → `hold`;
  `dtS` null → `reinit`; `dtS > maxS` → `reinit`; `dtS` NaN or `< minS` → `hold`; otherwise `update`.
  The range is `filters.dt` for slerp and oneeuro, and `[dt.minS, min(dt.maxS, maxPredictS)]` for kalman.
- **Sign.** slerp, oneeuro, kalman and the deadband stage choose the output sign nearest their previous output.
  q and −q are the same input. Outputs are unit quaternions. Identity stays identity; a fixed rotation is preserved.
- **`predict(aheadS)`** reads a copy of the state. slerp and oneeuro return their estimate. kalman extrapolates with
  ω̂ up to its `maxPredictS` and returns `clamped: true` beyond it.
- **Parameters.** Names and order: `FILTER_PARAMS` in `src/core/types.ts`. A parameter name equals its configuration
  key (`filters.<kind>.<name>`). `resolveFilterParams` fills the defaults and refuses values outside the domain.
- **Changing a filter** (any `filter` command, even with the same kind) creates a fresh instance: the next input
  is `init`. The mapping state is reset with it.
- **Deadband** (`spec.deadbandRad > 0`) is an output stage inside `createFilter`. The reference is the last emitted
  rotation; while the filter's estimate stays within the angle (geodesic) the reference is emitted again; otherwise
  the estimate is emitted and becomes the reference. The filter underneath always updates. Its `predict()` returns
  the reference while the prediction is within the angle, otherwise the prediction; it never moves the reference.
- **Hold guard** is applied by the channel (§5).
- **One-Euro on rotations** (D-33): speed = |Log(q_k ⊗ q_{k−1}⁻¹)| / Δt between consecutive fresh *inputs*
  (Casiez's reference implementation also differentiates the raw input); speed low-passed at `dCutoffHz`;
  `f_c = minCutoffHz + beta · speed`; `α = 1 / (1 + 1/(2π f_c Δt))`; `q̂ ← slerp(q̂, q, α)`. `beta` is in Hz per
  rad/s. At `init` the speed estimate is 0 and q̂ = q.
- **Kalman** (D-34). Nominal q̂ and world-frame ω̂ (rad/s); error state (δθ, δω) with the left attitude error
  `q_true = Exp(δθ) ⊗ q̂`.
  - Predict: `q̂ ← Exp(ω̂·dt) ⊗ q̂`; `F = [[R(Exp(ω̂·dt)), J_l(ω̂·dt)·dt], [0, I]]` (the error turns with the body:
    perturbation transport at a nonzero rate); `Q = q_a · [[dt³/3·I, dt²/2·I], [dt²/2·I, dt·I]]` with
    `q_a = accelNoiseRadS2RtHz²` (rad²/s³). Q is the small-step form; at one turn per second and dt = 1/32 s it is
    within 0.2 % of the exact transport on the attitude block (measured in review), stated in D-34.
  - Update: choose the sign of q_meas nearest q_pred; `r = Log(q_meas ⊗ q_pred⁻¹)` (rad); `H = [I 0]`;
    `S = P_θθ + R` with `R = measNoiseRad² · I`; K from a linear solve (Cholesky) of S; Joseph form
    `P ← (I−KH) P (I−KH)ᵀ + K R Kᵀ`; inject `q̂ ← Exp(δθ) ⊗ q̂`, `ω̂ ← ω̂ + δω`, normalise; reset
    `P ← G P Gᵀ`, `G = blkdiag(I + ½[δθ]×, I)`.
  - `|r| > innovationGateRad` is a `reinit`, so an undetected restart cannot kick ω̂.
  - Init and reinit: q̂ = input, ω̂ = 0, `P = diag(initAngleSigmaRad² I, initRateSigmaRadS² I)`.
  - Covariance stays symmetric, finite and positive semidefinite within tolerance (tested).

## 5. Channels and mapping (D-27 to D-29)

- **A named channel** binds to one pod and owns its mode, zero source, filter, mapping, timing and state. A control
  change to one channel never touches another channel, even on the same pod.
- **The chain:** `Oriented` → input rotation (absolute: `qReg`; delta: D) → filter → mapping → output.
- **A new channel** is `delta` with `zeroSource: 'pod'`, filter
  `{ kind: none, params: {}, deadbandRad: 0, holdGuard: filters.holdGuard }`, the mapping that changes nothing and
  `on-arrival` timing. A `filter` command keeps the deadband and hold-guard settings.
- **A delta channel without a valid zero publishes no `quat`.** Its /state says `none` (never zeroed) or `recal`
  (a restart made the zero invalid). It starts again at the first sample after a new zero.
- **An absolute channel** keeps publishing after a restart, from the first usable sample, with a fresh filter.
- **The pod's own channel** is what `/mesquite/pod/<name>/quat` publishes: absolute, `channels.defaultFilter`
  (`none`), no mapping, its input `qReg` with fresh = !sample.held. It is not a named channel and no control message
  reaches it. With no registration it publishes exactly session 1's bytes.
- **Δt for the filter.** The channel measures it itself: `dtS = timing.tSampleS − (tSampleS of the last fresh input
  it gave the filter)`, or null when it gave none since its last reset or in this epoch. `SampleTiming.dtS` is
  never passed on, because a fresh sample may not reach a channel (no zero yet, a dropped packet).
- **Hold guard.** On (the default): the filter gets `fresh = timing.fresh`. Off: every packet is fresh and Δt is the
  arrival interval since the previous packet this channel processed. That is what a filter that ignores `ms` sees.
- **Resets.** A channel resets its filter, mapping state and pose buffer when the pod's `frameGen` or epoch changes,
  when its effective zero changes (for zeroGen only while it is delta with zeroSource `pod`; an own zero counts when
  captured or dropped), and when its pod, mode, zero source or filter changes. A pod zero leaves absolute and
  own-zero channels untouched. The mapping state is also reset when the filter returns `init` or `reinit`, and when
  the mapping changes.
- **Channel zero.** `/mesquite/channel/<name>/zero` captures a zero of the channel's own (Calibration.capture at the
  chunk where it is applied) and sets the channel to delta with zeroSource `own`; the reply says so. It never
  changes the pod's zero or any other channel. `zero-source pod` goes back to the pod's zero and keeps the own zero
  for a later `zero-source own`; `zero-source own` with no own zero gives reference `none` and no quat. An own zero
  becomes `recal` when the pod's epoch differs from its capture's, survives a registration (q_zero = K ⊗ q_zero,app),
  and is dropped by `pod`.
- **Mapping order** (`applyMapping`): invert → part (full, the twist about an axis, or the swing) → gain → clamp →
  offset.
  - Axes are unit vectors in the frame the rotation acts in: the registered world frame (+Y up).
  - Gain is `Exp(g · Log(R))`. An integer gain uses the principal log, so g = 1 passes R through unchanged.
    Otherwise the log is continuous: of the rotation vectors (θ + 2πk)·u of R, the one nearest the previous
    vector v_prev. Where the sample does not define u (θ < ε and |v_prev| > π), the previous axis and winding are
    kept: `v = (2πk + θ·sign(u·v_prev))·v_prev/|v_prev|`. With part = twist the axis is the fixed twist axis and the
    twist angle is unwrapped. ε is an assumption recorded in D-28.
  - The swing–twist decomposition is undefined at a half turn about an axis at right angles to the twist axis;
    there the previous twist is kept, and with no previous sample the twist is identity.
  - Clamp limits the angle of the rotation vector after the gain.
  - Offset is composed on the right, last: `out = M ⊗ offset`. So `offset` is the object's rest orientation (the
    brief's `D ⊗ q_rest`), the mounting rotation in absolute mode, and every mapping axis stays in the world frame.
- **Values** read the rotation after the clamp, before the offset. Output: `scale · clamp((x − min)/(max − min), 0, 1)`,
  always finite.
  - `twist`: the signed angle about `axis`, principal value in (−π, π]; it wraps at ±π (D-29).
  - `tilt`: the angle between `axis` and its image under the rotation, 0..π.
  - `speed`: |Log(M_k ⊗ M_{k−1}⁻¹)| / Δt between consecutive fresh samples, rad/s.
  - `energy`: the squared speed smoothed with `channels.value.energyTauS`, (rad/s)².
  - Speed and energy are unavailable (no `value` message) until two fresh samples exist after a reset; on a held
    frame the last value is sent again.

## 6. Control (D-30, D-31)

**Path.** OSC (port 9001) and the WebSocket `/control` path call
`Pipeline.submit(addr, args, origin: 'osc' | 'ws'): Promise<ControlReply>`.

- `submit` parses at once (`parseCommand`). A parse error, and a full queue (`control.maxQueue`), are answered at once.
- `hub.ping` is answered at once by `Control.ping(origin)`, which refuses any origin but `osc` and `ws`.
- **Every other command, including info and list, joins the queue in arrival order** (so info after create sees
  the new channel). At the next chunk, after the fixed-rate ticks with t_k < t (§8), the pipeline applies, in this
  order: the `control.script` entries now due (config order), the `control.csv` rows of this chunk when replaying
  (file order), then the queue (arrival order). `Control.apply(cmd, origin, nowNs, health)` is synchronous and
  atomic, and a failed command changes nothing.
- A reply is sent when its command is applied, stamped with that chunk's arrival time, and only for origins `osc`
  and `ws`. Its `command` is the address as received. Commands still waiting when the source stops are answered
  `error: bridge stopped`.
- **Records.** Each applied command of origin `osc`, `ws` or `replay` is written to `control.csv` when a recorder
  exists, except info and list. `control.script` entries are never written (the configuration holds them).
  Header `chunk,t_arrival_ns,origin,addr,args_json,ok`; `chunk` is the 0-based index of the chunk's row in
  `index.csv` (Pipeline.chunks − 1); `args_json` is the argument list as JSON.
- **Replies on the wire.** WebSocket: `{"reply", "ok", "message", "id"?, "data"?}`; `id` is echoed when the request
  carried a finite number or a string of at most 64 printable ASCII characters. OSC:
  `/mesquite/control/reply <command> <ok|error> <message>`; the message of an info reply is its data as compact
  ASCII JSON (under 1 KB); the message of a list reply is `name:pod:mode` entries separated by spaces.

**Safety.**

- A hub is **confirmed** to take framed commands (an assumption, D-30) when, within the last `state.lostMs`, a binary
  pod record or a hub status record arrived and no legacy JSON pod line did (`Pipeline.hubFramed()`). Otherwise
  `HubCommands.ping` sends nothing and says so: a legacy or unknown hub is read-only.
- `control.script` cannot hold `/mesquite/hub/...` (validateConfig). A `control.csv` row that parses to `hub.ping`
  is refused. Calibration, channel controls, reconnect and recovery write nothing to the port.
- `/mesquite/hub/reboot`, with any arguments, is refused with session 1's text
  `not implemented yet: M5 (human action only, with a confirmation)`. No reboot op exists before M5.

**Grammar.** Every argument after the address. `[ ]` is optional; omitted values take the configuration's defaults.
More arguments than the grammar allows is an error.

| Address | Arguments |
|---|---|
| `/mesquite/hub/ping` | — |
| `/mesquite/channel/create` | `name pod [absolute\|delta]` |
| `/mesquite/channel/list` | — |
| `/mesquite/channel/<name>/info` | — |
| `/mesquite/channel/<name>/delete` | — |
| `/mesquite/channel/<name>/pod` | `pod` |
| `/mesquite/channel/<name>/mode` | `absolute\|delta` |
| `/mesquite/channel/<name>/zero` | — |
| `/mesquite/channel/<name>/zero-source` | `pod\|own` |
| `/mesquite/channel/<name>/filter` | `none` · `slerp [tauS]` · `oneeuro [minCutoffHz [beta [dCutoffHz]]]` · `kalman [measNoiseRad [accelNoiseRadS2RtHz [maxPredictS [initAngleSigmaRad [initRateSigmaRadS [innovationGateRad]]]]]]` · `deadband [deg]` (0 is off; no number: filters.deadband.angleDeg) · `hold-guard 0\|1` |
| `/mesquite/channel/<name>/gain` | `g` (0 ≤ g ≤ gainMax) |
| `/mesquite/channel/<name>/axis-lock` | `x y z` · `off` (off returns to the full rotation) |
| `/mesquite/channel/<name>/swing-only` | `x y z` · `off` |
| `/mesquite/channel/<name>/invert` | `0\|1` |
| `/mesquite/channel/<name>/clamp` | `deg` (0 < deg ≤ 180) · `off` |
| `/mesquite/channel/<name>/offset` | `x y z w` (normalised) |
| `/mesquite/channel/<name>/value` | `off` · `twist\|tilt [x y z [minDeg maxDeg [1\|127]]]` · `speed [minRadS maxRadS [1\|127]]` · `energy [minRad2S2 maxRad2S2 [1\|127]]` |
| `/mesquite/channel/<name>/timing` | `on-arrival` · `fixed [rateHz [interpolate\|predict [delayS [maxPredictS]]]]` |
| `/mesquite/pod/<pod>/zero` | — |
| `/mesquite/zero` | — (every pod with a usable window; ok naming those skipped; an error only if none) |
| `/mesquite/register` | `box [reference [pod …]]` (the reference counts as one of the pods; no names: every fresh pod, reference the first in id order) · `clear` |
| `/mesquite/hub/reboot` | refused (M5) |

- **Units.** Degrees only for clamp, deadband and the twist/tilt bounds of value. Every other number is in the unit
  its name states: filter parameters as named in FILTER_PARAMS, beta in Hz per rad/s, speed in rad/s, energy in
  (rad/s)², times in seconds, rates in hertz.
- **Argument types.** A number accepts OSC i, f, d, h or a JSON number; a string is never read as a number. A `0|1`
  argument accepts 0 and 1, OSC T/F and JSON true/false. An axis or an offset is normalised, and refused when its
  norm is below 1e−6. Max sends `gain 1` as an int: accepted.
- **Names.** A channel name matches `^[A-Za-z_][A-Za-z0-9_.-]*$`, 1..`nameMaxLength` characters, case-sensitive. It
  may equal a pod name or `create`/`list` (the addresses differ by their segments). A number where a name is
  expected is refused with `a channel name starts with a letter or _`. A pod name is one of table 1.1 of
  docs/PROTOCOL.md.
- **create** with an existing name changes nothing: when the pod and mode match, the reply is ok with
  `exists, unchanged` (a Max patch can send its setup again); otherwise it is an error naming the existing pod and
  mode. At `channels.maxChannels`, create is an error.
- **Limits.** `control.limits` bounds every number (gain, rates, delays, horizons, time constants, cutoffs, beta,
  name length).

## 7. Rotation tools (D-36)

- `averageQuaternions(qs, weights?)`: the principal eigenvector of `Σ wᵢ qᵢqᵢᵀ`. Sign: w ≥ 0 (when w = 0, the first
  non-zero of x, y, z is positive). `gap` = (λ₁ − λ₂) / Σw, 0..1; the normalised eigenvalues sum to 1.
- `alignPods(source, target, weights?)`: the proper rotation R with `targetᵢ ≈ R · sourceᵢ`. Cross-covariance
  `B = Σ wᵢ targetᵢ sourceᵢᵀ`, `B = U S Vᵀ`, `R = U · diag(1, 1, det(U)·det(V)) · Vᵀ`. Degenerate when σ₂ ≈ 0
  (rank 2 still fixes R).
- `principalAxis(rotationVectors, opts?)`: the first right singular vector of the n×3 matrix of rotation vectors,
  not centred (a one-sided hinge keeps its axis in the mean).
- The symmetric eigensolver and the SVD are in `src/core/eigen.ts`; small dense matrix helpers for the Kalman filter
  are in `src/core/linalg.ts`.

## 8. Fixed-rate output (D-37)

- A channel's `timing` is `on-arrival` (the default) or `fixed` with `rateHz`, a `method`, `delayS` and
  `maxPredictS`.
- **Grid.** Tick k of a rate is at `t_k = floor(k · 10¹² / rate_mHz)` ns on the arrival timeline, from 0, with
  `rate_mHz = round(rateHz · 1000)`. Channels at the same rate tick together.
- **First tick:** the first t_k at or after the arrival time of the chunk at which the fixed timing (or a new rate)
  took effect.
- **Order.** At a chunk with arrival time t, with t_prev the previous chunk's time: (1) the waiting ticks with
  `t_prev ≤ t_k < t` and `t_k ≤ t_prev + output.fixed.maxGapS`; ticks later in a gap are skipped and counted, never
  published; (2) the script entries and controls (§6); (3) the chunk's records. A tick with t_k = t waits for the
  next chunk. Ticks of several channels are merged by time, ties in channel creation order. So every pose a tick
  reads arrived at or before t_k, and published times never go down.
- **Poses.** The channel pushes one pose per filter step whose action is `init`, `update` or `reinit` (never `hold`).
  Its stamp is its sample time placed on the arrival timeline: `tPose = tArrival − (d − d_min)`, with
  `d = tArrivalNs − 10⁹·tSampleS` for that pod and epoch, and d_min the smallest d over the last 10 s of the epoch
  (an assumption; it follows pod clock drift). The buffer is emptied whenever the channel resets (§5).
- **interpolate:** the pose at `t_k − delayS` by shortest-arc slerp between the two poses whose stamps bracket it,
  both arrived by t_k. The mapping is applied after sampling.
- **predict:** `aheadS = (t_k − tPose_last) / 10⁹`; the tick is valid when `0 ≤ aheadS ≤ timing.maxPredictS` and the
  filter's `predict(aheadS)` is not clamped. Only kalman extrapolates. `filters.kalman.maxPredictS` bounds only the
  filter's own propagation.
- **Fallback.** With no valid estimate, the channel sends its last published (mapped) output again with
  `valid: false`, and its /state shows `stale` while that lasts. It publishes nothing before its first pose.
- A fixed-rate message carries t_k as its time. `tEstimateNs` is the target time on the arrival timeline. The
  pod's raw stream, its own `quat` and every on-arrival channel stay on arrival.

## 9. Outputs

| Address | Arguments | When |
|---|---|---|
| `/mesquite/channel/<name>/quat` | x y z w, `ffff`, unit | per packet of the pod (on-arrival) or per tick (fixed) |
| `/mesquite/channel/<name>/value` | one float in 0..1 or 0..127, `f` | with `quat`, when a value is set and defined |
| `/mesquite/channel/<name>/state` | status, zero, registration, filter, age (s): `ssssf` | with the pods' `/state`, every `state.publishMs`, from creation |

- `status`: the pod's (`fresh`, `held`, `stale`, `lost`); `lost` for a pod never seen; `stale` while the channel's
  newest output had `valid: false`. `zero`: `ok`, `none`, `recal`, or `off` in absolute mode. `registration`: `ok`,
  `none` or `recal`. `age`: seconds since the pod's newest fresh sample in its epoch, −1 when there is none.
- Order per pod frame: `raw`, `restart` (if detected), the pod's `quat`, then its named on-arrival channels in
  creation order (`quat`, then `value`). Channel /state follows the pods' /state.
- **The receiver check** (`src/tools/check_client.ts`) accepts `/mesquite/channel/<name>/quat` (four finite numbers,
  |norm − 1| ≤ 1e−5), `/value` (one finite number in 0..127) and `/state` (the five fields above, age finite and
  ≥ 0 or −1). Anything else under `/mesquite/channel/` is a problem. Everything published before step 2 is unchanged.

## 10. Replay and compatibility

- `replay <dir>` without `--config`/`--set` runs on the defaults merged with the recorded configuration. Keys the
  recording lacks take today's defaults (they add no channel and no control, so the session 1 bytes come out); a
  recorded key that no longer exists (for example `filters.oneeuro.fMinHz`, renamed `minCutoffHz`) is reported and
  dropped.
- `--verify` first checks `hashConfig(recorded.config) === recorded.configHash` (the record is intact), then the
  digests. A session 1 folder therefore gives `VERIFY OK`.
- `replay --controls <file|none>` chooses the control trace, by default the session's `control.csv`, and prints which
  one it used. `--verify` exits 2 unless the session's own `control.csv` (or none, when it has none) was used.
- `serve --source replay` applies the replayed session's `control.csv` rows and logs them, with origin `replay`, into
  the new session before any live command of the same chunk.

## 11. Simulator additions and truth (D-38, L4)

- `step` motion: identity for t < atS, then `fromAxisAngle(axis, angleDeg)`; with `periodS`, a square wave
  (turned for the first half of each period). `sequence`: each pose held `holdS`, then the next; `loop` restarts.
- Stalls: while `atS ≤ t < atS + durationS`, `sense()` still makes its usual draws but stores no sample, so the radio
  repeats the last one (held frames).
- `startCount` / `startMs`: the constructor still makes its random draws, then sets the counter and the clock offset.
- Because every random draw is kept, a stalled run equals the same seed's run outside the stall window, and the
  default configuration keeps the anchor.
- **Truth for scoring:** `SimulatorCore.onTruth: ((r: TruthRecord) => void) | null`, called synchronously and drawing
  nothing from any random generator:

  ```ts
  type TruthRecord =
    | { kind: 'sample'; id: number; epoch: number; index: number; tSenseMs: number; ms: number; truth: Quat; reported: Quat }
    | { kind: 'delivery'; id: number; epoch: number; index: number; count: number; ms: number; tTxMs: number; tArrivalMs: number };
  ```

  `truth` is the physical pose, `reported` the chip's pose before noise (after a restart it keeps the new heading and
  the decaying tilt error). Both are in the pod frame; a scorer maps them with the run's own FrameMapper.
- Scenario files in `config/scenarios/`: the M3 gate, the Max demo (+90° about app X, Y and Z in turn), the
  comparison sessions, and Kev's fixture (a sustained spin, a held run, a `count` and `ms` wrap, a restart).

## 12. The filter comparison (D-39)

- Input: one seeded run per session (stationary, step, moving) plus stall, loss and restart versions of the same
  seed. Each pod is read by four absolute named channels (none, slerp, oneeuro, kalman) created by `control.script`
  at atS 0, with the same hold guard and deadband 0. The deadband is a separate row.
- Reference r(t): the simulator's `reported` pose in the app frame. Physical truth only in a separate "chip error"
  column.
- Filter error: each fresh output against r(tSense) of the sample it came from, as a geodesic angle in degrees
  (q and −q equal); RMS and p95.
- A common grid for comparing modes: every stream, on-arrival or fixed-rate, held (zero-order) on a 1 ms grid of the
  arrival timeline and scored against r(t). For `none`, grid error minus filter error is sampling plus transport
  delay; a fixed-rate mode's grid error minus the on-arrival one is scheduling delay.
- Jitter (stationary): after 1 s, the RMS of the angle between each fresh output and their average; the bias (average
  against r) separately.
- Step lag: progress p = angle(out, q_pre) / angle(q_post, q_pre); t_x is the sensor time of the first output with
  p ≥ x, x = 0.5 and 0.9. Smoothing lag_x = t_x(kind) − t_x(none) in the same run; also t_x(none) − atS, the
  overshoot max(p) − 1, and the mean over at least 20 steps (a periodic step), with the sample spacing.
- Hold, loss, restart: filter error in [event, event + 1 s] against the same window of the run without the event.
  Stalls of 0.2 s and 1.0 s, either side of filters.dt.maxS. A restart is scored against the new epoch's reported pose.
- Kinds are compared at their defaults and at matched lag (each kind's main parameter set so that its median 90 %
  smoothing lag on the step session equals slerp's at its default). A noise-versus-lag plot sweeps each kind's main
  parameter over a decade.
- Computation: per-frame processing time (Pipeline `measure`) and Filter.step time per kind. Headline load: 17 pods
  and the phone at 60 Hz, each pod read by four absolute on-arrival channels (68 named channels), with the CPU, core
  count, OS and Node version. Computation, scheduling delay and smoothing lag are reported separately.

## 13. Rules for working in parallel

- Each worker owns the files of its row (§1) and changes no other file. Ask the lead for a change to a shared file in
  your report.
- An exported signature in a stub is fixed. Adding exports is fine.
- A test may not depend on whether the other filters are implemented yet: M3 tests use `none`, and an invalid kind
  or parameter for errors.
- Tests bind port 0 and use temporary folders, so that several can run at once.
- No `git` command that changes the repository, and no long-lived server left running.
- A number that is not from a brief, a measurement or a test is labelled `assumption` (rule 0.5).

## 14. Decisions reserved for `docs/DECISIONS.md`

| Entry | Subject |
|---|---|
| D-23 | The start-of-session answers of step 2 (Windows 11, Node 24, Max 9 installed, no hub attached, a GitHub remote) |
| D-24 | Changes to the shared types and the configuration (version 2 of this page) |
| D-25 | The sample timeline, a filter's Δt, the one-sided `ms` check and the S4 changes |
| D-26 | Calibration: the still window, where a zero is stored, registration, what a restart invalidates |
| D-27 | The channel chain, modes, defaults, resets and the pod's own stream |
| D-28 | Mapping order, the side the offset is composed on, axis frames, the branch near half a turn and after a full turn |
| D-29 | Scalar values: units, ranges, unavailable values, wrapping |
| D-30 | Control messages: grammar, validation, replies, request ids, the confirmed hub |
| D-31 | Control and determinism: the queue, `control.csv`, `control.script`, replay |
| D-32 | The filter lifecycle: the Δt range, held frames, starting again, switching |
| D-33 | One-Euro on rotations: the units of β, initialisation |
| D-34 | The Kalman filter: conventions, noise units, the gate, defaults |
| D-35 | Deadband and hold guard |
| D-36 | Rotation tools: signs, directions, degeneracy |
| D-37 | Fixed-rate output: grid, order, pose stamps, interpolation, prediction, fallback, metadata |
| D-38 | Simulator additions: steps, sequences, stalls, start counters, the truth hook |
| D-39 | How the filters are compared |
| D-40 | Milestone branches and pull requests on the GitHub remote |
