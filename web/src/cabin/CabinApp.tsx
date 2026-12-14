"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAnnouncements } from "../rider-app/announcer";
import { useCabin } from "../rider-app/components/Cabin";
import { ProfileProvider, useProfile } from "../rider-app/ProfileProvider";
import { RideProvider, useRide } from "../rider-app/RideProvider";
import { remainingM, CRUISE_MPS } from "../rider-app/trip";
import { playlistById } from "../rider-app/music";
import { AutonomyScreen } from "./AutonomyScreen";
import { CabinProvider, useCabinUI } from "./CabinProvider";
import { SCENARIOS, type ScenarioId } from "./drive";
import { InfotainmentScreen, SUGGESTIONS } from "./InfotainmentScreen";
import { useAssistant } from "./useAssistant";
import { useFleet } from "@/components/FleetProvider";
import { quoteFor } from "../rider-app/components/Home";
import { RIDER_HOME, SUGGESTED_PLACES, type Place } from "../rider-app/places";
import { fetchRoute } from "../rider-app/routing";
import { nearbyCars, vehicleInfo } from "../rider-app/vehicles";
import { ActivityLog, SyncStatus } from "../rides/ui";

const W = 1000;
const H = 625;

export function CabinApp() {
  return (
    <RideProvider storageKey="copilot-rides:cabin:v1" timeScale={2} client="cabin">
      <ProfileProvider>
        <CabinProvider>
          <Cabin />
        </CabinProvider>
      </ProfileProvider>
    </RideProvider>
  );
}

// Renders a fixed 1000×625 design at whatever width is available, like a real fixed-size display.
function Screen({ children, label }: { children: React.ReactNode; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <figure className="min-w-0 flex-1" aria-label={label}>
      <div ref={box} className="relative w-full overflow-hidden rounded-[12px] bg-black" style={{ aspectRatio: `${W} / ${H}` }}>
        {scale > 0 && (
          <div className="absolute left-0 top-0 origin-top-left" style={{ width: W, height: H, transform: `scale(${scale})` }}>
            {children}
          </div>
        )}
      </div>
    </figure>
  );
}

function Cabin() {
  const { state, ready } = useRide();
  const { profile } = useProfile();
  const { runActions } = useCabinUI();
  useCabin();
  const caption = useAnnouncements();
  const assistant = useAssistant({
    voiceOn: profile.announcements,
    onActions: runActions,
    context: () => {
      const t = state.trip;
      const list = playlistById(profile.music.playlistId);
      return {
        trip_status: state.phase,
        destination: t?.destination.name ?? null,
        minutes_left: t && ["in_trip", "pulling_over"].includes(state.phase) ? Math.round(remainingM(state) / CRUISE_MPS / 60) : null,
        cabin_temp_f: profile.climate.current ?? null,
        music: list ? `${profile.music.playing ? "playing" : "paused"}: ${list.name}` : "none",
      };
    },
  });

  return (
    <div className="min-h-dvh bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.10),transparent_60%)] px-4 py-6 sm:px-8">
      <header className="mx-auto flex max-w-[1500px] flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-wider text-sky-300">Copilot Rides · in-car screens</div>
          <h1 className="text-2xl font-semibold text-white">What the passenger sees inside the robotaxi</h1>
        </div>
        <nav className="flex gap-4 text-sm text-slate-400">
          <Link href="/ride" className="hover:text-sky-300">Rider phone app</Link>
          <Link href="/" className="hover:text-sky-300">Ops console</Link>
        </nav>
      </header>

      <Dashboard>
        <Screen label="Autonomy display: what the car sees and what it intends to do">{ready ? <AutonomyScreen /> : null}</Screen>
        <Screen label="Infotainment: navigation, music, tasks and voice assistant">{ready ? <InfotainmentScreen assistant={assistant} /> : null}</Screen>
      </Dashboard>
      <div className="mx-auto mt-2 hidden max-w-[1500px] grid-cols-2 gap-5 px-10 text-center text-xs text-slate-500 xl:grid">
        <span>Autonomy display: what the car sees and what it intends to do</span>
        <span>Infotainment: navigation, music, tasks and voice assistant</span>
      </div>
      {caption && (
        <div className="fixed inset-x-0 bottom-5 z-50 flex justify-center px-4">
          <div role="status" className="max-w-xl rounded-2xl border border-sky-400/30 bg-slate-950/95 px-4 py-2.5 text-sm text-sky-50 shadow-xl">🔈 {caption}</div>
        </div>
      )}

      <div className="mx-auto mt-6 grid max-w-[1500px] gap-5 lg:grid-cols-3">
        <DemoControls onSay={assistant.sendText} />
        <SyncPanel />
        <Notes />
      </div>
    </div>
  );
}

// The two displays set flush into one black glass panel across the dash (as in the Audi Q8 / A8
// interior), under a vent strip and over a thin aluminium trim line.
function Dashboard({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative mx-auto mt-5 max-w-[1500px] overflow-hidden rounded-[40px_40px_26px_26px] bg-[linear-gradient(180deg,#202227_0%,#15161a_38%,#0c0d10_100%)] px-3 pb-6 pt-4 shadow-[0_40px_120px_rgba(0,0,0,0.7)] ring-1 ring-white/[0.06] sm:px-6">
      {/* Leather top with a stitched seam */}
      <div className="pointer-events-none absolute inset-x-12 top-2.5 border-t border-dashed border-white/[0.09]" />
      {/* Air vent slats */}
      <div className="mx-auto mb-3 h-2.5 w-[86%] rounded-full bg-[repeating-linear-gradient(90deg,#08090b_0_3px,#26282d_3px_7px)] opacity-80" />
      {/* Black glass panel */}
      <div className="relative rounded-[18px] bg-black p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_0_rgba(0,0,0,0.6)] ring-1 ring-white/[0.08]">
        <div className="flex flex-col gap-2 xl:flex-row">{children}</div>
        <div className="pointer-events-none absolute inset-0 rounded-[18px] bg-[linear-gradient(112deg,rgba(255,255,255,0.07)_0%,rgba(255,255,255,0.015)_22%,transparent_40%,transparent_78%,rgba(255,255,255,0.035)_100%)]" />
      </div>
      {/* Aluminium trim */}
      <div className="mx-auto mt-4 h-[2px] w-[92%] rounded-full bg-gradient-to-r from-transparent via-slate-300/45 to-transparent" />
    </div>
  );
}

const SCENARIO_LABEL: Record<ScenarioId, string> = {
  crosswalk: "🚶 Pedestrian crossing",
  cyclist: "🚲 Cyclist in bike lane",
  red_light: "🚦 Red light",
  double_parked: "🚚 Double-parked van",
  ambulance: "🚑 Ambulance behind",
};

function DemoControls({ onSay }: { onSay: (t: string) => void }) {
  const { trigger, snap } = useCabinUI();
  const { state, dispatch, closeRoad } = useRide();
  const { vehicles } = useFleet();
  const [busy, setBusy] = useState<string | null>(null);
  const driving = state.phase === "in_trip";
  const idle = ["home", "signed_out"].includes(state.phase);
  // Stand-in for booking on the phone while standing at the car, for a demo without the phone open.
  const quickRide = async (place: Place) => {
    setBusy(place.id);
    const car = nearbyCars(vehicles, RIDER_HOME.pos, 1)[0]?.v ?? vehicles[0];
    const tripRoute = await fetchRoute(RIDER_HOME.pos, place.pos);
    const pickup = { name: RIDER_HOME.name, pos: RIDER_HOME.pos };
    dispatch({ type: "HAIL", riderName: state.riderName ?? "Rider", destination: place, pickup, quote: quoteFor(place), vehicle: vehicleInfo(car), tripRoute }, { source: "demo" });
    setBusy(null);
  };
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm">
      <h2 className="font-semibold text-white">Demo controls</h2>
      {idle ? (
        <>
          <p className="mt-1 text-xs text-slate-400">
            Book in the <Link href="/ride" className="text-sky-300 hover:underline">rider app</Link> and these screens follow along. Or start a quick ride with the rider already at the car:
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {SUGGESTED_PLACES.slice(0, 4).map((p) => (
              <button key={p.id} onClick={() => quickRide(p)} disabled={!!busy} className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-35">
                {p.emoji} {busy === p.id ? "Getting route…" : p.name}
                {p.id === "oracle" && <span className="ml-1 text-amber-300">· protest on route</span>}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="mt-1 text-xs text-slate-400">{driving ? "Road events also happen on their own during the ride. Trigger one now:" : "Fasten your seatbelt and tap Start ride on the center screen (or in the rider app)."}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {SCENARIOS.map((id) => (
          <button key={id} onClick={() => trigger(id)} disabled={!driving || !!snap.scenario} className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-35">
            {SCENARIO_LABEL[id]}
          </button>
        ))}
        <button onClick={closeRoad} disabled={!driving || !!state.trip?.detour} className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-35">
          🚧 Road closed ahead
        </button>
      </div>
      <div className="mt-4 text-xs text-slate-400">Say to the assistant (or use the mic on the screen):</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button key={s} onClick={() => onSay(s)} className="rounded-full border border-sky-400/30 px-3 py-1.5 text-xs text-sky-100 hover:bg-sky-400/10">
            “{s}”
          </button>
        ))}
      </div>
    </section>
  );
}

function SyncPanel() {
  const { sync } = useRide();
  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm">
        <h2 className="font-semibold text-white">Synced with the rider app</h2>
        <p className="mt-1 text-xs text-slate-400">Both apps follow one ride session on the server. Open the rider app in another tab (or on your phone with this link):</p>
        <div className="mt-2">
          <SyncStatus sync={sync} here="cabin" />
        </div>
      </section>
      <ActivityLog sync={sync} />
    </div>
  );
}

function Notes() {
  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm text-slate-400 lg:col-span-2">
      <h2 className="font-semibold text-white">Design decisions</h2>
      <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <li><b className="text-slate-200">Show intent, not just perception.</b> Like Tesla&apos;s display, the scene carries the intent with no text to read: the blue path ends exactly where the car plans to stop, a stop bar appears at the line, and the object it&apos;s reacting to turns amber. Everything eases instead of snapping. Unexplained braking is the top source of rider anxiety.</li>
        <li><b className="text-slate-200">Two screens, two jobs.</b> The autonomy display builds trust and stays glanceable; the infotainment screen is where riders spend their time. Safety actions (Pull over, Help) are on the dock on every tab.</li>
        <li><b className="text-slate-200">Tested driving behaviour.</b> Each road scenario runs in a pure simulation with unit tests: no contact, braking under 2.5 m/s², never past a stop line while held, at least 1.5 m for cyclists, at every speed setting.</li>
        <li><b className="text-slate-200">One ride, two apps.</b> The rider app and these screens follow one ride session on the server. Its state machine applies every command from either side, refuses unsafe ones (start without seatbelts, doors while moving), and logs who did what. Booking and payment stay on the phone.</li>
        <li><b className="text-slate-200">Detours are explained.</b> A protest march closes 5th St on the way to Oracle Park: both apps show the closure and the new route, and the fare stays as quoted.</li>
        <li><b className="text-slate-200">The planner sets the trip speed.</b> Stopping for a pedestrian slows the same trip state machine the phone app uses, so the ETA and fare stay honest.</li>
        <li><b className="text-slate-200">Voice can&apos;t drive.</b> The assistant handles tasks (coffee, table, ETA, climate, music). &quot;Pull over&quot; only opens the emergency sheet, where the rider confirms with a tap.</li>
        <li><b className="text-slate-200">Each task becomes a widget</b> that updates live (order received → preparing → ready by your arrival time). Partners are fictional and everything is simulated.</li>
      </ul>
      <p className="text-xs text-slate-500">Home wallpaper: &ldquo;Golden Gate Bridge, San Francisco Bay&rdquo; (Wikimedia Commons, CC0). Inspired by Tesla&apos;s driving visualisation, Rivian&apos;s infotainment layout, and the Audi Q8&apos;s shape and dashboard. Not affiliated with any of them.</p>
    </section>
  );
}
