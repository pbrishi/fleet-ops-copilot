import type { Metadata } from "next";
import { CabinApp } from "@/cabin/CabinApp";

export const metadata: Metadata = {
  title: "Copilot Rides · In-car screens",
  description: "In-cabin passenger screens for a robotaxi: an autonomy display that shows what the car sees and intends, and an infotainment screen with navigation, music and a voice assistant.",
};

export default function CabinPage() {
  return <CabinApp />;
}
