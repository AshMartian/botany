# Player-facing changes

For any change to what players see or how they interact, use
[`$game-ui-audit`](../.agents/skills/game-ui-audit/SKILL.md). This includes UI effects
from stores, input, scene overlays and services. Skip internal changes with no UI impact.

Follow the [game UI design guide](../docs/GAME_UI_DESIGN.md). Check existing
components first. The implementing agent must delegate a review of
the finished change to a separate `game_ui_auditor` before marking it ready. Follow the
skill for the required visual inventory, evidence, fixes, re-review and the fallback when delegation is unavailable.
Reviewers do not delegate or create a second worktree.

For articulated machine rigs, attachment changes, digging, carried material or
unloading effects, also use [`machine-animation`](../.agents/skills/machine-animation/SKILL.md).
Prove direction using the actual moving geometry, preserve material custody
through interruptions, and obtain an independent review of continuous rendered
motion before release. The skill's reference report records its alignment with
the Notion Game Development resources.
