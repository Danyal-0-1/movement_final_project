# Max: the starter patch and the smoke check

This page is for whoever opens the bridge in Max for the first time. It needs no knowledge of the code. The patch is
[`max/Mesquite/patchers/bridge_starter.maxpat`](../max/Mesquite/patchers/bridge_starter.maxpat). It uses only objects
that ship with Max 9. The full Max package (abstractions, help files, examples) is milestone M5; this patch is the
step 2 smoke check that comes before it.

**Status: early version, not ready to use yet.**

- The bridge code that creates and zeroes channels (milestone M3) is still being built. Until it is on this branch,
  the channel messages answer `not implemented yet: M3`, the three markers do not move, and the demo file
  `config/scenarios/max_demo.yaml` used below does not exist.
- **Not yet opened in Max.** The connections and inlet and outlet numbers were checked by a script, and the objects
  were looked up in Max 9's reference pages and help patchers. A further review is still running. Please fill in the
  results table at the end once someone has run it.

## What the patch shows

One pod drives three **channels**. A channel is the bridge's processing chain for one object in your scene:

| Marker | Channel | What it shows |
|---|---|---|
| left, blue body | `full` | the rotation since the zero, at gain 1 |
| middle, orange body | `half` | the same rotation at gain 0.5, so every turn is half as big |
| right, grey body | `abs` | the pod's orientation as it is, before any zero |

Each marker is a flat body with three cones: **red +X (right), green +Y (up), blue +Z (toward you)**. Faint fixed
lines behind each marker show where its cones point at rest. A turn of the marker is a turn of the pod.

The **marker size** box in panel 4 makes all three markers bigger or smaller, faint lines included (0.1 to 3; presets
0.7, 1, 1.3 and 1.5). The markers sit 2.4 units apart, so above 1.5 they start to touch. Size changes nothing but the
picture: the bridge never hears about it.

The bridge does every calculation. Max only receives four numbers per channel (`x y z w`) and hands them to a
`jit.anim.node`, which turns the marker.

## Before you start

You need Node.js 20 or newer, Max 9, and this repository. In a terminal, in the `movement_final_project` folder:

```sh
npm ci              # once
npm run build       # after every git pull
node dist/src/cli.js serve --source simulate --config config/scenarios/max_demo.yaml
```

Leave that terminal open. It is the bridge, running a simulated suit. In the demo the left-hand pod holds still, then
turns +90° about X, rests, turns +90° about Y (up), rests, turns +90° about Z, rests, and loops, 3 seconds per pose.
Stop the bridge with Ctrl-C.

Only one program can listen on UDP port 9000. Close the bridge's own `check` command and any other patch that uses
9000 before you open this one.

With the real suit instead: `node dist/src/cli.js serve` (see the README for choosing the port).

## The checklist

Open the patch. A `jit.world` window opens by itself.

| # | Do | You should see | ✓ |
|---|---|---|---|
| 1 | Open the patch with the bridge running | The 3D window with three markers over a grid. Within a second the reply box shows `/mesquite/channel/create ok …` (the patch sends SET UP 0.8 s after it opens). The `abs` marker moves with the demo; `full` and `half` stay still. | ☐ |
| 2 | Wait for `abs` to rest on its faint axes, then click `/mesquite/pod/LeftHand/zero` | Reply `ok`. From now on `full` and `half` follow the pod. | ☐ |
| 3 | Watch one cycle | **+90° about X:** `full` tips forward a quarter turn (green up turns toward you), `half` an eighth. **+90° about Y:** `full` turns a quarter turn to its left seen from above (red swings away from you, blue swings to the right), `half` an eighth. **+90° about Z:** `full` rolls a quarter turn (red right swings up), `half` an eighth. | ☐ |
| 4 | Click `/mesquite/channel/half/axis-lock 0 1 0` | `half` ignores the turns about X and Z and still makes its eighth turn about Y. Click `… axis-lock off` to undo. | ☐ |
| 5 | While the pod is turned, click `/mesquite/channel/full/zero` | `full` snaps back to rest. `half` keeps its pose. When the pod returns to rest, `full` shows the opposite turn. Click `/mesquite/channel/full/zero-source pod` to undo. | ☐ |
| 6 | Click the gain presets `1.` then `2.` (they set `half`) | At `1.` `half` moves exactly like `full`. At `2.` it turns twice as far (a 90° turn becomes 180°). Click `0.5` to return. | ☐ |
| 7 | Click `/mesquite/channel/half/filter slerp 0.5` | `half` eases into each turn over about a second instead of jumping. Click `… filter none` to undo. **Needs M4.** Before M4 the reply is an error and nothing changes. | ☐ |
| 8 | Click `/mesquite/channel/half/value twist 0 1 0 -90 90 127` | The value slider and number follow `half`'s turn about up. At rest it reads 63.5; during the +90° turn about Y it reads about 95 (45° at gain 0.5). | ☐ |
| 9 | Choose another pod in the `pod` menu, e.g. `Head` | All three markers follow that pod (it swings gently in the demo), and the zero button now reads `/mesquite/pod/Head/zero`. Zero it once. | ☐ |
| 10 | Click `/mesquite/channel/list` and `/mesquite/channel/half/info` | The reply box lists `full:LeftHand:delta half:LeftHand:delta abs:LeftHand:absolute` (or the pod you chose), then `half`'s settings as JSON. | ☐ |
| 11 | Click the marker size presets `1.5`, then `0.7`, then `1.` (panel 4) | All three markers and their faint lines grow, shrink and return together. Their turns do not change. This step works even before M3. | ☐ |

## Sound: background music (panel 5)

Panel 5 plays `background_music.mp3`, which sits next to the patch, with `sfplay~` on a loop. Two pods steer it,
each by its sideways tilt X, the same value that moves its flock left and right in the 3D window:

| Pod | Controls | Tilt left (−1) | Centre (0) | Tilt right (+1) |
|---|---|---|---|---|
| LeftFoot (triangles) | stereo pan | left only | both sides full | right only |
| RightLeg (squares) | low-pass cutoff | 222 Hz (dark) | 2000 Hz | 18 kHz (open) |

- The tilt comes from a new third outlet of `[p triangles]` and `[p squares]`: the steered position minus home,
  before the wander and the smash, so the sound does not jitter. **Center movement** (panel 4) sets the centre (0).
- **Tilt range** sets the tilt X that reaches full left or right; beyond it the value is clipped to −1…+1.
- The pan is a balance law: in the centre both sides play at full level; moving right turns the left side down.
- Click **Play** (it also turns audio on). The speaker button turns audio off.
- Every number in the panel (range 1.0, cutoff 2000 Hz ×/÷ 9, resonance 0.3, 30 ms smoothing, volume 0.7) is an
  `assumption`, to tune by ear. **Not yet opened in Max.**

## The messages, exactly

What the bridge sends to Max (UDP 9000), for example at the +90° turn about Y after a zero:

```text
/mesquite/channel/full/quat  0. 0.7071 0. 0.7071          (90° about +Y)
/mesquite/channel/half/quat  0. 0.3827 0. 0.9239          (45° about +Y)
/mesquite/channel/half/value 95.25                        (after step 8)
/mesquite/channel/full/state fresh ok none none 0.012     (pod status, zero, registration, filter, age in s)
/mesquite/control/reply      /mesquite/pod/LeftHand/zero ok …
```

A quaternion is `x y z w`. A turn of angle θ about a unit axis (a, b, c) is `a·sin(θ/2) b·sin(θ/2) c·sin(θ/2) cos(θ/2)`.
The numbers go straight into a Jitter object's `quat` attribute: Jitter is right-handed with +Y up, like the bridge.

What the patch sends to the bridge (UDP 9001), every address and argument as in `docs/PROTOCOL.md`:

```text
/mesquite/channel/create full LeftHand
/mesquite/channel/create half LeftHand
/mesquite/channel/create abs LeftHand absolute
/mesquite/channel/half/gain 0.5
/mesquite/pod/LeftHand/zero
```

## Build it yourself: the five objects

```text
[udpreceive 9000]
|
[route /mesquite/channel/full/quat]
|
[prepend quat]
|
[jit.anim.node]            ← any jit.gl object connected to its left outlet turns with it
|
[jit.gl.gridshape mesquite @shape cube]    (in a patch with [jit.world mesquite @enable 1])
```

And to create the channel, from Max: `[udpsend 127.0.0.1 9001]` fed by a message box
`/mesquite/channel/create full LeftHand`, then `/mesquite/pod/LeftHand/zero`. From a terminal instead:
`node dist/src/cli.js send /mesquite/channel/create full LeftHand`.

## If something is wrong

- **Nothing moves.** Is the bridge running? Is UDP 9000 free (step "Before you start")? Did you click ZERO? `abs` moves
  without a zero; `full` and `half` do not.
- **Red boxes.** An object is missing. Every object here ships with Max 9; tell us the box text.
- **The reply box shows an error.** Its message says why (an unknown pod, a bad number). Nothing changed in the bridge.
- **The markers look mirrored or turn the wrong way.** That is exactly what this check is for: write down which turn
  (step 3) and which way. It points to the frame map or the `conjugate` setting of the pod (docs/PROTOCOL.md §1.8–1.9).

## Results (fill in after running it in Max)

| | |
|---|---|
| Who, date | |
| Max version (Max → About Max) | |
| Operating system | |
| Bridge commit (`git log -1 --oneline`) | |
| Steps 1–11 | (✓ or what you saw instead) |
| Receiver quirks | |
| Screenshot | |
