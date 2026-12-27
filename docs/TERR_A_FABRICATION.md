# Building Terr-A in the workshop

Press **T**, open **Robot workshop** and click or tap the moving robot. Selecting a shoulder, for example, opens the settings for both shoulders. Drag the background to orbit. Use the front, side and back controls to inspect the silhouette, or walk with WASD while editing.

Each of the 12 sections has one accessory socket, mirrored where applicable. Tap an accessory to fit it to the open section or drag it to another visible plate or heading. Resize it with the slider that appears. **None** removes the fitting. Local paint replaces that section's hull and ceramic colors. **Use palette** restores inheritance. Signal lights, bearings and glass keep their separate finishes.

**Favorite** saves a snapshot under the current paint name or hex code. A number distinguishes duplicate names. **Favorites** lets you name, replace and reload designs in the same browser. A colony that has yet to earn a module temporarily equips its fallback. Loading the same favorite after the unlock restores it.

## Shape studies

![Four front and rear views made with the workshop](terr-a/fabrication.jpg)

All four studies start in a new level-one colony. The exact input values are in [the browser checks](../tests/e2e/robot-fabrication.spec.ts). The game has no list of builds. Each row describes independent changes you can mix with the others.

| Study      | Head and torso                                                  | Arms and legs                                                                                  | Rear and finish                                                            |
| ---------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Industrial | Cowl, dual antenna, goggles and lenses. Cuirass over bellows.   | Guard caps with lamps, exposed struts, fluted bracers and cleats.                              | Cooler with vent, orange hull, darker local plates, 67% dust and 58% wear. |
| Ceramic    | Dome, screen and Joy. Keel over articulated lamellae.           | Petal caps at 119% coverage, fluted bracers and streamlined thighs.                            | Fairing, cream hull and 9% wear.                                           |
| Tapered    | Cutaway, single antenna, Arc chest at 85% width, corset at 78%. | Arms at 80%, small knee and elbow hubs, tapered shins and Saber toes.                          | Vertebrae, ceramic hull and 4% wear.                                       |
| Reinforced | Cuirass at 130% width and depth, high hip cradle.               | Mantle shoulders with raised handles, box sleeves, gauntlets, vented thighs and Bulwark shins. | Intake with exhaust pipes, olive paint, low polish and 47% wear.           |

## How it works

The procedural geometry shares the live skeleton. Cross sections, bevels and swept paths are built in bind space. Lateral sockets travel with the animation tracks. Surface tags survive UV splits, so the picker can resolve the nearest skinned triangle on release without making the character block the terrain ray. Fittings snap to the selected region before shoulder roll is applied. They follow their parent joint through the animation.

The rig and its limb lengths are fixed. The controls change plate proportions, socket spacing and coverage. Accessories are cosmetic, and a held tool takes priority over workshop hand modules. The overlap inside bearings and plate seams is intentional. The workshop does not run a collision simulation between every possible combination of attachments in every pose.

The game ships one 512 × 512 mipmapped RGBA detail tile for opaque surfaces. [MapSynth](https://github.com/xirtus/Mapsynth/tree/8b407c5f54c63415d3c180255ff3d35b8b10f9b9) provides brushed steel, clay and noise functions at bake time. Red stores the dirt mask, blue stores grain and roughness, and alpha and green encode the tangent normal. Dust, exposed metal and polish are evaluated in the material. Painting updates vertex color buffers. Shape edits reuse mesh buffers while the indices and rigid joints match.

To regenerate the texture from the project root, use Rust with the checked-in lockfile. The regular game build reads the PNG directly.

```sh
cargo run --release --locked --manifest-path scripts/terr-a-material/Cargo.toml
```

## Verification

```sh
npx vitest run src/tests/features/TerrA.spec.ts
npx playwright test robot-workshop.spec.ts robot-fabrication.spec.ts
TRIALS=3 node scripts/profile-terr-a.mjs 'http://localhost:4173/?quality=low' 'http://localhost:4174/?quality=low'
```

### Production measurements

Three runs per build alternated the execution order on the same Chromium host. Each used a fresh colony, a 1280 × 780 viewport, low quality, an 853 × 520 drawing buffer and the rear view at the build's default distance. The script samples 100 idle frames and 50 input events per slider. Times below are medians of the three per-run statistics, in milliseconds. Edit time includes input dispatch and the reactive update. Frame intervals measure browser presentation cadence separately.

| Operation                         | Previous median | New median | Previous p95 | New p95 |
| --------------------------------- | --------------: | ---------: | -----------: | ------: |
| Idle frame interval               |            16.7 |       16.7 |         16.8 |    16.7 |
| Chest width edit                  |            10.0 |        7.9 |         12.2 |     9.7 |
| Frame interval during width edits |            16.7 |       16.7 |         16.7 |    16.8 |
| Dust edit                         |            10.3 |        1.4 |         13.1 |     1.8 |
| Frame interval during dust edits  |            16.7 |       16.7 |         16.8 |    16.7 |

The previous release was `automation-ui-command-20261227-r1`. The default character grew from 17,476 to 26,600 triangles and from 9,535 to 15,094 vertices. Both builds used six skinned layers and six materials. The detail texture adds 897,783 bytes to the initial transfer and about 1.33 MiB of RGBA storage with mipmaps. Character texture, mesh and material counts and total scene geometry counts returned to their starting values in each run. These desktop results do not establish a mobile GPU budget.

### Motion checks

![Walking at six phases on a narrow frame, a large frame and a narrow chest with large limbs](terr-a/walking.jpg)

The walking audit sampled 24 phases from the front and side on five sets of proportions. All 240 samples drew the six skinned layers and passed the knee direction check. The lowest sole vertex ranged from 0.7 mm below the sampled terrain to 27.4 mm above it as the feet rolled through the stride. These measurements are for the audited terrain and stride, including crossover between steps.

```sh
node scripts/audit-terr-a.mjs 'http://localhost:4173/?quality=low' test-results/terr-a
```
