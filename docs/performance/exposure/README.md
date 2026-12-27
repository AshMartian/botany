# Weathering the district

[Open the 4K district view](district.jpg) · [Building guide](../decks/README.md)

Open [index.html](index.html) locally and drag the divider, or focus it and use the arrow keys. Each pair uses the same saved district and camera position. The survey camera hides the interface and the moving shuttle so the road stays visible.

| View | Before | Weathered |
| --- | --- | --- |
| Shuttle road | ![Plain road](before/paving.jpg) | ![Fractures crossing the stripe and dust along the kerbs](paving.jpg) |
| Street entrance | ![Original door and panels](before/gate.jpg) | ![Dust at the base and rust along damaged seams](gate.jpg) |
| Tube frame | ![Original collar](before/coupler.jpg) | ![Weathered hoops and sill](coupler.jpg) |
| Crossing | ![Original interior](before/glass.jpg) | ![Dust around the ribs with clear sightlines through the glass](glass.jpg) |

## In the game

Select **Perf → Rendering quality → Balanced** or **High** in WebGL. Low keeps the base materials. The custom weathering shader is disabled on WebGPU.

The district shares a 512 × 512 procedural texture for oxidation, runoff, grit and fractures. Rust and cracks stay fixed on the surface as the camera moves. Dust builds up and clears gradually with local conditions. Road markings and pavement share fracture coordinates. The wheel paths stay clearer than the edges. These finishes have no effect on building health or repair costs.

## Checks

In Chromium with WebGL, we reduced each frame to 160 × 100 and sampled a 60 × 52 patch of road with the camera still. Across 34 consecutive frame pairs, the largest mean absolute change was below 0.01 on a 0–255 RGB scale. This check can miss fine shimmer visible at full resolution. During a separate controlled increase in atmospheric dust, the dust amount rose smoothly over 143 frames. The 3840 × 2160 overview uses the saved district’s own weather.

The automated checks cover every registered building’s procedural model, shared texture use, dust response at different frame rates, route geometry and switching quality. The close-ups sample the district above. They do not cover every model or device.
