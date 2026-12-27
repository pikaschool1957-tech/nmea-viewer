import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Flame, Layers, Maximize2, Navigation, Settings2, X } from 'lucide-react';
import type { GpsFixSnapshot, NmeaUnitConfig } from '../../types/nmea';
import { convertNmeaSpeed } from '../../utils/nmeaConfig';
import {
  FALLBACK_MAP_CONFIG,
  isValidTileUrl,
  loadMapConfig,
  loadSavedCustomTile,
  saveCustomTileSettings,
  type MapConfigFile,
  type MapTileProvider,
} from '../../utils/mapConfig';

interface NmeaMapWidgetProps {
  fixes: GpsFixSnapshot[];
  currentFix: GpsFixSnapshot | null;
  units: NmeaUnitConfig;
  fitTrigger: number;
}

/**
 * Maps normalized speed [0..1] to a high-contrast marine/telemetry heat-map color:
 * 0.00 -> #0284C7 (slow blue)
 * 0.35 -> #10B981 (moderate emerald)
 * 0.70 -> #F59E0B (fast amber)
 * 1.00 -> #F43F5E (peak rose-red)
 */
function speedToHeatColor(ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  const stops: [number, [number, number, number]][] = [
    [0, [2, 132, 199]],
    [0.35, [16, 185, 129]],
    [0.7, [245, 158, 11]],
    [1, [244, 63, 94]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * f);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * f);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * f);
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return '#F43F5E';
}

function projectPoint(lat: number, lon: number, bearingDeg: number, distanceM: number): [number, number] {
  const R = 6371000;
  const brng = (bearingDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lon1 = (lon * Math.PI) / 180;
  const dR = distanceM / R;

  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(dR) + Math.cos(lat1) * Math.sin(dR) * Math.cos(brng));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(dR) * Math.cos(lat1),
      Math.cos(dR) - Math.sin(lat1) * Math.sin(lat2)
    );
  return [(lat2 * 180) / Math.PI, (lon2 * 180) / Math.PI];
}

function createDirectionArrowIcon(cogDeg: number, color: string): L.DivIcon {
  const html = `
    <div style="width:16px; height:16px; transform:translate(-8px,-8px); pointer-events:none;">
      <svg width="16" height="16" viewBox="0 0 16 16" style="transform:rotate(${cogDeg.toFixed(1)}deg); display:block;">
        <path d="M8 1.5 L12.5 13 L8 10 L3.5 13 Z" fill="${color}" stroke="#070B11" stroke-width="1" stroke-linejoin="round" />
      </svg>
    </div>
  `;
  return L.divIcon({
    className: 'attitude-marker-icon',
    html,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createCogMarker(fix: GpsFixSnapshot, units: NmeaUnitConfig, color: string): L.DivIcon {
  const cog = units.cogRef === 'M' && fix.cogMagDeg !== null ? fix.cogMagDeg : fix.cogTrueDeg;
  const spd = convertNmeaSpeed(fix.sogKt, units.speed).toFixed(1);

  const html = `
    <div style="position:relative; width:40px; height:40px; transform:translate(-20px,-20px);">
      <svg width="40" height="40" viewBox="0 0 40 40" style="transform:rotate(${cog.toFixed(1)}deg); display:block;">
        <circle cx="20" cy="20" r="14" fill="none" stroke="${color}" stroke-width="1.2" stroke-opacity="0.65" />
        <path d="M20 4 L27.5 28 L20 22.5 L12.5 28 Z" fill="${color}" stroke="#070B11" stroke-width="1.8" stroke-linejoin="round" />
      </svg>
      <div style="
        position:absolute;
        left:36px;
        top:9px;
        white-space:nowrap;
        background:rgba(7,11,17,0.92);
        border:1px solid ${color};
        border-radius:3px;
        padding:1px 5px;
        font-family:'IBM Plex Mono', monospace;
        font-size:10px;
        color:#F8FAFC;
        pointer-events:none;
      ">
        ${cog.toFixed(0).padStart(3, '0')}°${units.cogRef} · ${spd} ${units.speed}
      </div>
    </div>
  `;

  return L.divIcon({
    className: 'attitude-marker-icon',
    html,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function NmeaMapWidget({ fixes, currentFix, units, fitTrigger }: NmeaMapWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const fullLineRef = useRef<L.Polyline | null>(null);
  const heatGroupRef = useRef<L.LayerGroup | null>(null);
  const arrowGroupRef = useRef<L.LayerGroup | null>(null);
  const cogVectorRef = useRef<L.Polyline | null>(null);
  const actualVectorRef = useRef<L.Polyline | null>(null);
  const markerRef = useRef<L.Marker | null>(null);

  const savedTile = useMemo(() => loadSavedCustomTile(), []);
  const [mapConfig, setMapConfig] = useState<MapConfigFile>(FALLBACK_MAP_CONFIG);
  const [activeProviderId, setActiveProviderId] = useState<string>(
    () => savedTile.activeProviderId || FALLBACK_MAP_CONFIG.defaultProviderId
  );
  const [customUrl, setCustomUrl] = useState<string>(() => savedTile.url);
  const [customDark, setCustomDark] = useState<boolean>(() => savedTile.darkFilter);
  const [draftUrl, setDraftUrl] = useState<string>(
    () => savedTile.url || 'http://localhost:8080/tiles/{z}/{x}/{y}.png'
  );
  const [draftDark, setDraftDark] = useState<boolean>(() => savedTile.darkFilter);
  const [tileConfigOpen, setTileConfigOpen] = useState(false);
  const [tileUrlError, setTileUrlError] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [heatEnabled, setHeatEnabled] = useState(true);
  const [arrowsEnabled, setArrowsEnabled] = useState(true);
  const [tileErrors, setTileErrors] = useState(0);

  // Speed range across loaded fixes for consistent heat-map normalization
  const speedBoundsKt = useMemo(() => {
    if (fixes.length === 0) return { min: 0, max: 10 };
    let min = Infinity;
    let max = -Infinity;
    for (const f of fixes) {
      if (f.sogKt < min) min = f.sogKt;
      if (f.sogKt > max) max = f.sogKt;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 10 };
    if (max - min < 0.5) return { min: Math.max(0, min - 1), max: max + 1 };
    return { min, max };
  }, [fixes]);

  useEffect(() => {
    let cancelled = false;
    loadMapConfig().then((cfg) => {
      if (cancelled) return;
      setMapConfig(cfg);
      setActiveProviderId((prev) => {
        if (prev === 'custom' && savedTile.url) return 'custom';
        return cfg.providers.some((p) => p.id === prev) ? prev : cfg.defaultProviderId;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [savedTile.url]);

  const activeProvider: MapTileProvider = useMemo(() => {
    if (activeProviderId === 'custom' && isValidTileUrl(customUrl)) {
      return {
        id: 'custom',
        label: 'Custom',
        url: customUrl.trim(),
        attribution: 'Custom tile provider',
        maxZoom: 19,
        minZoom: 0,
        darkFilter: customDark,
      };
    }
    return (
      mapConfig.providers.find((p) => p.id === activeProviderId) ??
      mapConfig.providers.find((p) => p.id === mapConfig.defaultProviderId) ??
      FALLBACK_MAP_CONFIG.providers[0]
    );
  }, [activeProviderId, customUrl, customDark, mapConfig]);

  useEffect(() => {
    saveCustomTileSettings(customUrl, customDark, activeProviderId);
  }, [customUrl, customDark, activeProviderId]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [51.5055, -0.125],
      zoom: 13,
      zoomControl: false,
      preferCanvas: true,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    map.on('dragstart', () => setFollow(false));
    heatGroupRef.current = L.layerGroup().addTo(map);
    arrowGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      fullLineRef.current = null;
      heatGroupRef.current = null;
      arrowGroupRef.current = null;
      cogVectorRef.current = null;
      actualVectorRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    setTileErrors(0);
    const layer = L.tileLayer(activeProvider.url, {
      attribution: activeProvider.attribution,
      maxZoom: activeProvider.maxZoom ?? 19,
      minZoom: activeProvider.minZoom ?? 0,
    });
    layer.on('tileerror', () => setTileErrors((c) => c + 1));
    layer.on('tileload', () => setTileErrors(0));
    layer.addTo(map);
    tileLayerRef.current = layer;
  }, [activeProvider]);

  const fitTrack = useMemo(() => {
    return () => {
      const map = mapRef.current;
      if (!map || fixes.length === 0) return;
      const pts = fixes.map((f) => [f.lat, f.lon] as [number, number]);
      map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 16 });
    };
  }, [fixes]);

  useEffect(() => {
    fitTrack();
  }, [fitTrack, fitTrigger]);

  // Draw faint base full track polyline, speed heat-map segments, COG direction arrows, and live marker
  useEffect(() => {
    const map = mapRef.current;
    const heatGroup = heatGroupRef.current;
    const arrowGroup = arrowGroupRef.current;
    if (!map || !heatGroup || !arrowGroup) return;

    const fullPts = fixes.map((f) => [f.lat, f.lon] as [number, number]);
    if (!fullLineRef.current) {
      fullLineRef.current = L.polyline(fullPts, {
        color: '#64748b',
        weight: 1.5,
        opacity: 0.3,
        dashArray: '4 4',
      }).addTo(map);
    } else {
      fullLineRef.current.setLatLngs(fullPts);
    }

    heatGroup.clearLayers();
    arrowGroup.clearLayers();

    const endIdx = currentFix ? Math.min(currentFix.index, fixes.length - 1) : -1;
    const span = Math.max(0.01, speedBoundsKt.max - speedBoundsKt.min);

    if (fixes.length >= 2) {
      if (heatEnabled) {
        for (let i = 0; i < fixes.length - 1; i++) {
          const a = fixes[i];
          const b = fixes[i + 1];
          const traversed = i < endIdx;
          const avgKt = (a.sogKt + b.sogKt) / 2;
          const color = speedToHeatColor((avgKt - speedBoundsKt.min) / span);
          L.polyline(
            [
              [a.lat, a.lon],
              [b.lat, b.lon],
            ],
            {
              color,
              weight: traversed ? 4.5 : 2.5,
              opacity: traversed ? 0.95 : 0.42,
              lineCap: 'round',
            }
          ).addTo(heatGroup);
        }
      } else if (endIdx >= 1) {
        const activePts = fixes.slice(0, endIdx + 1).map((f) => [f.lat, f.lon] as [number, number]);
        L.polyline(activePts, {
          color: '#06B6D4',
          weight: 3,
          opacity: 0.92,
        }).addTo(heatGroup);
      }

      // Draw directional COG arrows spaced evenly along the track
      if (arrowsEnabled) {
        const step = Math.max(12, Math.floor(fixes.length / 18));
        for (let i = step; i < fixes.length - 1; i += step) {
          const f = fixes[i];
          const isMismatch = Math.abs(f.cogMismatchDeg) > 15;
          const color = isMismatch
            ? '#F43F5E'
            : heatEnabled
              ? speedToHeatColor((f.sogKt - speedBoundsKt.min) / span)
              : '#38BDF8';
          L.marker([f.lat, f.lon], {
            icon: createDirectionArrowIcon(f.cogTrueDeg, color),
            interactive: false,
            zIndexOffset: isMismatch ? 320 : i <= endIdx ? 250 : 180,
          }).addTo(arrowGroup);
        }
      }
    }

    if (currentFix) {
      const hasMismatch = Math.abs(currentFix.cogMismatchDeg) > 15;
      const markerColor = hasMismatch
        ? '#F43F5E'
        : heatEnabled
          ? speedToHeatColor((currentFix.sogKt - speedBoundsKt.min) / span)
          : '#06B6D4';

      // Projected reported COG dashed vector (~260m)
      const cogTip = projectPoint(currentFix.lat, currentFix.lon, currentFix.cogTrueDeg, 260);
      if (!cogVectorRef.current) {
        cogVectorRef.current = L.polyline([[currentFix.lat, currentFix.lon], cogTip], {
          color: markerColor,
          weight: hasMismatch ? 2.8 : 2,
          opacity: 0.9,
          dashArray: '5 5',
        }).addTo(map);
      } else {
        cogVectorRef.current.setLatLngs([[currentFix.lat, currentFix.lon], cogTip]);
        cogVectorRef.current.setStyle({ color: markerColor, weight: hasMismatch ? 2.8 : 2 });
      }

      // Solid white actual-movement bearing vector (shown clearly whenever COG diverges from movement)
      const actualTip = projectPoint(currentFix.lat, currentFix.lon, currentFix.trackBearingDeg, 260);
      if (!actualVectorRef.current) {
        actualVectorRef.current = L.polyline([[currentFix.lat, currentFix.lon], actualTip], {
          color: '#F8FAFC',
          weight: 2.2,
          opacity: hasMismatch ? 0.95 : 0,
        }).addTo(map);
      } else {
        actualVectorRef.current.setLatLngs([[currentFix.lat, currentFix.lon], actualTip]);
        actualVectorRef.current.setStyle({ opacity: hasMismatch ? 0.95 : 0 });
      }

      const icon = createCogMarker(currentFix, units, markerColor);
      if (!markerRef.current) {
        markerRef.current = L.marker([currentFix.lat, currentFix.lon], { icon, zIndexOffset: 500 }).addTo(map);
      } else {
        markerRef.current.setLatLng([currentFix.lat, currentFix.lon]);
        markerRef.current.setIcon(icon);
      }

      if (follow) {
        map.panTo([currentFix.lat, currentFix.lon], { animate: false });
      }
    }
  }, [fixes, currentFix, units, follow, heatEnabled, arrowsEnabled, speedBoundsKt]);

  const minSpdLabel = convertNmeaSpeed(speedBoundsKt.min, units.speed).toFixed(1);
  const maxSpdLabel = convertNmeaSpeed(speedBoundsKt.max, units.speed).toFixed(1);

  return (
    <div className="bg-[#0b111b] border border-slate-800 rounded-md flex flex-col overflow-hidden h-[380px]">
      <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-medium text-slate-300 whitespace-nowrap">
          Track Map · Speed Heat-Map &amp; COG
        </span>
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center bg-[#0f1622] border border-slate-800 rounded p-0.5">
            <Layers className="w-3 h-3 text-slate-400 ml-1.5 mr-1 shrink-0" />
            {mapConfig.providers.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setActiveProviderId(p.id)}
                title={p.url}
                className={`px-1.5 py-0.5 text-[10px] rounded whitespace-nowrap shrink-0 cursor-pointer ${
                  activeProvider.id === p.id ? 'bg-slate-800 text-cyan-400 font-medium' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
            {customUrl && isValidTileUrl(customUrl) && (
              <button
                type="button"
                onClick={() => setActiveProviderId('custom')}
                className={`px-1.5 py-0.5 text-[10px] rounded whitespace-nowrap shrink-0 cursor-pointer ${
                  activeProvider.id === 'custom' ? 'bg-slate-800 text-cyan-400 font-medium' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Custom
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setTileUrlError(null);
                setDraftUrl(customUrl || 'http://localhost:8080/tiles/{z}/{x}/{y}.png');
                setDraftDark(customDark);
                setTileConfigOpen((v) => !v);
              }}
              aria-label="Configure tile server URL"
              title="Configure custom tile URL"
              className="ml-0.5 px-1 py-0.5 text-slate-400 hover:text-cyan-400 cursor-pointer"
            >
              <Settings2 className="w-3 h-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setHeatEnabled((v) => !v)}
            title="Toggle speed heat-map coloring on track polyline"
            className={`h-6 px-2 flex items-center gap-1 text-[10px] border rounded whitespace-nowrap shrink-0 cursor-pointer ${
              heatEnabled
                ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                : 'bg-[#0f1622] border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <Flame className="w-3 h-3" />
            Heat
          </button>

          <button
            type="button"
            onClick={() => setArrowsEnabled((v) => !v)}
            title="Toggle COG direction arrows along track"
            className={`h-6 px-2 flex items-center gap-1 text-[10px] border rounded whitespace-nowrap shrink-0 cursor-pointer ${
              arrowsEnabled
                ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-300'
                : 'bg-[#0f1622] border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <Navigation className="w-3 h-3" />
            COG Dir
          </button>

          <button
            type="button"
            onClick={() => setFollow((v) => !v)}
            className={`h-6 px-2 flex items-center gap-1 text-[10px] border rounded whitespace-nowrap shrink-0 cursor-pointer ${
              follow
                ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-300'
                : 'bg-[#0f1622] border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Crosshair className="w-3 h-3" />
            Follow
          </button>

          <button
            type="button"
            onClick={fitTrack}
            className="h-6 px-2 flex items-center gap-1 text-[10px] bg-[#0f1622] border border-slate-800 rounded text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            Fit
          </button>
        </div>
      </div>

      <div className={`relative flex-1 min-h-0 ${activeProvider.darkFilter ? 'osm-dark-tiles' : ''}`}>
        <div ref={containerRef} className="w-full h-full cursor-crosshair" />

        {/* COG vs Actual Movement Mismatch Alert Badge */}
        {currentFix && Math.abs(currentFix.cogMismatchDeg) > 15 && (
          <div className="absolute top-2.5 left-2.5 z-[400] bg-[#0b111b]/95 border border-rose-500/60 rounded px-2.5 py-1.5 text-[11px] font-mono-tabular text-rose-300 pointer-events-none">
            ▲ COG mismatch {currentFix.cogMismatchDeg >= 0 ? '+' : ''}{currentFix.cogMismatchDeg.toFixed(1)}°
            <span className="text-slate-400 ml-2">
              COG {currentFix.cogTrueDeg.toFixed(0).padStart(3, '0')}° · Track {currentFix.trackBearingDeg.toFixed(0).padStart(3, '0')}°
            </span>
          </div>
        )}

        {/* Speed Heat-Map Legend */}
        {heatEnabled && fixes.length > 0 && (
          <div className="absolute bottom-3 left-3 z-[400] bg-[#0b111b]/92 border border-slate-800 rounded px-2.5 py-1.5 pointer-events-none">
            <div className="flex items-center justify-between gap-3 text-[10px] font-mono-tabular text-slate-300 mb-1">
              <span>{minSpdLabel}</span>
              <span className="text-slate-500">Speed ({units.speed})</span>
              <span>{maxSpdLabel}</span>
            </div>
            <div
              className="w-40 h-1.5 rounded-full"
              style={{
                background: 'linear-gradient(90deg, #0284C7 0%, #10B981 35%, #F59E0B 70%, #F43F5E 100%)',
              }}
            />
          </div>
        )}

        {tileConfigOpen && (
          <div className="absolute top-2 right-2 z-[450] w-72 max-w-[calc(100%-16px)] bg-[#0b111b]/98 border border-slate-700 rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-100">Custom Tile Server</span>
              <button
                type="button"
                onClick={() => setTileConfigOpen(false)}
                className="text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[10px] text-slate-400">
              Defaults load from <span className="font-mono-tabular text-slate-200">map-config.json</span>.
            </p>
            <input
              type="text"
              value={draftUrl}
              onChange={(e) => {
                setDraftUrl(e.target.value);
                setTileUrlError(null);
              }}
              placeholder="http://localhost:8080/tiles/{z}/{x}/{y}.png"
              className="w-full h-7 px-2 text-[10px] font-mono-tabular bg-[#0f1622] border border-slate-700 rounded text-slate-100 focus:outline-none focus:border-cyan-500"
            />
            <label className="flex items-center gap-2 text-[10px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draftDark}
                onChange={(e) => setDraftDark(e.target.checked)}
                className="accent-cyan-500"
              />
              Apply dark cockpit filter
            </label>
            {tileUrlError && <p className="text-[10px] text-rose-400">{tileUrlError}</p>}
            <div className="flex justify-between pt-0.5">
              <button
                type="button"
                onClick={() => {
                  setCustomUrl('');
                  setCustomDark(false);
                  setActiveProviderId(mapConfig.defaultProviderId);
                  setTileConfigOpen(false);
                }}
                className="text-[10px] text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!isValidTileUrl(draftUrl)) {
                    setTileUrlError('Include http(s):// and {z}/{x}/{y}.');
                    return;
                  }
                  setCustomUrl(draftUrl.trim());
                  setCustomDark(draftDark);
                  setActiveProviderId('custom');
                  setTileConfigOpen(false);
                }}
                className="px-2.5 py-1 text-[10px] font-semibold bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 cursor-pointer"
              >
                Apply URL
              </button>
            </div>
          </div>
        )}

        {tileErrors >= 4 && (
          <div className="absolute bottom-14 left-3 z-[400] px-2 py-1 bg-[#0b111b]/95 border border-amber-500/40 rounded text-[10px] text-amber-300">
            Tiles unreachable ({activeProvider.label}). Speed heat-map &amp; COG track remain active.
          </div>
        )}
      </div>
    </div>
  );
}
