# Worklog

Close your eyes. A builder leaves a note on the bench at the end of each day: what was built, how it was checked,
what is still open. This file is those notes, one per milestone, newest last.

---

## Session 1 — 2026-11-25 — the foundation (M0, M1, M2)

Where it ran: a cloud Linux workspace, Node 22, no USB port, no Max. See decision D-01.

### M0 — layout, CI, core, encoder, golden vectors

**Done**
- Saved the brief unchanged as `docs/brief/BRIDGE_BRIEF.md`; wrote `CLAUDE.md` with the rules of §0.
- The repository layout of brief §1.2, with every folder in place.
- CI (`.github/workflows/ci.yml`): lint, type-check, tests and build, on Linux, macOS and Windows, Node 20 and 22.
- S0: shared types (§1.4), quaternion mathematics (§4), clocks, the configuration loader with
  `config/default.yaml`, a seeded random generator.
- The encoder of §2.2 and §2.3, and the golden vectors as `test/fixtures/golden.hex`.

**Tested** (33 tests)
- The four golden vectors encode exactly; ping encodes as `AA 55 FC 02 00 02`.
- Truncation toward zero (−0.5 → −16383).
- The encoder refuses every command but ping and reboot.
- The quaternion conventions: Hamilton, right-handed, a ⊗ b applies b first, inverse = conjugate, shortest arc,
  log/exp near zero, twist and swing.
- Every default in `config/default.yaml` against the numbers of the brief.

**Open**
- CI has not run: there is no remote repository yet. The same commands pass locally.

### M1 — parser, simulator, replay, recorder, pod state

**Done**
- S3: the parser, exactly by the rules of §2.2, with a counter for everything it drops.
- S1: the simulator (§3.9) with the truth it plants, and replay.
- S2: the recorder (`meta.json`, `raw.bin`, `index.csv`, `frames.csv`, `summary.json`).
- S4: held frames, loss, restart detection, status, health.

**Tested** (86 more tests; 119 in all)
- Every parser case of brief §6, including records split across chunks at every possible byte boundary.
- simulate → record → replay gives identical chunks; → parse gives identical records.
- A crashed session (index cut mid-row) replays up to its last complete chunk.
- On simulated streams with known truth, S4 finds exactly the planted held frames and lost packets, and every
  planted restart once; wraps of `count` and `ms` are not taken for restarts (2200 s, `count` wraps).
- The simulator reproduces §2.8: after a restart the orientation is identity, the heading is re-zeroed, and the
  tilt error decays with τ = 4.7 s (60° → 22° at 4.7 s → under 2.1° at 16 s).

**Found on the way**
- **Held frames.** With a regular 55 Hz sensor and a 32 Hz radio there are no held frames at all; the brief expects
  some. The simulator got a `sensorDropout` setting to make them. Decision D-09; a question for Danyal.
- **The buffer rule.** Read literally, rule 4 loses frames from a single read larger than 4096 bytes. The parser
  follows the rule; the serial source passes large reads on in pieces. Decision D-07.
- **One corrupt packet** would have looked like a restart, because the 16-byte frame has no checksum. The restart
  rule got a second step. Decision D-11.

**Open**
- All restart thresholds are assumptions until checked on the suit.
