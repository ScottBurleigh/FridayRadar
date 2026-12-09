import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import WorkoutDrills, { type Drill } from "./WorkoutDrills";

export const metadata: Metadata = {
  title: "Workout Drills",
  robots: { index: false, follow: false },
};

function loadDrills(): Drill[] {
  const path = join(process.cwd(), "data", "workout-drills.json");
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  return Array.isArray(raw) ? (raw as Drill[]) : [];
}

export default function Page() {
  return <WorkoutDrills drills={loadDrills()} />;
}
