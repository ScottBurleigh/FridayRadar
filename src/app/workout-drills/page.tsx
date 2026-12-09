import type { Metadata } from "next";
import WorkoutDrills from "./WorkoutDrills";

export const metadata: Metadata = {
  title: "Workout Drills",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <WorkoutDrills />;
}
