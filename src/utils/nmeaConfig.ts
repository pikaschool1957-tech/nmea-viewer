import type {
  NmeaAlertConfig,
  NmeaAltUnit,
  NmeaCoordFormat,
  NmeaDistanceUnit,
  NmeaLayoutConfig,
  NmeaPresetId,
  NmeaSpeedUnit,
  NmeaUnitConfig,
  NmeaWidgetId,
} from '../types/nmea';

const UNITS_KEY = 'nmeaviewer_units_v1';
const LAYOUT_KEY = 'nmeaviewer_layout_v2';
const ALERTS_KEY = 'nmeaviewer_alerts_v1';

export const WIDGET_CATALOG: { id: NmeaWidgetId; label: string; description: string }[] = [
  { id: 'cog', label: 'COG Compass', description: 'Course Over Ground dial & heading' },
  { id: 'sog', label: 'SOG Speedometer', description: 'Speed Over Ground gauge, max & avg' },
  { id: 'position', label: 'Position', description: 'Latitude, longitude & magnetic variation' },
  { id: 'altitude', label: 'Altitude & VSI', description: 'MSL height, geoid & climb rate' },
  { id: 'fix', label: 'Fix & Accuracy', description: 'Fix status, satellites & HDOP/PDOP/VDOP' },
  { id: 'map', label: 'Track Map', description: 'Speed heat-map polyline & COG direction' },
  { id: 'skyplot', label: 'Sky Plot', description: 'Satellite azimuth & elevation radar' },
  { id: 'snr', label: 'Signal (SNR)', description: 'Satellite C/N₀ dB-Hz bar chart' },
  { id: 'trip', label: 'Trip Stats', description: 'Distance, moving & stopped time' },
  { id: 'clock', label: 'UTC Clock', description: 'GNSS date, UTC & local time' },
  { id: 'log', label: 'Raw NMEA Log', description: 'Filterable live sentence inspector' },
];

export const DEFAULT_ORDER: NmeaWidgetId[] = [
  'map',
  'snr',
  'skyplot',
  'fix',
  'altitude',
  'trip',
  'clock',
  'cog',
  'sog',
  'position',
  'log',
];

export const NMEA_PRESETS: Record<Exclude<NmeaPresetId, 'custom'>, NmeaLayoutConfig> = {
  helm: {
    preset: 'helm',
    visible: {
      cog: false,
      sog: false,
      position: false,
      altitude: true,
      fix: true,
      map: true,
      skyplot: true,
      snr: true,
      trip: true,
      clock: true,
      log: true,
    },
    order: DEFAULT_ORDER,
    wide: ['map', 'snr', 'log'],
  },
  survey: {
    preset: 'survey',
    visible: {
      cog: false,
      sog: true,
      position: true,
      altitude: true,
      fix: true,
      map: true,
      skyplot: true,
      snr: true,
      trip: false,
      clock: true,
      log: false,
    },
    order: ['fix', 'position', 'altitude', 'map', 'skyplot', 'snr', 'sog', 'clock', 'cog', 'trip', 'log'],
    wide: ['map', 'snr'],
  },
  diagnostics: {
    preset: 'diagnostics',
    visible: {
      cog: true,
      sog: true,
      position: false,
      altitude: false,
      fix: true,
      map: true,
      skyplot: true,
      snr: true,
      trip: false,
      clock: true,
      log: true,
    },
    order: ['fix', 'skyplot', 'snr', 'log', 'map', 'cog', 'sog', 'clock', 'position', 'altitude', 'trip'],
    wide: ['log', 'map'],
  },
};

export const DEFAULT_NMEA_UNITS: NmeaUnitConfig = {
  speed: 'kt',
  distance: 'NM',
  altitude: 'm',
  coordFormat: 'DDM',
  cogRef: 'T',
};

export const DEFAULT_NMEA_ALERTS: NmeaAlertConfig = {
  maxHdop: 2.5,
  minSats: 5,
  maxSpeedKt: 120,
  staleSec: 5,
};

export function convertNmeaSpeed(kt: number, unit: NmeaSpeedUnit): number {
  switch (unit) {
    case 'km/h':
      return kt * 1.852;
    case 'mph':
      return kt * 1.15077945;
    case 'm/s':
      return kt * 0.514444444;
    default:
      return kt;
  }
}

export function convertNmeaDistance(meters: number, unit: NmeaDistanceUnit): number {
  switch (unit) {
    case 'km':
      return meters / 1000;
    case 'mi':
      return meters * 0.000621371192;
    case 'NM':
      return meters * 0.000539956803;
    default:
      return meters;
  }
}

export function convertNmeaAlt(meters: number, unit: NmeaAltUnit): number {
  return unit === 'ft' ? meters * 3.280839895 : meters;
}

export function formatNmeaCoord(value: number, isLat: boolean, format: NmeaCoordFormat): string {
  const dir = isLat ? (value >= 0 ? 'N' : 'S') : value >= 0 ? 'E' : 'W';
  const abs = Math.abs(value);
  if (format === 'DD') {
    return `${abs.toFixed(6)}° ${dir}`;
  }
  const deg = Math.floor(abs);
  const minFull = (abs - deg) * 60;
  const degPad = isLat ? 2 : 3;
  if (format === 'DDM') {
    return `${String(deg).padStart(degPad, '0')}° ${minFull.toFixed(4).padStart(7, '0')}' ${dir}`;
  }
  const min = Math.floor(minFull);
  const sec = (minFull - min) * 60;
  return `${String(deg).padStart(degPad, '0')}° ${String(min).padStart(2, '0')}' ${sec.toFixed(1).padStart(4, '0')}" ${dir}`;
}

export function fixQualityLabel(q: number): { label: string; tone: 'good' | 'warn' | 'bad' } {
  switch (q) {
    case 4:
      return { label: 'RTK Fixed', tone: 'good' };
    case 5:
      return { label: 'RTK Float', tone: 'warn' };
    case 2:
      return { label: 'DGPS', tone: 'good' };
    case 1:
      return { label: 'GPS Fix', tone: 'good' };
    case 3:
      return { label: 'PPS Fix', tone: 'good' };
    case 6:
      return { label: 'Dead Reck.', tone: 'warn' };
    default:
      return { label: 'No Fix', tone: 'bad' };
  }
}

export function formatElapsedSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function loadNmeaUnits(): NmeaUnitConfig {
  try {
    const raw = localStorage.getItem(UNITS_KEY);
    return raw ? { ...DEFAULT_NMEA_UNITS, ...JSON.parse(raw) } : { ...DEFAULT_NMEA_UNITS };
  } catch {
    return { ...DEFAULT_NMEA_UNITS };
  }
}

export function saveNmeaUnits(cfg: NmeaUnitConfig): void {
  try {
    localStorage.setItem(UNITS_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadNmeaLayout(): NmeaLayoutConfig {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return structuredClone(NMEA_PRESETS.helm);
    const parsed = JSON.parse(raw) as Partial<NmeaLayoutConfig>;
    const base = structuredClone(NMEA_PRESETS.helm);
    return {
      preset: parsed.preset ?? base.preset,
      visible: { ...base.visible, ...(parsed.visible ?? {}) },
      order: Array.isArray(parsed.order) && parsed.order.length === DEFAULT_ORDER.length ? parsed.order : base.order,
      wide: Array.isArray(parsed.wide) ? parsed.wide : base.wide,
    };
  } catch {
    return structuredClone(NMEA_PRESETS.helm);
  }
}

export function saveNmeaLayout(cfg: NmeaLayoutConfig): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadNmeaAlerts(): NmeaAlertConfig {
  try {
    const raw = localStorage.getItem(ALERTS_KEY);
    return raw ? { ...DEFAULT_NMEA_ALERTS, ...JSON.parse(raw) } : { ...DEFAULT_NMEA_ALERTS };
  } catch {
    return { ...DEFAULT_NMEA_ALERTS };
  }
}

export function saveNmeaAlerts(cfg: NmeaAlertConfig): void {
  try {
    localStorage.setItem(ALERTS_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}
