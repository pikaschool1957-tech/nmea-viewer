import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Pause,
  Play,
  Radio,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Upload,
} from 'lucide-react';
import sampleNmeaRaw from '../../data/sample_nmea_360.nmea?raw';
import type {
  ConnectionStatus,
  GpsFixSnapshot,
  NmeaAlertConfig,
  NmeaDataset,
  NmeaLayoutConfig,
  NmeaPresetId,
  NmeaUnitConfig,
  NmeaWidgetId,
  ParsedSentence,
  ServerFeedConfig,
  ServerProtocol,
} from '../../types/nmea';
import { NmeaStreamAccumulator, parseNmeaFile } from '../../utils/nmeaParser';
import {
  fixQualityLabel,
  loadNmeaAlerts,
  loadNmeaLayout,
  loadNmeaUnits,
  NMEA_PRESETS,
  saveNmeaAlerts,
  saveNmeaLayout,
  saveNmeaUnits,
  WIDGET_CATALOG,
} from '../../utils/nmeaConfig';
import { formatDurationMs } from '../../utils/units';
import { NmeaMapWidget } from './NmeaMapWidget';
import {
  AltitudeWidget,
  ClockWidget,
  CogWidget,
  FixQualityWidget,
  PositionWidget,
  RawLogWidget,
  SkyPlotWidget,
  SnrChartWidget,
  SogWidget,
  TripWidget,
} from './NmeaWidgets';
import { CustomizeDrawer, NmeaFileModal } from './NmeaModals';

type Mode = 'file' | 'server';
const SPEEDS = [0.5, 1, 2, 5, 10, 20];

export function NmeaApp() {
  const [mode, setMode] = useState<Mode>('file');
  const [units, setUnits] = useState<NmeaUnitConfig>(() => loadNmeaUnits());
  const [layout, setLayout] = useState<NmeaLayoutConfig>(() => loadNmeaLayout());
  const [alerts, setAlerts] = useState<NmeaAlertConfig>(() => loadNmeaAlerts());

  // File replay state
  const [dataset, setDataset] = useState<NmeaDataset | null>(() => {
    try {
      return parseNmeaFile(sampleNmeaRaw, 'sample_nmea_360.nmea');
    } catch {
      return null;
    }
  });
  const [fixIndex, setFixIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);

  // Server feed state
  const [serverCfg, setServerCfg] = useState<ServerFeedConfig>({
    protocol: 'ws',
    url: 'ws://localhost:8081/nmea',
    pollIntervalMs: 1000,
    pauseBehavior: 'latest',
  });
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('disconnected');
  const [serverPaused, setServerPaused] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [liveFixes, setLiveFixes] = useState<GpsFixSnapshot[]>([]);
  const [liveSentences, setLiveSentences] = useState<ParsedSentence[]>([]);
  const [liveBadChecksums, setLiveBadChecksums] = useState(0);
  const [lastRxMs, setLastRxMs] = useState<number | null>(null);

  const serverAccRef = useRef<NmeaStreamAccumulator | null>(null);
  const pausedBufferRef = useRef<string[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const pollRef = useRef<number | null>(null);
  const serverPausedRef = useRef(serverPaused);
  serverPausedRef.current = serverPaused;

  // Modals & toast
  const [fileModalOpen, setFileModalOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3000);
  }, []);

  useEffect(() => saveNmeaUnits(units), [units]);
  useEffect(() => saveNmeaLayout(layout), [layout]);
  useEffect(() => saveNmeaAlerts(alerts), [alerts]);

  // File playback timer
  useEffect(() => {
    if (!isPlaying || mode !== 'file' || !dataset || dataset.fixes.length < 2) return;
    const intervalMs = Math.max(40, 1000 / speed);
    const id = window.setInterval(() => {
      setFixIndex((prev) => {
        if (prev + 1 >= dataset.fixes.length) {
          if (loop) return 0;
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isPlaying, mode, dataset, speed, loop]);

  const stopServer = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
    }
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
    setConnStatus('disconnected');
  }, []);

  useEffect(() => () => stopServer(), [stopServer]);

  const ingestServerChunk = useCallback((chunk: string) => {
    const lines = chunk.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return;
    setLastRxMs(Date.now());

    if (serverPausedRef.current) {
      pausedBufferRef.current.push(...lines);
      if (pausedBufferRef.current.length > 2000) {
        pausedBufferRef.current.splice(0, pausedBufferRef.current.length - 2000);
      }
      setQueuedCount(pausedBufferRef.current.length);
      return;
    }

    const acc = serverAccRef.current;
    if (!acc) return;
    for (const line of lines) {
      acc.pushLine(line);
    }
    const ds = acc.toDataset('live-feed');
    setLiveFixes(ds.fixes.slice(-600));
    setLiveSentences(ds.sentences.slice(-300));
    setLiveBadChecksums(ds.summary.badChecksums);
  }, []);

  const connectServer = useCallback(() => {
    stopServer();
    setServerError(null);
    setServerPaused(false);
    setQueuedCount(0);
    pausedBufferRef.current = [];
    serverAccRef.current = new NmeaStreamAccumulator(500);
    setLiveFixes([]);
    setLiveSentences([]);
    setLiveBadChecksums(0);
    setConnStatus('connecting');

    const url = serverCfg.url.trim();
    if (!/^https?:\/\/|^wss?:\/\//i.test(url)) {
      setConnStatus('error');
      setServerError('URL must start with ws://, wss://, http://, or https://');
      return;
    }

    try {
      if (serverCfg.protocol === 'ws') {
        const ws = new WebSocket(url);
        ws.onopen = () => {
          setConnStatus('live');
          showToast('Connected to NMEA WebSocket feed');
        };
        ws.onmessage = (ev) => ingestServerChunk(String(ev.data ?? ''));
        ws.onerror = () => {
          setConnStatus('error');
          setServerError('WebSocket connection failed. Verify server URL and CORS/TLS.');
        };
        ws.onclose = () => {
          setConnStatus((prev) => (prev === 'error' ? 'error' : 'disconnected'));
        };
        wsRef.current = ws;
      } else if (serverCfg.protocol === 'sse') {
        const es = new EventSource(url);
        es.onopen = () => {
          setConnStatus('live');
          showToast('Connected to NMEA SSE stream');
        };
        es.onmessage = (ev) => ingestServerChunk(String(ev.data ?? ''));
        es.onerror = () => {
          setConnStatus('error');
          setServerError('SSE stream error. Verify endpoint sends text/event-stream.');
        };
        sseRef.current = es;
      } else {
        const pollOnce = async () => {
          try {
            const res = await fetch(url, { cache: 'no-store' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const text = await res.text();
            setConnStatus('live');
            ingestServerChunk(text);
          } catch (err) {
            setConnStatus('error');
            setServerError(err instanceof Error ? err.message : 'Polling failed.');
          }
        };
        pollOnce();
        pollRef.current = window.setInterval(pollOnce, Math.max(250, serverCfg.pollIntervalMs));
      }
    } catch (err) {
      setConnStatus('error');
      setServerError(err instanceof Error ? err.message : 'Connection failed.');
    }
  }, [stopServer, serverCfg, ingestServerChunk, showToast]);

  const toggleServerPause = () => {
    if (!serverPaused) {
      setServerPaused(true);
      return;
    }
    setServerPaused(false);
    const queued = pausedBufferRef.current;
    pausedBufferRef.current = [];
    setQueuedCount(0);
    if (queued.length > 0 && serverAccRef.current) {
      const acc = serverAccRef.current;
      const toApply = serverCfg.pauseBehavior === 'latest' ? queued.slice(-40) : queued;
      for (const l of toApply) acc.pushLine(l);
      const ds = acc.toDataset('live-feed');
      setLiveFixes(ds.fixes.slice(-600));
      setLiveSentences(ds.sentences.slice(-300));
      setLiveBadChecksums(ds.summary.badChecksums);
    }
  };

  const handleImportText = useCallback(
    (text: string, fileName: string) => {
      const parsed = parseNmeaFile(text, fileName);
      if (parsed.fixes.length === 0) {
        throw new Error('No valid GPS fixes (RMC/GGA/GLL) found in this file.');
      }
      stopServer();
      setMode('file');
      setDataset(parsed);
      setFixIndex(0);
      setIsPlaying(false);
      setHasStarted(false);
      setFitTrigger((c) => c + 1);
      showToast(`Loaded ${fileName}: ${parsed.summary.fixCount} fixes, ${parsed.summary.badChecksums} bad checksums`);
    },
    [stopServer, showToast]
  );

  const handleLoadSample = useCallback(() => {
    handleImportText(sampleNmeaRaw, 'sample_nmea_360.nmea');
  }, [handleImportText]);

  const handleDownloadSample = useCallback(() => {
    const blob = new Blob([sampleNmeaRaw], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_nmea_360.nmea';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Downloaded sample_nmea_360.nmea (360 fixes)');
  }, [showToast]);

  const togglePlay = useCallback(() => {
    if (mode === 'server') {
      toggleServerPause();
      return;
    }
    if (!dataset || dataset.fixes.length === 0) return;
    if (isPlaying) {
      setIsPlaying(false);
    } else {
      if (fixIndex >= dataset.fixes.length - 1) setFixIndex(0);
      setHasStarted(true);
      setIsPlaying(true);
    }
  }, [mode, dataset, isPlaying, fixIndex]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
      if (fileModalOpen || customizeOpen) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (mode === 'file' && dataset) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setIsPlaying(false);
          setHasStarted(true);
          setFixIndex((i) => Math.min(dataset.fixes.length - 1, i + 1));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setIsPlaying(false);
          setHasStarted(true);
          setFixIndex((i) => Math.max(0, i - 1));
        } else if (e.key === 'r' || e.key === 'R') {
          setIsPlaying(false);
          setHasStarted(false);
          setFixIndex(0);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fileModalOpen, customizeOpen, mode, dataset, togglePlay]);

  const activeFixes = mode === 'file' ? dataset?.fixes ?? [] : liveFixes;
  const activeSentences = mode === 'file' ? dataset?.sentences ?? [] : liveSentences;
  const currentFix =
    mode === 'file'
      ? activeFixes[Math.min(fixIndex, Math.max(0, activeFixes.length - 1))] ?? null
      : activeFixes[activeFixes.length - 1] ?? null;

  const badChecksums = mode === 'file' ? dataset?.summary.badChecksums ?? 0 : liveBadChecksums;
  const isStale = mode === 'server' && connStatus === 'live' && lastRxMs !== null && Date.now() - lastRxMs > alerts.staleSec * 1000;

  const visibleOrdered = useMemo(
    () => layout.order.filter((id) => layout.visible[id]),
    [layout]
  );

  const renderWidget = (id: NmeaWidgetId) => {
    if (!currentFix) return null;
    switch (id) {
      case 'cog':
        return <CogWidget fix={currentFix} units={units} />;
      case 'sog':
        return <SogWidget fix={currentFix} units={units} alerts={alerts} />;
      case 'position':
        return <PositionWidget fix={currentFix} units={units} />;
      case 'altitude':
        return <AltitudeWidget fix={currentFix} units={units} />;
      case 'fix':
        return <FixQualityWidget fix={currentFix} alerts={alerts} />;
      case 'map':
        return <NmeaMapWidget fixes={activeFixes} currentFix={currentFix} units={units} fitTrigger={fitTrigger} />;
      case 'skyplot':
        return <SkyPlotWidget fix={currentFix} />;
      case 'snr':
        return <SnrChartWidget fix={currentFix} />;
      case 'trip':
        return <TripWidget fix={currentFix} units={units} />;
      case 'clock':
        return <ClockWidget fix={currentFix} />;
      case 'log':
        return (
          <RawLogWidget
            sentences={activeSentences}
            currentTimestampMs={mode === 'file' ? currentFix.timestampMs : null}
          />
        );
    }
  };

  const fixInfo = currentFix ? fixQualityLabel(currentFix.fixQuality) : { label: 'No Fix', tone: 'bad' as const };
  const primaryLabel =
    mode === 'server'
      ? serverPaused
        ? `Continue (${queuedCount})`
        : 'Pause'
      : isPlaying
        ? 'Pause'
        : dataset && fixIndex >= dataset.fixes.length - 1
          ? 'Replay'
          : hasStarted
            ? 'Continue'
            : 'Play';

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#070b11] text-slate-100">
      {/* Top Bar Contract: 3 zones */}
      <header className="h-12 px-5 bg-[#0b111b] border-b border-slate-800 flex items-center justify-between gap-6 shrink-0 sticky top-0 z-[500]">
        <span className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          NMEA Viewer
        </span>

        <nav className="flex items-center gap-5 text-xs font-medium overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              stopServer();
              setMode('file');
            }}
            className={`py-1 whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'file' ? 'text-cyan-400 border-b border-cyan-400' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            File Replay
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setMode('server');
            }}
            className={`py-1 whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'server' ? 'text-cyan-400 border-b border-cyan-400' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Server Feed
          </button>
          <select
            aria-label="Layout preset"
            value={layout.preset}
            onChange={(e) => {
              const p = e.target.value as NmeaPresetId;
              if (p !== 'custom') setLayout(structuredClone(NMEA_PRESETS[p]));
            }}
            className="h-7 px-2 text-xs bg-[#0f1622] border border-slate-800 rounded text-slate-200 cursor-pointer"
          >
            <option value="helm">Preset: Helm</option>
            <option value="survey">Preset: Survey</option>
            <option value="diagnostics">Preset: Diagnostics</option>
            <option value="custom">Preset: Custom</option>
          </select>
          <button
            type="button"
            onClick={() => setCustomizeOpen(true)}
            className="flex items-center gap-1.5 py-1 text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Customize
          </button>
        </nav>

        <button
          type="button"
          onClick={() => setFileModalOpen(true)}
          className="h-8 px-3.5 flex items-center gap-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          Load NMEA
        </button>
      </header>

      {/* Live Server Connection Bar (shown in Server mode) */}
      {mode === 'server' && (
        <div className="bg-[#090f18] border-b border-slate-800 px-5 py-2.5 flex flex-wrap items-center gap-2.5">
          <Radio className={`w-4 h-4 shrink-0 ${connStatus === 'live' ? 'text-emerald-400' : 'text-slate-500'}`} />
          <select
            value={serverCfg.protocol}
            onChange={(e) => setServerCfg((c) => ({ ...c, protocol: e.target.value as ServerProtocol }))}
            className="h-8 px-2 text-xs bg-[#0f1622] border border-slate-700 rounded text-slate-100 cursor-pointer"
          >
            <option value="ws">WebSocket</option>
            <option value="sse">SSE</option>
            <option value="poll">HTTP Poll</option>
          </select>
          <input
            type="text"
            value={serverCfg.url}
            onChange={(e) => setServerCfg((c) => ({ ...c, url: e.target.value }))}
            placeholder="ws://localhost:8081/nmea"
            className="flex-1 min-w-[220px] h-8 px-2.5 text-xs font-mono-tabular bg-[#0f1622] border border-slate-700 rounded text-slate-100 focus:outline-none focus:border-cyan-500"
          />
          {connStatus === 'live' || connStatus === 'connecting' ? (
            <button
              type="button"
              onClick={stopServer}
              className="h-8 px-3 flex items-center gap-1.5 text-xs font-medium bg-rose-500/20 border border-rose-500/50 text-rose-300 rounded hover:bg-rose-500/30 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              onClick={connectServer}
              className="h-8 px-3.5 text-xs font-semibold bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 cursor-pointer"
            >
              Connect
            </button>
          )}
          <span className="text-[11px] font-mono-tabular text-slate-400">
            Status: <span className={connStatus === 'live' ? 'text-emerald-400' : connStatus === 'error' ? 'text-rose-400' : 'text-slate-300'}>{connStatus}</span>
            {isStale && <span className="text-amber-400 ml-2">▲ Stale feed</span>}
          </span>
          {serverError && <span className="w-full text-[11px] text-rose-400">{serverError}</span>}
        </div>
      )}

      {/* Status / KPI Ribbon */}
      <div className="bg-[#090f18] border-b border-slate-800 px-5 py-2 flex items-center justify-between gap-6 overflow-x-auto shrink-0">
        <div className="flex items-center gap-6 shrink-0 text-xs font-mono-tabular">
          <div>
            <span className="block text-[10px] font-sans text-slate-500">Fix Status</span>
            <span className={fixInfo.tone === 'good' ? 'text-emerald-400 font-semibold' : fixInfo.tone === 'warn' ? 'text-amber-400 font-semibold' : 'text-rose-400 font-semibold'}>
              {fixInfo.tone === 'good' ? '● ' : fixInfo.tone === 'warn' ? '▲ ' : '✖ '}
              {fixInfo.label}
              {currentFix ? ` · ${currentFix.status}` : ''}
            </span>
          </div>
          <div className="h-6 w-px bg-slate-800" />
          <div>
            <span className="block text-[10px] font-sans text-slate-500">Satellites</span>
            <span className="text-slate-100 font-semibold">
              {currentFix ? `${currentFix.satsUsed} / ${currentFix.satsInView}` : '—'}
            </span>
          </div>
          <div className="h-6 w-px bg-slate-800" />
          <div>
            <span className="block text-[10px] font-sans text-slate-500">HDOP</span>
            <span className={currentFix?.hdop && currentFix.hdop > alerts.maxHdop ? 'text-amber-400 font-semibold' : 'text-slate-100 font-semibold'}>
              {currentFix?.hdop != null ? currentFix.hdop.toFixed(2) : '—'}
            </span>
          </div>
          <div className="h-6 w-px bg-slate-800" />
          <div>
            <span className="block text-[10px] font-sans text-slate-500">Checksums</span>
            <span className={badChecksums > 0 ? 'text-rose-400 font-semibold' : 'text-emerald-400 font-semibold'}>
              {badChecksums} err
            </span>
          </div>
          {currentFix && (
            <>
              <div className="h-6 w-px bg-slate-800" />
              <div className="flex items-center gap-2.5">
                <div>
                  <span className="block text-[10px] font-sans text-slate-500">COG vs Track</span>
                  <span
                    className={
                      Math.abs(currentFix.cogMismatchDeg) > 15
                        ? 'text-rose-400 font-semibold'
                        : 'text-slate-200 font-semibold'
                    }
                  >
                    {Math.abs(currentFix.cogMismatchDeg) > 15 ? '▲ ' : ''}
                    {currentFix.cogMismatchDeg >= 0 ? '+' : ''}
                    {currentFix.cogMismatchDeg.toFixed(1)}°
                  </span>
                </div>
                {mode === 'file' &&
                  dataset &&
                  dataset.fixes.some((f) => Math.abs(f.cogMismatchDeg) > 15) && (
                    <button
                      type="button"
                      onClick={() => {
                        const firstMismatch = dataset.fixes.find((f) => Math.abs(f.cogMismatchDeg) > 15);
                        if (firstMismatch) {
                          setIsPlaying(false);
                          setHasStarted(true);
                          setFixIndex(firstMismatch.index);
                        }
                      }}
                      className="h-6 px-2 text-[10px] font-sans border border-rose-500/50 bg-rose-500/10 text-rose-300 rounded hover:bg-rose-500/20 whitespace-nowrap cursor-pointer"
                      title="Jump to first fix where reported COG disagrees with actual movement"
                    >
                      Jump to Δ
                    </button>
                  )}
              </div>
            </>
          )}
        </div>
        <div className="hidden md:block text-[11px] font-mono-tabular text-slate-500 whitespace-nowrap">
          {mode === 'file' && dataset
            ? `${dataset.summary.fileName} · ${dataset.summary.fixCount} fixes · ${dataset.summary.avgFixRateHz.toFixed(1)} Hz`
            : mode === 'server'
              ? `${liveFixes.length} live fixes buffered`
              : 'No data'}
        </div>
      </div>

      {/* One-Click Panel Visibility Toggle Bar */}
      <div className="bg-[#0b111b] border-b border-slate-800 px-5 py-1.5 flex items-center gap-1.5 overflow-x-auto shrink-0">
        <span className="text-[10px] text-slate-500 mr-1.5 whitespace-nowrap shrink-0">Panels:</span>
        {WIDGET_CATALOG.map((w) => {
          const active = layout.visible[w.id];
          return (
            <button
              key={w.id}
              type="button"
              onClick={() =>
                setLayout((prev) => ({
                  ...prev,
                  preset: 'custom',
                  visible: { ...prev.visible, [w.id]: !prev.visible[w.id] },
                }))
              }
              title={`Toggle ${w.label} panel`}
              className={`h-6 px-2.5 text-[11px] border rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-300 font-medium'
                  : 'bg-[#0f1622] border-slate-800 text-slate-500 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              {w.id === 'cog'
                ? 'COG'
                : w.id === 'sog'
                  ? 'SOG'
                  : w.id === 'position'
                    ? 'POS'
                    : w.id === 'snr'
                      ? 'SNR'
                      : w.id === 'altitude'
                        ? 'Altitude'
                        : w.id === 'fix'
                          ? 'Fix/DOP'
                          : w.id === 'map'
                            ? 'Map'
                            : w.id === 'skyplot'
                              ? 'Sky Plot'
                              : w.id === 'trip'
                                ? 'Trip'
                                : w.id === 'clock'
                                  ? 'Clock'
                                  : 'Log'}
            </button>
          );
        })}
      </div>

      {/* Main Configurable Widget Grid */}
      <main className="flex-1 p-4 md:p-5 overflow-y-auto">
        {!currentFix ? (
          <div className="h-64 bg-[#0b111b] border border-slate-800 rounded-md flex flex-col items-center justify-center text-center p-6">
            <p className="text-sm font-medium text-slate-200">
              {mode === 'server' ? 'Waiting for live NMEA sentences…' : 'No NMEA data loaded'}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              {mode === 'server'
                ? 'Connect to a WebSocket, SSE, or HTTP endpoint streaming NMEA-0183 lines.'
                : 'Load a .nmea log file or restore the 360-point sample file.'}
            </p>
            {mode === 'file' && (
              <button
                type="button"
                onClick={handleLoadSample}
                className="mt-4 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 cursor-pointer"
              >
                Load 360-Point Sample
              </button>
            )}
          </div>
        ) : visibleOrdered.length === 0 ? (
          <div className="h-64 bg-[#0b111b] border border-slate-800 rounded-md flex flex-col items-center justify-center text-center p-6">
            <p className="text-sm font-medium text-slate-200">All widgets are hidden</p>
            <button
              type="button"
              onClick={() => setCustomizeOpen(true)}
              className="mt-3 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 cursor-pointer"
            >
              Open Customize Display
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
            {visibleOrdered.map((id) => {
              const isWide = layout.wide.includes(id);
              return (
                <div key={id} className={isWide ? 'md:col-span-2' : ''}>
                  {renderWidget(id)}
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Bottom Playback / Pause Bar */}
      <footer className="bg-[#0b111b] border-t border-slate-800 px-4 py-2.5 sticky bottom-0 z-[450]">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
          <div className="flex items-center gap-1.5 shrink-0">
            {mode === 'file' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setHasStarted(false);
                    setFixIndex(0);
                  }}
                  title="Restart (R)"
                  className="h-9 w-9 flex items-center justify-center rounded-md border border-slate-800 bg-[#0f1622] text-slate-300 hover:text-white cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setHasStarted(true);
                    setFixIndex((i) => Math.max(0, i - 1));
                  }}
                  title="Previous fix (Left Arrow)"
                  className="h-9 w-9 flex items-center justify-center rounded-md border border-slate-800 bg-[#0f1622] text-slate-300 hover:text-white cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={togglePlay}
              disabled={mode === 'server' && connStatus !== 'live'}
              className={`h-9 px-4 flex items-center gap-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                (mode === 'file' && isPlaying) || (mode === 'server' && !serverPaused && connStatus === 'live')
                  ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                  : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
              }`}
            >
              {(mode === 'file' && isPlaying) || (mode === 'server' && !serverPaused) ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              {primaryLabel}
            </button>

            {mode === 'file' && (
              <button
                type="button"
                onClick={() => {
                  if (!dataset) return;
                  setIsPlaying(false);
                  setHasStarted(true);
                  setFixIndex((i) => Math.min(dataset.fixes.length - 1, i + 1));
                }}
                title="Next fix (Right Arrow)"
                className="h-9 w-9 flex items-center justify-center rounded-md border border-slate-800 bg-[#0f1622] text-slate-300 hover:text-white cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>

          {mode === 'file' && dataset ? (
            <div className="flex-1 flex items-center gap-3 min-w-0">
              <span className="text-xs font-mono-tabular text-slate-200 whitespace-nowrap shrink-0">
                #{fixIndex + 1}/{dataset.fixes.length}
              </span>
              <input
                type="range"
                aria-label="NMEA fix scrubber"
                min={0}
                max={Math.max(0, dataset.fixes.length - 1)}
                value={fixIndex}
                onChange={(e) => {
                  setHasStarted(true);
                  setFixIndex(Number(e.target.value));
                }}
                className="telemetry-scrubber flex-1"
              />
              <span className="text-xs font-mono-tabular text-slate-400 whitespace-nowrap shrink-0">
                {formatDurationMs(dataset.summary.durationMs)}
              </span>
            </div>
          ) : (
            <div className="flex-1 text-xs font-mono-tabular text-slate-400">
              {serverPaused ? `Live feed paused · ${queuedCount} lines queued` : 'Streaming live NMEA-0183 feed'}
            </div>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            {mode === 'file' && (
              <>
                <select
                  aria-label="Playback speed"
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  className="h-8 px-2 text-xs font-mono-tabular bg-[#0f1622] border border-slate-800 rounded text-slate-200 cursor-pointer"
                >
                  {SPEEDS.map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setLoop((v) => !v)}
                  className={`h-8 px-2.5 flex items-center gap-1 text-[11px] border rounded whitespace-nowrap cursor-pointer ${
                    loop ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-300' : 'bg-[#0f1622] border-slate-800 text-slate-400'
                  }`}
                >
                  <Repeat className="w-3.5 h-3.5" />
                  Loop
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleDownloadSample}
              className="h-8 px-2.5 flex items-center gap-1.5 text-[11px] bg-[#0f1622] border border-slate-800 rounded text-slate-300 hover:text-white whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Sample .nmea
            </button>
          </div>
        </div>
      </footer>

      <NmeaFileModal
        open={fileModalOpen}
        onClose={() => setFileModalOpen(false)}
        summary={dataset?.summary ?? null}
        onImportText={handleImportText}
        onLoadSample={handleLoadSample}
        onDownloadSample={handleDownloadSample}
      />

      <CustomizeDrawer
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        layout={layout}
        onChangeLayout={setLayout}
        units={units}
        onChangeUnits={setUnits}
        alerts={alerts}
        onChangeAlerts={setAlerts}
      />

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-16 left-1/2 -translate-x-1/2 z-[1100] px-4 py-2 bg-[#0f1622] border border-cyan-500/40 rounded-md text-xs text-slate-100 whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
