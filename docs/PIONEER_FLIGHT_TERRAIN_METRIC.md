# Pioneer flight terrain metric

Flight physics uses planet-centred metres in a fixed launch tangent basis. Native terrain,
colony geometry and saved addresses retain their existing units. A new flight environment
explicitly saves `metresPerSceneUnit = k`, normally `2π × planet.radius / planet.addressWidth`;
the profile may override this through `sceneMetresPerUnit`. Legacy airborne environments
without the field retain their original 1:1 mapping.

For a new frame, a native anchor `a` becomes physical `a × k`, and
`frameRadius = planet.radius + k × a.y`. Babylon positions and velocities are physical local
values divided by `k`. A native height `h` has physical radius `R + k × h` and render radius
`R/k + h`. These conversions are uniform, including Y; no altitude-dependent scale or
geographic warp is applied. Reframing must preserve planet-centred position and velocity.
The shuttle model retains its native gameplay size, so its model dimensions are not an
assertion of a real spacecraft's physical dimensions. Saved colonies are not rescaled.

The global coarse mesh uses the shared 1152×576 Mars overview and native game heights,
without the atlas's exaggerated relief. Fine chunks remain landing/contact authority.
`await planetScene.prepareOverview()` loads coarse heights without enabling the globe,
stars, fog changes or camera movement. It resolves false on failure, disposal, stale data
or a 10-second timeout. Callers must check the result and cannot infer safe touchdown from
coarse heights: small ridges, structures and excavated surfaces require native checks.

## Remaining chart distortion

Uniform scaling resolves the baseline circumference mismatch at the equator, but does
not make a legacy equirectangular raster chart an exact spherical tangent chart. At zero
height, an infinitesimal longitude address step has native globe east distance
`cos(latitude) × dx`; the legacy raster patch renders that step as `dx`. Thus at 45°,
the globe represents 70.7% of the raster east spacing; at 60°, 50%. Latitude spacing matches
at the equator under the default width/height ratio. Curvature adds a second-order sag
of approximately `distance² / (2 × renderRadius)` even near the equator.

Polar azimuthal equidistant charts preserve radial distance from the pole, not all
tangential distances away from it. Exact globe-to-fine alignment everywhere would require
explicitly projecting native terrain vertices and anchored site locations into one
geographic tangent frame, while carefully retaining construction footprints, foundations
and edited terrain support. The present implementation does not provide that projection;
high-latitude coarse/fine alignment must not be described as exact or fully seamless.
