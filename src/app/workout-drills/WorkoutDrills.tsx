"use client";

/**
 * Reference implementation for https://fridayradar.vercel.app/workout-drills
 *
 * Put this file at app/workout-drills/WorkoutDrills.tsx, put page.tsx next to it
 * (see reference/page.tsx), copy public/workout-drills/** into the site's public/
 * folder and data/workout-drills.json to the site's data/ folder (or import it
 * from wherever the site keeps JSON).
 *
 * Redesign 2026-12-10 (see SPEC.md §4, §9, §10, §11): a clean athletic-app look for desktop and phone.
 *   - Responsive YouTube-style grid (1 / 2 / 3 / 4 columns) with a uniform dark media frame per card,
 *     play button, duration pill and colour-coded setting badge
 *   - Compact sticky top bar: title + live count, "Create a Workout" / "Done Selecting",
 *     "View Workout (N)" / "Saved (N)", search with clear button, setting pills, and
 *     Category / Equipment / Tags dropdowns (desktop) or one "Filters" bottom sheet (phone)
 *   - Multi-select filters with live counts, Match any / Match all, removable chips, clear all
 *   - Low-noise cards: title + #id, up to 4 tag chips (+N more), collapsible "Details & cues", credit line;
 *     "+ Add to Workout" / "✓ In Workout (#N) · Remove" only in selection mode
 *   - Minimizable floating workout pill (bottom-right) <-> compact drawer
 *   - Today's Workout: sticky progress header, 2-column items on wide screens, Done toggles, reorder,
 *     sets/reps notes, localStorage persistence, named saved workouts, ?workout=003,001,... links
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

type Panel = "category" | "equipment" | "tags" | "sheet";
type FilterKey = "category" | "equipment" | "tags";
const MAX_CHIPS = 4;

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

type FilterGroup = {
  key: FilterKey;
  label: string;
  placeholder: string;
  options: Option[];
  selected: Set<string>;
  onToggle: (value: string) => void;
  onClear: () => void;
  mode?: Mode;
  onMode?: (m: Mode) => void;
  optionLabel?: (value: string) => string;
};

/** Searchable checkbox list with live counts. Used inside the desktop dropdown and the phone sheet. */
function OptionList({ g, onDone }: { g: FilterGroup; onDone?: () => void }) {
  const [search, setSearch] = useState("");
  const text = g.optionLabel ?? ((v: string) => v);
  const needle = search.trim().toLowerCase();
  const visible = needle ? g.options.filter((o) => text(o.value).toLowerCase().includes(needle)) : g.options;
  return (
    <div className="wd-ol">
      <div className="wd-ms-top">
        <input
          type="search"
          className="wd-ms-search"
          placeholder={g.placeholder}
          aria-label={`Search ${g.label.toLowerCase()} options`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {onDone && (
          <button type="button" className="wd-link" onClick={onDone}>Done</button>
        )}
      </div>
      {(g.mode && g.onMode && g.selected.size >= 2) || g.selected.size > 0 ? (
        <div className="wd-ms-tools">
          {g.mode && g.onMode && g.selected.size >= 2 && <ModeToggle mode={g.mode} onChange={g.onMode} label={g.label} />}
          {g.selected.size > 0 && (
            <button type="button" className="wd-link" onClick={g.onClear}>Clear {g.label.toLowerCase()} ({g.selected.size})</button>
          )}
        </div>
      ) : null}
      <ul className="wd-ms-list">
        {visible.length === 0 && <li className="wd-ms-empty">No options match “{search}”.</li>}
        {visible.map((o) => {
          const on = g.selected.has(o.value);
          return (
            <li key={o.value}>
              <label className={"wd-opt" + (on ? " on" : "") + (o.count === 0 && !on ? " zero" : "")}>
                <input type="checkbox" checked={on} onChange={() => g.onToggle(o.value)} />
                <span className="wd-opt-name">{text(o.value)}</span>
                <span className="wd-opt-count">{o.count}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Desktop / tablet trigger button with an anchored dropdown. Hidden on phones (the Filters sheet is used there). */
function FilterMenu({ g, open, onOpen }: { g: FilterGroup; open: boolean; onOpen: (open: boolean) => void }) {
  return (
    <div className="wd-ms">
      <button
        type="button"
        className={"wd-ms-btn" + (g.selected.size ? " has" : "")}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => onOpen(!open)}
      >
        {g.label}
        {g.selected.size > 0 && <span className="wd-badge">{g.selected.size}</span>}
        <span className="wd-chev" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="wd-ms-panel" role="dialog" aria-label={`${g.label} filter`}>
          <OptionList g={g} onDone={() => onOpen(false)} />
        </div>
      )}
    </div>
  );
}

function Media({
  d,
  playing,
  setPlaying,
  badge,
}: {
  d: Drill;
  playing: string | null;
  setPlaying: (id: string | null) => void;
  badge?: boolean;
}) {
  const isPlaying = playing === d.id;
  return (
    <div className="wd-media">
      {isPlaying ? (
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
          <span className="wd-play" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="26" height="26" focusable="false"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
          </span>
          <span className="wd-dur">{d.duration_label}</span>
        </button>
      )}
      {badge && !isPlaying && <span className={`wd-set ${d.setting}`}>{cap(d.setting)}</span>}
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
  const [openPanel, setOpenPanel] = useState<Panel | null>(null);
  const [sheetTab, setSheetTab] = useState<FilterKey>("category");

  // ---- playback / view / workout ----
  const [playing, setPlaying] = useState<string | null>(null);
  const [view, setView] = useState<View>("catalog");
  const [active, setActive] = useState<Active>(EMPTY);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<number | null>(null);
  // ---- UI-only state (not persisted: browsing always starts clean) ----
  const [selecting, setSelecting] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [openDetails, setOpenDetails] = useState<Set<string>>(new Set());
  const [moreTags, setMoreTags] = useState<Set<string>>(new Set());
  const topRef = useRef<HTMLDivElement | null>(null);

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

  // ---- close dropdowns on outside click / Escape; lock page scroll while the phone sheet is open ----
  useEffect(() => {
    if (!openPanel) return;
    const onDown = (e: Event) => {
      if (openPanel === "sheet") return; // the sheet closes through its backdrop
      const t = e.target as Node | null;
      if (topRef.current && t && !topRef.current.contains(t)) setOpenPanel(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPanel(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown, { passive: true });
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openPanel]);
  useEffect(() => {
    if (openPanel !== "sheet") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [openPanel]);
  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPanelOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [panelOpen]);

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
  function optionsFor(group: FilterKey, all: Map<string, number>): Option[] {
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

  const groups: FilterGroup[] = [
    {
      key: "category", label: "Category", placeholder: "Search categories…", options: catOptions, selected: categories,
      onToggle: (v) => setCategories((c) => toggled(c, v)), onClear: () => setCategories(new Set()),
    },
    {
      key: "equipment", label: "Equipment", placeholder: "Search equipment…", options: equipOptions, selected: equipment,
      onToggle: (v) => setEquipment((c) => toggled(c, v)), onClear: () => setEquipment(new Set()),
      mode: equipMode, onMode: setEquipMode, optionLabel: (v) => (v === "none" ? "none (bodyweight)" : v),
    },
    {
      key: "tags", label: "Tags", placeholder: "Search focus tags…", options: tagOptions, selected: tags,
      onToggle: (v) => setTags((c) => toggled(c, v)), onClear: () => setTags(new Set()),
      mode: tagMode, onMode: setTagMode,
    },
  ];

  const menuCount = categories.size + equipment.size + tags.size;
  const chipCount = settings.size + menuCount;
  const filtered = needle !== "" || chipCount > 0;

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
    setPanelOpen(false);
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
    setPanelOpen(false);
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
  function toggleIn(set: Set<string>, id: string, setter: (s: Set<string>) => void) {
    setter(toggled(set, id));
  }

  const n = active.ids.length;
  const countLabel =
    view === "workout"
      ? `${n} ${n === 1 ? "drill" : "drills"}`
      : shown.length === DRILLS.length
        ? `${DRILLS.length} drills`
        : `${shown.length} of ${DRILLS.length}`;

  return (
    <main className={"wd " + (view === "workout" ? "wd-v-workout" : "wd-v-catalog")}>
      <style>{CSS}</style>

      <div className="wd-top" ref={topRef}>
        <div className="wd-bar1 wd-bleed">
          <div className="wd-titlebox">
            <h1>{view === "workout" ? "Today’s Workout" : "Workout Drills"}</h1>
            <span className="wd-count" aria-live="polite">{countLabel}</span>
          </div>
          <div className="wd-actions">
            {view === "workout" ? (
              <>
                <button type="button" className="wd-hbtn" onClick={() => switchView("catalog")}>← Back to Catalog</button>
                <button type="button" className="wd-hbtn" onClick={copyLink} disabled={n === 0}>Copy link</button>
                {saved.length > 0 && (
                  <button type="button" className="wd-hbtn ghost" onClick={() => document.getElementById("wd-saved")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                    Saved ({saved.length})
                  </button>
                )}
              </>
            ) : (
              <>
                {!selecting && saved.length > 0 && (
                  <button type="button" className="wd-hbtn ghost" onClick={goSaved}>Saved ({saved.length})</button>
                )}
                {!selecting && n > 0 && (
                  <button type="button" className="wd-hbtn" onClick={() => switchView("workout")}>View Workout ({n})</button>
                )}
                {selecting ? (
                  <button type="button" className="wd-hbtn primary on" aria-pressed={true} onClick={exitSelecting}>Done Selecting</button>
                ) : (
                  <button type="button" className="wd-hbtn primary" onClick={startSelecting}>Create a Workout</button>
                )}
              </>
            )}
          </div>
        </div>

        {view === "catalog" ? (
          <div className="wd-controls wd-bleed" role="search">
            <div className="wd-search-wrap">
              <svg className="wd-search-ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
                <path d="M10.5 3a7.5 7.5 0 105.1 13l4.2 4.2 1.4-1.4-4.2-4.2A7.5 7.5 0 0010.5 3zm0 2a5.5 5.5 0 110 11 5.5 5.5 0 010-11z" fill="currentColor" />
              </svg>
              <input
                className="wd-search"
                type="search"
                inputMode="search"
                placeholder="Search drills, equipment, focus, creator…"
                aria-label="Search drills"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {q !== "" && (
                <button type="button" className="wd-search-x" aria-label="Clear search" onClick={() => setQ("")}>×</button>
              )}
            </div>
            <div className="wd-seg" role="group" aria-label="Setting">
              <button type="button" className={settings.size === 0 ? "on" : ""} aria-pressed={settings.size === 0} onClick={() => setSettings(new Set())}>
                All
              </button>
              {SETTINGS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`${s}${settings.has(s) ? " on" : ""}`}
                  aria-pressed={settings.has(s)}
                  onClick={() => setSettings((cur) => toggled(cur, s))}
                >
                  {cap(s)}
                </button>
              ))}
            </div>
            <div className="wd-menus">
              {groups.map((g) => (
                <FilterMenu key={g.key} g={g} open={openPanel === g.key} onOpen={(o) => setOpenPanel(o ? g.key : null)} />
              ))}
            </div>
            <button
              type="button"
              className={"wd-filters-btn" + (menuCount ? " has" : "")}
              aria-haspopup="dialog"
              aria-expanded={openPanel === "sheet"}
              onClick={() => setOpenPanel(openPanel === "sheet" ? null : "sheet")}
            >
              Filters
              {menuCount > 0 && <span className="wd-badge">{menuCount}</span>}
            </button>
          </div>
        ) : (
          <div className="wd-prog wd-bleed">
            <div className="wd-prog-row">
              <span className="wd-prog-text">{doneCount} of {n} done</span>
              <button type="button" className="wd-link" onClick={resetDone} disabled={doneCount === 0}>Reset done</button>
            </div>
            <div
              className="wd-progress"
              role="progressbar"
              aria-label="Workout progress"
              aria-valuemin={0}
              aria-valuemax={n}
              aria-valuenow={doneCount}
            >
              <span style={{ width: n ? `${(doneCount / n) * 100}%` : "0%" }} />
            </div>
          </div>
        )}
      </div>

      {view === "catalog" && selecting && (
        <p className="wd-select-hint" role="status">
          Selecting drills for your workout. Tap <strong>+ Add to Workout</strong> on any drill; tap <strong>Done Selecting</strong> when finished.
        </p>
      )}

      {view === "catalog" ? (
        <>
          {filtered && (
            <div className="wd-active" aria-label="Active filters">
              <span className="wd-showing" role="status" aria-live="polite">Showing {shown.length} of {DRILLS.length} drills</span>
              <div className="wd-active-chips">
                {needle !== "" && (
                  <button type="button" className="chip on" onClick={() => setQ("")} aria-label={`Remove search ${q.trim()}`}>
                    “{q.trim()}” ×
                  </button>
                )}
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
              </div>
              <button type="button" className="wd-link wd-clear-all" onClick={resetFilters}>Clear all</button>
            </div>
          )}

          {shown.length === 0 ? (
            <p className="wd-empty">
              No drills match. <button type="button" className="wd-link" onClick={resetFilters}>Clear all</button>
            </p>
          ) : (
            <ul className="wd-grid">
              {shown.map((d) => {
                const order = inWorkout.get(d.id);
                const items: { kind: "category" | "equipment" | "tag"; value: string; on: boolean; toggle: () => void }[] = [
                  { kind: "category", value: d.category, on: categories.has(d.category), toggle: () => setCategories((c) => toggled(c, d.category)) },
                  ...d.equipment.filter((e) => e !== "none").map((e) => ({
                    kind: "equipment" as const, value: e, on: equipment.has(e), toggle: () => setEquipment((c) => toggled(c, e)),
                  })),
                  ...d.focus.map((f) => ({
                    kind: "tag" as const, value: f, on: tags.has(f), toggle: () => setTags((c) => toggled(c, f)),
                  })),
                ];
                const expanded = moreTags.has(d.id);
                const visible = expanded ? items : items.slice(0, MAX_CHIPS);
                const hidden = items.length - visible.length;
                const detailsOpen = openDetails.has(d.id);
                return (
                  <li key={d.id} className="wd-card" id={"d" + d.id}>
                    <Media d={d} playing={playing} setPlaying={setPlaying} badge />

                    <div className="wd-card-body">
                      <div className="wd-card-head">
                        <h2 className="wd-title">{d.name}</h2>
                        <span className="wd-id">#{d.id}</span>
                      </div>

                      <div className="wd-chips">
                        {visible.map((it) => (
                          <button
                            type="button"
                            key={it.kind + it.value}
                            className={"chip" + (it.kind === "tag" ? " focus" : "") + (it.on ? " on" : "")}
                            aria-pressed={it.on}
                            onClick={it.toggle}
                          >
                            {it.value}
                          </button>
                        ))}
                        {(hidden > 0 || expanded) && items.length > MAX_CHIPS && (
                          <button
                            type="button"
                            className="chip more"
                            aria-expanded={expanded}
                            onClick={() => toggleIn(moreTags, d.id, setMoreTags)}
                          >
                            {expanded ? "Show less" : `+${hidden} more`}
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        className="wd-det-btn"
                        aria-expanded={detailsOpen}
                        aria-controls={"det-" + d.id}
                        onClick={() => toggleIn(openDetails, d.id, setOpenDetails)}
                      >
                        Details &amp; cues
                        <span className="wd-chev" aria-hidden="true">{detailsOpen ? "▴" : "▾"}</span>
                      </button>
                      {detailsOpen && (
                        <div className="wd-det" id={"det-" + d.id}>
                          <p>{d.description}</p>
                          <ul>
                            {d.coaching_cues.map((c) => <li key={c}>{c}</li>)}
                          </ul>
                        </div>
                      )}

                      <Credit d={d} />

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
                    </div>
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
            <button type="button" className="wd-btn primary" onClick={saveWorkout} disabled={!active.name.trim() || n === 0}>
              Save workout
            </button>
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
                      <span className="wd-num">{i + 1}</span>
                      <h2 className="wd-title">{d.name}</h2>
                      <span className={`wd-set inline ${d.setting}`}>{cap(d.setting)}</span>
                      <span className="wd-id">#{d.id}</span>
                    </div>

                    <div className="wd-item-media">
                      <Media d={d} playing={playing} setPlaying={setPlaying} />
                    </div>

                    <div className="wd-item-body">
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
                    </div>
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

      {view === "catalog" && openPanel === "sheet" && (
        <>
          <div className="wd-backdrop" onClick={() => setOpenPanel(null)} />
          <div className="wd-sheet" role="dialog" aria-modal="true" aria-label="Filters">
            <div className="wd-sheet-head">
              <strong>Filters</strong>
              {chipCount > 0 && <button type="button" className="wd-link" onClick={resetFilters}>Clear all</button>}
              <button type="button" className="wd-hbtn primary" onClick={() => setOpenPanel(null)}>
                Show {shown.length} {shown.length === 1 ? "drill" : "drills"}
              </button>
            </div>
            <div className="wd-sheet-tabs" role="tablist" aria-label="Filter groups">
              {groups.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  role="tab"
                  aria-selected={sheetTab === g.key}
                  className={sheetTab === g.key ? "on" : ""}
                  onClick={() => setSheetTab(g.key)}
                >
                  {g.label}
                  {g.selected.size > 0 && <span className="wd-badge">{g.selected.size}</span>}
                </button>
              ))}
            </div>
            <div className="wd-sheet-body">
              {groups.filter((g) => g.key === sheetTab).map((g) => (
                <OptionList key={g.key} g={g} />
              ))}
            </div>
          </div>
        </>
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
            {selecting && (
              <button type="button" className="wd-link wd-wp-done" onClick={exitSelecting}>Done Selecting</button>
            )}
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
.wd { --pad: 14px; --ink: #0f172a; --muted: #64748b; --line: #e2e8f0; --bg: #f8fafc; --card: #ffffff;
  min-height: 100vh; background: var(--bg); color: var(--ink); max-width: 1440px; margin: 0 auto; padding: 0 var(--pad) 96px;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; line-height: 1.4; color-scheme: light;
  -webkit-text-size-adjust: 100%; }
.wd *, .wd *::before, .wd *::after { box-sizing: border-box; }
.wd button, .wd input { font-family: inherit; }
.wd button { -webkit-tap-highlight-color: transparent; }
.wd :focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
.wd h1, .wd h2 { margin: 0; }
.wd-bleed { margin-left: calc(-1 * var(--pad)); margin-right: calc(-1 * var(--pad)); padding-left: var(--pad); padding-right: var(--pad); }

/* ---- top bar ---- */
.wd-top { display: contents; }
.wd-bar1 { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; padding-top: 12px; padding-bottom: 8px; background: var(--bg); }
.wd-titlebox { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1 1 auto; }
.wd-titlebox h1 { font-size: 21px; font-weight: 800; letter-spacing: -.02em; white-space: nowrap; }
.wd-count { display: inline-block; padding: 3px 10px; border-radius: 999px; background: #e2e8f0; color: #334155; font-size: 12.5px; font-weight: 700; white-space: nowrap; }
.wd-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; flex: 0 1 auto; }
.wd-hbtn { min-height: 44px; padding: 8px 14px; border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; color: var(--ink); font-size: 14.5px; font-weight: 700; cursor: pointer; white-space: nowrap; transition: background .12s, border-color .12s, transform .05s; }
.wd-hbtn:hover:not(:disabled) { background: #f1f5f9; border-color: #94a3b8; }
.wd-hbtn:active:not(:disabled) { transform: translateY(1px); }
.wd-hbtn:disabled { opacity: .45; cursor: default; }
.wd-hbtn.primary { background: var(--ink); border-color: var(--ink); color: #fff; }
.wd-hbtn.primary:hover:not(:disabled) { background: #1e293b; }
.wd-hbtn.primary.on { background: #059669; border-color: #059669; }
.wd-hbtn.ghost { border-color: transparent; background: transparent; color: #334155; }
.wd-hbtn.ghost:hover:not(:disabled) { background: #e2e8f0; }

.wd-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 6px; padding-bottom: 10px; background: rgba(248, 250, 252, .94); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 30; }
.wd-search-wrap { position: relative; flex: 1 1 220px; min-width: 0; }
.wd-search-ico { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; }
.wd-search { width: 100%; min-height: 44px; padding: 8px 40px 8px 38px; border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; color: var(--ink); font-size: 16px; -webkit-appearance: none; appearance: none; }
.wd-search::-webkit-search-cancel-button, .wd-search::-webkit-search-decoration { -webkit-appearance: none; display: none; }
.wd-search:focus { border-color: #2563eb; outline: none; box-shadow: 0 0 0 3px rgba(37, 99, 235, .18); }
.wd-search-x { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); width: 36px; height: 36px; border: 0; border-radius: 50%; background: transparent; color: #64748b; font-size: 22px; line-height: 1; cursor: pointer; }
.wd-search-x:hover { background: #e2e8f0; }

.wd-seg { display: flex; gap: 6px; flex: 0 0 auto; }
.wd-seg button { min-height: 44px; padding: 6px 14px; border: 1px solid #cbd5e1; border-radius: 999px; background: #fff; color: #334155; font-size: 14px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.wd-seg button:hover { background: #f1f5f9; }
.wd-seg button.on { background: var(--ink); border-color: var(--ink); color: #fff; }
.wd-seg button.field.on { background: #059669; border-color: #059669; }
.wd-seg button.gym.on { background: #d97706; border-color: #d97706; }
.wd-seg button.either.on { background: #4f46e5; border-color: #4f46e5; }

.wd-menus { display: flex; gap: 6px; flex: 0 0 auto; }
.wd-ms { position: relative; }
.wd-ms-btn, .wd-filters-btn { min-height: 44px; padding: 6px 12px; border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; color: var(--ink); font-size: 14px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.wd-ms-btn:hover, .wd-filters-btn:hover { background: #f1f5f9; }
.wd-ms-btn.has, .wd-filters-btn.has { border-color: var(--ink); }
.wd-ms-btn[aria-expanded="true"] { background: #f1f5f9; border-color: var(--ink); }
.wd-chev { font-size: 11px; color: #64748b; }
.wd-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; background: var(--ink); color: #fff; font-size: 12px; font-weight: 800; }
.wd-filters-btn { display: none; }
.wd-ms-panel { position: absolute; top: calc(100% + 8px); right: 0; width: 340px; max-width: calc(100vw - 28px); max-height: min(70vh, 480px); display: flex; flex-direction: column; background: #fff; border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 12px 36px rgba(15, 23, 42, .18); padding: 10px; z-index: 50; }
.wd-ol { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.wd-ms-top { display: flex; gap: 8px; align-items: center; }
.wd-ms-search { flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 16px; background: #fff; color: var(--ink); }
.wd-ms-tools { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.wd-ms-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; min-height: 0; max-height: 340px; -webkit-overflow-scrolling: touch; }
.wd-ms-empty { padding: 10px; color: var(--muted); font-size: 14px; }
.wd-opt { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
.wd-opt:hover { background: #f1f5f9; }
.wd-opt.on { background: #eef2ff; font-weight: 700; }
.wd-opt.zero { opacity: .45; }
.wd-opt input { width: 20px; height: 20px; flex: none; accent-color: #0f172a; }
.wd-opt-name { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; font-size: 14.5px; }
.wd-opt-count { flex: none; min-width: 28px; text-align: right; font-size: 12.5px; font-weight: 700; color: var(--muted); }
.wd-mode { display: inline-flex; border: 1px solid #cbd5e1; border-radius: 999px; overflow: hidden; background: #fff; }
.wd-mode button { min-height: 32px; padding: 4px 12px; border: 0; background: transparent; color: #334155; font-size: 13px; font-weight: 700; cursor: pointer; }
.wd-mode button.on { background: var(--ink); color: #fff; }
.wd-link { border: 0; background: transparent; color: #2563eb; font-size: 14px; font-weight: 600; padding: 6px 4px; min-height: 32px; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.wd-link:disabled { color: #94a3b8; cursor: default; text-decoration: none; }

.wd-active { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; padding: 10px 0 0; }
.wd-showing { font-size: 13.5px; font-weight: 700; color: #334155; }
.wd-active-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex: 1 1 auto; min-width: 0; }
.wd-select-hint { margin: 10px 0 0; padding: 10px 14px; border: 1px solid #a7f3d0; background: #ecfdf5; color: #065f46; border-radius: 12px; font-size: 14px; }

/* ---- chips ---- */
.chip { display: inline-flex; align-items: center; min-height: 30px; padding: 3px 11px; border: 1px solid transparent; border-radius: 999px; background: #f1f5f9; color: #334155; font-size: 12.5px; font-weight: 600; cursor: pointer; max-width: 100%; text-align: left; }
.chip:hover { background: #e2e8f0; }
.chip.focus { background: #fff; border-color: #cbd5e1; }
.chip.focus:hover { background: #f1f5f9; }
.chip.on { background: var(--ink); border-color: var(--ink); color: #fff; }
.chip.more { background: transparent; border-color: #cbd5e1; border-style: dashed; color: #475569; }

/* ---- grid + cards ---- */
.wd-grid { list-style: none; margin: 14px 0 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.wd-card { display: flex; flex-direction: column; background: var(--card); border: 1px solid var(--line); border-radius: 16px; overflow: hidden; box-shadow: 0 1px 2px rgba(15, 23, 42, .05); content-visibility: auto; contain-intrinsic-size: auto 440px; transition: box-shadow .15s ease, border-color .15s ease; }
@media (hover: hover) { .wd-card:hover { box-shadow: 0 10px 28px rgba(15, 23, 42, .12); border-color: #cbd5e1; } }
.wd-media { position: relative; width: 100%; aspect-ratio: 4 / 3; background: #0f172a; overflow: hidden; }
.wd-media img, .wd-media video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; display: block; background: #0f172a; }
.wd-thumb { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; background: #0f172a; cursor: pointer; display: block; }
.wd-play { position: absolute; left: 50%; top: 50%; width: 56px; height: 56px; margin: -28px 0 0 -28px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: rgba(255, 255, 255, .94); color: #0f172a; box-shadow: 0 4px 16px rgba(0, 0, 0, .35); padding-left: 3px; transition: transform .15s ease; }
@media (hover: hover) { .wd-thumb:hover .wd-play { transform: scale(1.08); } }
.wd-dur { position: absolute; right: 8px; bottom: 8px; padding: 2px 8px; border-radius: 6px; background: rgba(15, 23, 42, .78); color: #fff; font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
.wd-set { position: absolute; left: 8px; top: 8px; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 800; letter-spacing: .01em; pointer-events: none; box-shadow: 0 1px 3px rgba(0, 0, 0, .25); }
.wd-set.field { background: #d1fae5; color: #065f46; }
.wd-set.gym { background: #fef3c7; color: #92400e; }
.wd-set.either { background: #e0e7ff; color: #3730a3; }
.wd-set.inline { position: static; box-shadow: none; flex: none; }
.wd-card-body { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px 14px; flex: 1 1 auto; }
.wd-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.wd-title { font-size: 16.5px; font-weight: 800; line-height: 1.25; letter-spacing: -.01em; overflow-wrap: anywhere; }
.wd-card .wd-title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.wd-id { flex: none; font-size: 12px; font-weight: 700; color: #94a3b8; font-variant-numeric: tabular-nums; padding-top: 2px; }
.wd-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.wd-det-btn { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; min-height: 36px; padding: 4px 2px; border: 0; background: transparent; color: #334155; font-size: 14px; font-weight: 700; cursor: pointer; }
.wd-det-btn:hover { color: var(--ink); }
.wd-det { border-top: 1px solid #f1f5f9; padding-top: 8px; font-size: 14px; color: #334155; animation: wd-reveal .2s ease; }
.wd-det p { margin: 0 0 8px; }
.wd-det ul { margin: 0; padding-left: 20px; }
.wd-det li { margin-bottom: 3px; }
@keyframes wd-reveal { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.wd-credit { margin: 0; margin-top: auto; font-size: 12.5px; color: var(--muted); overflow-wrap: anywhere; }
.wd-credit a { color: #475569; text-decoration: underline; text-underline-offset: 2px; }
.wd-note { color: #94a3b8; }
.wd-add { min-height: 48px; width: 100%; padding: 8px 14px; border: 2px solid var(--ink); border-radius: 12px; background: #fff; color: var(--ink); font-size: 15px; font-weight: 800; cursor: pointer; transition: background .12s; }
.wd-add:hover { background: #f1f5f9; }
.wd-add.in { background: #059669; border-color: #059669; color: #fff; }
.wd-add.in:hover { background: #047857; }
.wd-empty { margin: 32px 0; text-align: center; color: #475569; font-size: 16px; }

/* ---- Today's Workout ---- */
.wd-prog { padding-top: 6px; padding-bottom: 10px; background: rgba(248, 250, 252, .94); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 30; }
.wd-prog-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.wd-prog-text { font-size: 15px; font-weight: 800; }
.wd-progress { height: 10px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
.wd-progress span { display: block; height: 100%; background: #059669; border-radius: 999px; transition: width .25s ease; }
.wd-wk { margin-top: 14px; }
.wd-wk-meta { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; background: #fff; border: 1px solid var(--line); border-radius: 16px; padding: 12px 14px; }
.wd-field { display: flex; flex-direction: column; gap: 4px; flex: 1 1 240px; min-width: 0; font-size: 13px; font-weight: 700; color: #475569; }
.wd-field input { min-height: 44px; padding: 6px 12px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 16px; background: #fff; color: var(--ink); }
.wd-btn { min-height: 44px; padding: 6px 14px; border: 1px solid #cbd5e1; border-radius: 10px; background: #fff; color: var(--ink); font-size: 14.5px; font-weight: 700; cursor: pointer; }
.wd-btn:hover:not(:disabled) { background: #f1f5f9; }
.wd-btn:disabled { opacity: .45; cursor: default; }
.wd-btn.primary { background: var(--ink); border-color: var(--ink); color: #fff; }
.wd-btn.danger { color: #b91c1c; border-color: #fecaca; }
.wd-btn.danger:hover:not(:disabled) { background: #fef2f2; }
.wd-list { list-style: none; margin: 14px 0 0; padding: 0; display: flex; flex-direction: column; gap: 14px; }
.wd-item { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; background: #fff; border: 1px solid var(--line); border-radius: 16px; padding: 14px; box-shadow: 0 1px 2px rgba(15, 23, 42, .05); }
.wd-item.done { background: #f0fdf4; border-color: #a7f3d0; }
.wd-item-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.wd-num { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 50%; background: var(--ink); color: #fff; font-size: 15px; font-weight: 800; }
.wd-item.done .wd-num { background: #059669; }
.wd-item-head .wd-title { flex: 1 1 auto; min-width: 0; font-size: 18px; }
.wd-item-media .wd-media { aspect-ratio: 1 / 1; border-radius: 12px; max-height: 420px; }
.wd-item-body { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.wd-done { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 0 16px; border: 2px solid #cbd5e1; border-radius: 14px; background: #fff; font-size: 17px; font-weight: 800; cursor: pointer; user-select: none; }
.wd-done input { width: 28px; height: 28px; flex: none; accent-color: #059669; cursor: pointer; }
.wd-item.done .wd-done { background: #059669; border-color: #059669; color: #fff; }
.wd-note-input { min-height: 48px; width: 100%; padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 12px; font-size: 16px; background: #fff; color: var(--ink); }
.wd-ctrl { display: flex; gap: 8px; flex-wrap: wrap; }
.wd-ctrl .wd-btn { flex: 1 1 0; min-width: 88px; }
.wd-equip { margin: 0; font-size: 14px; color: #334155; }
.wd-desc { margin: 0; font-size: 14.5px; color: #334155; }
.wd-cues { margin: 0; padding-left: 20px; font-size: 14.5px; color: #334155; }
.wd-cues li { margin-bottom: 3px; }
.wd-saved { margin-top: 26px; background: #fff; border: 1px solid var(--line); border-radius: 16px; padding: 14px; }
.wd-saved h2 { font-size: 17px; margin: 0 0 8px; }
.wd-saved ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.wd-saved li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wd-saved-name { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
.wd-muted { color: var(--muted); font-size: 14px; }

/* ---- phone filter sheet ---- */
.wd-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, .5); z-index: 60; }
.wd-sheet { position: fixed; left: 0; right: 0; bottom: 0; z-index: 61; max-width: 640px; margin: 0 auto; max-height: 86vh; display: flex; flex-direction: column; background: #fff; border-radius: 18px 18px 0 0; box-shadow: 0 -10px 40px rgba(15, 23, 42, .3); padding-bottom: env(safe-area-inset-bottom, 0px); }
.wd-sheet-head { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--line); }
.wd-sheet-head strong { font-size: 17px; flex: 1 1 auto; }
.wd-sheet-tabs { display: flex; gap: 6px; padding: 10px 14px 0; }
.wd-sheet-tabs button { flex: 1 1 0; min-height: 44px; border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; color: #334155; font-size: 14.5px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.wd-sheet-tabs button.on { background: var(--ink); border-color: var(--ink); color: #fff; }
.wd-sheet-tabs button.on .wd-badge { background: #fff; color: var(--ink); }
.wd-sheet-body { padding: 10px 14px 14px; overflow-y: auto; min-height: 0; }
.wd-sheet-body .wd-ms-list { max-height: none; }

/* ---- floating workout pill / drawer ---- */
.wd-wp { position: fixed; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px)); z-index: 40; }
.wd-wp-pill { min-height: 44px; padding: 8px 18px; border: 0; border-radius: 999px; background: var(--ink); color: #fff; font-size: 15px; font-weight: 800; cursor: pointer; box-shadow: 0 6px 18px rgba(15, 23, 42, .35); white-space: nowrap; }
.wd-wp-pill:hover { background: #1e293b; }
.wd-wp.open { width: min(360px, calc(100vw - 24px)); max-height: min(72vh, 580px); display: flex; flex-direction: column; gap: 8px; background: #fff; color: var(--ink); border: 1px solid #cbd5e1; border-radius: 16px; padding: 12px; box-shadow: 0 12px 36px rgba(15, 23, 42, .28); }
.wd-wp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 16px; }
.wd-wp-min { min-height: 40px; padding: 6px 12px; border: 1px solid #cbd5e1; border-radius: 999px; background: #fff; color: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }
.wd-wp-empty { margin: 4px 0; }
.wd-wp-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; min-height: 0; }
.wd-wp-list li { display: flex; align-items: center; gap: 6px; border-bottom: 1px solid #f1f5f9; padding: 3px 0; }
.wd-wp-num { flex: none; min-width: 22px; text-align: center; font-weight: 800; font-size: 13px; color: #475569; }
.wd-wp-name { flex: 1 1 auto; min-width: 0; font-size: 14px; overflow-wrap: anywhere; }
.wd-wp-ico { flex: none; width: 40px; height: 40px; border: 1px solid #cbd5e1; border-radius: 10px; background: #fff; color: inherit; font-size: 17px; cursor: pointer; }
.wd-wp-ico:disabled { opacity: .35; cursor: default; }
.wd-wp-ico.danger { color: #b91c1c; border-color: #fecaca; }
.wd-wp-actions { display: flex; gap: 8px; }
.wd-wp-actions .wd-btn { flex: 1; min-height: 40px; }
.wd-primary { min-height: 48px; padding: 8px 16px; border: 0; border-radius: 12px; background: #059669; color: #fff; font-size: 15.5px; font-weight: 800; cursor: pointer; }
.wd-primary:hover:not(:disabled) { background: #047857; }
.wd-wp-start { width: 100%; flex: none; }
.wd-wp-start:disabled { opacity: .45; cursor: default; }
.wd-wp-done { align-self: center; }
.wd-toast { position: absolute; right: 0; bottom: 100%; margin: 0 0 8px; background: var(--ink); color: #fff; font-size: 14px; padding: 8px 14px; border-radius: 999px; white-space: nowrap; max-width: 92vw; overflow: hidden; text-overflow: ellipsis; }
.wd-toast:empty { display: none; }
.wd-toast-float { position: fixed; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px)); z-index: 41; }

/* ---- phone (< 640px): Filters sheet, tidy top bar ---- */
@media (max-width: 639px) {
  .wd-titlebox h1 { font-size: 19px; }
  .wd-actions { flex: 1 1 100%; justify-content: flex-start; }
  .wd-actions .wd-hbtn { flex: 1 1 auto; }
  .wd-actions .wd-hbtn.primary { flex: 1 1 100%; order: -1; }
  .wd-menus { display: none; }
  .wd-filters-btn { display: inline-flex; flex: 0 0 auto; }
  .wd-search-wrap { flex: 1 1 0; }
  .wd-seg { order: 3; flex: 1 1 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: none; }
  .wd-seg::-webkit-scrollbar { display: none; }
  .wd-seg button { flex: 1 0 auto; min-height: 40px; }
  .wd-controls { padding-top: 6px; padding-bottom: 8px; gap: 6px; }
  .wd-active-chips { flex-wrap: nowrap; overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: none; padding-bottom: 2px; flex: 1 1 100%; order: 3; }
  .wd-active-chips::-webkit-scrollbar { display: none; }
  .wd-active-chips .chip, .wd-active-chips .wd-mode { flex: none; }
  .wd-clear-all { margin-left: auto; }
  .wd-item-media .wd-media { max-height: 320px; }
  .wd-ctrl .wd-btn { min-width: 0; padding: 6px 8px; }
  .wd-wk-meta .wd-btn { flex: 1 1 100%; }
}

/* ---- tablet and up ---- */
@media (min-width: 640px) {
  .wd { --pad: 20px; }
  .wd-top { display: block; position: sticky; top: 0; z-index: 30; background: rgba(248, 250, 252, .94); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); margin: 0 calc(-1 * var(--pad)); padding: 0 var(--pad); }
  .wd-controls, .wd-prog { position: static; border-bottom: 0; background: transparent; -webkit-backdrop-filter: none; backdrop-filter: none; margin-left: 0; margin-right: 0; padding-left: 0; padding-right: 0; }
  .wd-bar1 { margin-left: 0; margin-right: 0; padding-left: 0; padding-right: 0; background: transparent; }
  .wd-hbtn { min-height: 42px; }
  .wd-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; margin-top: 18px; }
  .wd-media { aspect-ratio: 16 / 10; }
  .wd-card .wd-title { min-height: 2.5em; }
  .wd-titlebox h1 { font-size: 24px; }
}
@media (min-width: 1024px) {
  .wd { --pad: 28px; }
  .wd-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
}
@media (min-width: 1400px) {
  .wd-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (min-width: 860px) {
  .wd-item { grid-template-columns: 340px minmax(0, 1fr); grid-template-areas: "media head" "media body"; grid-template-rows: auto 1fr; column-gap: 22px; padding: 18px; }
  .wd-item-head { grid-area: head; }
  .wd-item-media { grid-area: media; }
  .wd-item-body { grid-area: body; }
  .wd-item-media .wd-media { aspect-ratio: 4 / 5; max-height: none; }
  .wd-ctrl .wd-btn { flex: 0 0 auto; }
  .wd-done { align-self: flex-start; min-width: 220px; }
  .wd-note-input { max-width: 420px; }
}
@media (prefers-reduced-motion: reduce) {
  .wd *, .wd *::before, .wd *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
`;
