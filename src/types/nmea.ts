export type Constellation = 'GPS' | 'GLONASS' | 'Galileo' | 'BeiDou' | 'Other';

export type NmeaSpeedUnit = 'kt' | 'km/h' | 'mph' | 'm/s';
export type NmeaDistanceUnit = 'NM' | 'km' | 'mi' | 'm';
export type NmeaAltUnit = 'm' | 'ft';
export type NmeaCoordFormat = 'DD' | 'DDM' | 'DMS';
export type CogReference = 'T' | 'M';

export type NmeaWidgetId =
  | 'cog'
  | 'sog'
  | 'position'
  | 'altitude'
  | 'fix'
  | 'map'
  | 'skyplot'
  | 'snr'
  | 'trip'
  | 'clock'
  | 'log';

export type NmeaPresetId = 'helm' | 'survey' | 'diagnostics' | 'custom';

export interface NmeaUnitConfig {
  speed: NmeaSpeedUnit;
  distance: NmeaDistanceUnit;
  altitude: NmeaAltUnit;
  coordFormat: NmeaCoordFormat;
  cogRef: CogReference;
}

export interface NmeaAlertConfig {
  maxHdop: number;
  minSats: number;
  maxSpeedKt: number;
  staleSec: number;
}

export interface NmeaLayoutConfig {
  preset: NmeaPresetId;
  visible: Record<NmeaWidgetId, boolean>;
  order: NmeaWidgetId[];
  wide: NmeaWidgetId[];
}

export interface SatelliteInfo {
  prn: string;
  constellation: Constellation;
  elevationDeg: number;
  azimuthDeg: number;
  snrDbHz: number;
  active: boolean;
}

export interface ParsedSentence {
  index: number;
  raw: string;
  talker: string;
  type: string;
  checksumPresent: boolean;
  checksumValid: boolean;
  expectedChecksum: string | null;
  receivedChecksum: string | null;
  recognized: boolean;
  timestampMs: number | null;
  fixIndex: number | null;
}

export interface GpsFixSnapshot {
  index: number;
  timestampMs: number;
  dateUtcStr: string;
  timeUtcStr: string;
  status: 'A' | 'V';
  lat: number;
  lon: number;
  sogKt: number;
  cogTrueDeg: number;
  cogMagDeg: number | null;
  trackBearingDeg: number;
  cogMismatchDeg: number;
  magVarDeg: number | null;
  altM: number | null;
  geoidSepM: number | null;
  fixQuality: number; // 0=No fix, 1=GPS, 2=DGPS, 4=RTK Fixed, 5=RTK Float
  fixType: 1 | 2 | 3; // 1=None, 2=2D, 3=3D
  satsUsed: number;
  satsInView: number;
  hdop: number | null;
  pdop: number | null;
  vdop: number | null;
  dgpsAgeSec: number | null;
  activePrns: string[];
  satellites: SatelliteInfo[];
  vsiMps: number;
  cumDistanceM: number;
  maxSogKt: number;
  avgSogKt: number;
  movingSec: number;
  stoppedSec: number;
  minAltM: number | null;
  maxAltM: number | null;
  fieldAgeSec: Record<string, number>;
}

export interface NmeaSummary {
  fileName: string;
  totalLines: number;
  validSentences: number;
  badChecksums: number;
  unknownSentences: number;
  fixCount: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  talkers: string[];
  typeCounts: Record<string, number>;
  avgFixRateHz: number;
}

export interface NmeaDataset {
  sentences: ParsedSentence[];
  fixes: GpsFixSnapshot[];
  summary: NmeaSummary;
}

export type ServerProtocol = 'ws' | 'sse' | 'poll';
export type ConnectionStatus = 'disconnected' | 'connecting' | 'live' | 'reconnecting' | 'error';

export interface ServerFeedConfig {
  protocol: ServerProtocol;
  url: string;
  pollIntervalMs: number;
  pauseBehavior: 'latest' | 'drain';
}
