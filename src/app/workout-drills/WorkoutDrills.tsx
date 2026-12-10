"use client";

/**
 * Reference implementation for https://fridayradar.vercel.app/workout-drills
 *
 * Put this file at app/workout-drills/WorkoutDrills.tsx, put page.tsx next to it
 * (see reference/page.tsx), copy public/workout-drills/** into the site's public/
 * folder and data/workout-drills.json to the site's data/ folder (or import it
 * from wherever the site keeps JSON).
 *
 * Features (see SPEC.md §4, §9, §10):
 *   - YouTube-style catalog grid, play in place, creator credit lines
 *   - Multi-select filters (category, equipment, focus tags) with Match any / Match all
 *   - Workout builder (selection-mode, mobile first): a "Create a Workout" button in the header
 *     turns on selection mode, where each card gets "+ Add to Workout" / "✓ In Workout (#N) · Remove";
 *     a minimizable floating workout pill (bottom-right ↔ compact drawer) replaces the old
 *     full-width bottom bar; Today's Workout view, reorder / done / notes,
 *     localStorage persistence, named saved workouts, ?workout=003,001,... links
 *
 * Plain React + inline <style>. No dependencies, no CSS framework assumed.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import drillsData from "../../../data/workout-drills.json";

type Setting = "field" | "gym" | "either";

type Drill = {
  id: string;
  name: string;
  setting: Setting;
  category: string;
  equipment: string[];
  focus: string[];
  description: string;
  coaching_cues: string[];
  duration_s: number;
  duration_label: string;
  credit: string;
  handle: string | null;
  source_url: string | null;
  creator_profile_url: string | null;
  credit_url: string | null;
  credit_link_kind: "post" | "profile" | null;
  clip: string;
  thumb: string;
  width: number;
  height: number;
};

type Mode = "any" | "all";
type Group = "setting" | "category" | "equipment" | "tags";
type View = "catalog" | "workout";

type Active = { ids: string[]; done: Record<string, boolean>; notes: Record<string, string>; name: string };
type Saved = { name: string; ids: string[]; notes: Record<string, string>; savedAt: number };

const DRILLS = drillsData as unknown as Drill[];
const BY_ID: Record<string, Drill> = Object.fromEntries(DRILLS.map((d) => [d.id, d]));
const SETTINGS: Setting[] = ["field", "gym", "either"];

// localStorage keys (documented in SPEC.md §9.4)
const KEY_ACTIVE = "wd.workout.v1";
const KEY_SAVED = "wd.saved.v1";
const KEY_VIEW = "wd.view.v1";

const EMPTY: Active = { ids: [], done: {}, notes: {}, name: "" };

function cap(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function toggled(set: Set<string>, value: string): Set<string> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function matches(selected: Set<string>, mode: Mode, have: string[]): boolean {
  if (selected.size === 0) return true;
  const list = Array.from(selected);
  return mode === "all" ? list.every((s) => have.includes(s)) : list.some((s) => have.includes(s));
}

function readJSON<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJSON(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked (private mode): the page still works, it just will not persist */
  }
}

function cleanIds(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of list) {
    const id = String(x).trim();
    if (BY_ID[id] && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function cleanNotes(notes: unknown, ids: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (notes && typeof notes === "object") {
    for (const id of ids) {
      const v = (notes as Record<string, unknown>)[id];
      if (typeof v === "string" && v) out[id] = v.slice(0, 80);
    }
  }
  return out;
}

function shareUrl(ids: string[], name: string): string {
  let url = `${window.location.origin}${window.location.pathname}?workout=${ids.join(",")}`;
  const n = name.trim();
  if (n) url += `&name=${encodeURIComponent(n).replace(/%20/g, "+")}`;
  return url;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea fallback */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */

function ModeToggle({ mode, onChange, label }: { mode: Mode; onChange: (m: Mode) => void; label: string }) {
  return (
    <span className="wd-mode" role="group" aria-label={`${label} match mode`}>
      <button type="button" className={mode === "any" ? "on" : ""} aria-pressed={mode === "any"} onClick={() => onChange("any")}>
        Match any
      </button>
      <button type="button" className={mode === "all" ? "on" : ""} aria-pressed={mode === "all"} onClick={() => onChange("all")}>
        Match all
      </button>
    </span>
  );
}

type Option = { value: string; count: number; total: number };

function MultiSelect(props: {
  label: string;
  placeholder: string;
  options: Option[];
  selected: Set<string>;
  open: boolean;
  onOpen: (open: boolean) => void;
  onToggle: (value: string) => void;
  onClear: () => void;
  mode?: Mode;
  onMode?: (m: Mode) => void;
  optionLabel?: (value: string) => string;
}) {
  const { label, placeholder, options, selected, open, onOpen, onToggle, onClear, mode, onMode, optionLabel } = props;
  const [search, setSearch] = useState("");
  const text = optionLabel ?? ((v: string) => v);
  const needle = search.trim().toLowerCase();
  const visible = needle ? options.filter((o) => text(o.value).toLowerCase().includes(needle)) : options;
  return (
    <div className="wd-ms">
      <button
        type="button"
        className={"wd-ms-btn" + (selected.size ? " has" : "")}
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      >
        {label}
        {selected.size > 0 && <span className="wd-badge">{selected.size}</span>}
        <span aria-hidden="true">{open ? " ▴" : " ▾"}</span>
      </button>
      {open && (
        <div className="wd-ms-panel" role="group" aria-label={`${label} filter`}>
          <div className="wd-ms-top">
            <input
              type="search"
              className="wd-ms-search"
              placeholder={placeholder}
              aria-label={`Search ${label.toLowerCase()} options`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="button" className="wd-link" onClick={() => onOpen(false)}>Done</button>
          </div>
          {mode && onMode && selected.size >= 2 && <ModeToggle mode={mode} onChange={onMode} label={label} />}
          {selected.size > 0 && (
            <button type="button" className="wd-link" onClick={onClear}>Clear {label.toLowerCase()} ({selected.size})</button>
          )}
          <ul className="wd-ms-list">
            {visible.length === 0 && <li className="wd-ms-empty">No options match “{search}”.</li>}
            {visible.map((o) => {
              const on = selected.has(o.value);
              return (
                <li key={o.value}>
                  <label className={"wd-opt" + (on ? " on" : "") + (o.count === 0 && !on ? " zero" : "")}>
                    <input type="checkbox" checked={on} onChange={() => onToggle(o.value)} />
                    <span className="wd-opt-name">{text(o.value)}</span>
                    <span className="wd-opt-count">{o.count}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function Media({ d, playing, setPlaying }: { d: Drill; playing: string | null; setPlaying: (id: string | null) => void }) {
  return (
    <div className="wd-media" style={{ aspectRatio: `${d.width} / ${d.height}` }}>
      {playing === d.id ? (
        <video
          src={d.clip}
          poster={d.thumb}
          preload="none"
          controls
          autoPlay
          playsInline
          aria-label={`Demo clip of ${d.name}`}
        />
      ) : (
        <button type="button" className="wd-thumb" onClick={() => setPlaying(d.id)} aria-label={`Play ${d.name}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={d.thumb} alt="" loading="lazy" decoding="async" width={d.width} height={d.height} />
          <span className="wd-play" aria-hidden="true">▶</span>
          <span className="wd-dur">{d.duration_label}</span>
        </button>
      )}
    </div>
  );
}

function Credit({ d }: { d: Drill }) {
  return (
    <p className="wd-credit">
      Credit:{" "}
      {d.credit_url ? (
        <a href={d.credit_url} target="_blank" rel="noopener noreferrer">
          {d.credit}
          {d.handle && d.credit !== d.handle ? ` (${d.handle})` : ""}
        </a>
      ) : (
        <span>{d.credit}</span>
      )}
      {d.credit_link_kind === "profile" && <span className="wd-note"> · creator profile</span>}
    </p>
  );
}

/* ------------------------------------------------------------------ */

export default function WorkoutDrills() {
  // ---- catalog filters ----
  const [q, setQ] = useState("");
  const [settings, setSettings] = useState<Set<string>>(new Set());
  const [categories, setCategories] = useState<Set<string>>(new Set());
  const [equipment, setEquipment] = useState<Set<string>>(new Set());
  const [equipMode, setEquipMode] = useState<Mode>("any");
  const [tags, setTags] = useState<Set<string>>(new Set());
  const [tagMode, setTagMode] = useState<Mode>("any");
  const [openPanel, setOpenPanel] = useState<Group | null>(null);

  // ---- playback / view / workout ----
  const [playing, setPlaying] = useState<string | null>(null);
  const [view, setView] = useState<View>("catalog");
  const [active, setActive] = useState<Active>(EMPTY);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<number | null>(null);
  // ---- selection-mode builder UI (not persisted: browsing always starts clean) ----
  const [selecting, setSelecting] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);

  function flash(msg: string) {
    setNotice(msg);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 2600);
  }

  // ---- load from localStorage, then from ?workout= (URL wins) ----
  useEffect(() => {
    const savedList = (readJSON<Saved[]>(KEY_SAVED) ?? [])
      .filter((s) => s && typeof s.name === "string")
      .map((s) => {
        const ids = cleanIds(s.ids);
        return { name: s.name.slice(0, 60), ids, notes: cleanNotes(s.notes, ids), savedAt: Number(s.savedAt) || 0 };
      })
      .filter((s) => s.ids.length > 0);

    const stored = readJSON<Partial<Active>>(KEY_ACTIVE);
    const ids = cleanIds(stored?.ids);
    let next: Active = {
      ids,
      done: Object.fromEntries(ids.filter((id) => stored?.done?.[id] === true).map((id) => [id, true])),
      notes: cleanNotes(stored?.notes, ids),
      name: typeof stored?.name === "string" ? stored.name.slice(0, 60) : "",
    };
    let nextView: View = readJSON<View>(KEY_VIEW) === "workout" && ids.length > 0 ? "workout" : "catalog";
    let list = savedList;

    const params = new URLSearchParams(window.location.search);
    const raw = params.get("workout");
    if (raw !== null) {
      const linked = cleanIds(raw.split(","));
      if (linked.length > 0) {
        // Do not silently lose an unsaved in-progress workout: park it in Saved first.
        const sameAsSaved = list.some((s) => s.ids.join(",") === next.ids.join(","));
        if (next.ids.length > 0 && next.ids.join(",") !== linked.join(",") && !sameAsSaved) {
          list = [
            { name: "Previous workout (auto-saved)", ids: next.ids, notes: next.notes, savedAt: Date.now() },
            ...list.filter((s) => s.name !== "Previous workout (auto-saved)"),
          ];
        }
        next = { ids: linked, done: {}, notes: {}, name: (params.get("name") ?? "").slice(0, 60) };
        nextView = "workout";
      }
      // Strip the query so a refresh does not reset progress; the state now lives in localStorage.
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash);
    }

    setActive(next);
    setSaved(list);
    setView(nextView);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeJSON(KEY_ACTIVE, active);
  }, [active, hydrated]);
  useEffect(() => {
    if (!hydrated) return;
    writeJSON(KEY_SAVED, saved);
  }, [saved, hydrated]);
  useEffect(() => {
    if (!hydrated) return;
    writeJSON(KEY_VIEW, view);
  }, [view, hydrated]);

  // ---- derived option lists ----
  const allCategories = useMemo(() => countAll(DRILLS.map((d) => [d.category])), []);
  const allEquipment = useMemo(() => countAll(DRILLS.map((d) => d.equipment)), []);
  const allTags = useMemo(() => countAll(DRILLS.map((d) => d.focus)), []);

  const needle = q.trim().toLowerCase();
  function passes(d: Drill, skip?: Group): boolean {
    if (skip !== "setting" && settings.size && !settings.has(d.setting)) return false;
    if (skip !== "category" && !matches(categories, "any", [d.category])) return false;
    if (skip !== "equipment" && !matches(equipment, equipMode, d.equipment)) return false;
    if (skip !== "tags" && !matches(tags, tagMode, d.focus)) return false;
    if (needle) {
      const hay = [
        d.id, d.name, d.category, d.setting, d.description, d.credit, d.handle ?? "",
        ...d.equipment, ...d.focus, ...d.coaching_cues,
      ].join(" ").toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  }

  const shown = useMemo(
    () => DRILLS.filter((d) => passes(d)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [needle, settings, categories, equipment, equipMode, tags, tagMode]
  );

  // Counts per option = drills that match every OTHER active filter and have that option.
  function optionsFor(group: Group, all: Map<string, number>): Option[] {
    const counts = new Map<string, number>();
    for (const d of DRILLS) {
      if (!passes(d, group)) continue;
      const have = group === "category" ? [d.category] : group === "equipment" ? d.equipment : d.focus;
      for (const v of have) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return Array.from(all.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([value, total]) => ({ value, total, count: counts.get(value) ?? 0 }));
  }
  const catOptions = useMemo(
    () => optionsFor("category", allCategories),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [needle, settings, equipment, equipMode, tags, tagMode]
  );
  const equipOptions = useMemo(
    () => optionsFor("equipment", allEquipment),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [needle, settings, categories, tags, tagMode]
  );
  const tagOptions = useMemo(
    () => optionsFor("tags", allTags),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [needle, settings, categories, equipment, equipMode]
  );

  const filtered = needle !== "" || settings.size + categories.size + equipment.size + tags.size > 0;
  const chipCount = settings.size + categories.size + equipment.size + tags.size;

  function resetFilters() {
    setQ("");
    setSettings(new Set());
    setCategories(new Set());
    setEquipment(new Set());
    setTags(new Set());
    setEquipMode("any");
    setTagMode("any");
  }

  // ---- workout actions ----
  const inWorkout = useMemo(() => new Map(active.ids.map((id, i) => [id, i + 1])), [active.ids]);
  const doneCount = active.ids.filter((id) => active.done[id]).length;

  function addRemove(id: string) {
    setActive((a) => {
      if (a.ids.includes(id)) {
        const done = { ...a.done };
        const notes = { ...a.notes };
        delete done[id];
        delete notes[id];
        return { ...a, ids: a.ids.filter((x) => x !== id), done, notes };
      }
      return { ...a, ids: [...a.ids, id] };
    });
  }
  function move(id: string, dir: -1 | 1) {
    setActive((a) => {
      const i = a.ids.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= a.ids.length) return a;
      const ids = a.ids.slice();
      [ids[i], ids[j]] = [ids[j], ids[i]];
      return { ...a, ids };
    });
  }
  function toggleDone(id: string) {
    setActive((a) => ({ ...a, done: { ...a.done, [id]: !a.done[id] } }));
  }
  function setNote(id: string, value: string) {
    setActive((a) => ({ ...a, notes: { ...a.notes, [id]: value.slice(0, 80) } }));
  }
  function clearWorkout() {
    if (active.ids.length === 0) return;
    if (!window.confirm(`Clear all ${active.ids.length} drills from today's workout?`)) return;
    setActive(EMPTY);
    setPlaying(null);
    flash("Workout cleared");
  }
  function resetDone() {
    setActive((a) => ({ ...a, done: {} }));
  }
  async function copyLink() {
    if (active.ids.length === 0) return;
    const ok = await copyText(shareUrl(active.ids, active.name));
    flash(ok ? "Workout link copied" : "Could not copy. Long-press the address bar instead.");
  }
  function saveWorkout() {
    const name = active.name.trim();
    if (!name || active.ids.length === 0) return;
    setSaved((list) => [
      { name, ids: active.ids, notes: active.notes, savedAt: Date.now() },
      ...list.filter((s) => s.name.toLowerCase() !== name.toLowerCase()),
    ]);
    flash(`Saved “${name}”`);
  }
  function loadWorkout(s: Saved) {
    const sameAsSaved = saved.some((x) => x.ids.join(",") === active.ids.join(","));
    if (active.ids.length > 0 && !sameAsSaved && !window.confirm("Replace today's workout? It has not been saved.")) return;
    setActive({ ids: s.ids, done: {}, notes: s.notes, name: s.name });
    setPlaying(null);
    setView("workout");
    flash(`Loaded “${s.name}”`);
  }
  function deleteSaved(s: Saved) {
    if (!window.confirm(`Delete saved workout “${s.name}”?`)) return;
    setSaved((list) => list.filter((x) => x.name !== s.name));
  }
  function switchView(v: View) {
    setPlaying(null);
    setOpenPanel(null);
    setView(v);
    window.scrollTo({ top: 0 });
  }

  function startSelecting() {
    setSelecting(true);
    setOpenPanel(null);
  }
  function exitSelecting() {
    setSelecting(false);
    setPanelOpen(false);
  }
  function startWorkout() {
    setPanelOpen(false);
    switchView("workout");
  }
  function goSaved() {
    switchView("workout");
    // After the workout view renders, bring the saved list into view.
    window.setTimeout(() => {
      document.getElementById("wd-saved")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }

  const n = active.ids.length;

  return (
    <main className="wd">
      <style>{CSS}</style>

      <header className="wd-head">
        <div className="wd-head-title">
          <h1>{view === "workout" ? "Today’s Workout" : "Workout Drills"}</h1>
          <p className="wd-count">
            {view === "workout"
              ? `${doneCount} / ${n} done`
              : `${shown.length} of ${DRILLS.length} drills`}
          </p>
        </div>
        <div className="wd-head-actions">
          {view === "workout" ? (
            <button type="button" className="wd-hbtn" onClick={() => switchView("catalog")}>← Catalog</button>
          ) : selecting ? (
            <button type="button" className="wd-hbtn on" aria-pressed={true} onClick={exitSelecting}>Done Selecting</button>
          ) : (
            <>
              <button type="button" className="wd-hbtn primary" onClick={startSelecting}>Create a Workout</button>
              {n > 0 && (
                <button type="button" className="wd-hbtn" onClick={() => switchView("workout")}>View Workout ({n})</button>
              )}
              {saved.length > 0 && (
                <button type="button" className="wd-hbtn ghost" onClick={goSaved}>Saved Workouts ({saved.length})</button>
              )}
            </>
          )}
        </div>
      </header>

      {view === "catalog" && selecting && (
        <p className="wd-select-hint" role="status">
          Selecting drills for your workout. Tap <strong>+ Add to Workout</strong> on any drill; tap <strong>Done Selecting</strong> when finished.
        </p>
      )}

      {view === "catalog" ? (
        <>
          <div className="wd-sticky" role="search">
            <input
              className="wd-search"
              type="search"
              inputMode="search"
              placeholder="Search drills, equipment, focus, creator…"
              aria-label="Search drills"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="wd-seg" role="group" aria-label="Setting">
              <button type="button" className={settings.size === 0 ? "on" : ""} aria-pressed={settings.size === 0} onClick={() => setSettings(new Set())}>
                All
              </button>
              {SETTINGS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={settings.has(s) ? "on" : ""}
                  aria-pressed={settings.has(s)}
                  onClick={() => setSettings((cur) => toggled(cur, s))}
                >
                  {cap(s)}
                </button>
              ))}
            </div>
          </div>

          <div className="wd-filters">
            <MultiSelect
              label="Category"
              placeholder="Search categories…"
              options={catOptions}
              selected={categories}
              open={openPanel === "category"}
              onOpen={(o) => setOpenPanel(o ? "category" : null)}
              onToggle={(v) => setCategories((c) => toggled(c, v))}
              onClear={() => setCategories(new Set())}
            />
            <MultiSelect
              label="Equipment"
              placeholder="Search equipment…"
              options={equipOptions}
              selected={equipment}
              open={openPanel === "equipment"}
              onOpen={(o) => setOpenPanel(o ? "equipment" : null)}
              onToggle={(v) => setEquipment((c) => toggled(c, v))}
              onClear={() => setEquipment(new Set())}
              mode={equipMode}
              onMode={setEquipMode}
              optionLabel={(v) => (v === "none" ? "none (bodyweight)" : v)}
            />
            <MultiSelect
              label="Tags"
              placeholder="Search focus tags…"
              options={tagOptions}
              selected={tags}
              open={openPanel === "tags"}
              onOpen={(o) => setOpenPanel(o ? "tags" : null)}
              onToggle={(v) => setTags((c) => toggled(c, v))}
              onClear={() => setTags(new Set())}
              mode={tagMode}
              onMode={setTagMode}
            />
          </div>

          {chipCount > 0 && (
            <div className="wd-active" aria-label="Active filters">
              {Array.from(settings).map((s) => (
                <button type="button" key={"s" + s} className="chip on" onClick={() => setSettings((c) => toggled(c, s))} aria-label={`Remove setting ${s}`}>
                  {s} ×
                </button>
              ))}
              {Array.from(categories).map((c) => (
                <button type="button" key={"c" + c} className="chip on" onClick={() => setCategories((x) => toggled(x, c))} aria-label={`Remove category ${c}`}>
                  {c} ×
                </button>
              ))}
              {equipment.size >= 2 && <ModeToggle mode={equipMode} onChange={setEquipMode} label="Equipment" />}
              {Array.from(equipment).map((e) => (
                <button type="button" key={"e" + e} className="chip on" onClick={() => setEquipment((x) => toggled(x, e))} aria-label={`Remove equipment ${e}`}>
                  {e} ×
                </button>
              ))}
              {tags.size >= 2 && <ModeToggle mode={tagMode} onChange={setTagMode} label="Tags" />}
              {Array.from(tags).map((t) => (
                <button type="button" key={"t" + t} className="chip on focus" onClick={() => setTags((x) => toggled(x, t))} aria-label={`Remove tag ${t}`}>
                  {t} ×
                </button>
              ))}
              <button type="button" className="wd-link" onClick={resetFilters}>Clear all filters</button>
            </div>
          )}
          {chipCount === 0 && filtered && (
            <div className="wd-active">
              <button type="button" className="wd-link" onClick={resetFilters}>Clear all filters</button>
            </div>
          )}

          {shown.length === 0 ? (
            <p className="wd-empty">
              No drills match. <button type="button" className="wd-link" onClick={resetFilters}>Clear all filters</button>
            </p>
          ) : (
            <ul className="wd-grid">
              {shown.map((d) => {
                const order = inWorkout.get(d.id);
                return (
                  <li key={d.id} className="wd-card" id={"d" + d.id}>
                    <Media d={d} playing={playing} setPlaying={setPlaying} />

                    <h2 className="wd-title">
                      <span className="wd-id">{d.id}</span> {d.name}
                    </h2>

                    {selecting && (
                      <button
                        type="button"
                        className={"wd-add" + (order ? " in" : "")}
                        aria-pressed={!!order}
                        aria-label={order ? `Remove ${d.name} from workout (added #${order})` : `Add ${d.name} to workout`}
                        onClick={() => addRemove(d.id)}
                      >
                        {order ? `✓ In Workout (#${order}) · Remove` : "+ Add to Workout"}
                      </button>
                    )}

                    <div className="wd-chips">
                      <button type="button" className={`chip setting ${d.setting}` + (settings.has(d.setting) ? " on" : "")} onClick={() => setSettings((c) => toggled(c, d.setting))}>
                        {d.setting}
                      </button>
                      <button type="button" className={"chip" + (categories.has(d.category) ? " on" : "")} onClick={() => setCategories((c) => toggled(c, d.category))}>
                        {d.category}
                      </button>
                      {d.equipment.filter((e) => e !== "none").map((e) => (
                        <button type="button" className={"chip" + (equipment.has(e) ? " on" : "")} key={"e" + e} onClick={() => setEquipment((c) => toggled(c, e))}>
                          {e}
                        </button>
                      ))}
                      {d.focus.map((f) => (
                        <button type="button" className={"chip focus" + (tags.has(f) ? " on" : "")} key={"f" + f} onClick={() => setTags((c) => toggled(c, f))}>
                          {f}
                        </button>
                      ))}
                    </div>

                    <Credit d={d} />

                    <details className="wd-details">
                      <summary>Details &amp; cues</summary>
                      <p>{d.description}</p>
                      <ul>
                        {d.coaching_cues.map((c) => <li key={c}>{c}</li>)}
                      </ul>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <section className="wd-wk" aria-label="Today's workout">
          <div className="wd-wk-meta">
            <label className="wd-field">
              <span>Workout name</span>
              <input
                type="text"
                maxLength={60}
                placeholder="e.g. Field Speed Day"
                value={active.name}
                onChange={(e) => setActive((a) => ({ ...a, name: e.target.value }))}
              />
            </label>
            <div className="wd-wk-actions">
              <button type="button" className="wd-btn" onClick={saveWorkout} disabled={!active.name.trim() || n === 0}>
                Save workout
              </button>
              <button type="button" className="wd-btn" onClick={copyLink} disabled={n === 0}>Copy workout link</button>
              <button type="button" className="wd-btn ghost" onClick={resetDone} disabled={doneCount === 0}>Reset done</button>
            </div>
            <div className="wd-progress" aria-hidden="true">
              <span style={{ width: n ? `${(doneCount / n) * 100}%` : "0%" }} />
            </div>
          </div>

          {n === 0 ? (
            <p className="wd-empty">
              Nothing in today’s workout yet. <button type="button" className="wd-link" onClick={() => switchView("catalog")}>Browse the catalog</button> and tap “Create a Workout”, then “+ Add to Workout” on any drill.
            </p>
          ) : (
            <ol className="wd-list">
              {active.ids.map((id, i) => {
                const d = BY_ID[id];
                const isDone = !!active.done[id];
                const equip = d.equipment.filter((e) => e !== "none");
                return (
                  <li key={id} className={"wd-item" + (isDone ? " done" : "")} id={"w" + id}>
                    <div className="wd-item-head">
                      <span className="wd-num">#{i + 1}</span>
                      <h2 className="wd-title">
                        <span className="wd-id">{d.id}</span> {d.name}
                      </h2>
                    </div>

                    <Media d={d} playing={playing} setPlaying={setPlaying} />

                    <label className="wd-done">
                      <input type="checkbox" checked={isDone} onChange={() => toggleDone(id)} />
                      <span>{isDone ? "Done ✓" : "Mark done"}</span>
                    </label>

                    <input
                      type="text"
                      className="wd-note-input"
                      maxLength={80}
                      placeholder="Sets / reps (e.g. 3 × 8)"
                      aria-label={`Sets and reps for ${d.name}`}
                      value={active.notes[id] ?? ""}
                      onChange={(e) => setNote(id, e.target.value)}
                    />

                    <div className="wd-ctrl">
                      <button type="button" className="wd-btn" onClick={() => move(id, -1)} disabled={i === 0} aria-label={`Move ${d.name} up`}>↑ Up</button>
                      <button type="button" className="wd-btn" onClick={() => move(id, 1)} disabled={i === n - 1} aria-label={`Move ${d.name} down`}>↓ Down</button>
                      <button type="button" className="wd-btn danger" onClick={() => addRemove(id)} aria-label={`Remove ${d.name} from workout`}>Remove</button>
                    </div>

                    <p className="wd-equip">
                      <strong>Equipment:</strong> {equip.length ? equip.join(", ") : "none"}
                    </p>
                    <p className="wd-desc">{d.description}</p>
                    <ul className="wd-cues">
                      {d.coaching_cues.map((c) => <li key={c}>{c}</li>)}
                    </ul>
                    <Credit d={d} />
                  </li>
                );
              })}
            </ol>
          )}

          <div className="wd-saved" id="wd-saved">
            <h2>Saved workouts</h2>
            {saved.length === 0 ? (
              <p className="wd-muted">None yet. Name today’s workout above and tap “Save workout”.</p>
            ) : (
              <ul>
                {saved.map((s) => (
                  <li key={s.name}>
                    <span className="wd-saved-name">{s.name} <span className="wd-muted">· {s.ids.length} drills</span></span>
                    <button type="button" className="wd-btn" onClick={() => loadWorkout(s)}>Load</button>
                    <button type="button" className="wd-btn danger" onClick={() => deleteSaved(s)}>Delete</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {view === "catalog" && (selecting || n > 0) && (
        panelOpen ? (
          <div className="wd-wp open" role="dialog" aria-label="Workout">
            <div className="wd-wp-head">
              <strong>Workout ({n})</strong>
              <button type="button" className="wd-wp-min" onClick={() => setPanelOpen(false)} aria-expanded={true} aria-label="Minimize workout">
                Minimize ▾
              </button>
            </div>
            {n === 0 ? (
              <p className="wd-muted wd-wp-empty">Your workout is empty. Tap “+ Add to Workout” on any drill.</p>
            ) : (
              <ol className="wd-wp-list">
                {active.ids.map((id, i) => {
                  const d = BY_ID[id];
                  return (
                    <li key={id}>
                      <span className="wd-wp-num">{i + 1}</span>
                      <span className="wd-wp-name"><span className="wd-id">{d.id}</span> {d.name}</span>
                      <button type="button" className="wd-wp-ico" onClick={() => move(id, -1)} disabled={i === 0} aria-label={`Move ${d.name} up`}>↑</button>
                      <button type="button" className="wd-wp-ico" onClick={() => move(id, 1)} disabled={i === n - 1} aria-label={`Move ${d.name} down`}>↓</button>
                      <button type="button" className="wd-wp-ico danger" onClick={() => addRemove(id)} aria-label={`Remove ${d.name} from workout`}>×</button>
                    </li>
                  );
                })}
              </ol>
            )}
            <div className="wd-wp-actions">
              <button type="button" className="wd-btn" onClick={copyLink} disabled={n === 0}>Copy link</button>
              <button type="button" className="wd-btn danger" onClick={clearWorkout} disabled={n === 0}>Clear</button>
            </div>
            <button type="button" className="wd-primary wd-wp-start" onClick={startWorkout} disabled={n === 0}>
              Start / View Workout →
            </button>
            <p className="wd-toast" role="status" aria-live="polite">{notice}</p>
          </div>
        ) : (
          <div className="wd-wp closed">
            <button
              type="button"
              className="wd-wp-pill"
              onClick={() => setPanelOpen(true)}
              aria-expanded={false}
              aria-label={`Workout, ${n} ${n === 1 ? "drill" : "drills"}. Expand`}
            >
              Workout ({n}) ▴
            </button>
            <p className="wd-toast" role="status" aria-live="polite">{notice}</p>
          </div>
        )
      )}
      {view === "workout" && notice && (
        <p className="wd-toast wd-toast-float" role="status" aria-live="polite">{notice}</p>
      )}
    </main>
  );
}

function countAll(lists: string[][]): Map<string, number> {
  const m = new Map<string, number>();
  for (const list of lists) for (const v of new Set(list)) m.set(v, (m.get(v) ?? 0) + 1);
  return m;
}

const CSS = `
.wd { max-width: 1400px; margin: 0 auto; padding: 12px; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #111; }
.wd button { font-family: inherit; }
.wd-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.wd-head-title { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.wd-head-actions { display: flex; gap: 8px; flex-wrap: wrap; margin: 4px 0 8px; }
.wd-hbtn { min-height: 44px; padding: 8px 14px; border: 1px solid #111; border-radius: 10px; background: #fff; color: #111; font-size: 15px; font-weight: 600; cursor: pointer; }
.wd-hbtn.primary { background: #0b57d0; border-color: #0b57d0; color: #fff; }
.wd-hbtn.on { background: #111; color: #fff; }
.wd-hbtn.ghost { border-color: #ccc; font-weight: 500; }
.wd-select-hint { margin: 0 0 6px; padding: 8px 10px; border-radius: 8px; background: #eef4ff; color: #1a3d7c; font-size: 14px; }
.wd-head h1 { font-size: 22px; margin: 4px 0 8px; }
.wd-count { color: #555; font-size: 14px; margin: 0; }
.wd-sticky { position: sticky; top: 0; z-index: 5; background: #fff; display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 0; border-bottom: 1px solid #e5e5e5; }
.wd-search { flex: 1 1 220px; min-width: 0; padding: 9px 10px; font-size: 16px; border: 1px solid #ccc; border-radius: 8px; }
.wd-seg { display: flex; border: 1px solid #ccc; border-radius: 8px; overflow: hidden; }
.wd-seg button { border: 0; background: #fff; padding: 9px 12px; font-size: 15px; cursor: pointer; min-height: 44px; }
.wd-seg button + button { border-left: 1px solid #e0e0e0; }
.wd-seg button.on { background: #111; color: #fff; }
.wd-filters { display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 0 0; align-items: flex-start; }
.wd-ms { flex: 1 1 140px; min-width: 0; }
.wd-ms-btn { width: 100%; min-height: 44px; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 9px 12px; font-size: 15px; border: 1px solid #ccc; border-radius: 8px; background: #fff; color: inherit; cursor: pointer; }
.wd-ms-btn.has { border-color: #111; font-weight: 600; }
.wd-badge { background: #111; color: #fff; border-radius: 999px; font-size: 12px; padding: 1px 7px; margin-left: auto; margin-right: 4px; }
.wd-ms-panel { margin-top: 6px; border: 1px solid #ccc; border-radius: 10px; padding: 8px; background: #fff; display: flex; flex-direction: column; gap: 6px; }
.wd-ms-top { display: flex; gap: 8px; align-items: center; }
.wd-ms-search { flex: 1; min-width: 0; padding: 8px 10px; font-size: 16px; border: 1px solid #ccc; border-radius: 8px; }
.wd-ms-list { list-style: none; margin: 0; padding: 0; max-height: min(45vh, 320px); overflow-y: auto; -webkit-overflow-scrolling: touch; }
.wd-ms-empty { color: #777; font-size: 14px; padding: 8px 4px; }
.wd-opt { display: flex; align-items: center; gap: 10px; padding: 9px 6px; min-height: 44px; cursor: pointer; border-radius: 6px; }
.wd-opt input { width: 20px; height: 20px; flex: none; }
.wd-opt.on { background: #f0f0f0; font-weight: 600; }
.wd-opt.zero { opacity: .45; }
.wd-opt-name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 15px; }
.wd-opt-count { color: #666; font-size: 13px; font-variant-numeric: tabular-nums; }
.wd-mode { display: inline-flex; border: 1px solid #ccc; border-radius: 999px; overflow: hidden; align-self: flex-start; }
.wd-mode button { border: 0; background: #fff; padding: 5px 11px; font-size: 13px; cursor: pointer; min-height: 32px; }
.wd-mode button.on { background: #111; color: #fff; }
.wd-active { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 10px 0 0; }
.wd-link { border: 0; background: none; color: #0b57d0; font-size: 14px; cursor: pointer; text-decoration: underline; padding: 6px 4px; min-height: 32px; }
.wd-empty { margin: 18px 0; }
.wd-grid { list-style: none; padding: 0; margin: 12px 0; display: grid; gap: 18px 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (min-width: 700px) { .wd-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (min-width: 1000px) { .wd-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (min-width: 1300px) { .wd-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
.wd-card { min-width: 0; }
.wd-media { position: relative; width: 100%; background: #111; border-radius: 12px; overflow: hidden; }
.wd-media video, .wd-thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
.wd-thumb { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; background: none; cursor: pointer; }
.wd-play { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 48px; height: 48px; border-radius: 50%; background: rgba(0,0,0,.55); color: #fff; display: flex; align-items: center; justify-content: center; font-size: 20px; padding-left: 3px; }
.wd-dur { position: absolute; right: 6px; bottom: 6px; background: rgba(0,0,0,.8); color: #fff; font-size: 12px; padding: 2px 5px; border-radius: 4px; font-variant-numeric: tabular-nums; }
.wd-title { font-size: 15px; line-height: 1.3; margin: 8px 0 6px; font-weight: 600; }
.wd-id { color: #777; font-weight: 500; margin-right: 4px; }
.wd-add { width: 100%; min-height: 44px; margin: 0 0 8px; border: 2px solid #111; background: #fff; color: #111; border-radius: 10px; font-size: 15px; font-weight: 600; cursor: pointer; }
.wd-add.in { background: #111; color: #fff; }
.wd-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.chip { border: 1px solid #ddd; background: #f4f4f4; color: #222; border-radius: 999px; padding: 4px 10px; font-size: 12px; cursor: pointer; min-height: 28px; }
.chip.focus { background: #fff; border-style: dashed; }
.chip.setting.field { background: #e3f3e6; border-color: #b7dfbf; }
.chip.setting.gym { background: #e6eefb; border-color: #bcd0f3; }
.chip.setting.either { background: #f3f0e3; border-color: #e0d7b0; }
.chip.on { background: #111; color: #fff; border-color: #111; border-style: solid; }
.wd-credit { font-size: 12px; color: #555; margin: 6px 0 0; }
.wd-credit a { color: #0b57d0; }
.wd-note { color: #888; }
.wd-details { font-size: 13px; margin-top: 4px; }
.wd-details summary { cursor: pointer; color: #444; }
.wd-details ul { padding-left: 18px; margin: 4px 0; }

.wd-btn { min-height: 44px; padding: 8px 14px; border: 1px solid #111; border-radius: 10px; background: #fff; color: #111; font-size: 15px; cursor: pointer; }
.wd-btn:disabled { opacity: .4; cursor: default; }
.wd-btn.danger { border-color: #b3261e; color: #b3261e; }
.wd-btn.ghost { border-color: #ccc; }
.wd-primary { min-height: 48px; padding: 10px 18px; border: 0; border-radius: 12px; background: #0b57d0; color: #fff; font-size: 16px; font-weight: 700; cursor: pointer; flex: 1; }
.wd-wk { max-width: 640px; margin: 0 auto; }
.wd-wk-meta { display: flex; flex-direction: column; gap: 10px; margin: 8px 0 14px; }
.wd-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #555; }
.wd-field input, .wd-note-input { padding: 10px; font-size: 16px; border: 1px solid #ccc; border-radius: 8px; width: 100%; box-sizing: border-box; }
.wd-wk-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.wd-progress { height: 6px; background: #e5e5e5; border-radius: 999px; overflow: hidden; }
.wd-progress span { display: block; height: 100%; background: #1a8f3c; }
.wd-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 22px; }
.wd-item { border: 1px solid #e5e5e5; border-radius: 14px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.wd-item.done { opacity: .6; }
.wd-item .wd-media { width: min(100%, 360px); align-self: center; }
.wd-item-head { display: flex; align-items: center; gap: 10px; }
.wd-item-head .wd-title { margin: 0; }
.wd-num { flex: none; min-width: 38px; text-align: center; background: #111; color: #fff; border-radius: 999px; padding: 5px 8px; font-weight: 700; font-size: 14px; }
.wd-done { display: flex; align-items: center; gap: 10px; min-height: 44px; font-size: 16px; font-weight: 600; cursor: pointer; }
.wd-done input { width: 26px; height: 26px; }
.wd-ctrl { display: flex; flex-wrap: wrap; gap: 8px; }
.wd-ctrl .wd-btn { flex: 1 1 90px; }
.wd-equip, .wd-desc { font-size: 14px; margin: 0; }
.wd-cues { font-size: 14px; margin: 0; padding-left: 20px; }
.wd-saved { margin-top: 28px; border-top: 1px solid #e5e5e5; padding-top: 12px; }
.wd-saved h2 { font-size: 17px; margin: 0 0 8px; }
.wd-saved ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.wd-saved li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wd-saved-name { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
.wd-muted { color: #777; font-size: 14px; }

.wd-wp { position: fixed; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px)); z-index: 20; }
.wd-wp-pill { min-height: 44px; padding: 8px 16px; border: 0; border-radius: 999px; background: #111; color: #fff; font-size: 15px; font-weight: 700; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.28); white-space: nowrap; }
.wd-wp.open { width: min(340px, calc(100vw - 24px)); max-height: min(70vh, 560px); display: flex; flex-direction: column; gap: 8px; background: #fff; color: inherit; border: 1px solid #ccc; border-radius: 14px; padding: 10px 12px; box-shadow: 0 6px 24px rgba(0,0,0,.22); }
.wd-wp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 16px; }
.wd-wp-min { min-height: 40px; padding: 6px 10px; border: 1px solid #ccc; border-radius: 999px; background: #fff; color: inherit; font-size: 14px; cursor: pointer; }
.wd-wp-empty { margin: 4px 0; }
.wd-wp-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; min-height: 0; }
.wd-wp-list li { display: flex; align-items: center; gap: 6px; border-bottom: 1px solid #eee; padding: 2px 0; }
.wd-wp-num { flex: none; min-width: 22px; text-align: center; font-weight: 700; font-size: 13px; color: #555; }
.wd-wp-name { flex: 1 1 auto; min-width: 0; font-size: 14px; overflow-wrap: anywhere; }
.wd-wp-ico { flex: none; width: 40px; height: 40px; border: 1px solid #ccc; border-radius: 8px; background: #fff; color: inherit; font-size: 17px; cursor: pointer; }
.wd-wp-ico:disabled { opacity: .35; cursor: default; }
.wd-wp-ico.danger { color: #b3261e; border-color: #e3b3af; }
.wd-wp-actions { display: flex; gap: 8px; }
.wd-wp-actions .wd-btn { flex: 1; min-height: 40px; }
.wd-wp-start { width: 100%; flex: none; }
.wd-wp-start:disabled { opacity: .45; cursor: default; }
.wd-toast { position: absolute; right: 0; bottom: 100%; margin: 0 0 8px; background: #111; color: #fff; font-size: 14px; padding: 8px 14px; border-radius: 999px; white-space: nowrap; max-width: 92vw; overflow: hidden; text-overflow: ellipsis; }
.wd-toast:empty { display: none; }
.wd-toast-float { position: fixed; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px)); z-index: 21; }

@media (prefers-color-scheme: dark) {
  .wd { color: #eee; }
  .wd-sticky, .wd-wp.open { background: #111; border-color: #333; }
  .wd-wp-pill { background: #eee; color: #111; }
  .wd-wp-min, .wd-wp-ico { background: #1c1c1c; color: #eee; border-color: #444; }
  .wd-wp-ico.danger { color: #ff8a80; border-color: #ff8a80; }
  .wd-wp-list li { border-color: #333; }
  .wd-hbtn { background: #1c1c1c; color: #eee; border-color: #444; }
  .wd-hbtn.primary { background: #8ab4f8; border-color: #8ab4f8; color: #111; }
  .wd-hbtn.on { background: #eee; color: #111; }
  .wd-select-hint { background: #1b263b; color: #cfe0ff; }
  .wd-search, .wd-seg, .wd-seg button, .wd-ms-btn, .wd-ms-panel, .wd-ms-search, .wd-mode button, .wd-btn, .wd-field input, .wd-note-input, .wd-add { background: #1c1c1c; color: #eee; border-color: #444; }
  .wd-seg button.on, .wd-mode button.on { background: #eee; color: #111; }
  .wd-ms-btn.has { border-color: #eee; }
  .wd-badge { background: #eee; color: #111; }
  .wd-opt.on { background: #2a2a2a; }
  .wd-opt-count { color: #aaa; }
  .chip { background: #222; color: #eee; border-color: #444; }
  .chip.on { background: #eee; color: #111; border-color: #eee; }
  .wd-add.in { background: #eee; color: #111; }
  .wd-btn.danger { color: #ff8a80; border-color: #ff8a80; }
  .wd-credit, .wd-count, .wd-id, .wd-muted, .wd-field { color: #aaa; }
  .wd-item, .wd-saved { border-color: #333; }
  .wd-num { background: #eee; color: #111; }
  .wd-progress { background: #333; }
  .wd-link, .wd-credit a { color: #8ab4f8; }
}
`;
