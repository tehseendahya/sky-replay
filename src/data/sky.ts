/**
 * Satellite positions over the dish, computed on the phone from public orbits
 * (SGP4). Lazily built because parsing ~2,200 TLEs takes a moment.
 */
import catalog from '~engine/data/starlink-tle.json';
import { DISH_MIN_ELEVATION, SkyModel, type SatPos, type TleCatalogJson } from '~engine/geometry/sky';
import { DEMO_OBSERVER } from '~sim/demo-scenario';

let model: SkyModel | null = null;
const cache = new Map<number, SatPos[]>();

/**
 * The dish's location. A shipped app would read it from the dish (get_location,
 * if the user enables it) or the phone; the demo uses the simulated cabin.
 */
export const OBSERVER = DEMO_OBSERVER;

export function sky() {
  model ??= new SkyModel(catalog as unknown as TleCatalogJson, OBSERVER);
  return model;
}

/** Satellites the dish could use at a moment (cached per second). */
export function visibleAt(ms: number): SatPos[] {
  const key = Math.floor(ms / 1000);
  let v = cache.get(key);
  if (!v) {
    v = sky().visible(new Date(key * 1000), DISH_MIN_ELEVATION);
    if (cache.size > 2000) cache.clear();
    cache.set(key, v);
  }
  return v;
}
