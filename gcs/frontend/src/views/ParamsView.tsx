import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Plus, RefreshCw, RotateCcw, Save, Search, SlidersHorizontal, Upload } from 'lucide-react';
import { API_BASE } from '@/services/apiBase';
import type { OperatingProfile } from '@/config/cockpitTypes';

interface Px4Param {
  name: string;
  value: number;
  type: number;
  group: string;
}

interface ParamsViewProps {
  profile: OperatingProfile;
  onNotice: (msg: string) => void;
}

function typeLabel(t: number): string {
  if (t === 6) return 'INT32';
  if (t === 9) return 'FLOAT';
  return `T${t}`;
}

function overrideKey(profile: OperatingProfile): string {
  return `offgrid_px4_param_overrides_v1_${profile}`;
}

function loadOverrides(profile: OperatingProfile): Record<string, { value: number; type: number }> {
  try {
    const raw = window.localStorage.getItem(overrideKey(profile));
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export const ParamsView = memo(function ParamsView({ profile, onNotice }: ParamsViewProps) {
  const [tab, setTab] = useState<'baseline' | 'live'>('baseline');
  const [baseline, setBaseline] = useState<Px4Param[]>([]);
  const [overrides, setOverrides] = useState<Record<string, { value: number; type: number }>>(() =>
    loadOverrides(profile)
  );
  const [live, setLive] = useState<Px4Param[]>([]);
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveExpected, setLiveExpected] = useState(0);
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('ALL');
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [savingName, setSavingName] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newVal, setNewVal] = useState('');
  const [newType, setNewType] = useState<number>(6);

  useEffect(() => {
    setOverrides(loadOverrides(profile));
    setEditing({});
    setGroup('ALL');
  }, [profile]);

  const persistOverrides = (next: Record<string, { value: number; type: number }>) => {
    setOverrides(next);
    try {
      window.localStorage.setItem(overrideKey(profile), JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const loadBaseline = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/px4/params/catalog`);
      if (res.ok) {
        const d = await res.json();
        setBaseline(Array.isArray(d.params) ? d.params : []);
        return;
      }
      const fallback = await fetch(`${API_BASE}/api/px4/params/file`);
      if (fallback.ok) {
        const d = await fallback.json();
        setBaseline(Array.isArray(d.params) ? d.params : []);
      }
    } catch {
      /* offline */
    }
  }, []);

  const loadLive = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/px4/params/live`);
      if (res.ok) {
        const d = await res.json();
        setLiveConnected(Boolean(d.connected));
        setLiveExpected(Number(d.expected_count || 0));
        setLive(Array.isArray(d.params) ? d.params : []);
      }
    } catch {
      /* offline */
    }
  }, []);

  useEffect(() => {
    void loadBaseline();
    void loadLive();
  }, [loadBaseline, loadLive]);

  const mergedBaseline = useMemo<Px4Param[]>(() => {
    const byName = new Map<string, Px4Param>();
    for (const p of baseline) byName.set(p.name, { ...p });
    for (const [name, ov] of Object.entries(overrides)) {
      const grp = name.includes('_') ? name.split('_', 1)[0] : 'OTHER';
      byName.set(name, { name, value: ov.value, type: ov.type, group: grp });
    }
    return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [baseline, overrides]);

  const baselineMap = useMemo(() => new Map(baseline.map((p) => [p.name, p.value])), [baseline]);

  const requestRefresh = async () => {
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/px4/params/refresh`, { method: 'POST' });
      const d = await res.json();
      onNotice(d.detail || (res.ok ? 'Parameter refresh requested.' : 'Failed to request parameters.'));
      if (res.ok) window.setTimeout(() => void loadLive(), 1200);
    } catch {
      onNotice('Backend unreachable.');
    } finally {
      setBusy(false);
    }
  };

  const saveParam = async (p: Px4Param) => {
    const raw = editing[p.name] ?? String(p.value);
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      onNotice(`Invalid value for ${p.name}`);
      return;
    }

    if (tab === 'baseline') {
      const next = { ...overrides, [p.name]: { value: num, type: p.type } };
      persistOverrides(next);
      setEditing((prev) => {
        const copy = { ...prev };
        delete copy[p.name];
        return copy;
      });
      onNotice(`Saved ${p.name} = ${num} (${profile.replace('_', '-')} profile)`);
      return;
    }

    setSavingName(p.name);
    try {
      const res = await fetch(`${API_BASE}/api/px4/params/set`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: p.name, value: num, type: p.type }),
      });
      const d = await res.json();
      onNotice(d.detail || (res.ok ? `${p.name} updated on FC.` : `Failed to update ${p.name}`));
      if (res.ok) {
        setEditing((prev) => {
          const copy = { ...prev };
          delete copy[p.name];
          return copy;
        });
        void loadLive();
      }
    } catch {
      onNotice('Backend unreachable.');
    } finally {
      setSavingName(null);
    }
  };

  const addCustomParam = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim().toUpperCase();
    const val = Number(newVal);
    if (!name || name.length > 16 || !Number.isFinite(val)) {
      onNotice('Enter a valid PX4 name (1..16 chars) and numeric value.');
      return;
    }
    persistOverrides({ ...overrides, [name]: { value: val, type: newType } });
    setNewName('');
    setNewVal('');
    onNotice(`Added ${name} = ${val}`);
  };

  const resetProfileOverrides = () => {
    persistOverrides({});
    setEditing({});
    onNotice('Reset profile parameters to repo baseline.');
  };

  const activeList = tab === 'baseline' ? mergedBaseline : live;

  const groups = useMemo(() => {
    const set = new Set(activeList.map((p) => p.group));
    return ['ALL', ...Array.from(set).sort()];
  }, [activeList]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeList.filter((p) => {
      if (group !== 'ALL' && p.group !== group) return false;
      if (q && !p.name.toLowerCase().includes(q) && !String(p.value).toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activeList, group, search]);

  const importParamsFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const next = { ...overrides };
      let imported = 0;
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const parts = line.split(/\s+/);
        if (parts.length < 5) continue;
        const name = parts[2].toUpperCase();
        const val = Number(parts[3]);
        const ptype = Number(parts[4]);
        if (name && Number.isFinite(val) && Number.isFinite(ptype)) {
          next[name] = { value: val, type: ptype };
          imported++;
        }
      }
      persistOverrides(next);
      onNotice(`Imported ${imported} parameters from ${file.name}`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const exportParamsFile = () => {
    const header = [
      '# Onboard parameters for Vehicle 1',
      `# OffGrid GCS (${profile})`,
      '# Vehicle-Id\tComponent-Id\tName\tValue\tType',
    ];
    const lines = activeList.map((p) => `1\t1\t${p.name}\t${p.value}\t${p.type}`);
    const blob = new Blob([[...header, ...lines].join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `px4_${profile}.params`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden min-h-0 p-4 gap-3 font-mono" style={{ background: '#0B0C10' }}>
      <div className="glass-panel rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 font-display text-[20px] font-extrabold uppercase tracking-[0.07em] text-[#66FCF1] leading-none">
            <SlidersHorizontal size={16} color="#66FCF1" />
            PX4 Parameters · {profile.replace('_', '-')}
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-lg border bg-[#141A22]" style={{ borderColor: '#2D3A47' }}>
            <button
              type="button"
              onClick={() => { setTab('baseline'); setGroup('ALL'); }}
              className="px-2.5 py-1 rounded text-[10px] font-bold uppercase transition-colors"
              style={tab === 'baseline' ? { background: '#1F2833', color: '#66FCF1' } : { color: '#7C848D' }}
            >
              Profile ({mergedBaseline.length})
            </button>
            <button
              type="button"
              onClick={() => { setTab('live'); setGroup('ALL'); void loadLive(); }}
              className="px-2.5 py-1 rounded text-[10px] font-bold uppercase transition-colors"
              style={tab === 'live' ? { background: '#1F2833', color: '#66FCF1' } : { color: '#7C848D' }}
            >
              Live FC ({live.length}{liveExpected ? `/${liveExpected}` : ''})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search parameter..."
              className="pl-7 pr-3 py-1.5 w-48 rounded-lg bg-[#141A22] border border-[#3E5161] text-[11px] text-[#C5C6C7] outline-none focus:border-[#66FCF1]"
            />
          </div>
          {tab === 'baseline' && Object.keys(overrides).length > 0 && (
            <button
              type="button"
              onClick={resetProfileOverrides}
              className="px-2.5 py-1.5 rounded-lg border text-[10px] font-bold uppercase flex items-center gap-1 bg-[#1F2833] hover:bg-[#263240] text-[#F59E0B]"
              style={{ borderColor: '#2D3A47' }}
            >
              <RotateCcw size={11} /> Reset
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void requestRefresh()}
            className="px-2.5 py-1.5 rounded-lg border text-[10px] font-bold uppercase flex items-center gap-1.5 bg-[#1F2833] hover:bg-[#263240] text-[#C5C6C7]"
            style={{ borderColor: '#2D3A47' }}
          >
            <RefreshCw size={12} /> Sync FC
          </button>
          <label
            className="px-2.5 py-1.5 rounded-lg border text-[10px] font-bold uppercase flex items-center gap-1.5 bg-[#1F2833] hover:bg-[#263240] text-[#C5C6C7] cursor-pointer"
            style={{ borderColor: '#2D3A47' }}
          >
            <Upload size={12} /> Import .params
            <input type="file" accept=".params,.txt" className="hidden" onChange={importParamsFile} />
          </label>
          <button
            type="button"
            disabled={activeList.length === 0}
            onClick={exportParamsFile}
            className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase flex items-center gap-1.5 text-[#0B0C10] disabled:opacity-45"
            style={{ background: '#66FCF1' }}
          >
            <Download size={12} /> Export .params
          </button>
        </div>
      </div>

      {/* Add Custom Parameter (Profile workspace) */}
      {tab === 'baseline' && (
        <form onSubmit={addCustomParam} className="glass-panel rounded-lg px-3 py-2 flex flex-wrap items-center gap-2 text-[11px]">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="NEW_PARAM_NAME"
            className="px-2.5 py-1 rounded bg-[#141A22] border border-[#3E5161] text-[#C5C6C7] outline-none focus:border-[#66FCF1] w-44 uppercase"
          />
          <input
            type="text"
            value={newVal}
            onChange={(e) => setNewVal(e.target.value)}
            placeholder="Value"
            className="px-2.5 py-1 rounded bg-[#141A22] border border-[#3E5161] text-[#C5C6C7] outline-none focus:border-[#66FCF1] w-28"
          />
          <select
            value={newType}
            onChange={(e) => setNewType(Number(e.target.value))}
            className="px-2 py-1 rounded bg-[#141A22] border border-[#3E5161] text-[#C5C6C7] outline-none"
          >
            <option value={6}>INT32</option>
            <option value={9}>FLOAT</option>
          </select>
          <button
            type="submit"
            className="px-3 py-1 rounded text-[10px] font-bold uppercase text-[#0B0C10] flex items-center gap-1"
            style={{ background: '#66FCF1' }}
          >
            <Plus size={12} /> Add / Override
          </button>
        </form>
      )}

      {/* Group Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5 px-1">
        {groups.map((g) => {
          const active = group === g;
          return (
            <button
              key={g}
              type="button"
              onClick={() => setGroup(g)}
              className="px-2.5 py-1 rounded-md text-[10px] font-bold uppercase border transition-colors"
              style={
                active
                  ? { borderColor: '#66FCF1', background: 'rgba(102, 252, 241, 0.12)', color: '#66FCF1' }
                  : { borderColor: '#2D3A47', background: '#1F2833', color: '#7C848D' }
              }
            >
              {g}
            </button>
          );
        })}
      </div>

      {/* Editable Parameter Table */}
      <div className="glass-panel rounded-xl flex-1 overflow-auto min-h-0">
        {filtered.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center text-muted">
            <SlidersHorizontal size={22} color="#7C848D" className="mb-2" />
            <div className="text-xs font-bold text-[#C5C6C7] uppercase">
              {tab === 'live' && !liveConnected ? 'No Live Vehicle Connected' : 'No Matching Parameters'}
            </div>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-[11px] tabular-nums">
            <thead className="sticky top-0 z-10 border-b" style={{ background: '#141A22', borderColor: '#2D3A47' }}>
              <tr className="text-[10px] uppercase tracking-wider text-muted">
                <th className="px-4 py-2.5">Parameter</th>
                <th className="px-4 py-2.5">Group</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Value</th>
                <th className="px-4 py-2.5">State</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: '#2D3A47' }}>
              {filtered.map((p) => {
                const baseVal = baselineMap.get(p.name);
                const isModified =
                  tab === 'baseline'
                    ? baseVal === undefined || Number(baseVal) !== Number(p.value)
                    : baseVal !== undefined && Number(baseVal) !== Number(p.value);
                const draft = editing[p.name] ?? String(p.value);
                return (
                  <tr key={p.name} className="bg-[#1F2833] hover:bg-[#263240] transition-colors">
                    <td className="px-4 py-2 font-bold text-[#C5C6C7]">{p.name}</td>
                    <td className="px-4 py-2">
                      <span className="px-1.5 py-0.5 rounded bg-[#141A22] border border-[#2D3A47] text-[10px] text-muted">
                        {p.group}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-muted text-[10px]">{typeLabel(p.type)}</td>
                    <td className="px-4 py-2">
                      <input
                        type="text"
                        value={draft}
                        onChange={(e) => setEditing((prev) => ({ ...prev, [p.name]: e.target.value }))}
                        className="w-28 px-2 py-1 rounded border border-[#3E5161] bg-[#141A22] text-[#66FCF1] outline-none focus:border-[#66FCF1]"
                      />
                    </td>
                    <td className="px-4 py-2 text-[10px]" style={{ color: isModified ? '#F59E0B' : '#7C848D' }}>
                      {isModified ? (baseVal !== undefined ? `Modified (base ${baseVal})` : 'Added') : 'Default'}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        disabled={tab === 'live' && (savingName === p.name || !liveConnected)}
                        onClick={() => void saveParam(p)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-bold uppercase text-[#0B0C10] disabled:opacity-45"
                        style={{ background: '#66FCF1' }}
                      >
                        <Save size={11} /> {savingName === p.name ? 'Saving...' : tab === 'live' ? 'Write FC' : 'Save'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
});
