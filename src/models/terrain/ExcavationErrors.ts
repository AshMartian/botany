/** A deterministic refusal of this geometry/request, not a loading failure.
 * Keep it latched until the target changes instead of recomputing every second. */
export class ExcavationRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExcavationRefused';
  }
}
