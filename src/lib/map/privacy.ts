import type { LatLon } from '../types';
import { worldX, worldY } from './mercator';
import type { Zone } from './layers';

/*
 * Home stays hidden until you choose to show it. Each home becomes a circle,
 * 1.5 km across its radius, with nothing drawn inside it. The circle is not
 * centred on home: it is shifted a random amount (up to 40% of its radius),
 * fresh each time a file is opened, so its centre doesn't point to the door.
 * Home always stays at least 900 m inside the edge.
 */

export const HIDE_RADIUS_M = 1500;
const MAX_SHIFT = 0.4;
const EARTH_M = 40_075_016.686;

export function hideZones(homes: LatLon[], random: () => number = Math.random, radiusM = HIDE_RADIUS_M): Zone[] {
  return homes.map((h) => {
    const angle = random() * Math.PI * 2;
    const shift = Math.sqrt(random()) * MAX_SHIFT * radiusM;
    const lat = h.lat + (Math.sin(angle) * shift) / 111_320;
    const lon = h.lon + (Math.cos(angle) * shift) / (111_320 * Math.cos((h.lat * Math.PI) / 180));
    // In world units: Mercator stretches by 1/cos(latitude) at this latitude.
    return { x: worldX(lon), y: worldY(lat), r: radiusM / (EARTH_M * Math.cos((lat * Math.PI) / 180)) };
  });
}
