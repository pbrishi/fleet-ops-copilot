"use client";

import { Bell, CalendarCheck, Car, ChevronDown, ChevronUp, Coffee, Home, Lock, LockOpen, MapPin, MessageCircle, Mic, Music2, Navigation, Pause, Play, Send, Settings, ShieldAlert, SkipBack, SkipForward, Volume2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useFleet } from "@/components/FleetProvider";
import { BlurFade } from "@/components/ui/blur-fade";
import { AnnouncementsToggle, ClimateCard } from "../rider-app/components/Cabin";
import { ChatSheet } from "../rider-app/components/ChatSheet";
import { ExitGuide, SeatMap, seatsSummary } from "../rider-app/components/Drive";
import { EmergencySheet } from "../rider-app/components/EmergencySheet";
import { quoteFor } from "../rider-app/components/Home";
import RideMap from "../rider-app/components/RideMapPanel";
import { formatDistance, nextManeuver } from "../rider-app/geo";
import { PLAYLISTS, playlistById } from "../rider-app/music";
import { RIDER_HOME, SUGGESTED_PLACES, type Place } from "../rider-app/places";
import { usd } from "../rider-app/pricing";
import { DEFAULT_TEMP_F, preferredTemp, useProfile } from "../rider-app/ProfileProvider";
import { STORAGE_KEY, useRide } from "../rider-app/RideProvider";
import { fetchRoute } from "../rider-app/routing";
import { CRUISE_MPS, RIDER_SEAT, blockedReason, remainingM, type State } from "../rider-app/trip";
import { nearbyCars, vehicleInfo } from "../rider-app/vehicles";
import { useCabinUI, type Tab } from "./CabinProvider";
import { MAX_OFFSET_MPH, SPEED_LIMIT_MPH } from "./drive";
import { boardedState } from "./demo";
import { COFFEE_SHOP, RESTAURANT, taskStatus, type Task } from "./tasks";
import { useAssistant } from "./useAssistant";
import { Wave } from "./Wave";

export const SUGGESTIONS = ["Order an oat latte and a muffin", "Share my ETA with Sam", "Book a table for 2 at 7:30 pm", "Make it 68 degrees", "Play something chill"];

const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const arrivalTime = (state: State) => new Date(Date.now() + (remainingM(state) / CRUISE_MPS) * 1000 * 60 / 60);

function useNow(ms = 1000) {
  const [now, setNow] = useState<Date | null>(() => (typeof window === "undefined" ? null : new Date()));
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

// Name from the phone app (/ride), if the visitor signed in there on this device.
function riderName() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}").riderName || "Rider";
  } catch {
    return "Rider";
  }
}

// Navigation and entertainment display (Rivian-inspired): widgets, map, music, cabin controls,
// and a voice assistant that turns requests into task widgets.
export function InfotainmentScreen({ assistant }: { assistant: ReturnType<typeof useAssistant> }) {
  const { state, dispatch } = useRide();
  const { tab, setTab, sheet, setSheet } = useCabinUI();
  const now = useNow();

  // Follow the ride: map when the trip starts, home when it ends.
  const phase = state.phase;
  useEffect(() => {
    if (phase === "in_trip") setTab("nav");
    if (["arrived_destination", "stopped_safe", "boarding"].includes(phase)) setTab("home");
  }, [phase, setTab]);

  // The cabin doesn't take payment: the card on file is charged when the trip ends.
  useEffect(() => {
    if (phase !== "payment") return;
    const id = setTimeout(() => dispatch({ type: "PAID" }), 900);
    return () => clearTimeout(id);
  }, [phase, dispatch]);

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[#0b0f17] font-sans text-white [--status-bar:0px]">
      <Rail now={now} />
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          {tab === "home" && <HomeTab now={now} onSuggestion={assistant.sendText} />}
          {tab === "nav" && <NavTab />}
          {tab === "music" && <MusicTab />}
          {tab === "car" && <CarTab />}
          <AssistantCaption assistant={assistant} />
          {state.notice && (
            <div role="status" className="absolute left-1/2 top-4 z-[700] -translate-x-1/2 rounded-2xl border border-white/10 bg-slate-900/95 px-4 py-2.5 text-sm text-slate-100 shadow-xl">
              {state.notice}
            </div>
          )}
        </div>
        <div className="h-7 shrink-0">
          <Wave state={assistant.state} level={assistant.level} />
        </div>
        <Dock tab={tab} setTab={setTab} assistant={assistant} onHelp={() => setSheet("chat")} onEmergency={() => setSheet("emergency")} />
      </div>

      {sheet === "chat" && (
        <div className="absolute inset-y-0 right-0 z-[800] w-[420px] border-l border-white/10 shadow-2xl">
          <ChatSheet onClose={() => setSheet(null)} />
        </div>
      )}
      {sheet === "emergency" && (
        <div className="absolute inset-y-0 left-1/2 z-[850] w-[560px] -translate-x-1/2">
          <EmergencySheet onClose={() => setSheet(null)} onSupport={() => setSheet("chat")} />
        </div>
      )}
    </div>
  );
}

function Rail({ now }: { now: Date | null }) {
  const { state, dispatch } = useRide();
  const doors = state.trip?.doors ?? "locked";
  const name = useMemo(() => (typeof window === "undefined" ? "R" : riderName()), []);
  const unlock = () => dispatch(doors === "locked" ? { type: "UNLOCK" } : { type: "NOTIFY", text: "Doors lock automatically when the ride starts." });
  return (
    <div className="flex w-[64px] shrink-0 flex-col items-center gap-4 bg-black/40 py-4 text-slate-300">
      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-700 text-[13px] font-semibold text-white">{name.slice(0, 2).toUpperCase()}</div>
      <div className="text-center leading-tight">
        <div className="text-[13px] font-semibold text-white tabular-nums">{now ? clock(now).replace(/\s?[AP]M/, "") : "--:--"}</div>
        <div className="text-[11px] text-slate-400">☀ 64°</div>
      </div>
      <Bell className="h-5 w-5" aria-hidden />
      <Navigation className="h-5 w-5 text-amber-400" aria-hidden />
      <Settings className="h-5 w-5" aria-hidden />
      <Car className="h-5 w-5" aria-hidden />
      <div className="mt-auto flex flex-col items-center gap-3">
        <span className="text-[9px] uppercase tracking-wider text-slate-500">Doors</span>
        <button onClick={unlock} aria-label={doors === "locked" ? "Unlock doors" : "Doors unlocked"} className={`flex h-10 w-10 items-center justify-center rounded-full ${doors === "locked" ? "bg-white text-slate-900" : "bg-emerald-500/20 text-emerald-300"}`}>
          {doors === "locked" ? <Lock className="h-5 w-5" /> : <LockOpen className="h-5 w-5" />}
        </button>
      </div>
    </div>
  );
}

// --- Home: widgets on the left, a big clock on a scenic background ---------------------------

function HomeTab({ now, onSuggestion }: { now: Date | null; onSuggestion: (t: string) => void }) {
  const { tasks } = useCabinUI();
  const hh = now ? String(now.getHours() % 12 || 12).padStart(2, "0") : "--";
  const mm = now ? String(now.getMinutes()).padStart(2, "0") : "--";
  return (
    <div className="absolute inset-0">
      <Scenery />
      <div className="pointer-events-none absolute right-[70px] top-1/2 -translate-y-1/2 text-right font-light leading-[0.86] text-white/90 [font-size:190px] tabular-nums">
        <div>{hh}</div>
        <div>{mm}</div>
      </div>
      <div className="absolute inset-y-0 left-0 w-[350px] space-y-3 overflow-y-auto p-4 [scrollbar-width:none]">
        <TripWidget />
        <NowPlayingWidget />
        {tasks.map((t) => (
          <BlurFade key={t.id} inView={false} duration={0.3} offset={8}>
            <TaskWidget task={t} />
          </BlurFade>
        ))}
        {tasks.length < 2 && <SuggestionsWidget onPick={onSuggestion} />}
      </div>
    </div>
  );
}

function Scenery() {
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 900 520" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1e5f74" />
          <stop offset="0.55" stopColor="#3f8fa0" />
          <stop offset="1" stopColor="#123a4a" />
        </linearGradient>
        <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2c7487" />
          <stop offset="1" stopColor="#0d2f3d" />
        </linearGradient>
      </defs>
      <rect width="900" height="520" fill="url(#sky)" />
      <circle cx="420" cy="150" r="46" fill="#e8d29a" opacity="0.85" />
      <path d="M0 300 L90 220 L170 260 L260 170 L340 240 L430 190 L520 250 L610 160 L700 230 L800 180 L900 240 L900 330 L0 330 Z" fill="#2b6f80" opacity="0.8" />
      <path d="M0 320 L120 270 L230 300 L330 255 L460 305 L580 265 L700 300 L820 260 L900 290 L900 340 L0 340 Z" fill="#1d5566" />
      {/* Golden Gate silhouette */}
      <g stroke="#0f3542" strokeWidth="5" fill="none" opacity="0.9">
        <path d="M520 330 L520 230 M640 330 L640 230" />
        <path d="M430 300 Q520 225 520 232 Q580 300 640 232 Q660 260 760 300" strokeWidth="2.5" />
        <path d="M420 318 L780 318" strokeWidth="4" />
      </g>
      <rect y="335" width="900" height="185" fill="url(#water)" />
      <circle cx="420" cy="380" r="30" fill="#e8d29a" opacity="0.18" />
      <path d="M0 470 Q200 440 420 470 T900 460 L900 520 L0 520 Z" fill="#0a2530" />
    </svg>
  );
}

const card = "rounded-2xl bg-white text-slate-900 shadow-xl";
const darkCard = "rounded-2xl bg-slate-900/80 text-white shadow-xl backdrop-blur";

function TripWidget() {
  const { state, dispatch } = useRide();
  const t = state.trip;
  const now = useNow(5000);

  if (!t || ["home", "signed_out", "matching"].includes(state.phase)) return <StartRideWidget />;

  if (state.phase === "boarding") {
    const { waiting } = seatsSummary(t);
    const ready = !blockedReason(state, { type: "START" });
    const mine = t.seats[RIDER_SEAT];
    return (
      <div className={`${card} p-4`}>
        <div className="text-[11px] font-medium uppercase tracking-wider text-sky-700">Welcome aboard · {t.vehicle?.id}</div>
        <div className="mt-0.5 text-[17px] font-semibold">To {t.destination.name}</div>
        <div className="text-[12px] text-slate-500">About {t.quote.minutes} min · {usd(t.quote.fare)}</div>
        <div className={`mt-3 rounded-xl px-3 py-2 text-[12px] ${ready ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
          {ready ? "Everyone's buckled. Ready when you are." : `Waiting for ${waiting} seatbelt${waiting === 1 ? "" : "s"}.`}
        </div>
        <div className="mt-3 flex gap-2">
          {!mine.belted && (
            <button onClick={() => dispatch({ type: "BELT", seat: RIDER_SEAT })} aria-label="Fasten my seatbelt (demo)" className="flex-1 rounded-full border border-slate-300 py-2 text-[13px] font-medium">
              Fasten seatbelt
            </button>
          )}
          <button onClick={() => dispatch({ type: "START" })} disabled={!ready} aria-label="Start ride" className="flex-1 rounded-full bg-sky-600 py-2 text-[13px] font-semibold text-white disabled:bg-slate-200 disabled:text-slate-400">
            Start ride
          </button>
        </div>
        <p className="mt-2 text-[10px] text-slate-400">Seat sensors are simulated: tap Fasten, or add passengers on the Car tab.</p>
      </div>
    );
  }

  if (["in_trip", "pulling_over"].includes(state.phase)) {
    const total = t.tripRoute?.lengthM ?? 1;
    const pct = Math.min(100, (t.travelledM / total) * 100);
    const mins = Math.max(1, Math.round(remainingM(state) / CRUISE_MPS / 60));
    return (
      <div className={`${card} p-4`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-sky-700">{state.phase === "pulling_over" ? "Pulling over" : "On the way"}</span>
          <span className="text-[12px] text-slate-500">{now ? `Arrive ${clock(arrivalTime(state))}` : ""}</span>
        </div>
        <div className="mt-0.5 text-[17px] font-semibold">{t.destination.name}</div>
        <div className="text-[12px] text-slate-500">{mins} min · {formatDistance(remainingM(state))}</div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200">
          <div className="h-full rounded-full bg-sky-600 transition-[width] duration-1000" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }

  if (state.phase === "arrived_destination" || state.phase === "stopped_safe") {
    const stopped = state.phase === "stopped_safe";
    return (
      <div className={`${darkCard} p-4`}>
        <div className={`text-[11px] font-medium uppercase tracking-wider ${stopped ? "text-amber-300" : "text-emerald-300"}`}>{stopped ? "Stopped safely" : "You've arrived"}</div>
        <div className="mb-3 text-[17px] font-semibold">{stopped ? "Parked at the curb" : t.destination.name}</div>
        <ExitGuide />
        <div className="mt-3 flex gap-2">
          {stopped && (
            <button onClick={() => dispatch({ type: "RESUME" })} className="flex-1 rounded-full bg-sky-500 py-2 text-[13px] font-semibold">
              Continue
            </button>
          )}
          <button onClick={() => dispatch({ type: "END_TRIP" })} aria-label="End trip" className="flex-1 rounded-full bg-white py-2 text-[13px] font-semibold text-slate-900">
            {stopped ? "End trip here" : `End trip · ${usd(t.quote.fare)}`}
          </button>
        </div>
      </div>
    );
  }

  // payment / complete
  return <CompleteWidget />;
}

function StartRideWidget() {
  const { state, dispatch } = useRide();
  const { vehicles } = useFleet();
  const [busy, setBusy] = useState<string | null>(null);
  const start = async (place: Place) => {
    setBusy(place.id);
    const car = nearbyCars(vehicles, RIDER_HOME.pos, 1)[0]?.v ?? vehicles[0];
    const tripRoute = await fetchRoute(RIDER_HOME.pos, place.pos);
    dispatch({ type: "RESTORE", state: boardedState({ riderName: riderName(), destination: place, quote: quoteFor(place), vehicle: vehicleInfo(car), tripRoute, simTime: state.simTime }) });
    setBusy(null);
  };
  return (
    <div className={`${card} p-4`}>
      <div className="text-[11px] font-medium uppercase tracking-wider text-sky-700">Demo · you&apos;re in the car at {RIDER_HOME.name}</div>
      <div className="mt-0.5 text-[17px] font-semibold">Where are we going?</div>
      <ul className="mt-2 divide-y divide-slate-100">
        {SUGGESTED_PLACES.slice(0, 4).map((p) => (
          <li key={p.id}>
            <button onClick={() => start(p)} disabled={!!busy} aria-label={`Ride to ${p.name}`} className="flex w-full items-center gap-3 py-2 text-left disabled:opacity-50">
              <span className="text-xl">{p.emoji}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{p.name}</span>
                <span className="block text-[11px] text-slate-500">{busy === p.id ? "Getting route…" : `${quoteFor(p).minutes} min · ${usd(quoteFor(p).fare)}`}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CompleteWidget() {
  const { state, dispatch } = useRide();
  const { update } = useProfile();
  const t = state.trip!;
  const [stars, setStars] = useState(0);
  const rate = (n: number) => {
    setStars(n);
    update((p) => ({ ...p, ratings: [...p.ratings, { at: new Date().toISOString(), vehicleId: t.vehicle?.id, overall: n }].slice(-50) }));
  };
  return (
    <div className={`${card} p-4`}>
      <div className="text-[11px] font-medium uppercase tracking-wider text-emerald-700">Trip complete</div>
      <div className="mt-0.5 text-[17px] font-semibold">{state.phase === "payment" ? "Charging your card…" : `${usd(t.finalFare ?? t.quote.fare)} charged`}</div>
      <div className="text-[12px] text-slate-500">Receipt in the Copilot Rides app. Don&apos;t forget your belongings.</div>
      <div className="mt-3 flex items-center gap-1" role="radiogroup" aria-label="Rate your ride">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} onClick={() => rate(n)} role="radio" aria-checked={stars === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} className={`text-2xl ${n <= stars ? "text-amber-400" : "text-slate-300"}`}>
            ★
          </button>
        ))}
        {stars > 0 && <span className="ml-2 text-[12px] text-emerald-700">Thanks!</span>}
      </div>
      <button onClick={() => dispatch({ type: "DONE" })} disabled={state.phase !== "complete"} className="mt-3 w-full rounded-full bg-sky-600 py-2 text-[13px] font-semibold text-white disabled:opacity-40">
        Start another ride
      </button>
    </div>
  );
}

function NowPlayingWidget() {
  const { profile, update } = useProfile();
  const { setTab } = useCabinUI();
  const m = profile.music;
  const list = playlistById(m.playlistId);
  const track = list?.tracks[m.trackIndex % list.tracks.length];
  const toggle = () => update((p) => ({ ...p, music: { ...p.music, connected: true, playlistId: p.music.playlistId ?? PLAYLISTS[0].id, playing: !p.music.playing } }));
  const skip = () => list && update((p) => ({ ...p, music: { ...p.music, trackIndex: (p.music.trackIndex + 1) % list.tracks.length, positionSec: 0 } }));
  return (
    <div className={`${darkCard} flex items-center gap-3 p-3`}>
      <button onClick={() => setTab("music")} aria-label="Open music" className={`h-14 w-14 shrink-0 rounded-xl bg-gradient-to-br ${list?.gradient ?? "from-indigo-500 to-fuchsia-600"} flex items-center justify-center`}>
        <Music2 className="h-6 w-6 text-white/80" />
      </button>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium">{track?.title ?? "Your music"}</div>
        <div className="truncate text-[11px] text-slate-400">{track ? `${track.artist} · ${list!.name}` : "Tap play to start a playlist"}</div>
      </div>
      <button onClick={toggle} aria-label={m.playing ? "Pause" : "Play"} className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15">
        {m.playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 translate-x-px fill-current" />}
      </button>
      <button onClick={skip} aria-label="Next track" className="p-1 text-slate-300">
        <SkipForward className="h-4 w-4 fill-current" />
      </button>
    </div>
  );
}

function TaskWidget({ task }: { task: Task }) {
  const { state } = useRide();
  const { dismissTask } = useCabinUI();
  const now = useNow();
  const arrived = ["arrived_destination", "payment", "complete"].includes(state.phase);
  const st = taskStatus(task, now?.getTime() ?? task.createdAt, arrived);
  const readyBy = state.trip && ["in_trip", "pulling_over"].includes(state.phase) ? clock(arrivalTime(state)) : null;

  const head = {
    coffee: { icon: <Coffee className="h-4 w-4" />, color: "bg-emerald-700", title: st.done ? "Your order is ready" : "We've received your order", sub: task.place ? `Pickup near ${task.place}` : COFFEE_SHOP, brand: COFFEE_SHOP },
    reservation: { icon: <CalendarCheck className="h-4 w-4" />, color: "bg-rose-700", title: st.done ? `Table for ${task.partySize} confirmed` : "Requesting a table", sub: `${task.time} · near ${task.place ?? "your destination"}`, brand: RESTAURANT },
    eta: { icon: <MapPin className="h-4 w-4" />, color: "bg-sky-700", title: st.label, sub: readyBy ? `Arriving ${readyBy}` : arrived ? "Trip complete" : "Live until you arrive", brand: `Shared with ${task.contact}` },
  }[task.kind];

  return (
    <div className={`${card} p-3.5`}>
      <div className="flex items-center gap-2">
        <span className={`flex h-6 w-6 items-center justify-center rounded-full text-white ${head.color}`}>{head.icon}</span>
        <span className="flex-1 truncate text-[13px] font-semibold">{head.title}</span>
        <span className="text-[11px] text-slate-500">{head.brand}</span>
        <button onClick={() => dismissTask(task.id)} aria-label="Dismiss" className="text-slate-400 hover:text-slate-700">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="mt-2 flex gap-1">
        {Array.from({ length: st.steps }, (_, i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${i <= st.step ? "bg-emerald-600" : "bg-slate-200"}`} />
        ))}
      </div>
      {task.kind === "coffee" ? (
        <div className="mt-2.5 rounded-xl bg-slate-100 p-2.5">
          <div className="text-[13px] font-semibold">
            {task.items!.length} item{task.items!.length > 1 ? "s" : ""} · {st.done ? "Ready now" : readyBy ? `Ready by ${readyBy}` : st.label}
          </div>
          <div className="mt-2 flex gap-2">
            {task.items!.map((i) => (
              <div key={i} className="flex w-[70px] flex-col items-center rounded-lg bg-white p-1.5 text-center">
                <span className="text-2xl">{/muffin|croissant/i.test(i) ? "🧁" : /tea/i.test(i) ? "🍵" : "☕"}</span>
                <span className="mt-0.5 line-clamp-2 text-[10px] leading-tight text-slate-600">{i}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-2 text-[12px] text-slate-600">{head.sub}</div>
      )}
      <div className="mt-1.5 text-[10px] text-slate-400">Simulated · {task.kind === "coffee" ? `${COFFEE_SHOP} is a fictional partner` : task.kind === "reservation" ? `${RESTAURANT} is fictional` : "no message is sent"}</div>
    </div>
  );
}

function SuggestionsWidget({ onPick }: { onPick: (t: string) => void }) {
  return (
    <div className={`${darkCard} p-3.5`}>
      <div className="flex items-center gap-2 text-[12px] text-slate-300">
        <Mic className="h-3.5 w-3.5 text-sky-300" /> Try asking
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button key={s} onClick={() => onPick(s)} className="rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10">
            “{s}”
          </button>
        ))}
      </div>
    </div>
  );
}

// --- Navigation -----------------------------------------------------------------------------

function NavTab() {
  const { state } = useRide();
  const t = state.trip;
  const now = useNow(5000);
  if (!t?.tripRoute) {
    return (
      <div className="absolute inset-0">
        <RideMap fit={[RIDER_HOME.pos]} rider={RIDER_HOME.pos} bottomPadding={80} followZoom={15} />
        <div className="absolute left-4 top-4 rounded-2xl bg-slate-900/85 px-4 py-3 text-sm">Pick a destination on Home to start a ride.</div>
      </div>
    );
  }
  const driving = ["in_trip", "pulling_over"].includes(state.phase);
  const next = driving ? nextManeuver(t.tripRoute, t.travelledM) : null;
  const mins = Math.max(1, Math.round(remainingM(state) / CRUISE_MPS / 60));
  return (
    <div className="absolute inset-0">
      <RideMap
        route={t.tripRoute.points}
        dest={t.destination.pos}
        cars={t.carPos && t.vehicle ? [{ id: t.vehicle.id, pos: t.carPos, color: "#38bdf8", highlight: true }] : []}
        fit={driving && t.carPos ? [t.carPos, t.destination.pos] : t.tripRoute.points}
        bottomPadding={140}
      />
      {driving && (
        <div className="absolute left-4 top-4 z-[500] flex items-center gap-3 rounded-2xl bg-sky-700 px-4 py-3 shadow-xl">
          <Navigation className="h-7 w-7" />
          <div>
            <div className="text-[18px] font-semibold leading-tight">{next ? formatDistance(next.inM) : formatDistance(remainingM(state))}</div>
            <div className="max-w-[260px] truncate text-[13px] text-white/85">{next ? next.instruction : `Continue to ${t.destination.name}`}</div>
          </div>
        </div>
      )}
      <div className="absolute bottom-4 right-4 z-[500] rounded-2xl bg-slate-900/90 px-4 py-3 text-right shadow-xl backdrop-blur">
        <div className="text-[13px] text-slate-400">{t.destination.name}</div>
        {driving ? (
          <div className="text-[20px] font-semibold tabular-nums">
            {now ? clock(arrivalTime(state)) : ""} <span className="text-[13px] font-normal text-slate-400">· {mins} min</span>
          </div>
        ) : (
          <div className="text-[15px] font-semibold">{state.phase === "boarding" ? "Ready to go" : "Stopped"}</div>
        )}
      </div>
    </div>
  );
}

// --- Music ----------------------------------------------------------------------------------

function MusicTab() {
  const { profile, update } = useProfile();
  const m = profile.music;
  const list = playlistById(m.playlistId) ?? PLAYLISTS[0];
  const track = list.tracks[m.trackIndex % list.tracks.length];
  const set = (fn: (mm: typeof m) => Partial<typeof m>) => update((p) => ({ ...p, music: { ...p.music, connected: true, playlistId: p.music.playlistId ?? list.id, ...fn(p.music) } }));
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return (
    <div className="absolute inset-0 flex gap-8 bg-gradient-to-br from-slate-900 via-[#141a2b] to-black p-8">
      <div className="flex w-[300px] shrink-0 flex-col">
        <div className={`aspect-square w-full rounded-3xl bg-gradient-to-br ${list.gradient} shadow-2xl`} />
        <div className="mt-4 truncate text-[20px] font-semibold">{track.title}</div>
        <div className="text-[13px] text-slate-400">{track.artist} · {list.name}</div>
        <div className="mt-3 flex items-center gap-2 text-[11px] tabular-nums text-slate-500">
          <span>{fmt(m.positionSec)}</span>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-white" style={{ width: `${(m.positionSec / track.seconds) * 100}%` }} />
          </div>
          <span>{fmt(track.seconds)}</span>
        </div>
        <div className="mt-3 flex items-center justify-center gap-6">
          <button aria-label="Previous track" onClick={() => set((mm) => ({ trackIndex: (mm.trackIndex - 1 + list.tracks.length) % list.tracks.length, positionSec: 0 }))}>
            <SkipBack className="h-6 w-6 fill-current" />
          </button>
          <button aria-label={m.playing ? "Pause" : "Play"} onClick={() => set((mm) => ({ playing: !mm.playing }))} className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-slate-900">
            {m.playing ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 translate-x-0.5 fill-current" />}
          </button>
          <button aria-label="Next track" onClick={() => set((mm) => ({ trackIndex: (mm.trackIndex + 1) % list.tracks.length, positionSec: 0 }))}>
            <SkipForward className="h-6 w-6 fill-current" />
          </button>
        </div>
      </div>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="text-[12px] uppercase tracking-wider text-slate-500">Playlists</div>
        <ul className="mt-2 space-y-1">
          {PLAYLISTS.map((p) => (
            <li key={p.id}>
              <button onClick={() => set(() => ({ playlistId: p.id, trackIndex: 0, positionSec: 0, playing: true }))} className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/5 ${p.id === list.id ? "bg-white/5" : ""}`}>
                <span className={`h-12 w-12 shrink-0 rounded-lg bg-gradient-to-br ${p.gradient}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px]">{p.name}</span>
                  <span className="block text-[11px] text-slate-400">{p.description}</span>
                </span>
                {p.id === list.id && m.playing && <span className="text-[11px] text-emerald-400">Playing</span>}
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[11px] text-slate-500">Simulated player: no audio is streamed.</p>
      </div>
    </div>
  );
}

// --- Car: seats, climate, doors -------------------------------------------------------------

function CarTab() {
  const { state } = useRide();
  const t = state.trip;
  return (
    <div className="absolute inset-0 grid grid-cols-2 gap-5 overflow-y-auto bg-gradient-to-br from-slate-900 to-black p-6">
      <div className="space-y-3">
        <div className="text-[12px] uppercase tracking-wider text-slate-500">Seats</div>
        {t ? <SeatMap /> : <div className="rounded-2xl border border-white/10 p-4 text-sm text-slate-400">Start a ride to see seat sensors.</div>}
      </div>
      <div className="space-y-3">
        <div className="text-[12px] uppercase tracking-wider text-slate-500">Driving</div>
        <SpeedCard />
        <div className="text-[12px] uppercase tracking-wider text-slate-500">Cabin</div>
        <ClimateCard />
        <AnnouncementsToggle />
        {t && (
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-[13px] text-slate-300">
            Doors <b className="text-white">{t.doors}</b>
            {t.leftDoorsLocked ? " · left side held locked for passing traffic" : ""}. They unlock only when the car is parked.
          </div>
        )}
      </div>
    </div>
  );
}

// Like Tesla's speed offset: drive at the posted limit, or up to 5 mph over it. The planner still
// slows for anything on the road; this only sets the ceiling.
function SpeedCard() {
  const { speedOffset, setSpeedOffset } = useCabinUI();
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
      <div className="flex items-baseline justify-between">
        <span className="text-[14px] font-medium text-white">Speed</span>
        <span className="text-[12px] text-slate-400">
          Max {SPEED_LIMIT_MPH + speedOffset} mph{speedOffset ? ` · limit +${speedOffset}` : " · at the limit"}
        </span>
      </div>
      <div role="radiogroup" aria-label="Speed above the limit" className="mt-2.5 grid grid-cols-6 gap-1 rounded-full bg-black/40 p-1">
        {Array.from({ length: MAX_OFFSET_MPH + 1 }, (_, i) => (
          <button
            key={i}
            role="radio"
            aria-checked={speedOffset === i}
            aria-label={i ? `${i} mph above the limit` : "At the speed limit"}
            onClick={() => setSpeedOffset(i)}
            className={`rounded-full py-1.5 text-[12px] font-medium transition-colors ${speedOffset === i ? "bg-sky-500 text-white" : "text-slate-300 hover:bg-white/10"}`}
          >
            {i ? `+${i}` : "Limit"}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-slate-500">The car still slows for people, lights and traffic. Applies right away.</p>
    </div>
  );
}

// --- Dock: climate, tabs, assistant, help -------------------------------------------------

function TempPill({ label }: { label: string }) {
  const { profile, update } = useProfile();
  const temp = profile.climate.current ?? preferredTemp(profile.climate.history) ?? DEFAULT_TEMP_F;
  const set = (v: number) => update((p) => ({ ...p, climate: { ...p.climate, current: Math.min(80, Math.max(62, v)), source: "manual" } }));
  return (
    <div className="flex items-center gap-1 rounded-full bg-white/[0.06] px-1.5 py-1">
      <button onClick={() => set(temp - 1)} aria-label="Cooler" className="p-1 text-sky-400">
        <ChevronDown className="h-5 w-5" />
      </button>
      <div className="w-[46px] text-center leading-none">
        <div className="text-[16px] font-medium tabular-nums">{temp}°</div>
        <div className="text-[8px] tracking-widest text-slate-400">{label}</div>
      </div>
      <button onClick={() => set(temp + 1)} aria-label="Warmer" className="p-1 text-rose-400">
        <ChevronUp className="h-5 w-5" />
      </button>
    </div>
  );
}

function Dock({ tab, setTab, assistant, onHelp, onEmergency }: { tab: Tab; setTab: (t: Tab) => void; assistant: ReturnType<typeof useAssistant>; onHelp: () => void; onEmergency: () => void }) {
  const { state } = useRide();
  const tabs: { id: Tab; icon: typeof Home; label: string }[] = [
    { id: "home", icon: Home, label: "Home" },
    { id: "nav", icon: Navigation, label: "Navigation" },
    { id: "music", icon: Music2, label: "Music" },
    { id: "car", icon: Car, label: "Car" },
  ];
  const listening = assistant.state === "listening";
  const canEmergency = ["in_trip", "pulling_over", "stopped_safe"].includes(state.phase);
  return (
    <div className="flex h-[58px] shrink-0 items-center gap-3 bg-black/60 px-3">
      <TempPill label="AUTO" />
      <div className="flex flex-1 items-center justify-center gap-1">
        {tabs.map(({ id, icon: Icon, label }) => (
          <button key={id} onClick={() => setTab(id)} aria-label={label} aria-current={tab === id} className="relative flex h-11 w-12 items-center justify-center text-slate-300">
            <Icon className={`h-[22px] w-[22px] ${tab === id ? "text-white" : ""}`} />
            {tab === id && <span className="absolute bottom-0.5 h-0.5 w-5 rounded-full bg-amber-400" />}
          </button>
        ))}
        <span className="mx-2 h-6 w-px bg-white/15" />
        <button
          onClick={assistant.toggleListen}
          aria-label={listening ? "Stop listening" : assistant.state === "speaking" ? "Stop assistant" : "Talk to the assistant"}
          className={`relative flex h-11 w-11 items-center justify-center rounded-full transition ${listening ? "bg-sky-500 text-white" : "bg-white/10 text-slate-100"}`}
        >
          {listening && <span className="absolute inset-0 animate-ping rounded-full bg-sky-400/40" />}
          <Mic className="relative h-5 w-5" />
        </button>
      </div>
      <button onClick={onHelp} aria-label="Chat with support" className="flex h-10 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[12px]">
        <MessageCircle className="h-4 w-4" /> Help
      </button>
      <button onClick={onEmergency} disabled={!canEmergency} aria-label="Emergency" className="flex h-10 items-center gap-1.5 rounded-full bg-rose-600/90 px-3 text-[12px] font-semibold disabled:opacity-30">
        <ShieldAlert className="h-4 w-4" /> Pull over
      </button>
      <Volume2 className="h-5 w-5 text-slate-400" aria-hidden />
      <TempPill label="SYNC" />
    </div>
  );
}

// Unobtrusive captions above the waveform: what you said, then the reply. Also hosts the type box.
function AssistantCaption({ assistant }: { assistant: ReturnType<typeof useAssistant> }) {
  const [text, setText] = useState("");
  const show = assistant.heard || assistant.reply || assistant.state !== "idle";
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-2 z-[600] flex flex-col items-center gap-1.5 px-6">
      {show && (
        <div className="pointer-events-auto max-w-[560px] rounded-2xl bg-black/70 px-4 py-2 text-center shadow-xl backdrop-blur" role="status" aria-live="polite">
          {assistant.heard && <div className="text-[12px] text-slate-400">“{assistant.heard}”</div>}
          <div className="text-[14px] text-white">
            {assistant.state === "listening" ? "Listening…" : assistant.state === "thinking" ? "…" : assistant.reply}
          </div>
          {assistant.offline && assistant.reply && <div className="text-[10px] text-amber-300/80">Offline mode: simple commands only</div>}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          assistant.sendText(text);
          setText("");
        }}
        className="pointer-events-auto flex w-[300px] items-center gap-1 rounded-full bg-black/40 py-0.5 pl-3 pr-0.5 opacity-60 backdrop-blur transition focus-within:opacity-100 hover:opacity-100"
      >
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Type to the assistant" aria-label="Type to the assistant" className="min-w-0 flex-1 bg-transparent text-[12px] text-white placeholder:text-slate-400 focus:outline-none" />
        <button type="submit" aria-label="Send to assistant" className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15">
          <Send className="h-3 w-3" />
        </button>
      </form>
    </div>
  );
}
