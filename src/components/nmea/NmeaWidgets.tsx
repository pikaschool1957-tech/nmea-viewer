import { useMemo, useState } from 'react';
import { Copy, Check } from 'lucide-react';
import type {
  Constellation,
  GpsFixSnapshot,
  NmeaAlertConfig,
  NmeaUnitConfig,
  ParsedSentence,
} from '../../types/nmea';
import {
  convertNmeaAlt,
  convertNmeaDistance,
  convertNmeaSpeed,
  fixQualityLabel,
  formatElapsedSec,
  formatNmeaCoord,
} from '../../utils/nmeaConfig';

const CONSTELLATION_COLORS: Record<Constellation, string> = {
  GPS: '#06B6D4',
  GLONASS: '#F59E0B',
  Galileo: '#10B981',
  BeiDou: '#A78BFA',
  Other: '#94A3B8',
};

function WidgetShell({
  title,
  meta,
  children,
  className = '',
}: {
  title: string;
  meta?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-[#0b111b] border border-slate-800 rounded-md p-4 flex flex-col ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="text-xs font-medium text-slate-300 whitespace-nowrap">{title}</h3>
        {meta && <span className="text-[10px] font-mono-tabular text-slate-500 whitespace-nowrap">{meta}</span>}
      </div>
      <div className="flex-1 flex flex-col justify-center min-h-0">{children}</div>
    </section>
  );
}

export function CogWidget({ fix, units }: { fix: GpsFixSnapshot; units: NmeaUnitConfig }) {
  const isMag = units.cogRef === 'M' && fix.cogMagDeg !== null;
  const cog = isMag ? fix.cogMagDeg! : fix.cogTrueDeg;
  const ticks = [];
  for (let d = 0; d < 360; d += 15) {
    const isCard = d % 90 === 0;
    const isMajor = d % 30 === 0;
    const rad = ((d - 90) * Math.PI) / 180;
    const r1 = isCard ? 54 : isMajor ? 58 : 62;
    const r2 = 66;
    const labelR = 44;
    const lbl = d === 0 ? 'N' : d === 90 ? 'E' : d === 180 ? 'S' : d === 270 ? 'W' : String(d / 10);
    ticks.push(
      <g key={d}>
        <line
          x1={80 + r1 * Math.cos(rad)}
          y1={80 + r1 * Math.sin(rad)}
          x2={80 + r2 * Math.cos(rad)}
          y2={80 + r2 * Math.sin(rad)}
          stroke={d === 0 ? '#f43f5e' : isMajor ? '#e2e8f0' : '#475569'}
          strokeWidth={isCard ? 1.8 : 1}
        />
        {isMajor && (
          <text
            x={80 + labelR * Math.cos(rad)}
            y={80 + labelR * Math.sin(rad) + 3.2}
            textAnchor="middle"
            fontSize={isCard ? '10' : '8'}
            fontWeight={isCard ? '600' : '400'}
            fill={d === 0 ? '#f43f5e' : '#cbd5e1'}
            fontFamily="IBM Plex Mono, monospace"
            transform={`rotate(${cog.toFixed(1)}, ${(80 + labelR * Math.cos(rad)).toFixed(1)}, ${(80 + labelR * Math.sin(rad)).toFixed(1)})`}
          >
            {lbl}
          </text>
        )}
      </g>
    );
  }

  return (
    <WidgetShell title="Course Over Ground (COG)" meta={isMag ? 'Magnetic' : 'True'}>
      <div className="flex items-center gap-4">
        <svg viewBox="0 0 160 160" className="w-32 h-32 shrink-0 select-none">
          <circle cx="80" cy="80" r="72" fill="#090f18" stroke="#1e293b" strokeWidth="1.5" />
          <g transform={`rotate(${(-cog).toFixed(2)}, 80, 80)`}>{ticks}</g>
          <polygon points="80,14 76,6 84,6" fill="#f59e0b" />
          <path d="M80 62 L85 88 L80 83 L75 88 Z" fill="#06b6d4" />
        </svg>
        <div className="min-w-0">
          <div className="text-3xl font-semibold font-mono-tabular text-slate-100 leading-none">
            {cog.toFixed(1).padStart(5, '0')}
            <span className="text-sm text-cyan-400 ml-1">°{isMag ? 'M' : 'T'}</span>
          </div>
          <div className="mt-2.5 text-[11px] font-mono-tabular text-slate-400 space-y-1">
            <div>True: {fix.cogTrueDeg.toFixed(1).padStart(5, '0')}°T</div>
            <div>Mag: {fix.cogMagDeg !== null ? `${fix.cogMagDeg.toFixed(1).padStart(5, '0')}°M` : 'N/A'}</div>
            <div>Var: {fix.magVarDeg !== null ? `${Math.abs(fix.magVarDeg).toFixed(1)}°${fix.magVarDeg >= 0 ? 'E' : 'W'}` : '—'}</div>
          </div>
        </div>
      </div>
    </WidgetShell>
  );
}

export function SogWidget({
  fix,
  units,
  alerts,
}: {
  fix: GpsFixSnapshot;
  units: NmeaUnitConfig;
  alerts: NmeaAlertConfig;
}) {
  const val = convertNmeaSpeed(fix.sogKt, units.speed);
  const maxVal = convertNmeaSpeed(fix.maxSogKt, units.speed);
  const avgVal = convertNmeaSpeed(fix.avgSogKt, units.speed);
  const scaleMax = Math.max(10, Math.ceil(maxVal * 1.15));
  const frac = Math.max(0, Math.min(1, val / scaleMax));
  const overSpeed = fix.sogKt > alerts.maxSpeedKt;

  return (
    <WidgetShell title="Speed Over Ground (SOG)" meta={overSpeed ? '▲ Overspeed' : units.speed}>
      <div className="space-y-3">
        <div className={`text-4xl font-semibold font-mono-tabular leading-none ${overSpeed ? 'text-amber-400' : 'text-slate-100'}`}>
          {val.toFixed(1)}
          <span className="text-xs font-normal text-slate-400 ml-1.5">{units.speed}</span>
        </div>

        <div>
          <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full transition-all duration-100"
              style={{
                width: `${(frac * 100).toFixed(1)}%`,
                backgroundColor: overSpeed ? '#f59e0b' : '#06b6d4',
              }}
            />
          </div>
          <div className="flex justify-between text-[10px] font-mono-tabular text-slate-500 mt-1">
            <span>0</span>
            <span>{(scaleMax / 2).toFixed(0)}</span>
            <span>{scaleMax.toFixed(0)} {units.speed}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800 text-xs font-mono-tabular">
          <div>
            <div className="text-[10px] text-slate-500">Avg Moving</div>
            <div className="text-slate-200">{avgVal.toFixed(1)} {units.speed}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Max Recorded</div>
            <div className="text-slate-200">{maxVal.toFixed(1)} {units.speed}</div>
          </div>
        </div>
      </div>
    </WidgetShell>
  );
}

export function PositionWidget({ fix, units }: { fix: GpsFixSnapshot; units: NmeaUnitConfig }) {
  return (
    <WidgetShell title="Position" meta={units.coordFormat}>
      <div className="space-y-2.5 font-mono-tabular">
        <div>
          <div className="text-[10px] text-slate-500 font-sans">Latitude</div>
          <div className="text-xl font-semibold text-slate-100">
            {formatNmeaCoord(fix.lat, true, units.coordFormat)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-slate-500 font-sans">Longitude</div>
          <div className="text-xl font-semibold text-slate-100">
            {formatNmeaCoord(fix.lon, false, units.coordFormat)}
          </div>
        </div>
        <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
          <span>Status: {fix.status === 'A' ? 'Active (A)' : 'Void (V)'}</span>
          <span>{fix.magVarDeg !== null ? `MagVar ${Math.abs(fix.magVarDeg).toFixed(1)}°${fix.magVarDeg >= 0 ? 'E' : 'W'}` : ''}</span>
        </div>
      </div>
    </WidgetShell>
  );
}

export function AltitudeWidget({ fix, units }: { fix: GpsFixSnapshot; units: NmeaUnitConfig }) {
  const altStr = fix.altM !== null ? convertNmeaAlt(fix.altM, units.altitude).toFixed(units.altitude === 'ft' ? 0 : 1) : '—';
  const minStr = fix.minAltM !== null ? convertNmeaAlt(fix.minAltM, units.altitude).toFixed(1) : '—';
  const maxStr = fix.maxAltM !== null ? convertNmeaAlt(fix.maxAltM, units.altitude).toFixed(1) : '—';
  const vsi = units.altitude === 'ft' ? fix.vsiMps * 196.8504 : fix.vsiMps;
  const vsiUnit = units.altitude === 'ft' ? 'ft/min' : 'm/s';

  return (
    <WidgetShell title="Altitude & Vertical Speed" meta="MSL">
      <div className="space-y-3">
        <div className="text-3xl font-semibold font-mono-tabular text-slate-100 leading-none">
          {altStr}
          <span className="text-xs font-normal text-slate-400 ml-1.5">{units.altitude}</span>
        </div>
        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800 text-xs font-mono-tabular">
          <div>
            <div className="text-[10px] text-slate-500">Vertical Speed</div>
            <div className={fix.vsiMps > 0.1 ? 'text-emerald-400' : fix.vsiMps < -0.1 ? 'text-amber-400' : 'text-slate-200'}>
              {vsi >= 0 ? '+' : ''}{vsi.toFixed(units.altitude === 'ft' ? 0 : 2)} {vsiUnit}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Geoid Sep.</div>
            <div className="text-slate-200">
              {fix.geoidSepM !== null ? `${convertNmeaAlt(fix.geoidSepM, units.altitude).toFixed(1)} ${units.altitude}` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Min Alt</div>
            <div className="text-slate-300">{minStr} {units.altitude}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Max Alt</div>
            <div className="text-slate-300">{maxStr} {units.altitude}</div>
          </div>
        </div>
      </div>
    </WidgetShell>
  );
}

export function FixQualityWidget({
  fix,
  alerts,
}: {
  fix: GpsFixSnapshot;
  alerts: NmeaAlertConfig;
}) {
  const q = fixQualityLabel(fix.fixQuality);
  const hdopWarn = fix.hdop !== null && fix.hdop > alerts.maxHdop;
  const satWarn = fix.satsUsed < alerts.minSats;

  return (
    <WidgetShell title="Fix & Accuracy" meta={fix.fixType === 3 ? '3D Fix' : fix.fixType === 2 ? '2D Fix' : 'No Fix'}>
      <div className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <div
            className={`text-xl font-semibold ${
              q.tone === 'good' ? 'text-emerald-400' : q.tone === 'warn' ? 'text-amber-400' : 'text-rose-400'
            }`}
          >
            {q.tone === 'good' ? '● ' : q.tone === 'warn' ? '▲ ' : '✖ '}
            {q.label}
          </div>
          <span className={`text-xs font-mono-tabular ${satWarn ? 'text-amber-400' : 'text-slate-200'}`}>
            {fix.satsUsed} / {fix.satsInView} sats
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800 text-xs font-mono-tabular text-center">
          <div>
            <div className="text-[10px] text-slate-500">HDOP</div>
            <div className={`text-sm font-semibold ${hdopWarn ? 'text-amber-400' : 'text-slate-100'}`}>
              {fix.hdop !== null ? fix.hdop.toFixed(2) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">PDOP</div>
            <div className="text-sm font-semibold text-slate-100">
              {fix.pdop !== null ? fix.pdop.toFixed(2) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">VDOP</div>
            <div className="text-sm font-semibold text-slate-100">
              {fix.vdop !== null ? fix.vdop.toFixed(2) : '—'}
            </div>
          </div>
        </div>

        {fix.dgpsAgeSec !== null && (
          <div className="text-[10px] font-mono-tabular text-slate-400">
            DGPS correction age: {fix.dgpsAgeSec.toFixed(1)} s
          </div>
        )}
      </div>
    </WidgetShell>
  );
}

export function SkyPlotWidget({ fix }: { fix: GpsFixSnapshot }) {
  const rMax = 62;
  const cx = 80;
  const cy = 80;

  return (
    <WidgetShell title="Satellite Sky Plot" meta={`${fix.satellites.length} tracked`}>
      <div className="flex items-center gap-4">
        <svg viewBox="0 0 160 160" className="w-36 h-36 shrink-0 select-none">
          {[1, 2 / 3, 1 / 3].map((f, i) => (
            <circle
              key={i}
              cx={cx}
              cy={cy}
              r={rMax * f}
              fill={i === 0 ? '#090f18' : 'none'}
              stroke="#1e293b"
              strokeWidth="1"
            />
          ))}
          <line x1={cx - rMax} y1={cy} x2={cx + rMax} y2={cy} stroke="#1e293b" strokeWidth="1" />
          <line x1={cx} y1={cy - rMax} x2={cx} y2={cy + rMax} stroke="#1e293b" strokeWidth="1" />
          <text x={cx} y={12} textAnchor="middle" fontSize="9" fill="#94a3b8" fontFamily="IBM Plex Mono, monospace">N</text>
          <text x={cx} y={155} textAnchor="middle" fontSize="9" fill="#64748b" fontFamily="IBM Plex Mono, monospace">S</text>
          <text x={151} y={cy + 3} textAnchor="middle" fontSize="9" fill="#64748b" fontFamily="IBM Plex Mono, monospace">E</text>
          <text x={9} y={cy + 3} textAnchor="middle" fontSize="9" fill="#64748b" fontFamily="IBM Plex Mono, monospace">W</text>

          {fix.satellites.map((sat) => {
            const r = ((90 - sat.elevationDeg) / 90) * rMax;
            const rad = ((sat.azimuthDeg - 90) * Math.PI) / 180;
            const x = cx + r * Math.cos(rad);
            const y = cy + r * Math.sin(rad);
            const color = CONSTELLATION_COLORS[sat.constellation];
            return (
              <g key={`${sat.constellation}-${sat.prn}`}>
                <circle
                  cx={x}
                  cy={y}
                  r={sat.active ? 5.5 : 4}
                  fill={sat.active ? color : '#0f1622'}
                  stroke={color}
                  strokeWidth="1.5"
                />
                <text
                  x={x}
                  y={y - 8}
                  textAnchor="middle"
                  fontSize="7"
                  fill="#cbd5e1"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {sat.prn}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="space-y-1.5 text-[11px]">
          {(['GPS', 'GLONASS', 'Galileo', 'BeiDou'] as Constellation[]).map((c) => {
            const count = fix.satellites.filter((s) => s.constellation === c).length;
            if (count === 0) return null;
            return (
              <div key={c} className="flex items-center gap-2 font-mono-tabular text-slate-300">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: CONSTELLATION_COLORS[c] }} />
                <span>{c}</span>
                <span className="text-slate-500">{count}</span>
              </div>
            );
          })}
          <p className="text-[10px] text-slate-500 pt-1">Filled = used in fix</p>
        </div>
      </div>
    </WidgetShell>
  );
}

export function SnrChartWidget({ fix }: { fix: GpsFixSnapshot }) {
  return (
    <WidgetShell title="Signal Strength (SNR / C/N₀)" meta="dB-Hz">
      {fix.satellites.length === 0 ? (
        <div className="text-xs text-slate-500">No GSV satellite signal data in this log yet.</div>
      ) : (
        <div className="flex items-end gap-1.5 h-32 pt-2">
          {fix.satellites.map((sat) => {
            const hPct = Math.max(4, Math.min(100, (sat.snrDbHz / 55) * 100));
            const color = CONSTELLATION_COLORS[sat.constellation];
            return (
              <div key={`${sat.constellation}-${sat.prn}`} className="flex-1 min-w-[16px] flex flex-col items-center h-full justify-end">
                <span className="text-[9px] font-mono-tabular text-slate-400 mb-0.5">{sat.snrDbHz}</span>
                <div
                  className="w-full max-w-[24px] rounded-t-sm"
                  style={{
                    height: `${hPct}%`,
                    backgroundColor: color,
                    opacity: sat.active ? 1 : 0.35,
                  }}
                  title={`${sat.constellation} PRN ${sat.prn} · ${sat.snrDbHz} dB-Hz · El ${sat.elevationDeg}° Az ${sat.azimuthDeg}°`}
                />
                <span className="text-[9px] font-mono-tabular text-slate-500 mt-1">{sat.prn}</span>
              </div>
            );
          })}
        </div>
      )}
    </WidgetShell>
  );
}

export function TripWidget({ fix, units }: { fix: GpsFixSnapshot; units: NmeaUnitConfig }) {
  const dist = convertNmeaDistance(fix.cumDistanceM, units.distance);
  return (
    <WidgetShell title="Trip & Odometer" meta={units.distance}>
      <div className="space-y-3">
        <div className="text-3xl font-semibold font-mono-tabular text-slate-100 leading-none">
          {dist.toFixed(units.distance === 'm' ? 0 : 2)}
          <span className="text-xs font-normal text-slate-400 ml-1.5">{units.distance}</span>
        </div>
        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800 text-xs font-mono-tabular">
          <div>
            <div className="text-[10px] text-slate-500">Moving Time</div>
            <div className="text-slate-200">{formatElapsedSec(fix.movingSec)}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Stopped Time</div>
            <div className="text-slate-200">{formatElapsedSec(fix.stoppedSec)}</div>
          </div>
        </div>
      </div>
    </WidgetShell>
  );
}

export function ClockWidget({ fix }: { fix: GpsFixSnapshot }) {
  const localStr = new Date(fix.timestampMs).toLocaleTimeString([], { hour12: false });
  return (
    <WidgetShell title="GNSS Clock" meta="UTC">
      <div className="space-y-2 font-mono-tabular">
        <div className="text-3xl font-semibold text-slate-100 leading-none">{fix.timeUtcStr}</div>
        <div className="text-xs text-slate-400">{fix.dateUtcStr} UTC</div>
        <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-500">
          Browser local: {localStr}
        </div>
      </div>
    </WidgetShell>
  );
}

export function RawLogWidget({
  sentences,
  currentTimestampMs,
}: {
  sentences: ParsedSentence[];
  currentTimestampMs: number | null;
}) {
  const [filter, setFilter] = useState<string>('ALL');
  const [copied, setCopied] = useState(false);

  const visible = useMemo(() => {
    const upTo =
      currentTimestampMs !== null
        ? sentences.filter((s) => s.timestampMs === null || s.timestampMs <= currentTimestampMs)
        : sentences;
    const filtered =
      filter === 'ALL'
        ? upTo
        : filter === 'ERR'
          ? upTo.filter((s) => !s.checksumValid)
          : upTo.filter((s) => s.type === filter);
    return filtered.slice(-80).reverse();
  }, [sentences, currentTimestampMs, filter]);

  const handleCopy = () => {
    const text = visible.map((v) => v.raw).join('\n');
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <WidgetShell title="Raw NMEA Sentence Inspector" meta={`${visible.length} shown`}>
      <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          {['ALL', 'RMC', 'GGA', 'VTG', 'GSA', 'GSV', 'ZDA', 'ERR'].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setFilter(t)}
              className={`px-2 py-0.5 text-[10px] font-mono-tabular rounded border cursor-pointer ${
                filter === t
                  ? t === 'ERR'
                    ? 'bg-rose-500/15 border-rose-500/60 text-rose-300'
                    : 'bg-cyan-500/15 border-cyan-500/60 text-cyan-300'
                  : 'bg-[#0f1622] border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="h-6 px-2 flex items-center gap-1 text-[10px] border border-slate-800 bg-[#0f1622] rounded text-slate-300 hover:text-white cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      <div className="h-44 overflow-y-auto bg-[#070b11] border border-slate-800 rounded p-2 font-mono-tabular text-[11px] leading-relaxed space-y-0.5">
        {visible.length === 0 ? (
          <div className="text-slate-500">No matching sentences at current timestamp.</div>
        ) : (
          visible.map((s) => (
            <div
              key={`${s.index}-${s.raw.slice(0, 12)}`}
              className={`whitespace-nowrap ${!s.checksumValid ? 'text-rose-400' : 'text-slate-300'}`}
            >
              <span className="text-slate-600 mr-2">{String(s.index + 1).padStart(4, '0')}</span>
              {s.raw}
              {!s.checksumValid && (
                <span className="ml-2 text-[10px] text-rose-300">
                  [CHK ERR exp *{s.expectedChecksum ?? '??'}]
                </span>
              )}
            </div>
          ))
        )}
      </div>
    </WidgetShell>
  );
}
