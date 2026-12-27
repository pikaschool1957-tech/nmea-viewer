import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { ArrowDown, ArrowUp, Download, FileText, Upload, X } from 'lucide-react';
import type {
  NmeaAlertConfig,
  NmeaLayoutConfig,
  NmeaPresetId,
  NmeaSummary,
  NmeaUnitConfig,
  NmeaWidgetId,
} from '../../types/nmea';
import {
  DEFAULT_NMEA_ALERTS,
  NMEA_PRESETS,
  WIDGET_CATALOG,
} from '../../utils/nmeaConfig';
import { formatDurationMs } from '../../utils/units';

interface NmeaFileModalProps {
  open: boolean;
  onClose: () => void;
  summary: NmeaSummary | null;
  onImportText: (text: string, fileName: string) => void;
  onLoadSample: () => void;
  onDownloadSample: () => void;
}

export function NmeaFileModal({
  open,
  onClose,
  summary,
  onImportText,
  onLoadSample,
  onDownloadSample,
}: NmeaFileModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const readFile = (file: File) => {
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        onImportText(String(reader.result ?? ''), file.name);
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to parse NMEA file.');
      }
    };
    reader.onerror = () => setErrorMsg('Could not read the selected file.');
    reader.readAsText(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) readFile(f);
  };

  return (
    <div className="fixed inset-0 z-[1000] bg-black/70 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Load NMEA file">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#0b111b] border border-slate-800 rounded-lg">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Load NMEA-0183 File</h2>
            <p className="text-xs text-slate-400 mt-0.5">Supports .nmea, .txt, .log, and .csv parsed locally in your browser.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="h-8 w-8 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`border border-dashed rounded-md p-6 text-center transition-colors ${
              dragging ? 'border-cyan-400 bg-cyan-500/10' : 'border-slate-700 bg-[#0f1622]'
            }`}
          >
            <Upload className="w-6 h-6 text-cyan-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-100">Drop an NMEA log file here</p>
            <p className="text-xs text-slate-400 mt-1">
              Decodes RMC, GGA, VTG, GSA, GSV, GLL, and ZDA with XOR checksum verification
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 cursor-pointer"
              >
                Choose File
              </button>
              <button
                type="button"
                onClick={() => {
                  onLoadSample();
                  onClose();
                }}
                className="px-4 py-2 text-xs font-medium bg-slate-800 text-slate-100 rounded-md hover:bg-slate-700 cursor-pointer"
              >
                Load 360-Point Sample
              </button>
              <button
                type="button"
                onClick={onDownloadSample}
                className="px-3 py-2 text-xs font-medium border border-slate-700 text-slate-300 rounded-md hover:text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download Sample
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".nmea,.txt,.log,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) readFile(f);
                e.target.value = '';
              }}
            />
          </div>

          {errorMsg && (
            <div className="px-3 py-2 border border-rose-500/40 bg-rose-500/10 rounded text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {summary && (
            <div className="pt-3 border-t border-slate-800 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <FileText className="w-4 h-4 text-cyan-400" />
                Active Log: <span className="font-mono-tabular text-slate-100">{summary.fileName}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono-tabular">
                <div>
                  <div className="text-[10px] text-slate-500">Total Lines</div>
                  <div className="text-slate-100 font-semibold">{summary.totalLines}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">GPS Fixes</div>
                  <div className="text-slate-100 font-semibold">{summary.fixCount} · {summary.avgFixRateHz.toFixed(1)} Hz</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Bad Checksums</div>
                  <div className={summary.badChecksums > 0 ? 'text-rose-400 font-semibold' : 'text-emerald-400 font-semibold'}>
                    {summary.badChecksums}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Duration</div>
                  <div className="text-slate-100 font-semibold">{formatDurationMs(summary.durationMs)}</div>
                </div>
              </div>
              <div className="text-[11px] font-mono-tabular text-slate-400">
                Talkers: {summary.talkers.join(', ') || '—'}
                <span className="mx-2 text-slate-600">·</span>
                Types:{' '}
                {Object.entries(summary.typeCounts)
                  .map(([k, v]) => `${k}(${v})`)
                  .join(' ')}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface CustomizeDrawerProps {
  open: boolean;
  onClose: () => void;
  layout: NmeaLayoutConfig;
  onChangeLayout: (next: NmeaLayoutConfig) => void;
  units: NmeaUnitConfig;
  onChangeUnits: (next: NmeaUnitConfig) => void;
  alerts: NmeaAlertConfig;
  onChangeAlerts: (next: NmeaAlertConfig) => void;
}

export function CustomizeDrawer({
  open,
  onClose,
  layout,
  onChangeLayout,
  units,
  onChangeUnits,
  alerts,
  onChangeAlerts,
}: CustomizeDrawerProps) {
  if (!open) return null;

  const toggleWidget = (id: NmeaWidgetId) => {
    onChangeLayout({
      ...layout,
      preset: 'custom',
      visible: { ...layout.visible, [id]: !layout.visible[id] },
    });
  };

  const toggleWide = (id: NmeaWidgetId) => {
    const exists = layout.wide.includes(id);
    onChangeLayout({
      ...layout,
      preset: 'custom',
      wide: exists ? layout.wide.filter((w) => w !== id) : [...layout.wide, id],
    });
  };

  const moveWidget = (id: NmeaWidgetId, dir: -1 | 1) => {
    const idx = layout.order.indexOf(id);
    const nextIdx = idx + dir;
    if (idx === -1 || nextIdx < 0 || nextIdx >= layout.order.length) return;
    const copy = [...layout.order];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    onChangeLayout({ ...layout, preset: 'custom', order: copy });
  };

  const applyPreset = (id: Exclude<NmeaPresetId, 'custom'>) => {
    onChangeLayout(structuredClone(NMEA_PRESETS[id]));
  };

  return (
    <div className="fixed inset-0 z-[1000] bg-black/55 flex justify-end" role="dialog" aria-modal="true" aria-label="Customize display">
      <div className="w-full max-w-md h-full bg-[#0b111b] border-l border-slate-800 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Customize Display &amp; Units</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">Changes save automatically in your browser.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customize drawer"
            className="h-8 w-8 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Presets */}
          <div>
            <div className="text-[11px] font-medium text-slate-400 mb-2">Layout Presets</div>
            <div className="grid grid-cols-3 gap-1.5 bg-[#0f1622] border border-slate-800 p-1 rounded-md">
              {(['helm', 'survey', 'diagnostics'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`py-1.5 text-xs rounded capitalize cursor-pointer ${
                    layout.preset === p ? 'bg-slate-800 text-cyan-400 font-medium' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {p === 'helm' ? 'Helm' : p === 'survey' ? 'Survey' : 'Diagnostics'}
                </button>
              ))}
            </div>
          </div>

          {/* Widget Visibility, Order & Width */}
          <div className="border-t border-slate-800 pt-4 space-y-2">
            <div className="text-[11px] font-medium text-slate-400 mb-1">Widgets (Show / Reorder / Span)</div>
            <div className="divide-y divide-slate-800/70">
              {layout.order.map((id, idx) => {
                const meta = WIDGET_CATALOG.find((w) => w.id === id);
                if (!meta) return null;
                const isWide = layout.wide.includes(id);
                return (
                  <div key={id} className="py-2 flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2.5 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={layout.visible[id]}
                        onChange={() => toggleWidget(id)}
                        className="accent-cyan-500 shrink-0"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-slate-200 truncate">{meta.label}</span>
                        <span className="block text-[10px] text-slate-500 truncate">{meta.description}</span>
                      </span>
                    </label>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleWide(id)}
                        className={`px-1.5 py-0.5 text-[10px] border rounded cursor-pointer ${
                          isWide ? 'border-cyan-500/60 text-cyan-300 bg-cyan-500/10' : 'border-slate-800 text-slate-500 hover:text-slate-200'
                        }`}
                      >
                        {isWide ? 'Wide' : '1×'}
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveWidget(id, -1)}
                        aria-label={`Move ${meta.label} up`}
                        className="p-1 text-slate-400 hover:text-slate-100 disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === layout.order.length - 1}
                        onClick={() => moveWidget(id, 1)}
                        aria-label={`Move ${meta.label} down`}
                        className="p-1 text-slate-400 hover:text-slate-100 disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Units */}
          <div className="border-t border-slate-800 pt-4 space-y-3">
            <div className="text-[11px] font-medium text-slate-400">Display Units</div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[10px] text-slate-500 mb-1">Speed (SOG)</label>
                <select
                  value={units.speed}
                  onChange={(e) => onChangeUnits({ ...units, speed: e.target.value as NmeaUnitConfig['speed'] })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100 cursor-pointer"
                >
                  <option value="kt">Knots (kt)</option>
                  <option value="km/h">km/h</option>
                  <option value="mph">mph</option>
                  <option value="m/s">m/s</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-1">Distance (Trip)</label>
                <select
                  value={units.distance}
                  onChange={(e) => onChangeUnits({ ...units, distance: e.target.value as NmeaUnitConfig['distance'] })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100 cursor-pointer"
                >
                  <option value="NM">Nautical Mi (NM)</option>
                  <option value="km">Kilometers (km)</option>
                  <option value="mi">Miles (mi)</option>
                  <option value="m">Meters (m)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-1">Altitude</label>
                <select
                  value={units.altitude}
                  onChange={(e) => onChangeUnits({ ...units, altitude: e.target.value as NmeaUnitConfig['altitude'] })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100 cursor-pointer"
                >
                  <option value="m">Meters (m)</option>
                  <option value="ft">Feet (ft)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-1">Coordinates</label>
                <select
                  value={units.coordFormat}
                  onChange={(e) => onChangeUnits({ ...units, coordFormat: e.target.value as NmeaUnitConfig['coordFormat'] })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100 cursor-pointer"
                >
                  <option value="DDM">DDM (deg min)</option>
                  <option value="DD">DD (decimal)</option>
                  <option value="DMS">DMS (deg min sec)</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-[10px] text-slate-500 mb-1">COG Reference</label>
                <select
                  value={units.cogRef}
                  onChange={(e) => onChangeUnits({ ...units, cogRef: e.target.value as NmeaUnitConfig['cogRef'] })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100 cursor-pointer"
                >
                  <option value="T">True North (°T)</option>
                  <option value="M">Magnetic North (°M when MagVar available)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Alerts */}
          <div className="border-t border-slate-800 pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-400">Alert Thresholds</span>
              <button
                type="button"
                onClick={() => onChangeAlerts({ ...DEFAULT_NMEA_ALERTS })}
                className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                Reset
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs font-mono-tabular">
              <div>
                <label className="block text-[10px] text-slate-500 font-sans mb-1">Max HDOP</label>
                <input
                  type="number"
                  step="0.1"
                  value={alerts.maxHdop}
                  onChange={(e) => onChangeAlerts({ ...alerts, maxHdop: Number(e.target.value) || 2.5 })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 font-sans mb-1">Min Satellites</label>
                <input
                  type="number"
                  value={alerts.minSats}
                  onChange={(e) => onChangeAlerts({ ...alerts, minSats: Number(e.target.value) || 4 })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 font-sans mb-1">Overspeed (kt)</label>
                <input
                  type="number"
                  value={alerts.maxSpeedKt}
                  onChange={(e) => onChangeAlerts({ ...alerts, maxSpeedKt: Number(e.target.value) || 120 })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 font-sans mb-1">Stale Timeout (s)</label>
                <input
                  type="number"
                  value={alerts.staleSec}
                  onChange={(e) => onChangeAlerts({ ...alerts, staleSec: Number(e.target.value) || 5 })}
                  className="w-full h-8 px-2 bg-[#0f1622] border border-slate-700 rounded text-slate-100"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
