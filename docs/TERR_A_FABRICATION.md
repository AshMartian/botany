# Building Terr-A in the workshop

Press **T** or tap **Terr-A** to open **Robot workshop**. Click a body part on the moving robot or choose it in the grid. Use **Colony** to reach surveys, crew and field upgrades.

The **Edge rounding** slider sits under the paint palette. Move toward **Sharp** for tighter panel corners or **Rounded** for softer contours. The reset arrow restores 100%. Edge rounding is saved with the design. Bearings and axles keep their circular profile. Selecting a shoulder, for example, opens the settings for both shoulders. Drag the background to orbit. Use the front, side and back controls to inspect the silhouette, or walk with WASD while editing.

Each of the 12 sections has one accessory socket, mirrored where applicable. Tap an accessory to fit it to the open section or drag it to another visible plate or heading. Resize it with the slider that appears. **None** removes the fitting. Use the two position sliders to travel along the part surface. Paired parts mirror one another. **Center fitting** resets only the position. The socket limits movement at edges and constrains protruding hardware near working hands.

The top palette sets hull, ceramic, frame, signal, metal and glass colors. Local hull paint also tints ceramic unless you set a local ceramic swatch. Each part has separate overrides for ceramic, frame, metal, glass, signal and the opaque body of its fitting. Only materials present on the part are visible. **Use palette** clears that part's local colors. Undo restores them together.

**Favorite** saves a snapshot under the current paint name or hex code. A number distinguishes duplicate names. **Favorites** lets you name, replace and reload designs in the same browser. A colony that has yet to earn a module temporarily equips its fallback. Loading the same favorite after the unlock restores it.

## New combinations

- For a clean continuous silhouette, try **Shell** under Waist, **Smooth** under Hips and **Seamless** under Thighs. Hip rise and depth shape the cover independently of drive width. Mix these with individual armored plates anywhere else.
- For heavier protection, combine a **Cuirass**, **Cradle** and **Block** thighs. The **Bunker** housing has a reinforced brow. The **Survey** housing adds a sensor bridge, and **Kestrel** sweeps the crown back.
- Try **Flush**, **Filters** or **Fins** on the temples. Adjust visor height, eye spacing and antenna height separately. The **Pixels** and **Orbit** lens arrays use the signal color.
- **Loop** connects two ports with one return line. **Manifold** adds a parallel line. Each end follows its own mounting surface. The saved position and size remain available when a tool is stowed.

## Shape studies

See the [articulation review](TERR_A_ARTICULATION_2026-12-27.md) for the sculpted pelvis, hinges and rendering fix, and the [contour review](TERR_A_CONTOUR_2026-12-27.md) for the earlier shells. The studies below document the earlier fabrication pass.

![Four front and rear views made with the workshop](terr-a/machined.jpg)

[Earlier workshop gallery](terr-a/fabrication.jpg) for comparison. The front and back views use the same control values as the earlier captures.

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

The workshop projects each fitting onto the selected plate's triangles after applying the current proportions and equipment. It checks the footprint, reduces overhang on narrow plates, follows the surface slope in two directions and seats the ends of handles separately. A two-handed grip temporarily clears hand sockets and limits protruding cuffs and chest spikes. Saved sizes and accessory choices stay intact.

The four opaque finishes share one 1024 × 1024 mipmapped detail tile. [MapSynth](https://github.com/xirtus/Mapsynth/tree/8b407c5f54c63415d3c180255ff3d35b8b10f9b9) provides brushed steel, clay and noise functions at bake time. Red stores the dirt mask, blue stores grain and roughness, and alpha and green encode the tangent normal. Pits and scuffs affect both surface relief and the exposed metal mask. Wear controls the strength of the relief and paint damage. The hull can use six 512 × 512 normal maps. Other opaque parts use the satin normal. UVs follow the plates through motion, with separate vertices for caps and wrap seams.

The detail PNG grew from 897,783 to 2,894,270 bytes, about 5.33 MiB of GPU storage including RGBA mipmaps. The six finish PNGs total 791,252 bytes before bundling. Mobile GPU cost remains unmeasured.

To regenerate the textures from the project root, use Rust with the checked-in lockfile and Node 22 or newer. The regular game build reads the PNGs directly.

```sh
cargo run --release --locked --manifest-path scripts/terr-a-material/Cargo.toml
node scripts/build-terr-a-finishes.mjs
```

## Motion and fit audit

![Pickaxe, shovel, two views of a landing roll and a narrow running chassis](terr-a/motion-fit.jpg)

Each row runs left to right. The first two show a two-handed windup, contact and recovery. The third and fourth show separate rolls with the same wide, shovel-equipped body. The front view separates the shovel blade from the shins where they overlap in projection from the side. The final row shows the narrow running frame. These are game captures with a controlled camera. Separate gameplay tests check that tools reach the target before inventory changes.

The initial sweep found forearms entering the chest, folded legs entering the torso and hands crossing shin guards. The revised stroke brings the shoulders forward and adapts grip spacing to arm span. The roll spreads the elbows before folding the legs. The knee rivets now follow the hub radius, and the Saber toe stays above the sole.

[The motion audit](../scripts/audit-terr-a-motion.mjs) loads the actual rig and samples four extreme and mixed bodies. Nine rotations of the accessory list exercise every option in every socket at a requested 135% size. Each body carries impact armor and either folded wings or a jetpack. The second pass uses the new shell options and opposing maximum travel offsets. Each of the 36 combinations per pass runs and rolls with free hands, a pickaxe and a shovel, then swings both tools. Each motion has 16 samples on a synthetic incline.

- All 9,216 sampled poses passed. Maximum measured off-axis grip error was 0.46 mm and maximum closest approach error at impact was 0.89 mm. Minimum vertical roll clearance was 12 mm.
- The check tests vertices against selected nonadjacent body volumes using signed triangle crossings at least 4 mm either side along the target's bind-space Z axis. It can miss grazing contact, edge-only intersections and collisions between samples. Adjacent bearing and seam contact is intentional.
- A local browser run on the frozen automation UI r2 source with the Terr-A changes applied passed all 16 workshop, fabrication, equipment and strike cases. These include uphill, downhill and cross-slope hits, a 12 m fall and a wall brace. All four pictured builds stayed below 45,000 triangles across six skinned layers.

One early rear capture of the tapered white build appeared to lose the dark frame. Twelve more front and back turns showed all six layers drawing. The fabrication test now checks per-layer render callbacks throughout the camera turn. The [follow-up](TERR_A_ARTICULATION_2026-12-27.md) reproduces the issue and adds pixel checks. These callbacks measure submissions and cannot prove every pixel rendered correctly.

### Comparison with the four reference designs

The orange body now shows chipped panels, tread and a cooler with return hoses. The olive body has deeper vents and layered guards. Both retain stronger directional brushing and simpler exposed elbow and hip mechanisms than the references. The two white builds separate through the collar, waist, back and ankle contours. Their limbs still look more alike than those in the reference pair, particularly in silhouette. The four designs remain combinations of individual workshop settings.

## Verification

```sh
npx vitest run src/tests/features/TerrA.spec.ts src/tests/features/Equipment.spec.ts
npx vite-node scripts/audit-terr-a-motion.mjs
npx vite-node scripts/audit-terr-a-motion.mjs --offsets
npx playwright test robot-workshop.spec.ts robot-fabrication.spec.ts field-equipment.spec.ts tool-strikes.spec.ts two-handed.spec.ts
TRIALS=3 node scripts/profile-terr-a.mjs 'http://localhost:4173/?quality=low' 'http://localhost:4174/?quality=low'
```

### Earlier production measurements for terra-fabrication-20261227-r1

Three runs per build alternated the execution order on the same Chromium host. Each used a fresh colony, a 1280 × 780 viewport, low quality, an 853 × 520 drawing buffer and the rear view at the build's default distance. The script samples 100 idle frames and 50 input events per slider. Times below are medians of the three per-run statistics, in milliseconds. Edit time includes input dispatch and the reactive update. Frame intervals measure browser presentation cadence separately.

| Operation                         | Previous median | New median | Previous p95 | New p95 |
| --------------------------------- | --------------: | ---------: | -----------: | ------: |
| Idle frame interval               |            16.7 |       16.7 |         16.8 |    16.7 |
| Chest width edit                  |            10.0 |        7.9 |         12.2 |     9.7 |
| Frame interval during width edits |            16.7 |       16.7 |         16.7 |    16.8 |
| Dust edit                         |            10.3 |        1.4 |         13.1 |     1.8 |
| Frame interval during dust edits  |            16.7 |       16.7 |         16.8 |    16.7 |

The previous release was `automation-ui-command-20261227-r1`. The default character grew from 17,476 to 26,600 triangles and from 9,535 to 15,094 vertices. Both builds used six skinned layers and six materials. The detail texture adds 897,783 bytes to the initial transfer and about 1.33 MiB of RGBA storage with mipmaps. Character texture, mesh and material counts and total scene geometry counts returned to their starting values in each run. These desktop results do not establish a mobile GPU budget.

### Earlier walking checks

![Walking at six phases on a narrow frame, a large frame and a narrow chest with large limbs](terr-a/walking.jpg)

The walking audit sampled 24 phases from the front and side on five sets of proportions. All 240 samples drew the six skinned layers and passed the knee direction check. The lowest sole vertex ranged from 0.7 mm below the sampled terrain to 27.4 mm above it as the feet rolled through the stride. These measurements are for the audited terrain and stride, including crossover between steps.

```sh
node scripts/audit-terr-a.mjs 'http://localhost:4173/?quality=low' test-results/terr-a
```
