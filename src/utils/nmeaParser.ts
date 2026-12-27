import type {
  Constellation,
  GpsFixSnapshot,
  NmeaDataset,
  ParsedSentence,
  SatelliteInfo,
} from '../types/nmea';

const KT_TO_MPS = 0.514444444;
const MOVING_THRESHOLD_KT = 0.5;

export function computeNmeaChecksum(body: string): string {
  let xor = 0;
  for (let i = 0; i < body.length; i++) {
    xor ^= body.charCodeAt(i);
  }
  return xor.toString(16).toUpperCase().padStart(2, '0');
}

export function validateChecksum(raw: string): {
  body: string;
  checksumPresent: boolean;
  checksumValid: boolean;
  expected: string | null;
  received: string | null;
} {
  const trimmed = raw.trim();
  const starIdx = trimmed.lastIndexOf('*');
  const startsValid = trimmed.startsWith('$') || trimmed.startsWith('!');
  if (!startsValid) {
    return { body: trimmed, checksumPresent: false, checksumValid: false, expected: null, received: null };
  }
  if (starIdx === -1) {
    return {
      body: trimmed.slice(1),
      checksumPresent: false,
      checksumValid: true, // allow checksum-less sentences as valid warning-free input
      expected: null,
      received: null,
    };
  }
  const body = trimmed.slice(1, starIdx);
  const received = trimmed.slice(starIdx + 1, starIdx + 3).toUpperCase();
  const expected = computeNmeaChecksum(body);
  return {
    body,
    checksumPresent: true,
    checksumValid: received === expected,
    expected,
    received,
  };
}

function parseNmeaLatLon(value: string, hemi: string): number | null {
  if (!value || !hemi) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const isLat = hemi === 'N' || hemi === 'S';
  const degDigits = isLat ? 2 : 3;
  if (value.indexOf('.') < degDigits) return null;
  const degrees = Number(value.slice(0, degDigits));
  const minutes = Number(value.slice(degDigits));
  if (!Number.isFinite(degrees) || !Number.isFinite(minutes)) return null;
  let dd = degrees + minutes / 60;
  if (hemi === 'S' || hemi === 'W') dd = -dd;
  if (isLat && (dd < -90 || dd > 90)) return null;
  if (!isLat && (dd < -180 || dd > 180)) return null;
  return dd;
}

function parseUtcParts(timeStr: string): { hh: number; mm: number; ss: number; ms: number } | null {
  if (!timeStr || timeStr.length < 6) return null;
  const hh = Number(timeStr.slice(0, 2));
  const mm = Number(timeStr.slice(2, 4));
  const ssFloat = Number(timeStr.slice(4));
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || !Number.isFinite(ssFloat)) return null;
  const ss = Math.floor(ssFloat);
  const ms = Math.round((ssFloat - ss) * 1000);
  return { hh, mm, ss, ms };
}

function parseRmcDate(dateStr: string): { year: number; month: number; day: number } | null {
  if (!dateStr || dateStr.length !== 6) return null;
  const day = Number(dateStr.slice(0, 2));
  const month = Number(dateStr.slice(2, 4));
  const yy = Number(dateStr.slice(4, 6));
  if (![day, month, yy].every(Number.isFinite)) return null;
  const year = yy >= 80 ? 1900 + yy : 2000 + yy;
  return { year, month, day };
}

function buildEpochMs(
  timeStr: string,
  dateParts: { year: number; month: number; day: number }
): number | null {
  const t = parseUtcParts(timeStr);
  if (!t) return null;
  return Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day, t.hh, t.mm, t.ss, t.ms);
}

function wrap360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function shortestDelta(fromDeg: number, toDeg: number): number {
  let d = toDeg - fromDeg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function forwardBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const p1 = lat1 * toRad;
  const p2 = lat2 * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return wrap360((Math.atan2(y, x) * 180) / Math.PI);
}

function haversineDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function talkerToConstellation(talker: string, prnNum?: number): Constellation {
  switch (talker) {
    case 'GP':
      return 'GPS';
    case 'GL':
      return 'GLONASS';
    case 'GA':
      return 'Galileo';
    case 'GB':
    case 'BD':
      return 'BeiDou';
    default:
      if (prnNum !== undefined) {
        if (prnNum >= 1 && prnNum <= 32) return 'GPS';
        if (prnNum >= 65 && prnNum <= 96) return 'GLONASS';
      }
      return 'Other';
  }
}

function formatUtcDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function formatUtcClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
}

const KNOWN_TYPES = new Set(['RMC', 'GGA', 'VTG', 'GSA', 'GSV', 'GLL', 'ZDA']);

/**
 * Incremental NMEA-0183 decoder used by both File Replay and Live Server Feed.
 */
export class NmeaStreamAccumulator {
  private sentences: ParsedSentence[] = [];
  private fixes: GpsFixSnapshot[] = [];
  private talkers = new Set<string>();
  private typeCounts: Record<string, number> = {};
  private badChecksums = 0;
  private unknownSentences = 0;
  private totalLines = 0;

  private dateParts = { year: 2026, month: 12, day: 27 };
  private lastEpochMs: number | null = null;
  private pendingEpochMs: number | null = null;

  private status: 'A' | 'V' = 'V';
  private lat: number | null = null;
  private lon: number | null = null;
  private sogKt = 0;
  private cogTrueDeg = 0;
  private cogMagDeg: number | null = null;
  private magVarDeg: number | null = null;
  private altM: number | null = null;
  private geoidSepM: number | null = null;
  private fixQuality = 0;
  private fixType: 1 | 2 | 3 = 1;
  private satsUsed = 0;
  private satsInView = 0;
  private hdop: number | null = null;
  private pdop: number | null = null;
  private vdop: number | null = null;
  private dgpsAgeSec: number | null = null;

  private activePrnsBySystem = new Map<string, string[]>();
  private gsvBuffer = new Map<string, Map<string, SatelliteInfo>>();
  private satellitesByPrn = new Map<string, SatelliteInfo>();

  private cumDistanceM = 0;
  private maxSogKt = 0;
  private sogSumMoving = 0;
  private movingSamples = 0;
  private movingSec = 0;
  private stoppedSec = 0;
  private minAltM: number | null = null;
  private maxAltM: number | null = null;
  private vsiMps = 0;

  private fieldUpdatedAt: Record<string, number> = {};
  private maxLogKept: number;

  constructor(maxLogKept = 2000) {
    this.maxLogKept = maxLogKept;
  }

  private getActivePrns(): string[] {
    const set = new Set<string>();
    for (const list of this.activePrnsBySystem.values()) {
      for (const p of list) set.add(p);
    }
    return Array.from(set).sort();
  }

  private emitFix(epochMs: number): void {
    if (this.lat === null || this.lon === null) return;

    let trackBearingDeg = this.cogTrueDeg;
    let cogMismatchDeg = 0;

    const prev = this.fixes.length > 0 ? this.fixes[this.fixes.length - 1] : null;
    if (prev && epochMs > prev.timestampMs) {
      const dtSec = (epochMs - prev.timestampMs) / 1000;
      const dDist = haversineDistanceM(prev.lat, prev.lon, this.lat, this.lon);
      if (dDist > 1.0 && this.sogKt >= MOVING_THRESHOLD_KT) {
        trackBearingDeg = forwardBearingDeg(prev.lat, prev.lon, this.lat, this.lon);
        cogMismatchDeg = shortestDelta(trackBearingDeg, this.cogTrueDeg);
      }
      if (dDist < 5000) {
        this.cumDistanceM += dDist;
      }
      if (dtSec > 0.05 && dtSec < 60) {
        if (this.sogKt >= MOVING_THRESHOLD_KT) {
          this.movingSec += dtSec;
          this.sogSumMoving += this.sogKt;
          this.movingSamples += 1;
        } else {
          this.stoppedSec += dtSec;
        }
        if (this.altM !== null && prev.altM !== null) {
          this.vsiMps = (this.altM - prev.altM) / dtSec;
        }
      }
    }

    if (this.sogKt > this.maxSogKt) {
      this.maxSogKt = this.sogKt;
    }
    if (this.altM !== null) {
      this.minAltM = this.minAltM === null ? this.altM : Math.min(this.minAltM, this.altM);
      this.maxAltM = this.maxAltM === null ? this.altM : Math.max(this.maxAltM, this.altM);
    }

    const activePrns = this.getActivePrns();
    const activeSet = new Set(activePrns);
    const satellites: SatelliteInfo[] = Array.from(this.satellitesByPrn.values())
      .map((s) => ({ ...s, active: activeSet.has(s.prn) }))
      .sort((a, b) => Number(a.prn) - Number(b.prn));

    const satsInView = Math.max(this.satsInView, satellites.length);
    const avgSogKt =
      this.movingSamples > 0 ? this.sogSumMoving / this.movingSamples : this.sogKt;

    const fieldAgeSec: Record<string, number> = {};
    for (const [k, t] of Object.entries(this.fieldUpdatedAt)) {
      fieldAgeSec[k] = Math.max(0, (epochMs - t) / 1000);
    }

    const snap: GpsFixSnapshot = {
      index: this.fixes.length,
      timestampMs: epochMs,
      dateUtcStr: formatUtcDate(epochMs),
      timeUtcStr: formatUtcClock(epochMs),
      status: this.status,
      lat: this.lat,
      lon: this.lon,
      sogKt: this.sogKt,
      cogTrueDeg: this.cogTrueDeg,
      cogMagDeg:
        this.cogMagDeg !== null
          ? this.cogMagDeg
          : this.magVarDeg !== null
            ? wrap360(this.cogTrueDeg - this.magVarDeg)
            : null,
      trackBearingDeg,
      cogMismatchDeg,
      magVarDeg: this.magVarDeg,
      altM: this.altM,
      geoidSepM: this.geoidSepM,
      fixQuality: this.fixQuality,
      fixType: this.fixType,
      satsUsed: this.satsUsed || activePrns.length,
      satsInView,
      hdop: this.hdop,
      pdop: this.pdop,
      vdop: this.vdop,
      dgpsAgeSec: this.dgpsAgeSec,
      activePrns,
      satellites,
      vsiMps: this.vsiMps,
      cumDistanceM: this.cumDistanceM,
      maxSogKt: this.maxSogKt,
      avgSogKt,
      movingSec: this.movingSec,
      stoppedSec: this.stoppedSec,
      minAltM: this.minAltM,
      maxAltM: this.maxAltM,
      fieldAgeSec,
    };

    if (prev && prev.timestampMs === epochMs) {
      snap.index = prev.index;
      this.fixes[this.fixes.length - 1] = snap;
    } else {
      this.fixes.push(snap);
    }
  }

  public pushLine(rawLine: string): ParsedSentence | null {
    const trimmed = rawLine.trim();
    if (!trimmed) return null;

    const index = this.totalLines++;
    const chk = validateChecksum(trimmed);
    const fields = chk.body.split(',');
    const header = (fields[0] ?? '').toUpperCase();
    const talker = header.length >= 2 ? header.slice(0, 2) : 'UN';
    const type = header.length >= 5 ? header.slice(2, 5) : header;
    const recognized = KNOWN_TYPES.has(type);

    this.talkers.add(talker);
    this.typeCounts[type] = (this.typeCounts[type] ?? 0) + 1;

    if (!chk.checksumValid) {
      this.badChecksums += 1;
    } else if (!recognized) {
      this.unknownSentences += 1;
    }

    let tsMs: number | null = this.lastEpochMs;

    if (chk.checksumValid && recognized) {
      if (type === 'ZDA') {
        const day = Number(fields[2]);
        const month = Number(fields[3]);
        const year = Number(fields[4]);
        if ([day, month, year].every(Number.isFinite) && year >= 1980) {
          this.dateParts = { year, month, day };
        }
        const zTs = buildEpochMs(fields[1] ?? '', this.dateParts);
        if (zTs !== null) {
          tsMs = zTs;
          this.lastEpochMs = zTs;
          this.fieldUpdatedAt.clock = zTs;
        }
      } else if (type === 'RMC') {
        const dParts = parseRmcDate(fields[9] ?? '');
        if (dParts) this.dateParts = dParts;
        const rTs = buildEpochMs(fields[1] ?? '', this.dateParts);
        if (rTs !== null) {
          tsMs = rTs;
          if (this.pendingEpochMs !== null && rTs !== this.pendingEpochMs) {
            this.emitFix(this.pendingEpochMs);
          }
          this.pendingEpochMs = rTs;
          this.lastEpochMs = rTs;
          this.fieldUpdatedAt.clock = rTs;
        }
        const st = (fields[2] ?? 'V').toUpperCase();
        this.status = st === 'A' ? 'A' : 'V';
        const lat = parseNmeaLatLon(fields[3] ?? '', (fields[4] ?? '').toUpperCase());
        const lon = parseNmeaLatLon(fields[5] ?? '', (fields[6] ?? '').toUpperCase());
        if (lat !== null && lon !== null) {
          this.lat = lat;
          this.lon = lon;
          if (tsMs !== null) this.fieldUpdatedAt.pos = tsMs;
        }
        const sog = Number(fields[7]);
        if (fields[7] !== '' && Number.isFinite(sog)) {
          this.sogKt = Math.max(0, sog);
          if (tsMs !== null) this.fieldUpdatedAt.sog = tsMs;
        }
        const cog = Number(fields[8]);
        if (fields[8] !== '' && Number.isFinite(cog)) {
          this.cogTrueDeg = wrap360(cog);
          if (tsMs !== null) this.fieldUpdatedAt.cog = tsMs;
        }
        const mv = Number(fields[10]);
        if (fields[10] !== '' && Number.isFinite(mv)) {
          const mvDir = (fields[11] ?? 'E').toUpperCase();
          this.magVarDeg = mvDir === 'W' ? -Math.abs(mv) : Math.abs(mv);
        }
      } else if (type === 'GGA') {
        const gTs = buildEpochMs(fields[1] ?? '', this.dateParts);
        if (gTs !== null) {
          tsMs = gTs;
          if (this.pendingEpochMs !== null && gTs !== this.pendingEpochMs) {
            this.emitFix(this.pendingEpochMs);
          }
          this.pendingEpochMs = gTs;
          this.lastEpochMs = gTs;
        }
        const lat = parseNmeaLatLon(fields[2] ?? '', (fields[3] ?? '').toUpperCase());
        const lon = parseNmeaLatLon(fields[4] ?? '', (fields[5] ?? '').toUpperCase());
        if (lat !== null && lon !== null) {
          this.lat = lat;
          this.lon = lon;
          if (tsMs !== null) this.fieldUpdatedAt.pos = tsMs;
        }
        const qual = Number(fields[6]);
        if (Number.isFinite(qual)) {
          this.fixQuality = qual;
          if (qual === 0) this.status = 'V';
          else if (this.status === 'V') this.status = 'A';
          if (tsMs !== null) this.fieldUpdatedAt.fix = tsMs;
        }
        const sats = Number(fields[7]);
        if (Number.isFinite(sats)) this.satsUsed = sats;
        const hdop = Number(fields[8]);
        if (fields[8] !== '' && Number.isFinite(hdop)) this.hdop = hdop;
        const alt = Number(fields[9]);
        if (fields[9] !== '' && Number.isFinite(alt)) {
          this.altM = alt;
          if (tsMs !== null) this.fieldUpdatedAt.alt = tsMs;
        }
        const geoid = Number(fields[11]);
        if (fields[11] !== '' && Number.isFinite(geoid)) this.geoidSepM = geoid;
        const age = Number(fields[13]);
        this.dgpsAgeSec = fields[13] !== '' && Number.isFinite(age) ? age : null;
      } else if (type === 'VTG') {
        const cogT = Number(fields[1]);
        if (fields[1] !== '' && Number.isFinite(cogT)) {
          this.cogTrueDeg = wrap360(cogT);
          if (tsMs !== null) this.fieldUpdatedAt.cog = tsMs;
        }
        const cogM = Number(fields[3]);
        if (fields[3] !== '' && Number.isFinite(cogM)) {
          this.cogMagDeg = wrap360(cogM);
        }
        const spdKt = Number(fields[5]);
        if (fields[5] !== '' && Number.isFinite(spdKt)) {
          this.sogKt = Math.max(0, spdKt);
          if (tsMs !== null) this.fieldUpdatedAt.sog = tsMs;
        } else {
          const spdKmh = Number(fields[7]);
          if (fields[7] !== '' && Number.isFinite(spdKmh)) {
            this.sogKt = Math.max(0, spdKmh / 3.6 / KT_TO_MPS);
          }
        }
      } else if (type === 'GSA') {
        const ft = Number(fields[2]);
        if (ft === 1 || ft === 2 || ft === 3) this.fixType = ft;
        const sysId = fields[18] ?? talker;
        const prns: string[] = [];
        for (let i = 3; i <= 14; i++) {
          const p = (fields[i] ?? '').trim();
          if (p) prns.push(p.padStart(2, '0'));
        }
        this.activePrnsBySystem.set(sysId, prns);
        const pdop = Number(fields[15]);
        const hdop = Number(fields[16]);
        const vdop = Number(fields[17]);
        if (fields[15] !== '' && Number.isFinite(pdop)) this.pdop = pdop;
        if (fields[16] !== '' && Number.isFinite(hdop)) this.hdop = hdop;
        if (fields[17] !== '' && Number.isFinite(vdop)) this.vdop = vdop;
        if (tsMs !== null) this.fieldUpdatedAt.dop = tsMs;
      } else if (type === 'GSV') {
        const totalMsgs = Number(fields[1]);
        const msgNum = Number(fields[2]);
        const totalSats = Number(fields[3]);
        if (Number.isFinite(totalSats)) this.satsInView = Math.max(this.satsInView, totalSats);

        let buf = this.gsvBuffer.get(talker);
        if (!buf || msgNum === 1) {
          buf = new Map<string, SatelliteInfo>();
          this.gsvBuffer.set(talker, buf);
        }

        for (let i = 4; i + 3 < fields.length; i += 4) {
          const prnRaw = (fields[i] ?? '').trim();
          if (!prnRaw) continue;
          const prn = prnRaw.padStart(2, '0');
          const el = Number(fields[i + 1]) || 0;
          const az = Number(fields[i + 2]) || 0;
          const snr = Number(fields[i + 3]) || 0;
          buf.set(prn, {
            prn,
            constellation: talkerToConstellation(talker, Number(prn)),
            elevationDeg: Math.max(0, Math.min(90, el)),
            azimuthDeg: wrap360(az),
            snrDbHz: Math.max(0, Math.min(99, snr)),
            active: false,
          });
        }

        if (msgNum === totalMsgs) {
          // Commit updated constellation satellites
          const cName = talkerToConstellation(talker);
          for (const [k, v] of Array.from(this.satellitesByPrn.entries())) {
            if (v.constellation === cName) this.satellitesByPrn.delete(k);
          }
          for (const [k, v] of buf.entries()) {
            this.satellitesByPrn.set(k, v);
          }
          this.satsInView = this.satellitesByPrn.size;
        }
      } else if (type === 'GLL') {
        const lat = parseNmeaLatLon(fields[1] ?? '', (fields[2] ?? '').toUpperCase());
        const lon = parseNmeaLatLon(fields[3] ?? '', (fields[4] ?? '').toUpperCase());
        const gTs = buildEpochMs(fields[5] ?? '', this.dateParts);
        if (lat !== null && lon !== null) {
          this.lat = lat;
          this.lon = lon;
        }
        if (fields[6]) this.status = fields[6].toUpperCase() === 'A' ? 'A' : 'V';
        if (gTs !== null) {
          tsMs = gTs;
          this.lastEpochMs = gTs;
          if (this.pendingEpochMs === null) this.pendingEpochMs = gTs;
        }
      }
    }

    const fixIndex = this.fixes.length > 0 ? this.fixes.length - 1 : null;
    const record: ParsedSentence = {
      index,
      raw: trimmed,
      talker,
      type,
      checksumPresent: chk.checksumPresent,
      checksumValid: chk.checksumValid,
      expectedChecksum: chk.expected,
      receivedChecksum: chk.received,
      recognized,
      timestampMs: tsMs,
      fixIndex,
    };

    this.sentences.push(record);
    if (this.sentences.length > this.maxLogKept) {
      this.sentences.shift();
    }
    return record;
  }

  public flush(): void {
    if (this.pendingEpochMs !== null) {
      this.emitFix(this.pendingEpochMs);
      this.pendingEpochMs = null;
    }
  }

  public getLatestFix(): GpsFixSnapshot | null {
    if (this.pendingEpochMs !== null && this.lat !== null && this.lon !== null) {
      this.emitFix(this.pendingEpochMs);
    }
    return this.fixes.length > 0 ? this.fixes[this.fixes.length - 1] : null;
  }

  public toDataset(fileName: string): NmeaDataset {
    this.flush();
    const startMs = this.fixes.length > 0 ? this.fixes[0].timestampMs : 0;
    const endMs = this.fixes.length > 0 ? this.fixes[this.fixes.length - 1].timestampMs : 0;
    const durationMs = Math.max(0, endMs - startMs);
    const avgFixRateHz =
      this.fixes.length > 1 && durationMs > 0 ? (this.fixes.length - 1) / (durationMs / 1000) : 0;

    return {
      sentences: this.sentences,
      fixes: this.fixes,
      summary: {
        fileName,
        totalLines: this.totalLines,
        validSentences: this.totalLines - this.badChecksums,
        badChecksums: this.badChecksums,
        unknownSentences: this.unknownSentences,
        fixCount: this.fixes.length,
        startMs,
        endMs,
        durationMs,
        talkers: Array.from(this.talkers).sort(),
        typeCounts: { ...this.typeCounts },
        avgFixRateHz,
      },
    };
  }
}

export function parseNmeaFile(rawText: string, fileName: string): NmeaDataset {
  const acc = new NmeaStreamAccumulator(5000);
  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const line of lines) {
    acc.pushLine(line);
  }
  return acc.toDataset(fileName);
}
