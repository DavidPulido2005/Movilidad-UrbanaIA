export interface GeoPlace {
  displayName: string;
  lat: number;
  lon: number;
  category: string;
  type: string;
  osmUrl: string;
}

export interface GeoSearchResponse {
  status: 'ok' | 'empty' | 'error';
  provider: 'nominatim';
  query: string;
  results: GeoPlace[];
  attribution: string;
  error?: string;
}

export interface GeoReverseResponse {
  status: 'ok' | 'error';
  provider: 'nominatim';
  place?: GeoPlace;
  attribution: string;
  error?: string;
}

export interface GeoIpResponse {
  status: 'ok' | 'error';
  provider: 'ipwho.is';
  approximate: true;
  place?: GeoPlace;
  attribution: string;
  error?: string;
}

export type RouteProfile = 'foot' | 'driving' | 'cycling';

export interface GeoRouteResponse {
  status: 'ok' | 'error';
  provider: string;
  profile: RouteProfile;
  origin?: GeoPlace;
  destination?: GeoPlace;
  distanceMeters?: number;
  distanceKm?: number;
  durationMinutes?: number;
  usedFallbackEstimate?: boolean;
  attribution: string;
  error?: string;
}

export type FetchLike = typeof fetch;

const OSM_ATTRIBUTION = 'Datos geográficos © OpenStreetMap contributors (Nominatim / OSRM)';

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export class GeoService {
  private readonly userAgent: string;
  private readonly fetchFn: FetchLike;
  private readonly minIntervalMs: number;
  private lastNominatimCallMs = 0;
  private readonly searchCache = new Map<string, GeoSearchResponse>();

  constructor(options: {
    userAgent?: string;
    fetchFn?: FetchLike;
    minIntervalMs?: number;
  } = {}) {
    this.userAgent = options.userAgent?.trim() || 'movilidad-urbana-ia/0.1';
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.minIntervalMs = options.minIntervalMs ?? 1100;
  }

  private async respectRateLimit(): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    const now = Date.now();
    const elapsed = now - this.lastNominatimCallMs;
    if (elapsed < this.minIntervalMs) {
      await new Promise((resolve) => setTimeout(resolve, this.minIntervalMs - elapsed));
    }
    this.lastNominatimCallMs = Date.now();
  }

  async searchLocation(query: string, limit = 5): Promise<GeoSearchResponse> {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return {
        status: 'error',
        provider: 'nominatim',
        query: cleanQuery,
        results: [],
        attribution: OSM_ATTRIBUTION,
        error: 'La consulta geográfica no puede estar vacía.',
      };
    }

    const coordMatch = cleanQuery.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lon = Number(coordMatch[2]);
      if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        return {
          status: 'ok',
          provider: 'nominatim',
          query: cleanQuery,
          results: [
            {
              displayName: `Punto en mapa (${lat.toFixed(5)}, ${lon.toFixed(5)})`,
              lat,
              lon,
              category: 'pinpoint',
              type: 'coordinates',
              osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`,
            },
          ],
          attribution: OSM_ATTRIBUTION,
        };
      }
    }

    const cacheKey = `${cleanQuery.toLowerCase()}::${limit}`;
    const cached = this.searchCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      await this.respectRateLimit();
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('q', cleanQuery);
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('addressdetails', '1');
      url.searchParams.set('limit', String(Math.min(Math.max(limit, 1), 10)));

      const response = await this.fetchFn(url.toString(), {
        headers: {
          'User-Agent': this.userAgent,
          'Accept-Language': 'es',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!response.ok) {
        return {
          status: 'error',
          provider: 'nominatim',
          query: cleanQuery,
          results: [],
          attribution: OSM_ATTRIBUTION,
          error: `Servicio Nominatim respondió HTTP ${response.status}`,
        };
      }

      const rawList = (await response.json()) as Array<Record<string, unknown>>;
      const results: GeoPlace[] = (Array.isArray(rawList) ? rawList : [])
        .map((item) => {
          const lat = Number(item.lat);
          const lon = Number(item.lon);
          return {
            displayName: String(item.display_name ?? ''),
            lat,
            lon,
            category: String(item.category ?? item.class ?? 'place'),
            type: String(item.type ?? 'unknown'),
            osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`,
          };
        })
        .filter((place) => Number.isFinite(place.lat) && Number.isFinite(place.lon));

      const result: GeoSearchResponse = {
        status: results.length > 0 ? 'ok' : 'empty',
        provider: 'nominatim',
        query: cleanQuery,
        results,
        attribution: OSM_ATTRIBUTION,
      };

      if (this.searchCache.size > 50) {
        this.searchCache.clear();
      }
      this.searchCache.set(cacheKey, result);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'error',
        provider: 'nominatim',
        query: cleanQuery,
        results: [],
        attribution: OSM_ATTRIBUTION,
        error: `Fallo al consultar Nominatim: ${message}`,
      };
    }
  }

  async reverseGeocode(lat: number, lon: number): Promise<GeoReverseResponse> {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return {
        status: 'error',
        provider: 'nominatim',
        attribution: OSM_ATTRIBUTION,
        error: 'Coordenadas inválidas para geocodificación inversa.',
      };
    }

    try {
      await this.respectRateLimit();
      const url = new URL('https://nominatim.openstreetmap.org/reverse');
      url.searchParams.set('lat', String(lat));
      url.searchParams.set('lon', String(lon));
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('addressdetails', '1');

      const response = await this.fetchFn(url.toString(), {
        headers: {
          'User-Agent': this.userAgent,
          'Accept-Language': 'es',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!response.ok) {
        return {
          status: 'error',
          provider: 'nominatim',
          attribution: OSM_ATTRIBUTION,
          error: `Servicio Nominatim respondió HTTP ${response.status}`,
        };
      }

      const raw = (await response.json()) as Record<string, unknown>;
      const resolvedLat = Number(raw.lat ?? lat);
      const resolvedLon = Number(raw.lon ?? lon);

      return {
        status: 'ok',
        provider: 'nominatim',
        place: {
          displayName: String(raw.display_name ?? `${resolvedLat.toFixed(5)}, ${resolvedLon.toFixed(5)}`),
          lat: resolvedLat,
          lon: resolvedLon,
          category: String(raw.category ?? 'place'),
          type: String(raw.type ?? 'reverse'),
          osmUrl: `https://www.openstreetmap.org/?mlat=${resolvedLat}&mlon=${resolvedLon}#map=16/${resolvedLat}/${resolvedLon}`,
        },
        attribution: OSM_ATTRIBUTION,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'error',
        provider: 'nominatim',
        attribution: OSM_ATTRIBUTION,
        error: `Fallo al consultar Nominatim reverse: ${message}`,
      };
    }
  }

  async locateByPublicIp(): Promise<GeoIpResponse> {
    try {
      const response = await this.fetchFn('https://ipwho.is/', {
        headers: {
          'User-Agent': this.userAgent,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(6000),
      });

      if (!response.ok) {
        return {
          status: 'error',
          provider: 'ipwho.is',
          approximate: true,
          attribution: 'Geolocalización aproximada por IP vía ipwho.is',
          error: `Servicio de IP respondió HTTP ${response.status}`,
        };
      }

      const raw = (await response.json()) as Record<string, unknown>;
      if (raw.success === false) {
        return {
          status: 'error',
          provider: 'ipwho.is',
          approximate: true,
          attribution: 'Geolocalización aproximada por IP vía ipwho.is',
          error: String(raw.message ?? 'No se pudo determinar ubicación por IP.'),
        };
      }

      const lat = Number(raw.latitude);
      const lon = Number(raw.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return {
          status: 'error',
          provider: 'ipwho.is',
          approximate: true,
          attribution: 'Geolocalización aproximada por IP vía ipwho.is',
          error: 'Respuesta de IP sin coordenadas válidas.',
        };
      }

      const parts = [raw.city, raw.region, raw.country]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim());

      return {
        status: 'ok',
        provider: 'ipwho.is',
        approximate: true,
        place: {
          displayName: parts.join(', ') || `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
          lat,
          lon,
          category: 'ip_geolocation',
          type: 'approximate',
          osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=13/${lat}/${lon}`,
        },
        attribution: 'Geolocalización aproximada por IP vía ipwho.is',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'error',
        provider: 'ipwho.is',
        approximate: true,
        attribution: 'Geolocalización aproximada por IP vía ipwho.is',
        error: `Fallo al consultar ubicación por IP: ${message}`,
      };
    }
  }

  async calculateRoute(params: {
    originQuery: string;
    destinationQuery: string;
    profile?: RouteProfile;
  }): Promise<GeoRouteResponse> {
    const profile: RouteProfile = params.profile ?? 'foot';
    const originRes = await this.searchLocation(params.originQuery, 1);
    if (originRes.status !== 'ok' || originRes.results.length === 0) {
      return {
        status: 'error',
        provider: 'nominatim+osrm',
        profile,
        attribution: OSM_ATTRIBUTION,
        error:
          originRes.error ??
          `No se encontró el origen "${params.originQuery}" en OpenStreetMap.`,
      };
    }

    const destRes = await this.searchLocation(params.destinationQuery, 1);
    if (destRes.status !== 'ok' || destRes.results.length === 0) {
      return {
        status: 'error',
        provider: 'nominatim+osrm',
        profile,
        origin: originRes.results[0],
        attribution: OSM_ATTRIBUTION,
        error:
          destRes.error ??
          `No se encontró el destino "${params.destinationQuery}" en OpenStreetMap.`,
      };
    }

    const origin = originRes.results[0];
    const destination = destRes.results[0];
    const osrmProfile = profile === 'cycling' ? 'bike' : profile;

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/${osrmProfile}/${origin.lon},${origin.lat};${destination.lon},${destination.lat}?overview=false`;
      const routeRes = await this.fetchFn(osrmUrl, {
        headers: { 'User-Agent': this.userAgent },
        signal: AbortSignal.timeout(8000),
      });

      if (routeRes.ok) {
        const routeJson = (await routeRes.json()) as {
          code?: string;
          routes?: Array<{ distance?: number; duration?: number }>;
        };
        const firstRoute = routeJson.routes?.[0];
        if (
          routeJson.code === 'Ok' &&
          firstRoute &&
          typeof firstRoute.distance === 'number' &&
          typeof firstRoute.duration === 'number'
        ) {
          return {
            status: 'ok',
            provider: 'nominatim+osrm',
            profile,
            origin,
            destination,
            distanceMeters: Math.round(firstRoute.distance),
            distanceKm: Number((firstRoute.distance / 1000).toFixed(2)),
            durationMinutes: Math.max(1, Math.round(firstRoute.duration / 60)),
            usedFallbackEstimate: false,
            attribution: OSM_ATTRIBUTION,
          };
        }
      }
    } catch {
      // Fallback a estimación geodésica Haversine si OSRM no está disponible
    }

    const straightMeters = haversineDistanceMeters(
      origin.lat,
      origin.lon,
      destination.lat,
      destination.lon,
    );
    const speedMetersPerMin =
      profile === 'driving' ? 500 : profile === 'cycling' ? 230 : 75;

    return {
      status: 'ok',
      provider: 'nominatim+haversine_fallback',
      profile,
      origin,
      destination,
      distanceMeters: Math.round(straightMeters),
      distanceKm: Number((straightMeters / 1000).toFixed(2)),
      durationMinutes: Math.max(1, Math.round(straightMeters / speedMetersPerMin)),
      usedFallbackEstimate: true,
      attribution: OSM_ATTRIBUTION,
    };
  }
}

export async function searchUrbanLocation(
  query: string,
  geoService = new GeoService(),
): Promise<GeoSearchResponse> {
  return geoService.searchLocation(query);
}
