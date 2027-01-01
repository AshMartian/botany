# Terr-C animation critique

Independent read-only reviewer: `/root/mine_ui_audit`; root remains the gameplay owner. Verdict: **Revise animation quality**, separate from the shipped mine mechanics/UI acceptance. Retained trials prove first-bench movement and pause/reload custody, not convincing deep-mine animation.

Evidence: `/mnt/sammy/qa/terr-c-autonomous-mine/colony/`. Public-r1 video at 48–60 seconds shows repeated arm sweep/return; 124–131 seconds holds then resumes. Desktop-r10's autonomous-advance screenshot/report at 529.881 seconds records the first 2.5 m advance with hopper 4/8; ramp-r1 at 1496.982 seconds has hopper 2/8. Recovery-touch-r6 at report 326–355 seconds establishes recall, exact refund, retirement and reload custody. Video and report timestamps use different origins.

| Phase | Finding | Next repair and acceptance |
| --- | --- | --- |
| Prepare/tool selection | Source: immediate arm/auger visibility switch; no stow/deploy handoff | One safe-stroke → stow → deploy controller. Observe bucket→drill→bucket, rejected switches and interruptions without losing accepted load. |
| Contact | Existing lowest-steel-profile IK is a sound basis. Close tooth, wall and boom/chassis clearance are unverified by high outlined views | Unselected side/front closeups through two strokes; validate swept steel clearance, including hopper return. |
| Cut/debris | Bucket load and discharge render; cut-face dirt does not. Column cut and dragging presentation need closer correspondence | Bounded soil/dust burst from the accepted cut region and actual removed volume. Sparks only for appropriate hard material. Particles award nothing. |
| Loaded recovery | Prior committed scoop is carried; first use invents no load. Pickup itself is abrupt | Receipt-aligned gradual pickup, then retain accepted quantity through lift/pause. |
| Travel | Source: last working arm pose freezes instead of stowing; root heading is assigned instantly; track geometry is static | Compact travel pose, bounded quaternion turn and tracks driven by actual distance; grounded travel dust. |
| Unload | Source: hopper transfer occurs immediately, with no gate/chute motion or visible 0–8 fill | Quantitative fill plus one unload stage at receiving port, aligned with transfer receipts; test partial/full destinations and landing/home variants. |
| Pause/reload/cadence | Pause/resume observed, resources persist. Sub-tick pose continuity on reload unverified. Low condition is applied twice to visual work rate | Apply condition once; reconstruct stage/receipt pose; stop effects without losing load. Test 100/24/0 condition, reduced power/frame rate and reload in every phase. |

Primary source locations: `src/services/MachineActivityService.ts`, `src/models/building/BackhoeRig.ts`, `src/models/terrain/BackhoeMotion.ts`, `src/services/BackhoeSoilView.ts`, `src/models/building/OreRig.ts`, `src/models/machines/TerrCLocal.ts`, `src/services/MineLiftView.ts`. Printer/refinery/pump `ProductionAnimation` is a separate mechanism.

Review process: inspect rendered footage before code; split motion into the phases above; compare pose/contact/effects with authoritative receipts and held quantity; identify demonstrated defects separately from hypotheses; repair the smallest causal mismatch; record matched-camera normal-input trials and reload at each stage. The strongest next animation milestone is one convincing bucket stroke → stow → travel → physical unload. Then observe one complete spiral lap and landing return before judging underground animation quality. No new control pane is warranted. Keep the current Drive modes and concise status/hopper feedback; remove selection outlines only while collecting close visual evidence.

This audit records gaps; the solar-petal change does not claim to repair these Terr-C animations.
