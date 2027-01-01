import { solarYield, SOL_SECONDS } from '../MarsClimate';

export type SolarWeather = {
  up: number;
  dust: number;
  localHour: number;
  secondsToSunset: number;
};
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};

/** One operating policy for power, preview, status and the mechanical flower.
 * Cleaning removes surface dust cosmetically; airborne dust still attenuates power.
 * No timer, resource award or persistent state belongs to the presentation. */
export function solarOperation(weather: SolarWeather, enabled = true) {
  const storm = smooth((weather.dust - 0.55) / 0.2);
  const daylight = smooth(weather.up / 0.1);
  const opening = enabled ? daylight * (1 - storm) : 0;
  // secondsToSunset wraps at the boundary. Polar night has no sunset; use
  // one local 18:00 maintenance window instead of an infinite timer.
  const sinceSunset = Number.isFinite(weather.secondsToSunset)
    ? (SOL_SECONDS - weather.secondsToSunset) % SOL_SECONDS
    : (((((weather.localHour - 18) * SOL_SECONDS) / 24) % SOL_SECONDS) + SOL_SECONDS) % SOL_SECONDS;
  const cleaning = enabled && weather.up <= 0 && sinceSunset >= 8 && sinceSunset < 32;
  const label = !enabled
    ? 'Parked'
    : weather.up <= 0
      ? cleaning
        ? 'Night · cleaning'
        : 'Night · sheltered'
      : weather.dust >= 0.65
        ? 'Storm shelter'
        : storm > 0
          ? 'Dust shelter'
          : opening < 0.98
            ? weather.localHour > 12
              ? 'Closing for night'
              : 'Opening to sunlight'
            : 'Tracking sun';
  return {
    opening,
    cleaning,
    cleanPhase: cleaning ? (sinceSunset - 8) / 24 : 0,
    powerFactor: solarYield(weather.up, weather.dust) * opening,
    label,
  };
}
