# Kimodo motion evaluation for Eclipse

**Use Kimodo for offline gesture drafts.** Keep route movement, foot placement, furniture alignment, helmet clearance and hand contact under game control. The test rig was the local Aster Eclipse-Lunar export. No character data was uploaded, and the game does not need Python, a GPU inference service or model weights to play the resulting clips.

## Measured on Ashbox

On 22 December 2026 an RTX 4090 generated 18 four-second clips in sequence. Each used a single prompt, 120 frames at 30 fps, 50 denoising steps, BF16 for both stages, seeds 42, 43 and 44, and the adapter's default of no motion postprocessing. The first clip followed loading and was excluded from warm timing. The measurement uses CUDA synchronization around each forward call, including text encoding. It excludes Python startup, imports, weight download, CPU serialization and retargeting. Results describe this machine and model configuration only.

| Measurement | Local result |
| --- | --- |
| Encoder load / motion model load from disk | 3.057 s / 1.234 s |
| First clip | 1.136 s |
| Warm median / 95th percentile over 17 clips | 0.634 s / 0.662 s |
| Peak PyTorch GPU allocation | 1.743 GiB, excluding CUDA context, allocator reservations and other processes |
| CPU bake of six seed-42 clips onto one Eclipse rig | 0.284 s |
| Finite source joint positions | 18 of 18 clips |
| Khronos glTF validation of the combined GLB | 0 errors, 0 warnings |

The adapter mapped 22 joints, adding 22 rotations and one hip translation track per clip. The combined GLB retained Idle, Walk and Run. Fingers do not receive individual tracks. The measurements below come from source SOMA joint positions and forward kinematics of the baked seed-42 GLB. They establish pose ranges, not a human rating of animation quality.

## Source prompts and observed behavior

| Clip | Exact prompt | Finding |
| --- | --- | --- |
| walk-42 | A person walks straight forward at a relaxed steady pace. | Source horizontal travel varied from 5.38 to 6.49 m over three seeds. Use a route-controlled root and stride matching. |
| helmet-42 | A person stands still, reaches both hands to the sides of their head, lifts a helmet up over their head and holds it in front of their chest. | Wrists converge at the helmet near frame 30 and stay there. All three seeds fail to finish carrying it down. |
| console-42 | A person stands in place and types on a keyboard with both hands at waist height. | Baked wrists remain around 1.19 m above ground. Use elbow and wrist targets at the actual console. |
| tend-42 | A person bends forward, reaching down with their right hand to inspect a small plant, then straightens up. | Right wrist drops to 0.42 m. Match planter height and use the spine bend as a starting pose. |
| sit-42 | A person stands still, slowly sits down on a chair behind them and remains seated. | Baked hip drops about 0.43 m and shifts backward about 0.37 m. Align to the seat before blending. |
| wave-42 | A person stands still and waves hello with their right hand. | Right wrist reaches 1.50 m and left stays below 0.94 m. A good candidate for an upper-body overlay. |

A separate seed-42 trial used “A person raises both hands from beside their ears up above their head. Then they lower their hands in front of their chest.” The resulting `lift` clip brings the hands to ear height by frame 20, holds through about 90 and lowers them by 110. It still needs a procedural arc to clear the helmet. Keep the prop attached to the head until contact, transfer it to a two-hand grip, and use hand targets on the shell as the prop moves. Reverse on exit.

For the three raw walks, `contact.py` identified 23 potential foot plants using at least four consecutive frames with the ankle below 85 mm and toe base below 30 mm. Maximum horizontal toe-base travel from each window’s start had a median of 23 mm and a maximum of 47 mm. This is a flat-ground proxy that includes natural rolling of the foot. No post-IK improvement is claimed. Anchor planted feet in world space, solve hips and knees against the current floor, release on toe-off and independently control facing from the route.

## Reproduce locally

The user-owned checkout is at `~/kimodo-qwen-adapter` with the engine at `~/kimodo-engine`. The persistent working directory `~/.local/share/kimodo-mars` holds the benchmark scripts, lockfile, outputs and locally verified checkpoints. The isolated Python 3.14 runtime lives in a private directory under `/tmp` because Btrfs refused package installation on the home volume. The activation script reinstalls the locked packages with uv if the temporary environment has expired. That first rebuild needs network access and about 5 GiB of temporary space. Model inference uses local files with the Hub offline. The environment includes the inference and GLB path, excluding optional training, UI and quantization dependencies.

```bash
source "$HOME/.local/share/kimodo-mars/env.sh"
python metrics.py
python contact.py
python fk.py
python "$HOME/kimodo-qwen-adapter/kimodo_glb.py" generate \
  --adapter adapter --quant bf16 --steps 50 --seed 42 --frames 120 \
  --prompt 'A person stands still and waves hello with their right hand.' \
  --out clips/greeting.npz
python "$HOME/kimodo-qwen-adapter/kimodo_glb.py" bake \
  --glb "$HOME/Humanoit/Rosters/Aster-Lookbook/Eclipse-Lunar.glb" \
  --clip clips/greeting.npz --out clips/greeting.glb
```

Run `python -u bench.py` from the activated directory to repeat the 18 trials. Use a fresh output directory for experiments. The original run is logged in `benchmark.log`, and `clips/Eclipse-test.glb` has SHA-256 `8e2072ea69ce5ce120851424bfbe6b795f6ea7369e525597679b628396a4fa5d`. Only feed trusted, locally generated NPZ files to the upstream bake script because its loader enables pickled arrays.

## Provenance

- [Qwen adapter code](https://github.com/ubaada/kimodo-qwen-adapter/tree/9d78389a1478e1e622adf80adf9448e449cb5973) and [adapter weights](https://huggingface.co/ubaada/kimodo-qwen3-0.6b-adapter/tree/96a6b9eb31a396d2c3600e874cada0a82a0ea94d) are marked Apache-2.0. The [Qwen3-Embedding-0.6B checkpoint](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B/tree/97b0c614be4d77ee51c0cef4e5f07c00f9eb65b3) is also marked Apache-2.0.
- [NVIDIA Kimodo code](https://github.com/nv-tlabs/kimodo/tree/e1c219c99b4b94ba48be1fb6a1cbc64ecee4c954) uses Apache-2.0. [Kimodo-SOMA-RP-v1.2 model terms](https://huggingface.co/nvidia/Kimodo-SOMA-RP-v1.2/blob/0e3c89024d896064b6851201373f7834784a386b/LICENSE) separately define outputs as outside the derivative-model category and state NVIDIA makes no ownership claim to outputs. This does not grant rights to unrelated character assets. [Aster asset provenance](LOCAL_CREW.md) applies to the test character.
- All three model repositories were publicly accessible without token or gated confirmation. `fetch.py` pins revisions and verifies large-file SHA-256 hashes against Hub metadata. Weights remain outside the game tree.
