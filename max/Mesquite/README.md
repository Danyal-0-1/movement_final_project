# max/Mesquite — the Max package (S8)

Not built yet. It arrives in **M5** (brief §3.10).

The package will hold the abstractions `[mesquite.connect]`, `[mesquite.pod]`, `[mesquite.object]`,
`[mesquite.value]` and `[mesquite.calibrate]`, each with a help patcher, and four example patches.

Until then, Max can already read the bridge with nothing but built-in objects:

```
[udpreceive 9000]
|
[route /mesquite/pod/LeftHand/quat]
|
[prepend quat]
|
[jit.gl.gridshape @shape cube]      (inside a jit.world context)
```

The four numbers are x y z w in Jitter's own frame (right-handed, +Y up), so they go straight into an object's
`quat` attribute. This patch is not checked in Max yet; that check is part of M5.
