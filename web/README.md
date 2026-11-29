# web — the local dashboard (S8)

Not built yet. It arrives in **M7** (brief §3.11).

A page served by the bridge on localhost: every pod as a small 3D axes gizmo with its status, rate and battery;
every channel's filter with live controls; the test bench. It will read `ws://localhost:8765/frames`, which works
now, and use a pinned local copy of three.js so that it works offline.
