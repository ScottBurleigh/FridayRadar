import type { Metadata } from "next";
import WorkoutDrills from "./WorkoutDrills";

// Personal library: keep it out of search engines.
export const metadata: Metadata = {
  title: "Workout Drills",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <WorkoutDrills />;
}
