"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { PLAYLISTS } from "../rider-app/music";
import { useProfile } from "../rider-app/ProfileProvider";
import { useRide } from "../rider-app/RideProvider";
import { remainingM, type State } from "../rider-app/trip";
import { SCENARIOS, clampOffset, createWorld, cruiseMps, detected, explain, features, startScenario, step, type Explanation, type Mode, type ScenarioId, type World } from "./drive";
import { taskFromAction, type AssistantAction, type Task } from "./tasks";

const TASKS_KEY = "copilot-rides:cabin-tasks:v1";
const SPEED_KEY = "copilot-rides:cabin-speed-offset:v1";
const ARRIVING_M = 220;
const SCENARIO_AT = [0.1, 0.3, 0.5, 0.7]; // trip progress where something happens on the road
const MIN_LEFT_FOR_SCENARIO_M = 450;

export type Tab = "home" | "nav" | "music" | "car";

// What the screens show about the drive, refreshed ~8 times a second (the canvas reads the world directly).
export interface DriveSnapshot {
  speedMph: number;
  explanation: Explanation;
  kind: World["decision"]["kind"];
  blinker: -1 | 0 | 1;
  hazards: boolean;
  light?: "red" | "green";
  counts: ReturnType<typeof detected>;
  scenario?: ScenarioId;
  behind?: { label: string; m: number }; // emergency vehicle approaching from behind (off camera)
}

interface Cabin {
  world: React.RefObject<World>;
  snap: DriveSnapshot;
  trigger: (id: ScenarioId) => void;
  tasks: Task[];
  dismissTask: (id: string) => void;
  runActions: (actions: AssistantAction[]) => void;
  tab: Tab;
  setTab: (t: Tab) => void;
  sheet: null | "chat" | "emergency";
  speedOffset: number; // mph above the posted limit, 0 to 5
  setSpeedOffset: (mph: number) => void;
  setSheet: (s: null | "chat" | "emergency") => void;
}

const Ctx = createContext<Cabin | null>(null);

function modeFor(state: State, offsetMph: number): Mode {
  if (state.phase === "in_trip") return { kind: "driving", cruise: cruiseMps(offsetMph), arriving: remainingM(state) < ARRIVING_M };
  if (state.phase === "pulling_over") return { kind: "pull_over" };
  return { kind: "parked" };
}

function snapshot(w: World): DriveSnapshot {
  const d = w.decision;
  const dx = d.targetX - w.egoX;
  const hazards = d.kind === "pull_over" || (d.kind === "ambulance" && w.egoV < 0.5);
  return {
    speedMph: Math.round(w.egoV * 2.237),
    explanation: explain(d, w.scenario?.id ?? w.lastScenario?.id),
    kind: d.kind,
    blinker: hazards || Math.abs(dx) < 0.25 || w.egoV < 0.2 ? 0 : dx < 0 ? -1 : 1,
    hazards,
    light: features(w).find((f) => f.kind === "light")?.color,
    counts: detected(w),
    scenario: w.scenario?.id,
    behind: (() => {
      const amb = w.agents.find((a) => a.kind === "ambulance" && a.s < w.egoS - 3);
      return amb ? { label: "Ambulance", m: Math.round(w.egoS - amb.s) } : undefined;
    })(),
  };
}

export function CabinProvider({ children }: { children: React.ReactNode }) {
  const { state, dispatch } = useRide();
  const { update } = useProfile();
  const world = useRef<World>(createWorld(1));
  const [snap, setSnap] = useState<DriveSnapshot>(() => snapshot(createWorld(1)));
  const [tab, setTab] = useState<Tab>("home");
  const [sheet, setSheet] = useState<null | "chat" | "emergency">(null);
  // Task widgets persist on this device. (The screens only render on the client, after the ride is restored.)
  const [tasks, setTasks] = useState<Task[]>(() => {
    try {
      return typeof window === "undefined" ? [] : JSON.parse(localStorage.getItem(TASKS_KEY) ?? "[]");
    } catch {
      return []; // unavailable storage: start with no widgets
    }
  });
  const [speedOffset, setOffset] = useState(() => {
    try {
      return typeof window === "undefined" ? 0 : clampOffset(Number(localStorage.getItem(SPEED_KEY) ?? 0) || 0);
    } catch {
      return 0;
    }
  });
  const offsetRef = useRef(speedOffset);
  const setSpeedOffset = useCallback((mph: number) => {
    const v = clampOffset(mph);
    offsetRef.current = v;
    setOffset(v);
    try {
      localStorage.setItem(SPEED_KEY, String(v));
    } catch {
      // Storage unavailable: the setting lasts for this session.
    }
  }, []);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  // New trip: a fresh street, seeded by the trip so it replays the same way.
  const tripKey = state.trip?.requestedAt;
  const fired = useRef(new Set<number>());
  useEffect(() => {
    world.current = createWorld((tripKey ?? 1) * 7919 + 1);
    fired.current = new Set();
  }, [tripKey]);

  // Simulation loop: step the world every animation frame.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastSnap = 0;
    let lastSync = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const s = stateRef.current;
      world.current = step(world.current, dt, modeFor(s, offsetRef.current));
      const w = world.current;

      // Trip state follows the planner's speed, so slowing for a pedestrian also moves the ETA.
      if (s.phase === "in_trip" && now - lastSync > 400 && s.trip && Math.abs(s.trip.speedMps - w.egoV) > 0.25) {
        lastSync = now;
        dispatch({ type: "ADJUST_SPEED", mps: w.egoV });
      }
      if (now - lastSnap > 120) {
        lastSnap = now;
        setSnap(snapshot(w));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [dispatch]);

  // Something happens on the road at set points of the trip, in an order picked per trip.
  const travelled = state.trip?.travelledM ?? 0;
  useEffect(() => {
    const s = stateRef.current;
    if (s.phase !== "in_trip" || !s.trip?.tripRoute || world.current.scenario) return;
    const progress = travelled / s.trip.tripRoute.lengthM;
    const idx = SCENARIO_AT.findIndex((p, i) => progress >= p && !fired.current.has(i));
    if (idx < 0 || remainingM(s) < MIN_LEFT_FOR_SCENARIO_M) return;
    fired.current.add(idx);
    const order = [...SCENARIOS].sort((a, b) => ((a.length * 31 + (tripKey ?? 0)) % 7) - ((b.length * 31 + (tripKey ?? 0)) % 7));
    world.current = startScenario(world.current, order[idx % order.length]);
  }, [travelled, tripKey]);

  const trigger = useCallback((id: ScenarioId) => {
    if (stateRef.current.phase !== "in_trip") return dispatch({ type: "NOTIFY", text: "Start the ride first. Road scenarios play while driving." });
    if (world.current.scenario) return dispatch({ type: "NOTIFY", text: "One thing at a time: the car is still handling the last situation." });
    world.current = startScenario(world.current, id);
  }, [dispatch]);

  const saveTasks = (fn: (t: Task[]) => Task[]) =>
    setTasks((prev) => {
      const next = fn(prev);
      try {
        localStorage.setItem(TASKS_KEY, JSON.stringify(next));
      } catch {
        // Storage unavailable: widgets last for this session.
      }
      return next;
    });

  const runActions = useCallback(
    (actions: AssistantAction[]) => {
      const now = Date.now();
      const place = stateRef.current.trip?.destination.name;
      const created = actions.map((a, i) => taskFromAction(a, place, now, `${now}-${i}`)).filter((t): t is Task => !!t);
      if (created.length) {
        saveTasks((prev) => [...created, ...prev].slice(0, 6));
        setTab("home");
      }
      for (const a of actions) {
        if (a.type === "set_temperature") update((p) => ({ ...p, climate: { ...p.climate, current: Math.min(80, Math.max(62, a.temp_f)), source: "manual" } }));
        if (a.type === "play_music") {
          const id = PLAYLISTS.some((p) => p.id === a.playlist_id) ? a.playlist_id : undefined;
          update((p) => ({ ...p, music: { ...p.music, connected: true, playlistId: id ?? p.music.playlistId ?? PLAYLISTS[0].id, trackIndex: id ? 0 : p.music.trackIndex, positionSec: id ? 0 : p.music.positionSec, playing: true } }));
        }
        if (a.type === "pause_music") update((p) => ({ ...p, music: { ...p.music, playing: false } }));
        if (a.type === "open_support") setSheet("chat");
        if (a.type === "open_emergency") setSheet("emergency");
      }
    },
    [update],
  );

  const dismissTask = useCallback((id: string) => saveTasks((prev) => prev.filter((t) => t.id !== id)), []);

  return <Ctx.Provider value={{ world, snap, trigger, tasks, dismissTask, runActions, tab, setTab, sheet, setSheet, speedOffset, setSpeedOffset }}>{children}</Ctx.Provider>;
}

export function useCabinUI() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useCabinUI must be used inside CabinProvider");
  return ctx;
}
