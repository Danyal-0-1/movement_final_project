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
