# Player-facing changes

For any change to what players see or how they interact, use
[`$game-ui-audit`](../.agents/skills/game-ui-audit/SKILL.md). This includes UI effects
from stores, input, scene overlays and services. Skip internal changes with no UI impact.

Follow the [game UI design guide](../docs/GAME_UI_DESIGN.md). Check existing
components first. The implementing agent must delegate a review of
the finished change to a separate `game_ui_auditor` before marking it ready. Follow the
skill for the required visual inventory, evidence, fixes, re-review and the fallback when delegation is unavailable.
Reviewers do not delegate or create a second worktree.
