# Machine animation references and selection

Checked January 1, 2027, for the repository [machine-animation skill](../../.agents/skills/machine-animation/SKILL.md). This is original project guidance informed by the sources below; it does not vendor their scripts, rigs, models or prose.

## Notion provenance

The connected Notion tools located and fetched **[Game Development](https://app.notion.com/p/43ce625817a5812688c7dee230013a52?pvs=204)**, page ID `43ce6258-17a5-8126-88c7-dee230013a52`, under Research. The returned last edit was December 25, 2026, at 23:30:29.520 UTC; Notion marked its verification state `unverified`. The returned body included the resource tables and source-post section through its closing page marker. Truncation and unknown-block counts were not supplied, and no omitted-subtree notice appeared. Coverage is the returned page, not all descendants or linked discussions.

The page links conceptual-smooth-rigging, Game Programming Patterns, Effekseer, RenderDoc, Kimodo and GameDev Craft. Relevant primary pages were read separately rather than treating bookmark descriptions or social-post claims as verified capabilities. The canonical checkout's untracked `docs/RESOURCE_LINKS.md` was a discovery aid and was not modified or used as sole proof of live Notion alignment.

## Selected references

| Primary reference | Verified point | Application here |
| --- | --- | --- |
| [Conceptual Smooth Rigging skill](https://github.com/gokayfem/conceptual-smooth-rigging/blob/main/skills/conceptual-smooth-rigging/SKILL.md) | Its scope includes articulated objects; it separates evidence sources and uses a demanding interaction plus continuous revealing views. | Inspect the complete machine action and distinguish technical checks from visual judgment. Derive mechanism-specific constraints instead of importing a humanoid recipe. |
| [Directional contact guide](https://github.com/gokayfem/conceptual-smooth-rigging/blob/main/skills/conceptual-smooth-rigging/references/gliding.md) | Contact-location migration differs from motion of the same material point; signed direction and accumulated motion answer different questions. | Track fixed bucket tooth vertices, not a changing minimum or controller origin. A scoop-direction test needs an independent expected direction and a negative control. |
| [Rig/environment interaction guide](https://github.com/gokayfem/conceptual-smooth-rigging/blob/main/skills/conceptual-smooth-rigging/references/interaction.md) | Contact frames, finite supports, transition samples and evaluated geometry reveal errors hidden by endpoints or one camera. | Re-derive the relationship using Babylon's actual coordinate convention and the excavated surface. Check tool, lip and receiver clearance through transitions. |
| [Game Programming Patterns: State, author's source](https://github.com/munificent/game-programming-patterns/blob/master/book/state.markdown) | Entry/exit actions centralize responsibilities at transitions; state machines also have complexity limits. | Keep a small requested-tool/active-tool/phase model, with explicit pending, safe switch, stow, deploy and interruption behavior. Avoid disconnected visibility flags and duplicate setup. |
| [Effekseer](https://effekseer.github.io/en/) | The project provides a particle authoring tool and runtimes, including WebGL. | A future effect-authoring option if existing Babylon particles are insufficient. No new runtime is selected for Terr-C merely because the bookmark exists. |
| [RenderDoc, official repository](https://github.com/baldurk/renderdoc) | A frame-capture graphics debugger; its listed APIs/platforms are specific. | Optional investigation of this game's submissions. Do not infer physical Safari performance or assume capture support for every device. |
| [Kimodo, official repository](https://github.com/nv-tlabs/kimodo) | Describes human/robot skeleton motion generation with text and kinematic constraints. | Possible offline motion study. It is not evidence of correct Terr-C linkage, cutting direction, terrain contact or inventory timing; no model download or generator invocation is needed for this repair. |

The conceptual rigging repository was consulted as a workflow reference. No redistribution permission was established for its files; none were copied. Check the actual license and asset terms before any later import. Do not inherit licenses from a bookmark's description.

## Mechanical and engine supplements

These two sources supplement the Notion list; the page is not claimed to link them.

- **[Caterpillar: digging and trenching](https://www.cat.com/en_US/articles/for-owners/tips-for-digging-and-trenching-with-your-excavator.html).** Describes inward stick crowd and bucket curl, loading as the stick returns toward vertical, with machine repositioning between passes. This supports a backhoe's pull-and-curl read. It does not prescribe Terr-C's dimensions, Martian work rate or gameplay balance; those require the actual rig and simulation.
- **[Babylon.js solid particle system](https://doc.babylonjs.com/features/featuresDeepDive/particles/solid_particle_system/).** Documents particles combined into a mesh with behavior supplied by the application. Use existing pooled/thin-instance or particle infrastructure where appropriate. A batching technique does not by itself establish effect correctness or frame-time performance.

The direct Game Programming Patterns state page and RenderDoc homepage were unavailable to the web reader during this check. Their authors' primary GitHub sources above were accessible. No external code, asset, weights or dependencies were installed. No source listing certifies the repaired game: the one-agent gameplay trial and independent visual review remain release requirements.

## Transfer into this repository

The local critique supplies the concrete failure cases: reversed or ambiguous scooping, instant tool visibility changes, extended travel pose, missing cut-face dirt and nonphysical unloading. Existing `BackhoeRig`, `BackhoeMotion`, `BackhoeSoilView`, `TerrCLocal` and production receipts provide the starting architecture. The skill therefore emphasizes directional geometry checks, distinct internal/external transfers, custody-preserving interruptions and observable normal-input sequences. It does not add another player control pane or replace deterministic mechanical constraints with generated animation.

Resource admission and acceptance remain governed by [AGENT_PLAYTESTING](../AGENT_PLAYTESTING.md), [the resource runbook](../QA_RESOURCE_INCIDENT_2026-12-31.md) and [game-ui-audit](../../.agents/skills/game-ui-audit/SKILL.md). Choose one gameplay QA owner; a separate read-only visual reviewer does not run a competing browser campaign.
