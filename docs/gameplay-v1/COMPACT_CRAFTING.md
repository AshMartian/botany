# Compact crafting and ingredient guidance

The creation hub and Terr-B's Craft tab render the same `CraftCatalog`. Manual crafting remains distinct from timed, powered Orders: the catalog uses the existing `canCraftRecipe` and `craftRecipe` transactions and adds outputs to the pack. Optional portable kits remain accessible through explicit search or recipe guidance; there is no separate kit filter.

Recipes and structures use `CatalogGrid`. A recipe tile exposes information on hover, focus or touch selection; its separate bottom-right Craft button is the only tile action that spends materials. Short item labels identify tiles; full recipe names live in the details pane, which stays open when crafting. Batch controls fit in one row, with +1/+5/+10/+100 increments, and eligible storage within 300 m is always included while crafting. Hover actions keep a 44 px target despite smaller icons and spacing.

Unavailable recipe tiles and disabled crafting controls are desaturated; recipe details remain available so players can resolve missing inputs. Crafting details dock beside the left edge of the owning panel when there is room, with a bounded tile-relative fallback on narrow screens.

Structure details use `CatalogPopover` instead of a permanent bottom panel. The panel follows its tile, chooses available viewport space and scrolls long content. Arrow Down enters its controls; Shift-Tab from the first control or Tab from the last returns to the tile. Escape and Close return focus without dismissing the surrounding build interface. A saving ingredient transaction blocks dismissal and competing actions. Hidden inspector tabs suspend their popovers without cancelling a pending craft. Quest notices move aside, or wait in their queue when no safe space remains.

Click a material row in a structure quote, crafting details or worksite shortage to open `ResourceRecipeGuide` inside the same dialog. It follows actual recipe inputs recursively, remembers the route and batches at each step, and returns to the parent row with Back. Raw materials show gathering advice. Industrial-only recipes show their factory and power requirements rather than providing a manual bypass. Navigation itself never crafts or grants resources.

The implementation changes UI state only. Resource prices, storage reach, durable craft/payment authority, saves, terrain, maps and machine simulation remain unchanged.

Validation uses component tests with actual recipe/payment guards, an IndexedDB-paid Silica Ore → Silicon → Silicon Wafer chain, and explicitly funded desktop/touch game fixtures. Browser coverage includes compact and landscape bounds, 44 px controls, anchored details, ingredient Back/focus, ordinary drag cancellation and unchanged stock. The fixtures do not establish physical-device performance or a fresh full progression certification. Failed attempts remain separate in local playtest evidence.
