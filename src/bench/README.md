# src/bench — the sensor test bench (S8)

Not built yet. It arrives in **M6** (brief §3.8).

The test bench measures what the sensor chip's fusion does, using only the stream: drift, restarts, freshness and
loss. Each recipe (`static`, `box`, `restart`, `turns`, `health`) prints instructions for the operator, records a
session, and writes a report in Markdown and CSV.

What it will build on, all present and tested now:

- sessions on disk (`src/log/`), and replay (`src/sources/replay.ts`);
- per-pod health: packets/s, unique samples/s, held %, loss %, restarts (`src/state/`);
- the simulator, which plants known drift, loss and restarts (`src/sources/simulator.ts`), so that the bench can be
  shown to recover them (brief §6).

Heading is the twist about up: ψ = 2·atan2(q_z, q_w) in the pod frame, unwrapped over time (`twistAngle` in
`src/core/quat.ts`).
