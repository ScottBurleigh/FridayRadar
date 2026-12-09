"use client";

import { useMemo, useState } from "react";

export type Drill = {
  id: string;
  name: string;
  setting: "field" | "gym" | "either";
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

const SETTINGS = ["all", "field", "gym", "either"] as const;

function uniq(list: string[]): string[] {
  return Array.from(new Set(list)).sort((a, b) => a.localeCompare(b));
}

export default function WorkoutDrills({ drills }: { drills: Drill[] }) {
  const [q, setQ] = useState("");
  const [setting, setSetting] = useState<(typeof SETTINGS)[number]>("all");
  const [category, setCategory] = useState("all");
  const [equipment, setEquipment] = useState("all");
  const [focus, setFocus] = useState("all");
  const [playing, setPlaying] = useState<string | null>(null);

  const categories = useMemo(() => uniq(drills.map((d) => d.category)), [drills]);
  const equipments = useMemo(
    () => uniq(drills.flatMap((d) => d.equipment)),
    [drills],
  );
  const focuses = useMemo(() => uniq(drills.flatMap((d) => d.focus)), [drills]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return drills.filter((d) => {
      if (setting !== "all" && d.setting !== setting) return false;
      if (category !== "all" && d.category !== category) return false;
      if (equipment !== "all" && !d.equipment.includes(equipment)) return false;
      if (focus !== "all" && !d.focus.includes(focus)) return false;
      if (needle) {
        const hay = [
          d.id,
          d.name,
          d.category,
          d.setting,
          d.description,
          d.credit,
          d.handle ?? "",
          ...d.equipment,
          ...d.focus,
          ...d.coaching_cues,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [drills, q, setting, category, equipment, focus]);

  const filtered =
    q !== "" ||
    setting !== "all" ||
    category !== "all" ||
    equipment !== "all" ||
    focus !== "all";

  function reset() {
    setQ("");
    setSetting("all");
    setCategory("all");
    setEquipment("all");
    setFocus("all");
  }

  return (
    <main className="wd">
      <style>{CSS}</style>

      <header className="wd-head">
        <h1>Workout Drills</h1>
        <p className="wd-count">
          {shown.length} of {drills.length} drills
        </p>
      </header>

      <div className="wd-filters" role="search">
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
          {SETTINGS.map((s) => (
            <button
              key={s}
              type="button"
              className={setting === s ? "on" : ""}
              aria-pressed={setting === s}
              onClick={() => setSetting(s)}
            >
              {s === "all" ? "All" : s[0].toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
        <select
          aria-label="Category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="all">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          aria-label="Equipment"
          value={equipment}
          onChange={(e) => setEquipment(e.target.value)}
        >
          <option value="all">All equipment</option>
          {equipments.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          aria-label="Focus"
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
        >
          <option value="all">All focus tags</option>
          {focuses.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        {filtered && (
          <button type="button" className="wd-clear" onClick={reset}>
            Clear filters
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="wd-empty">
          No drills match.{" "}
          <button type="button" onClick={reset}>
            Clear filters
          </button>
        </p>
      ) : (
        <ul className="wd-grid">
          {shown.map((d) => (
            <li key={d.id} className="wd-card" id={"d" + d.id}>
              <div
                className="wd-media"
                style={{ aspectRatio: `${d.width} / ${d.height}` }}
              >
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
                  <button
                    type="button"
                    className="wd-thumb"
                    onClick={() => setPlaying(d.id)}
                    aria-label={`Play ${d.name}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={d.thumb}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      width={d.width}
                      height={d.height}
                    />
                    <span className="wd-play" aria-hidden="true">
                      ▶
                    </span>
                    <span className="wd-dur">{d.duration_label}</span>
                  </button>
                )}
              </div>

              <h2 className="wd-title">
                <span className="wd-id">{d.id}</span>
                {" · "}
                {d.name}
              </h2>

              <div className="wd-chips">
                <button
                  type="button"
                  className={`chip setting ${d.setting}`}
                  onClick={() => setSetting(d.setting)}
                >
                  {d.setting}
                </button>
                <button
                  type="button"
                  className="chip"
                  onClick={() => setCategory(d.category)}
                >
                  {d.category}
                </button>
                {d.equipment
                  .filter((e) => e !== "none")
                  .map((e) => (
                    <button
                      type="button"
                      className="chip"
                      key={"e" + e}
                      onClick={() => setEquipment(e)}
                    >
                      {e}
                    </button>
                  ))}
                {d.focus.map((f) => (
                  <button
                    type="button"
                    className="chip focus"
                    key={"f" + f}
                    onClick={() => setFocus(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>

              <p className="wd-credit">
                Credit:{" "}
                {d.credit_url ? (
                  <a
                    href={d.credit_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {d.credit}
                    {d.handle && d.credit !== d.handle ? ` (${d.handle})` : ""}
                  </a>
                ) : (
                  <span>
                    {d.credit}
                    {d.handle && d.credit !== d.handle ? ` (${d.handle})` : ""}
                  </span>
                )}
                {d.credit_link_kind === "profile" && (
                  <span className="wd-note"> · creator profile</span>
                )}
              </p>

              <details className="wd-details">
                <summary>Details &amp; cues</summary>
                <p>{d.description}</p>
                <ul>
                  {d.coaching_cues.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

const CSS = `
.wd { max-width: 1400px; margin: 0 auto; padding: 12px 16px 32px; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #eee; }
.wd-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.wd-head h1 { font-size: 22px; margin: 4px 0 8px; }
.wd-count { color: #aaa; font-size: 14px; margin: 0; }
.wd-filters { position: sticky; top: 0; z-index: 5; background: #0a1220; display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 0; border-bottom: 1px solid #333; }
.wd-search { flex: 1 1 220px; min-width: 0; padding: 9px 10px; font-size: 16px; border: 1px solid #444; border-radius: 8px; background: #1c1c1c; color: #eee; }
.wd-filters select { flex: 1 1 140px; min-width: 0; max-width: 100%; padding: 9px 8px; font-size: 16px; border: 1px solid #444; border-radius: 8px; background: #1c1c1c; color: #eee; }
.wd-seg { display: flex; border: 1px solid #444; border-radius: 8px; overflow: hidden; }
.wd-seg button { border: 0; background: #1c1c1c; color: #eee; padding: 9px 12px; font-size: 15px; cursor: pointer; }
.wd-seg button + button { border-left: 1px solid #333; }
.wd-seg button.on { background: #eee; color: #111; }
.wd-clear, .wd-empty button { border: 0; background: none; color: #fbbf24; font-size: 14px; cursor: pointer; text-decoration: underline; }
.wd-empty { color: #aaa; }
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
.wd-id { color: #aaa; font-weight: 500; margin-right: 4px; }
.wd-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.chip { border: 1px solid #444; background: #222; color: #eee; border-radius: 999px; padding: 3px 9px; font-size: 12px; cursor: pointer; }
.chip.focus { background: #1a1a1a; border-style: dashed; }
.chip.setting.field { background: #16351c; border-color: #2f6a3a; }
.chip.setting.gym { background: #1a2740; border-color: #3a5a8a; }
.chip.setting.either { background: #3a3418; border-color: #6a5c28; }
.wd-credit { font-size: 12px; color: #aaa; margin: 6px 0 0; }
.wd-credit a { color: #fbbf24; }
.wd-note { color: #888; }
.wd-details { font-size: 13px; margin-top: 4px; }
.wd-details summary { cursor: pointer; color: #bbb; }
.wd-details ul { padding-left: 18px; margin: 4px 0; }
@media (prefers-color-scheme: light) {
  .wd { color: #eee; }
}
`;
