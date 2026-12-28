# Silicon-free first wind grid

Wind Turbine direct construction and its portable kit now use 3 Rotor Blades, 1 Alternator and 2 Wire. The new level-one Alternator is assembled at Terr-B from 4 Aluminium and 2 Wire. Power Cores retain their original silicon-wafer recipe and remain components for advanced equipment and machines. Photovoltaic Cells still require silicon wafers.

Aluminium is a normal inventory metal (`aluminium`) and Alternator a normal component (`alternator`), registered through the shared exported-class factory, production recipe allowlist, item icons, storage and cargo validation. The American spelling Aluminum resolves to the same inventory icon. Aluminium belongs in the mineral storage group; Alternators belong in components.

At Terr-B, **8 Regolith -> 1 Aluminium** provides a slower gathering fallback; automatic processing uses the existing 20-powered-second batch and internal RTG, with no water, silicon, external grid or Terr-C requirement. Surface aluminium is the preferred gathering route. Planning recommends gathering it unless the regolith fallback is already funded. Loose Iron can fund blades and wire through field-bootstrap planning.

A complete first grid can be paid from 8 Iron, 4 Aluminium and 4 Regolith, leaving one spare blade and two wire. The regolith-only aluminium alternative replaces those four Aluminium with 32 additional Regolith. The starter Survey Shovel costs another 2 loose Iron and is retained. Those spare wires, 3 further Iron and 2 further Regolith fund Terr-C. Terr-B itself costs 3 Regolith. Thus 11 Iron and 41 Regolith pay Terr-B, wind and Terr-C from an empty colony without any silicon or water. The wind output remains 18 kW and Terr-C demand remains 6 kW.

The quest path puts wind power immediately after Terr-B, before the scanner, advanced auger and deep-ore recovery. Its crafting guide uses loose surface feedstock rather than planning a silicon-dependent ore loop. Any existing generation still satisfies the power lesson.

Existing Aluminium-independent saves, Power Cores, placed generators and portable kit IDs are retained. A saved automatic wind-kit order now waits for its new Alternator input; its old Power Core remains in the buffer and is never silently converted or consumed by the new wind recipe.

Source verification covers real paid inventory/build-store operations for the complete RTG -> wind -> powered Terr-C path, direct/kit recipe parity, the 20-second aluminium batch, surface-versus-funded-fallback planning, item/inventory/icon round trips, new cargo/save validation and legacy order retention. The existing multi-step solar/kit tests and paid colony bootstrap simulation remain covered. Browser and live release qualification are performed on the parent agent's combined candidate, including the separate aluminium deposit implementation.
