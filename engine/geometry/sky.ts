/**
 * Where real Starlink satellites are in the sky, from public orbital data.
 *
 * Positions come from SGP4 (satellite.js) on a CelesTrak snapshot, so the
 * satellite tracks drawn in the app are real orbits over the user's location,
 * not decoration. The dish can't tell the app which satellite served it, so the
 * app instead asks: which satellites were crossing the blocked part of the sky
 * at that moment?
 */
import {
  degreesToRadians, ecfToLookAngles, eciToEcf, gstime, propagate, twoline2satrec,
} from 'satellite.js';

export interface Observer {
  latDeg: number;
  lonDeg: number;
  altKm: number;
}

export interface SkyPos {
  az: number; // degrees clockwise from north
  el: number; // degrees above horizon
}

export interface SatPos extends SkyPos {
  id: number; // index into the catalog
  name: string;
}

export interface TleCatalogJson {
  source: string;
  fetched: string;
  sats: [string, string, string][];
}

/** The dish's field of view: it can't use satellites below this elevation. */
export const DISH_MIN_ELEVATION = 25;

type SatRec = ReturnType<typeof twoline2satrec>;

export class SkyModel {
  readonly names: string[];
  private readonly recs: SatRec[];
  private readonly observerGd: { latitude: number; longitude: number; height: number };

  constructor(catalog: TleCatalogJson, readonly observer: Observer) {
    this.names = catalog.sats.map((s) => s[0]);
    this.recs = catalog.sats.map((s) => twoline2satrec(s[1], s[2]));
    this.observerGd = {
      latitude: degreesToRadians(observer.latDeg),
      longitude: degreesToRadians(observer.lonDeg),
      height: observer.altKm,
    };
  }

  get size() {
    return this.recs.length;
  }

  /** Look angles of one satellite, or null if propagation fails (decayed TLE etc). */
  position(id: number, t: Date, gmst = gstime(t)): SkyPos | null {
    const pv = propagate(this.recs[id], t);
    if (!pv || typeof pv.position === 'boolean' || !pv.position) return null;
    const ecf = eciToEcf(pv.position, gmst);
    const look = ecfToLookAngles(this.observerGd, ecf);
    return { az: (look.azimuth * 180) / Math.PI, el: (look.elevation * 180) / Math.PI };
  }

  /** All satellites above `minEl` at time t. */
  visible(t: Date, minEl = DISH_MIN_ELEVATION): SatPos[] {
    const gmst = gstime(t);
    const out: SatPos[] = [];
    for (let i = 0; i < this.recs.length; i++) {
      const p = this.position(i, t, gmst);
      if (p && p.el >= minEl) out.push({ id: i, name: this.names[i], ...p });
    }
    return out;
  }

  /** Track of one satellite between two times, sampled every stepS seconds. */
  track(id: number, from: Date, to: Date, stepS = 2): (SkyPos & { t: number })[] {
    const out: (SkyPos & { t: number })[] = [];
    for (let ms = from.getTime(); ms <= to.getTime(); ms += stepS * 1000) {
      const p = this.position(id, new Date(ms));
      if (p) out.push({ ...p, t: ms });
    }
    return out;
  }

  /**
   * Per-slot visibility over a long window, computed cheaply: each satellite is
   * stepped coarsely while far below the horizon and finely near a pass.
   * Returns, for every slot start, the satellites above minEl.
   */
  visibilityTable(startMs: number, endMs: number, slotS = 15, minEl = DISH_MIN_ELEVATION) {
    const nSlots = Math.ceil((endMs - startMs) / (slotS * 1000));
    const table: SatPos[][] = Array.from({ length: nSlots }, () => []);
    for (let id = 0; id < this.recs.length; id++) {
      let slot = 0;
      while (slot < nSlots) {
        const t = new Date(startMs + slot * slotS * 1000);
        const p = this.position(id, t);
        if (!p) break;
        if (p.el >= minEl) {
          table[slot].push({ id, name: this.names[id], az: p.az, el: p.el });
          slot += 1;
        } else if (p.el > -5) {
          slot += 1; // near the horizon: step finely
        } else {
          // Far below the horizon. A LEO satellite needs minutes to rise,
          // so skip ahead in proportion to how far below it is.
          slot += Math.max(1, Math.floor((-p.el / 90) * 24));
        }
      }
    }
    return table;
  }
}
