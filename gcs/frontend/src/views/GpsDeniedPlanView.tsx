import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, Eraser, FileUp, RotateCcw, Save } from 'lucide-react';
import { OccupancyGridMap } from '@/components/maps/OccupancyGridMap';
import { WaypointPanel } from '@/views/WaypointPanel';
import {
  cellCount, describePrior, ENTRY_WALLS, parsePrior, placeEntry, priorFromArenaInfo, setYaw,
  TEMPLATE_PRIOR, toCode, toYaml, validatePrior,
  type ArenaPriorConfig, type CodeFormat, type ConfigIssue, type EntryWall,
} from '@/config/arenaPriorConfig';
import { API_BASE } from '@/services/apiBase';
import type { PlanViewProps } from '@/views/PlanView';

type NumKey = { [K in keyof ArenaPriorConfig]: ArenaPriorConfig[K] extends number ? K : never }[keyof ArenaPriorConfig];

const FILE_LIMIT = 64 * 1024;
const GROUPS: { title: string; fields: [NumKey, string, string][] }[] = [
  { title: 'Size', fields: [['lengthX', 'Length X', 'm'], ['breadthY', 'Breadth Y', 'm'], ['heightZ', 'Wall height', 'm']] },
  { title: 'Flight heights', fields: [['floorZ', 'Floor', 'm'], ['cruiseZ', 'Cruise', 'm'], ['ceilingZ', 'Ceiling', 'm']] },
  { title: 'Position', fields: [['originX', 'Centre X', 'm'], ['originY', 'Centre Y', 'm'], ['arenaYawDeg', 'Yaw', '°']] },
  { title: 'Entry', fields: [['entryOffsetM', 'Offset', 'm'], ['entryWidthM', 'Width', 'm'], ['approachHeadingDeg', 'Heading', '°']] },
  { title: 'Grid', fields: [['cellSize', 'Cell size', 'm'], ['cellsX', 'Cells X', ''], ['cellsY', 'Cells Y', '']] },
  { title: 'Launch pad and margin', fields: [['padX', 'Pad X', 'm'], ['padY', 'Pad Y', 'm'], ['wallMarginM', 'Wall margin', 'm']] },
];

const INPUT = 'w-full px-2 py-1 rounded border text-[11px] font-mono tabular-nums bg-[#141A22] text-[#C5C6C7] focus:outline-none';
const BTN = 'flex items-center justify-center gap-1.5 px-2 py-1.5 rounded border text-[10px] font-mono font-semibold uppercase disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#263240] border-[#2D3A47] bg-[#1F2833] text-[#9EA4AA]';

/** Keeps what is being typed ("-", "1.") and hands on NaN for it, so the plan is marked invalid. */
function NumField({ label, unit, value, bad, onChange }: {
  label: string; unit: string; value: number; bad: boolean; onChange: (v: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (Number.isFinite(value) ? String(value) : '');
  return (
    <label className="block min-w-0">
      <span className="block text-[9px] font-mono text-muted mb-0.5">{label}{unit && ` (${unit})`}</span>
      <input
        type="text"
        inputMode="decimal"
        value={shown}
        aria-invalid={bad}
        className={INPUT}
        style={{ borderColor: bad ? '#EF4444' : '#2D3A47' }}
        onChange={(e) => {
          setText(e.target.value);
          const t = e.target.value.trim();
          onChange(/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN);
        }}
        onBlur={() => { if (Number.isFinite(value)) setText(null); }}
      />
    </label>
  );
}

interface Start { config: ArenaPriorConfig; from: string }

export const GpsDeniedPlanView = memo(function GpsDeniedPlanView({
  arena, map, drone, trajectory, survivors, plan, priorArena, onApplyPrior, onNotice, onRequestConfirm, profile: _profile, ...waypoint
}: PlanViewProps) {
  const [panel, setPanel] = useState<'area' | 'waypoints'>('area');
  const [mode, setMode] = useState<'input' | 'grid'>('input');
  const [format, setFormat] = useState<CodeFormat>('yaml');

  const backendStart = useCallback((): Start => {
    if (!arena) return { config: TEMPLATE_PRIOR, from: 'Template values, not a real arena: the backend has sent none.' };
    const { config, assumed } = priorFromArenaInfo(arena);
    return { config, from: `Backend arena "${arena.name}". Not in its data, template values used: ${assumed.join(', ')}.` };
  }, [arena]);

  const [first] = useState<Start>(() => (priorArena ? { config: priorArena, from: 'The area applied earlier on this computer.' } : backendStart()));
  const [draft, setDraft] = useState<ArenaPriorConfig>(first.config);
  const [preview, setPreview] = useState<ArenaPriorConfig>(first.config);   // the last valid draft
  const [code, setCode] = useState(() => toCode(first.config, 'yaml'));
  const [codeIssues, setCodeIssues] = useState<ConfigIssue[]>([]);
  const [from, setFrom] = useState(first.from);
  const [revision, setRevision] = useState(0);      // remounts the number fields after an outside change
  const [drafts, setDrafts] = useState<string[]>([]);
  const touched = useRef(Boolean(priorArena));
  const [edited, setEdited] = useState(false);

  const check = useMemo(() => validatePrior(draft), [draft]);
  const bad = useMemo(() => new Set(check.errors.map((e) => e.field)), [check]);
  const codeBroken = codeIssues.length > 0;
  const valid = check.errors.length === 0 && !codeBroken;

  /** Take a whole new configuration: numbers, code and map change together. */
  const take = useCallback((next: ArenaPriorConfig, opts?: { keepFields?: boolean; from?: string }) => {
    setDraft(next);
    if (opts?.from) setFrom(opts.from);
    if (!opts?.keepFields) setRevision((r) => r + 1);
    if (validatePrior(next).errors.length === 0) {
      setPreview(next);
      setCode(toCode(next, format));
      setCodeIssues([]);
    }
  }, [format]);

  // The backend arena may arrive after the page opened: use it until the operator edits something.
  useEffect(() => {
    if (touched.current) return;
    const s = backendStart();
    take(s.config, { from: s.from });
  }, [backendStart, take]);

  const edit = (next: ArenaPriorConfig, keepFields = false) => {
    touched.current = true;
    setEdited(true);
    take(next, { keepFields });
  };

  const setNumber = (k: NumKey, v: number) => {
    let next: ArenaPriorConfig = { ...draft, [k]: v };
    if (Number.isFinite(v)) {
      if (k === 'arenaYawDeg' && Math.abs(v) <= 180 && Number.isFinite(draft.arenaYawDeg)) next = setYaw(draft, v);
      if (k === 'lengthX' || k === 'cellSize') next.cellsX = cellCount(next.lengthX, next.cellSize);
      if (k === 'breadthY' || k === 'cellSize') next.cellsY = cellCount(next.breadthY, next.cellSize);
    }
    edit(next, true);
  };

  const editCode = (text: string, fmt: CodeFormat = format, source?: string) => {
    touched.current = true;
    setEdited(!source);
    setCode(text);
    const res = parsePrior(text, fmt);
    setCodeIssues(res.errors);
    if (res.config) {
      setDraft(res.config);
      setPreview(res.config);
      setRevision((r) => r + 1);
      if (source) setFrom(source);
    }
    return res;
  };

  const switchFormat = (f: CodeFormat) => {
    if (f === format) return;
    setFormat(f);
    setCode(toCode(preview, f));
    setCodeIssues([]);
    setDraft(preview);
    setRevision((r) => r + 1);
  };

  const loadText = (text: string, name: string) => {
    const f: CodeFormat = /\.json$/i.test(name) || text.trimStart().startsWith('{') ? 'json' : 'yaml';
    setFormat(f);
    const res = editCode(text, f, `Loaded from ${name}.`);
    onNotice?.(res.config ? `Loaded ${name}.` : `${name} has errors. The last valid area stays on the map.`);
  };

  const refreshDrafts = useCallback(async () => {
    try {
      const r = await fetch(`${API_BASE}/api/arenas/drafts`);
      const d = r.ok ? await r.json() : null;
      setDrafts(Array.isArray(d?.drafts) ? d.drafts.map((x: { name: string }) => x.name) : []);
    } catch { setDrafts([]); }
  }, []);
  useEffect(() => { void refreshDrafts(); }, [refreshDrafts]);

  const openDraft = async (name: string) => {
    try {
      const r = await fetch(`${API_BASE}/api/arenas/drafts/${encodeURIComponent(name)}`);
      const d = await r.json();
      if (r.ok && typeof d.yaml === 'string') loadText(d.yaml, `${name}.yaml`);
      else onNotice?.(d.detail || 'The draft could not be opened.');
    } catch { onNotice?.('The GCS backend is not reachable.'); }
  };

  const saveDraft = () => {
    const name = draft.arenaName;
    const yaml = format === 'yaml' ? code : toYaml(draft);
    const send = async (overwrite: boolean) => {
      try {
        const r = await fetch(`${API_BASE}/api/arenas/drafts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, yaml, overwrite }),
        });
        const d = await r.json().catch(() => ({}));
        if (r.status === 409 && !overwrite) {
          onRequestConfirm({
            id: 'draft-overwrite', label: 'REPLACE THE EXISTING DRAFT',
            detail: `A draft named ${name} exists. Its content will be replaced.`, wrap: true,
            severity: 'caution', onConfirm: () => void send(true),
          });
        } else if (r.ok) {
          onNotice?.(`Draft saved on this computer: ${d.path}`);
          void refreshDrafts();
        } else onNotice?.(`Draft not saved: ${d.detail || `HTTP ${r.status}`}`);
      } catch { onNotice?.('Draft not saved: the GCS backend is not reachable. Download still works.'); }
    };
    onRequestConfirm({
      id: 'draft-save', label: 'SAVE ARENA DRAFT',
      detail: `Saves ${name}.yaml in the custom_arenas folder of this computer. mission_config.yaml and the drone are not changed.`, wrap: true,
      severity: 'nav', onConfirm: () => void send(false),
    });
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: format === 'json' ? 'application/json' : 'text/yaml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draft.arenaName}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(code); onNotice?.('Copied.'); }
    catch { onNotice?.('The browser refused access to the clipboard. Use Download.'); }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > FILE_LIMIT) { onNotice?.(`${file.name} is larger than 64 kB and was not loaded.`); return; }
    void file.text().then((t) => loadText(t, file.name), () => onNotice?.(`${file.name} could not be read.`));
  };

  const applied = priorArena !== null && JSON.stringify(priorArena) === JSON.stringify(draft);
  const live = drone.connectionStatus === 'CONNECTED';

  const tab = (on: boolean) => ({
    background: on ? 'rgba(102, 252, 241, 0.18)' : 'transparent',
    color: on ? '#66FCF1' : '#8A99A8',
  });

  return (
    <div className="flex-1 flex overflow-hidden min-h-0" style={{ background: '#0B0C10' }}>
      <div className="flex-1 relative overflow-hidden min-w-0 border-r" style={{ borderColor: '#2D3A47' }}>
        <OccupancyGridMap
          map={map}
          droneX={live ? drone.position.x : null}
          droneY={live ? drone.position.y : null}
          droneYaw={live ? drone.attitude.yaw : null}
          trajectory={trajectory}
          survivors={survivors}
          plannedWaypoints={plan.waypoints}
          customOrigin={plan.customOrigin}
          priorArena={preview}
          priorEdit={panel === 'area' && mode === 'grid'}
          onPriorChange={(next) => edit(next)}
          onMapClick={panel === 'waypoints' ? (p) => waypoint.onAddWaypoint(p.x, p.y, 1.2, p.cellLabel ? `Cell ${p.cellLabel}` : undefined) : undefined}
          emptyHint="No live map. The planned area is drawn on a blank canvas."
          className="w-full h-full"
        />
        <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase">
          <div className="flex rounded-md border p-0.5" style={{ background: 'rgba(31, 40, 51, 0.92)', borderColor: '#2D3A47' }}>
            {(['input', 'grid'] as const).map((m) => (
              <button key={m} type="button" disabled={panel !== 'area'} onClick={() => setMode(m)} className="px-2 py-0.5 rounded disabled:opacity-40" style={tab(mode === m)}>
                {m === 'input' ? 'Input' : 'Grid select'}
              </button>
            ))}
          </div>
        </div>
        {panel === 'area' && mode === 'grid' && (
          <div className="absolute bottom-3 left-3 z-20 px-2.5 py-1.5 rounded-md border text-[10px] font-mono text-[#9EA4AA] pointer-events-none" style={{ background: 'rgba(31, 40, 51, 0.92)', borderColor: '#2D3A47' }}>
            Drag to draw a new area. Drag a corner to resize, the round handle to turn. Click a wall to place the entry.
          </div>
        )}
      </div>

      <div className="w-[400px] flex flex-col overflow-hidden min-h-0" style={{ background: '#1F2833' }}>
        <div className="flex gap-1 p-1.5 border-b text-[10px] font-mono font-bold uppercase" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
          {(['area', 'waypoints'] as const).map((p) => (
            <button key={p} type="button" onClick={() => setPanel(p)} className="flex-1 py-1 rounded" style={tab(panel === p)}>
              {p === 'area' ? 'Area' : `Waypoints (${plan.waypoints.length})`}
            </button>
          ))}
        </div>

        {panel === 'waypoints' ? (
          <>
            <div className="px-3 py-2 text-[10px] font-mono border-b" style={{ borderColor: '#2D3A47', color: '#F59E0B' }}>
              Local only, not sent to the drone. The explorer chooses its own route. Click the map to add a waypoint.
            </div>
            <div className="flex-1 min-h-0 flex [&>div]:w-full">
              <WaypointPanel arena={arena} plan={plan} {...waypoint} />
            </div>
          </>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            <p className="text-[10px] font-mono text-[#9EA4AA] leading-snug">
              {from}{edited && ' Edited here since.'} Planning only: the drone does not load this area.
            </p>
            <div key={revision} className="space-y-2.5">
              <label className="block">
                <span className="block text-[9px] font-mono text-muted mb-0.5">Name (a-z, 0-9, _)</span>
                <input
                  type="text" value={draft.arenaName} maxLength={48} aria-invalid={bad.has('arenaName')}
                  className={INPUT} style={{ borderColor: bad.has('arenaName') ? '#EF4444' : '#2D3A47' }}
                  onChange={(e) => edit({ ...draft, arenaName: e.target.value }, true)}
                />
              </label>
              {GROUPS.map((g) => (
                <fieldset key={g.title}>
                  <legend className="text-[10px] font-mono uppercase font-semibold text-[#9EA4AA] mb-1">{g.title}</legend>
                  {g.title === 'Entry' && (
                    <div className="grid grid-cols-4 gap-1 mb-1.5">
                      {ENTRY_WALLS.map((w: EntryWall) => (
                        <button
                          key={w} type="button" className="py-1 rounded border text-[10px] font-mono uppercase"
                          style={{ ...tab(draft.entryWall === w), borderColor: draft.entryWall === w ? '#66FCF1' : '#2D3A47' }}
                          onClick={() => edit(placeEntry(preview, w, 0))}
                          title="Moves the entry to this wall and puts the pad 1 m outside it"
                        >
                          {w}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-1.5">
                    {g.fields.map(([k, label, unit]) => (
                      <NumField key={k} label={label} unit={unit} value={draft[k]} bad={bad.has(k)} onChange={(v) => setNumber(k, v)} />
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>

            {[...check.errors.map((e) => ({ ...e, err: true })), ...check.warnings.map((e) => ({ ...e, err: false }))].map((i) => (
              <div key={`${i.field}${i.message}`} className="flex gap-1.5 text-[10px] font-mono" style={{ color: i.err ? '#EF4444' : '#F59E0B' }}>
                <AlertTriangle size={11} className="shrink-0 mt-0.5" /> {i.message}
              </div>
            ))}

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="uppercase font-semibold text-[#9EA4AA]">Code</span>
                <span className="flex rounded border p-0.5" style={{ borderColor: '#2D3A47' }}>
                  {(['yaml', 'json'] as const).map((f) => (
                    <button key={f} type="button" onClick={() => switchFormat(f)} className="px-2 rounded uppercase font-bold" style={tab(format === f)}>{f}</button>
                  ))}
                </span>
              </div>
              <textarea
                value={code} onChange={(e) => editCode(e.target.value)} spellCheck={false} wrap="off" rows={14}
                aria-label="Arena code" aria-invalid={codeBroken}
                className="w-full rounded border p-2 text-[10px] leading-[1.5] font-mono bg-[#141A22] text-[#C5C6C7] resize-y focus:outline-none"
                style={{ borderColor: codeBroken ? '#EF4444' : '#2D3A47' }}
              />
              {codeIssues.slice(0, 6).map((i) => (
                <div key={`${i.line}${i.message}`} className="text-[10px] font-mono" style={{ color: '#EF4444' }}>
                  {i.line !== null && <b>Line {i.line}: </b>}{i.message}
                </div>
              ))}
              {(codeBroken || check.errors.length > 0) && (
                <div className="text-[10px] font-mono text-muted">The map keeps the last valid area: {describePrior(preview)}</div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button type="button" className={BTN} onClick={() => void copy()} disabled={!valid}><Copy size={11} /> Copy</button>
              <button type="button" className={BTN} onClick={download} disabled={!valid}><Download size={11} /> Download</button>
              <label className={`${BTN} cursor-pointer`}>
                <FileUp size={11} /> Load file
                <input type="file" accept=".yaml,.yml,.json" className="hidden" onChange={onFile} />
              </label>
              <button type="button" className={BTN} onClick={() => { const s = backendStart(); touched.current = Boolean(arena); setEdited(false); take(s.config, { from: s.from }); }} title={arena ? `Back to ${arena.name}` : 'No backend arena: back to the template'}>
                <RotateCcw size={11} /> Reset
              </button>
              <button type="button" className={BTN} onClick={saveDraft} disabled={!valid}><Save size={11} /> Save draft</button>
              <button type="button" className={BTN} onClick={() => { onApplyPrior(null); onNotice?.('The planned area is no longer shown in Fly and Analyze.'); }} disabled={!priorArena}>
                <Eraser size={11} /> Hide
              </button>
            </div>
            {drafts.length > 0 && (
              <select
                value="" aria-label="Open a saved draft" className={INPUT} style={{ borderColor: '#2D3A47' }}
                onChange={(e) => { if (e.target.value) void openDraft(e.target.value); }}
              >
                <option value="">Open a saved draft…</option>
                {drafts.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            )}
            <button
              type="button" disabled={!valid || applied}
              onClick={() => { onApplyPrior(draft); onNotice?.('The planned area is now shown in Fly and Analyze. Nothing was sent to the drone.'); }}
              className="w-full flex items-center justify-center gap-1.5 py-2 rounded border text-[11px] font-mono font-bold uppercase disabled:opacity-40"
              style={{ borderColor: '#66FCF1', background: 'rgba(102, 252, 241, 0.12)', color: '#66FCF1' }}
            >
              <Check size={13} /> {applied ? 'Shown in Fly and Analyze' : 'Apply preview'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
