# Local game-agent harness evaluation

Decision as of 2027-01-01: keep Hermes provisional and compare Pi as the first lightweight alternative, using the same game controller and existing shared llama-swap model. No replacement harness or model weights have been installed for this comparison. Navigation correctness and model decision quality are separate acceptance claims.

## Candidates and useful precedents

| Project | Verified capability | Fit for this game |
| --- | --- | --- |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent) | Persistent skills/memory and MCP integration. | Existing baseline; restrict it to game tools and explicitly inject the versioned playbook. Measure prompt overhead and actual completed objectives. Its installed profile uses the shared alias's 65,536 context capacity. |
| [Pi](https://github.com/earendil-works/pi) · [custom endpoints](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md) | Minimal extensible harness, SDK/RPC, skills and custom model endpoints. The former badlogic/pi-mono repository redirects here. | First comparison candidate. An SDK adapter would register only bounded game tools; retain the same MCP/CLI controller and persistent world. Verify tool interoperability and context overhead before adopting it. |
| [smolagents](https://github.com/huggingface/smolagents) | Provides a JSON/text ToolCallingAgent alongside its code agent. | A small Python comparison option. Use the tool-calling mode with game tools for this curriculum; a code execution agent adds an unnecessary action interface here. |
| [BALROG](https://github.com/balrog-ai/BALROG) · [protocol documentation](https://balrog-ai.github.io/docs/) | Game environments, local model support and separate agent/prompting strategies. | Borrow progress, repeated-trial and long-task evaluation ideas. It is an evaluation framework, rather than a ready adapter for this 3D multiplayer game. |
| [Cradle](https://github.com/BAAI-Agents/Cradle) and [Voyager](https://github.com/MineDojo/Voyager) | Open game-agent research frameworks with reusable skill and planning approaches. | Useful architecture precedents. Their published environments and model assumptions do not establish offline LFM performance in Terraform Together. |
| [Skyvern self-hosting](https://www.skyvern.com/docs/developers/self-hosted/overview) | Browser automation with local hosting/model options. | If “skydive-like” meant Skyvern, this is the relevant project. We already own a structured game controller, so adding another browser automation layer needs a demonstrated benefit. |

These sources establish available interfaces and research methods. They do not establish that any candidate can autonomously sustain a Terraform colony with the currently configured local model.

Concrete published combinations: [Voyager uses GPT-4 for Minecraft](https://github.com/MineDojo/Voyager#getting-started), while [Cradle documents GPT-4o/Claude providers and game-specific adaptations](https://github.com/BAAI-Agents/Cradle#-migrate-to-new-game). [BALROG's local example uses Llama-3.2-1B-Instruct](https://github.com/balrog-ai/BALROG#%EF%B8%8F-evaluate-using-vllm-locally). These are useful precedents rather than proof that a tiny model handles this game. Our comparison will keep the already hosted LFM alias and its common serving stack; no example hosting commands or model downloads are part of this work.

## Keep long tasks outside conversation history

The operator goal is durable in `goal.json`. The game owns actual quest progress and tracking; `colony_quests` exposes current, next and selected objectives, instructions, warnings, completion and turn-in state. `colony_quest` operates the normal journal. Shared-world quest completion can include other players and must be disclosed.

Use one short loop: observe the latest operator goal and quest state; choose one compatible next step; execute one bounded tool; check the measured result; retain a checkpoint or constraint. Continue a long walk or flight through later turns. Movement feedback, native autopilot and landing run deterministically between model decisions. A model does not need to choose a key every frame.

Recovery hints deserve priority: the game's `quests.next` can deliberately differ from the historical objective with the same ID, for example restoring a depleted food supply. The observation preserves that actual object and distinguishes recovery from historical completion. Reading quests never calls completion or persistence actions.

The canonical playbook is `scripts/local-agent/PLAYER.md`. Profile generation injects it explicitly and persists a standard `skills/terraform-player/SKILL.md` with a content hash. A new short session receives the same curriculum and fresh game observations. The local research ledger retains actions, outcomes and incidents; operator actions cannot keep an idle model turn alive. This is procedural instruction and durable state, not weight training.

## Context and tools

Start by measuring actual input/output tokens, tool schemas, latency and invalid calls with the existing model. An initial target is a compact 4–8K input per decision, subject to measurement, rather than filling the available context. Keep current quest/goal, nearby relevant stock, recent results and a small recovery note. Request screenshots at checkpoints or visual failures; the configured text player uses structured observations for routine movement.

Keep the shared server's existing model alias and context capacity. A compact prompt is different from reducing model-server context allocation. Do not falsify context metadata, download weights or start another inference host to make a harness run. Any later change to server context or a larger planning model needs measured memory, latency and task-quality evidence through the common hosting stack.

## Compare on identical trials

Use one host admission lane and the same controller revision, model alias, prepared terrain, world and ordinary starting pack. Label an isolated new-room control trial separately from the ongoing EWDSSUWB campaign. Never grant resources or copy private player credentials to simulate progress.

Run at least three repetitions of each short task, in alternating harness order: a nearby walk, a blocked walk and recovery, exact waypoint correction/reload, fueled native flight and landing, quest tracking/reload, a genuine resource shortage, and a paid production step when funded. Include one resumed multi-step goal so drift is observable. The operator can change or pause the goal during a run.

Record completion and explicit failures, distance/reload error, invalid tool calls, retries, unsupported success claims, constraint reports, time to first useful action, inference/tool wall time, prompt/output tokens, peak CPU/RAM and ordinary pack/fuel deltas. Report model-unavailable, resource-blocked and untested separately. A faster narrative is not successful gameplay.

Current limitation: shared llama-swap returns HTTP 502 while the system Docker service is failed. Starting that existing service requires administrator authentication. Controller tests can proceed independently; harness quality, autonomous naming and funded colony survival remain unproven until real local model turns run.
