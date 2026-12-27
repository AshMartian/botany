# Terraform Together · Field study

[Open the viewer](index.html) · [Watch the 18-second film](district.mp4) · [Open the full-resolution freight frame](freight.png)

The settlement runs inside the playable Babylon.js scene. The ten gallery stills come from Chromium on the High preset at 3840 × 2160. The freight frame is lossless. The remaining selections are high-quality JPEG exports. The separate [concept painting](concept.png) was generated with the built-in ImageGen tool using [this prompt](prompt.md). It guided the architecture and lighting. It is outside the game assets.

![Freight and ore processing district](freight.png)

## What to inspect

- **Ore plant and Airlock** — Compare the return duct, separator cones, ribbed loading door, docked freight, braced walls and thinner work lights. The freight props and tire marks are visual details. Production still runs through the existing workcells, queues and conveyors.
- **Transit** — Watch one shuttle decelerate into its stop. Both ends have lamps and buffers. The suspension follows a slope measured between the axles. Each pair of bridge braces meets the support collar.
- **District** — The atmospheric veil joins the streamed ground to a procedural distant skyline. Look at the deck setbacks, shaded glass, scattered occupied rooms and the light between structures.
- **Grove** — Look across the crown edges against the sky and then down the timber path. Foliage uses seeded sprays with alpha cutouts. The perimeter seal leaves the entrance open. The new grove camera sits a little farther inside the portal.
- **Ice vent** — The spawner adds one test resource after the other views. There was no vent at this landing point. The water stays level over a tilted rim. A moving viewpoint refreshes the near reflection while a static view can reuse it.
- **Landing** — The normal player camera, before restoring a city. The loose stone clusters, dust and ground shading are procedural. The display resolution and HUD scale differ from the earlier build.

Use **Compare** on District, Ore plant, Airlock, Grove or Landing. Drag the divider or use the arrow keys. The left image is the earlier 1280 × 720 game capture. Weather, traffic and simulation time advance between captures. The comparison shows design changes and cannot isolate resolution or performance gains.

## Visual references and texture credits

The [earlier surface audit](../GRAPHICS_2026-12-25.md) and [Game Development notebook](https://app.notion.com/p/43ce625817a5812688c7dee230013a52) informed the checks for scale, material response, contacts and motion.

NASA's [Murray Buttes panorama](https://science.nasa.gov/svs/rovers-panorama-of-entrance-to-murray-buttes-on-mars-4/) and [closer outcrop view](https://science.nasa.gov/photojournal/farewell-to-murray-buttes-image-2/) informed the pale atmospheric falloff, uneven beds and rocky shoulders. The [Metso Nordplant brochure](https://www.metso.com/globalassets/saleshub/documents---episerver/lr_metso_nordplant_brochure_3886-02-19-en-agg_210x280.pdf?r=3) informed service platforms, support spacing, safety colors and the separation of processing equipment from the shell.

Two CC0 diffuse maps by Rob Tuytel come from Poly Haven under its [asset license](https://polyhaven.com/license). The local files are unmodified 1K JPEGs renamed for the terrain library. The material rotates, remixes and tints them at runtime.

| Local file in `public/resources/graphics/textures/mars` | Asset | Download |
| --- | --- | --- |
| `dry_ground_rocks.jpg` | [Dry Ground Rocks](https://polyhaven.com/a/dry_ground_rocks) | [Diffuse](https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/dry_ground_rocks/dry_ground_rocks_diff_1k.jpg) |
| `terrain_red_01.jpg` | [Terrain Red 01](https://polyhaven.com/a/terrain_red_01) | [Diffuse](https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/terrain_red_01/terrain_red_01_diff_1k.jpg) |

## Reproduce

Start the Vite dev server on port 5173. The driver uses a fresh browser profile and the existing local city fixture. It sets the weather phase, restores a save with 268 structures and 232 residents and checks 11 links, 11 shuttles and 24 commuters. It leaves ordinary camera and HUD behavior in place for Landing and Street. The remaining views use a survey camera with the HUD hidden.

```sh
export FIELD_REVIEW=1 FIELD_VULKAN=1
export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser
FIELD_WIDTH=1280 FIELD_FRAMES=9 node scripts/qa/mature-colony.mjs http://127.0.0.1:5173 test-results/field-motion city
FIELD_WIDTH=3840 node scripts/qa/mature-colony.mjs http://127.0.0.1:5173 test-results/field-4k city
FIELD_WIDTH=1920 FIELD_TAKE=72 FIELD_SHOTS=district,crossing,shuttle,canopy,vent,freight node scripts/qa/mature-colony.mjs http://127.0.0.1:5173 test-results/field-film city
```

The executable path and Vulkan flag reflect this Linux workstation. Omit the flag for the driver's regular graphics backend. The live sampler records frame IDs and timestamps after render. PNG readback adds latency. For the separate film export, the driver advances the render clock by 1/24 second per frame, moves the actual camera through the scene and saves JPEG frames. The six shots run in the order listed in the film command, 72 frames each, with hard cuts. The film is silent. No generated intermediate frames or image warps are used.

To assemble the 1080p take with FFmpeg and NVIDIA encoding, run this in Bash from the repository root. The output stays in the test directory.

```bash
cd test-results/field-film
cat {district,crossing,shuttle,canopy,vent,freight}-take-{000..071}.jpg |
  ffmpeg -framerate 24 -f image2pipe -vcodec mjpeg -i - \
    -vf 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p' \
    -color_primaries bt709 -colorspace bt709 -color_trc bt709 -an \
    -c:v h264_nvenc -cq 16 -rc vbr -b:v 0 -preset p6 -movflags +faststart district.mp4
```

## Review and measurements

The independent art review found a free end on each skywalk brace pair, an overrun at the dome stop, empty loading areas, bright beacons, exposed roots across the path, and jets that looked rigid. The second pass corrected the brace orientation, increased stopping clearances, recessed the dock, added a freight cradle, reduced ordinary halos, rebuilt the grove entrance and varied the exhaust with thrust. The terrain loader now fills the nearest complete rings first. A shared sky shader closes the distant edge of the streamed map.

The [captured measurements](checks.json) include consecutive render IDs, source-frame checks and four live samples. The two warm runs used 9.8 seconds after restoration, 4.5 seconds after each camera cut and 8.5 seconds of sampling per view. Reproduce them with the server and environment above.

```sh
FIELD_WIDTH=1280 FIELD_TIMINGS=1 node scripts/qa/mature-colony.mjs http://127.0.0.1:5173 test-results/field-timings city
```

| High at 1280 × 720, RTX 3060 | Warm run 1 | Warm run 2 | 95th percentile frame time, run 2 | Median GPU time, run 2 |
| --- | ---: | ---: | ---: | ---: |
| Aerial survey | 32.8 fps | 33.2 fps | 49.9 ms | 4.95 ms |
| Ore plant | 27.9 fps | 28.9 fps | 50.0 ms | 6.23 ms |
| Inside grove | 37.7 fps | 31.7 fps | 50.0 ms | 3.25 ms |

This was a shared Linux workstation running headless Chromium through Vulkan. The 60 fps High target remains unmet in this fixture. Two shorter runs with less settling time ranged from 5.5 to 33.4 fps, including a stall in the grove. Host load varied. These samples do not isolate the cause or establish a speedup. The 4K photos and the fixed-step movie serve as visual checks only.

- Sampled consecutive engine renders of freight, shuttle, canopy and vent. Compared 426 adjacent source-frame pairs in the film, excluding five intentional cuts. No exact repeats. The largest change in whole-frame mean luma was under 0.32 on an 8-bit scale. Inspected the encoded first, middle, adjacent and last frames of each shot. Local shimmer can still occur at leaf cutouts and thin rails.
- Checked close and wide zoom, forward movement, construction mode and the Balanced to High switch. Two paid factory scenarios covered conveyor transfer, wire production, switches, paused cargo and reload. The district fixture and QA vent are separate from player saves.
- The full unit suite reported 965 passes across 170 files, with two opt-in excavation stress cases skipped. TypeScript and the production build passed. Vite reported large bundles and a browser externalization warning in the existing manifold dependency.
- In the measured sample, a tower used 8,076 triangles, the equipped factory shell and its fittings used 9,610, and the grove used 38,254. The grove still shows angular trunk junctions at macro scale. The pool is a small shader-driven film with one bounded reflection. The distant relief is atmospheric scenery. The near field uses streamed terrain.

## Disconnected terrain reload

The [first phone-sized capture](before/offline.png) exposed a broken restore. Timed-out elevation requests left a saved district suspended over generated ground. The game now retries a timeout once and keeps up to 64 validated, unedited base tiles in Cache Storage, about 2 MiB of height data. It assumes the source tiles are immutable within the cache version. Excavation edits stay in the existing save system.

The [repeat capture](offline.png) used Chromium touch emulation at 844 × 390 on Low. The test delays the first tile for six seconds, verifies a retry, waits for the nine nearby tiles to be stored, then blocks every terrain request during reload. [All 268 building sites and five ground probes](recovery.json) retained identical elevations, with zero terrain fallbacks. Only the height server was disconnected. This does not test a complete offline launch or physical phone performance.

The normal survey begins at a four-tile corner. On one run there, a shift in the streaming area requested three previously unseen tiles to the west, which fell back to generated ground. The repeatable test starts eight metres inside the tile on both axes to keep the same ring in view. A first visit without network access, a new area or an evicted cache can still show generated ground.

```sh
FIELD_RECOVERY=1 QUALITY=low FIELD_SHOTS=freight,district,canopy,vent node scripts/qa/mature-colony.mjs http://127.0.0.1:5173 test-results/field-recovery city
```
