import type { EtaBreakdown, GeoPoint, SupportedCity } from '@twiggy/shared-types';

/**
 * Deterministic delivery ETA parameters.
 * Documented formula:
 *   travelMinutes = max(MIN_TRAVEL_MINUTES, ceil((distanceKm / AVG_SPEED_KMH) * 60) + HANDOVER_BUFFER_MINUTES)
 *   totalEtaMinutes = maxPrepMinutes + travelMinutes
 */
export const ETA_CONFIG = {
  AVG_SPEED_KMH: 20,
  HANDOVER_BUFFER_MINUTES: 5,
  MIN_TRAVEL_MINUTES: 5,
  EARTH_RADIUS_KM: 6371,
} as const;

export const ETA_FORMULA_DESCRIPTION =
  'prep_minutes + max(5, ceil((haversine_km / 20 km/h) * 60) + 5 min handover)';

/**
 * Representative central coordinates for the 6 dataset cities.
 * Used as default user location when no explicit lat/lng is supplied (e.g., eval token users).
 */
export const DEFAULT_CITY_COORDINATES: Readonly<Record<SupportedCity, GeoPoint>> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export function getDefaultCoordinatesForCity(city: string): GeoPoint {
  const key = Object.keys(DEFAULT_CITY_COORDINATES).find(
    (c) => c.toLowerCase() === city.trim().toLowerCase(),
  ) as SupportedCity | undefined;

  if (!key) {
    throw new Error(`Unsupported city for default coordinates: ${city}`);
  }
  return DEFAULT_CITY_COORDINATES[key];
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineDistanceKm(from: GeoPoint, to: GeoPoint): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Number((ETA_CONFIG.EARTH_RADIUS_KM * c).toFixed(2));
}

export function calculateDeliveryEta(
  prepMinutes: number,
  restaurantLocation: GeoPoint,
  userLocation: GeoPoint,
): EtaBreakdown {
  if (!Number.isFinite(prepMinutes) || prepMinutes < 0) {
    throw new Error(`Invalid prepMinutes: ${prepMinutes}`);
  }

  const distanceKm = haversineDistanceKm(restaurantLocation, userLocation);
  const rawTravel = Math.ceil((distanceKm / ETA_CONFIG.AVG_SPEED_KMH) * 60);
  const travelMinutes = Math.max(
    ETA_CONFIG.MIN_TRAVEL_MINUTES,
    rawTravel + ETA_CONFIG.HANDOVER_BUFFER_MINUTES,
  );
  const roundedPrep = Math.ceil(prepMinutes);

  return {
    prepMinutes: roundedPrep,
    distanceKm,
    travelMinutes,
    totalEtaMinutes: roundedPrep + travelMinutes,
    formula: ETA_FORMULA_DESCRIPTION,
  };
}
