export interface MapTileProvider {
  id: string;
  label: string;
  url: string;
  attribution: string;
  maxZoom?: number;
  minZoom?: number;
  darkFilter?: boolean;
  subdomains?: string | string[];
}

export interface MapConfigFile {
  defaultProviderId: string;
  providers: MapTileProvider[];
}

const CUSTOM_URL_STORAGE_KEY = 'attitudeplot_custom_tile_url_v1';
const CUSTOM_DARK_STORAGE_KEY = 'attitudeplot_custom_tile_dark_v1';
const ACTIVE_PROVIDER_STORAGE_KEY = 'attitudeplot_map_provider_v1';

export const FALLBACK_MAP_CONFIG: MapConfigFile = {
  defaultProviderId: 'osm-dark',
  providers: [
    {
      id: 'osm-dark',
      label: 'Dark',
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
      maxZoom: 19,
      minZoom: 1,
      darkFilter: true,
    },
    {
      id: 'osm-standard',
      label: 'OSM',
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
      maxZoom: 19,
      minZoom: 1,
      darkFilter: false,
    },
    {
      id: 'opentopomap',
      label: 'Topo',
      url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors, SRTM | Map style: &copy; OpenTopoMap',
      maxZoom: 17,
      minZoom: 1,
      darkFilter: false,
    },
    {
      id: 'local-tiles',
      label: 'Local',
      url: 'http://localhost:8080/tiles/{z}/{x}/{y}.png',
      attribution: 'Local tile server',
      maxZoom: 19,
      minZoom: 0,
      darkFilter: false,
    },
  ],
};

export function isValidTileUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  return trimmed.includes('{z}') && trimmed.includes('{x}') && trimmed.includes('{y}');
}

export async function loadMapConfig(): Promise<MapConfigFile> {
  try {
    const res = await fetch('./map-config.json', { cache: 'no-store' });
    if (!res.ok) return FALLBACK_MAP_CONFIG;
    const data = (await res.json()) as Partial<MapConfigFile>;
    if (!Array.isArray(data.providers) || data.providers.length === 0) {
      return FALLBACK_MAP_CONFIG;
    }
    const validProviders = data.providers.filter(
      (p): p is MapTileProvider =>
        Boolean(p && typeof p.id === 'string' && typeof p.label === 'string' && typeof p.url === 'string' && isValidTileUrl(p.url))
    );
    if (validProviders.length === 0) return FALLBACK_MAP_CONFIG;
    const defaultProviderId = validProviders.some((p) => p.id === data.defaultProviderId)
      ? String(data.defaultProviderId)
      : validProviders[0].id;
    return {
      defaultProviderId,
      providers: validProviders,
    };
  } catch {
    return FALLBACK_MAP_CONFIG;
  }
}

export function loadSavedCustomTile(): { url: string; darkFilter: boolean; activeProviderId: string | null } {
  try {
    return {
      url: localStorage.getItem(CUSTOM_URL_STORAGE_KEY) ?? '',
      darkFilter: localStorage.getItem(CUSTOM_DARK_STORAGE_KEY) === 'true',
      activeProviderId: localStorage.getItem(ACTIVE_PROVIDER_STORAGE_KEY),
    };
  } catch {
    return { url: '', darkFilter: false, activeProviderId: null };
  }
}

export function saveCustomTileSettings(url: string, darkFilter: boolean, activeProviderId: string): void {
  try {
    localStorage.setItem(CUSTOM_URL_STORAGE_KEY, url);
    localStorage.setItem(CUSTOM_DARK_STORAGE_KEY, String(darkFilter));
    localStorage.setItem(ACTIVE_PROVIDER_STORAGE_KEY, activeProviderId);
  } catch {
    // ignore storage errors
  }
}
