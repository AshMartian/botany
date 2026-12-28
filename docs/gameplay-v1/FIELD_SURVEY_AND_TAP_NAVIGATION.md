# Field survey and tap navigation

The Terr-A inventory, workshop and discoveries share navigation and retain their local selection when changing tabs. New surveys require owned equipment. Saved discoveries remain available without spending charge.

## Survey equipment

- Craft and equip a Portable Scanner. Nearby scans cover 24 m and cost one of eight charges. Directional scans cover a 48 m cone and cost two. Use the field action button or F, with mode controls under the minimap. Movement, changed equipment or opening a menu cancels the warm-up without spending charge.
- Craft a Survey Controller and separate Survey Scouts. Each scout is a unique inventory item. Launch toward loaded terrain, watch its outbound, surveying and return phases, or recall it. Colony achievements unlock additional simultaneous missions, up to three. The same owned scout returns with its remaining charge.
- Recharge near an enabled replicator. Charging shares its available power with fabrication. Disabled or unavailable stations pause charging. Mission progress uses simulation time and pauses when its terrain is unavailable.
- Ore and water discoveries persist with their resource frame. Repeated scans preserve depletion. Scans collect no materials and award no mining experience. Charge and discoveries commit together, so a failed save spends no charge.

## Touch navigation

Tap a visible building to walk to it and open that exact machine on arrival. Taps use their screen position rather than the aiming reticle. Machine bounds fill gaps between visible articulated parts while respecting nearer occluders. Arrival checks both horizontal and vertical reach.

Tap ground to walk there. Tap a loose resource, including excavated overflow, to approach and collect that item. Other entities remain walk destinations until they have a supported default interaction. Fixed mineral deposits require an explicit mining action.

Dragging moves the camera. The joystick, keyboard movement, jump, Stop walking, menus and loss of focus cancel walking. Routes use existing ground navigation, ordinary player movement and collision, with a maximum destination distance of 80 m. Blocked or unloaded routes report a status rather than teleporting the player.

World taps never dispatch digging, scanning or drone launch. Those actions use the dedicated action button or keyboard shortcut. Generic primary clicks with an equipped terrain or survey tool also require an offered machine action before dispatching an interaction.

## Verification

Tool options and target actions share one right-side parent in ordinary document flow. The column scrolls as a whole when space is tight and reserves room for touch movement controls. The minimap uses the top edge beside the shortcut menu when there is horizontal clearance and moves below it on narrow screens. Resizing and orientation changes update both the map and the column. The responsive browser check covers five phone/tablet viewports, shovel/auger/scanner panels, quest clearance and reachable action buttons.

The unit suite covers charge persistence, cancellation, save failures, shared station power, depletion, input safety, ray scaling, hollow building selection and raised-machine reach. Browser checks cover paid scans, scout return, connected navigation and an off-center touch on a replicator while wielding a shovel. The touch check verifies walking and the exact opened building, unchanged inventory and terrain edits, and camera dragging without navigation. These checks use Chromium touch emulation and do not establish physical iPad performance.
