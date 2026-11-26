#!/usr/bin/env python3
"""A fake hub on a pseudo-terminal, for trying the serial path without hardware (macOS and Linux).

It plays the raw.bin of a recorded session into a pseudo-terminal at the recorded pace, and prints every byte the
bridge writes back (there should be none, except a ping you ask for).

    python3 scripts/fake_hub.py sessions/<a session>        # prints the port name, e.g. /dev/pts/3
    mesquite-bridge serve --port /dev/pts/3                  # in another terminal

This checks the bridge's real serial code (the `serialport` package). It says nothing about a real hub.
"""
import csv, os, select, sys, time, tty

if len(sys.argv) < 2:
    sys.exit(__doc__)
session = sys.argv[1]
seconds = float(sys.argv[2]) if len(sys.argv) > 2 else None

master, slave = os.openpty()
tty.setraw(slave)
print(os.ttyname(slave), flush=True)

raw = open(os.path.join(session, "raw.bin"), "rb").read()
rows = list(csv.DictReader(open(os.path.join(session, "index.csv"))))
t0_log = int(rows[0]["t_arrival_ns"])
time.sleep(2.0)  # time to start the bridge
t0 = time.monotonic()
sent = 0
written = bytearray()
for row in rows:
    due = (int(row["t_arrival_ns"]) - t0_log) / 1e9
    if seconds is not None and due > seconds:
        break
    while True:
        wait = due - (time.monotonic() - t0)
        r, _, _ = select.select([master], [], [], max(0.0, wait))
        if r:
            written += os.read(master, 4096)
        if wait <= 0:
            break
    off, n = int(row["offset"]), int(row["length"])
    if n:
        os.write(master, raw[off:off + n])
        sent += n
time.sleep(0.5)
r, _, _ = select.select([master], [], [], 0)
if r:
    written += os.read(master, 4096)
print(f"sent {sent} bytes", flush=True)
print("bridge wrote: " + (written.hex(" ").upper() if written else "(nothing)"), flush=True)
