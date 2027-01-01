# Action bindings in the interface

Use `InputBindingHint.vue` for a physical key or button and `ActionBindingHint.vue`
for a named action. Both choose the last active input device. Standard controller
indices retain their meaning: Sony controllers render Cross, Circle, Square,
Triangle, L1/R1 and L2/R2; other standard controllers render Xbox labels. An
explicit `family` and `device` can render either set in help or settings.

```vue
<!-- A menu action: Enter / A, or RT when A is bound to console dismissal. -->
<ActionBindingHint action="select" />
<!-- A remappable machine command: always the current saved mapping. -->
<ActionBindingHint action="F" />
<!-- A context-specific control with an explicit physical mapping. -->
<InputBindingHint keyboard="Z" gamepad="LB" />
<!-- Help artwork, independent of the connected device. -->
<InputBindingHint device="gamepad" family="playstation" gamepad="A" />
```

Hints are decorative inside an already named action. They add no tab stop and
do not alter its accessible name. Standalone instructional artwork can opt into
`decorative=false` for an accessible button/key name. Keycaps use CSS lettering,
so text-based navigation and action labels retain their original text.

`BuildAction` puts the hint at the right of its action. Its default is focused
menu activation. Use `binding="place"` only where the placement handler actually
accepts F. A catalog's Build button uses Enter/A, since F does not select a tile.

The global `FocusedActionHint` supplies a nearby activation badge for ordinary
native menu buttons that do not contain an explicit hint. It uses Enter for focused
activation, or Space for a marked hold action. Option-command `aria-keyshortcuts`
metadata does not change that activation key. It uses the
alternate RT selection binding if A closes the current machine console or owns
the current world editor. The sampler and artwork share `gamepadSelectButton()`;
saved F=A alone does not change an unrelated drone screen. Software text entry
and explicit placement retain A. A held confirmation is released by the same
physical button that began it, and consumed menu presses wait for release before
they can jump or use a field tool. It
observes focus and geometry without inserting content into other components or
changing their layout. Controller prompts share the input router’s exact menu-context predicate, so an on-foot Jump never advertises Select. Pointer mode follows the hovered action. Generic activation is shown only for the current action;
dedicated shortcuts belong directly in that action's component.

Keep glyphs beside their action and preserve its label and 44 px hit area. Do
not give a button a dedicated shortcut merely to display a badge: wire the
handler and advertise the same mapping. Do not use machine remaps for field
rotation or a drone menu: those contexts own different inputs.

`IconSelect` exposes an optional `selected` slot for compact selected artwork. Machine controls uses it for keycaps/controller glyphs while retaining full option names and an accessible selected-value description.

The renderer also supports directional D-pad glyphs (`gamepad="Right"`, etc.).
Tool settings shows the actual D-pad Right entry only in its field context;
scoped controls keep their normal Select binding. `ToolPanel.controllerHint`
retains neutral range/capability information while `keyboardHint` marks copy
whose literal keyboard shortcuts should not appear for controller input.

Every allowed console binding (A/B/X/Y/LB/RB/LT/RT) owns its contextual close
before generic Back, bumper traversal or pointer dragging. The consumed press
cannot also move focus or start a drag. A covering dialog still dismisses before
the underlying world Done action, and pending-operation locks remain in force.
`gamepadCloseBinding()` describes that ownership to pointer help; LT Drag hides
while LT owns dismissal and returns when the binding is free. An unbound console
close does not invent a B Close shortcut; B retains Back. All Select legends,
including mission/pointer footers, use the shared `ActionBindingHint` resolver.
