"use client";

import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from "react";
import { useFleet } from "@/components/FleetProvider";
import { closureAhead, closureOnDemand, planDetour, type Closure } from "@/rides/closures";
import { isSynced, type ActivityEvent, type Client, type SessionView } from "@/rides/machine";
import type { LatLng } from "./geo";
import { fetchRoute } from "./routing";
import { initialState, migrateState, reducer, type Action, type State } from "./trip";
import { nearbyCars, vehicleInfo } from "./vehicles";

// One real second advances the simulation by this many seconds, so a demo ride takes about a minute.
export const TIME_SCALE = 10;
export const STORAGE_KEY = "copilot-rides:v1";
const MIN_MATCHING_MS = 2500; // long enough to see the matching animation

const SESSION_KEY = "copilot-rides:session:v1";
const POLL_MS = 1200;

export interface Sync {
  id: string | null; // shared ride session: the phone app and the in-car screens follow the same one
  status: "connecting" | "live" | "offline";
  clients: { app: boolean; cabin: boolean };
  log: ActivityEvent[];
}
type Dispatch = (a: Action, opts?: { source?: "demo" }) => void;

const Ctx = createContext<{ state: State; dispatch: Dispatch; ready: boolean; sync: Sync; closeRoad: () => void; client: Client } | null>(null);

// The session id comes from a pairing link (?ride=…), else this browser's saved one, so /ride and
// /cabin opened in the same browser share a ride automatically.
function sessionId() {
  const fromUrl = new URLSearchParams(window.location.search).get("ride");
  try {
    if (fromUrl && /^[a-z0-9]{6,32}$/.test(fromUrl)) localStorage.setItem(SESSION_KEY, fromUrl);
    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) return saved;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
    localStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return fromUrl ?? null; // no storage: sync only when opened from a pairing link
  }
}

export const pairingLink = (id: string, page: "ride" | "cabin") => `${window.location.origin}/${page}?ride=${id}`;

function load(key: string): State {
  try {
    const raw = localStorage.getItem(key);
    return raw ? migrateState(JSON.parse(raw)) : initialState;
  } catch {
    return initialState;
  }
}

// `timeScale` slows or speeds the clock (the cabin runs slower so road events have time to play out).
// `storageKey` lets the in-cabin demo keep its own ride, separate from the phone app's.
// `client` says which app this is: every command is logged with where it came from.
export function RideProvider({ children, storageKey = STORAGE_KEY, timeScale = TIME_SCALE, client = "app" }: { children: React.ReactNode; storageKey?: string; timeScale?: number; client?: Client }) {
  const [state, local] = useReducer(reducer, initialState);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  const { vehicles } = useFleet();
  const vehiclesRef = useRef(vehicles);
  useEffect(() => {
    vehiclesRef.current = vehicles;
  }, [vehicles]);

  // Restore after mount (not during render) so server and client HTML match.
  useEffect(() => {
    local({ type: "RESTORE", state: load(storageKey) });
  }, [storageKey]);
  const ready = !!state.hydrated;

  // Persist so a refresh doesn't lose the ride.
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Storage can be unavailable (private mode); the app still works for this session.
    }
  }, [state, ready, storageKey]);

  // --- Sync with the shared ride session -------------------------------------------------------
  // Commands apply here at once (so taps feel instant) and go to the server, whose state machine has
  // the final say; the server's state then replaces ours. Polling picks up what the other app did.
  // If the server can't be reached, the app keeps working on its own copy.
  const [sync, setSync] = useState<Sync>({ id: null, status: "connecting", clients: { app: false, cabin: false }, log: [] });
  const syncRef = useRef({ id: null as string | null, live: false, version: 0, pending: 0, scale: timeScale });
  const adopt = useCallback((v: SessionView, fromCommand = false) => {
    const sr = syncRef.current;
    if (v.version < sr.version || (!fromCommand && sr.pending > 0)) return; // stale, or our own command is in flight
    sr.version = v.version;
    sr.scale = v.timeScale;
    sr.live = true;
    setSync({ id: sr.id, status: "live", clients: v.clients, log: v.log });
    local({ type: "RESTORE", state: { ...v.state, notice: stateRef.current.notice } });
  }, []);

  useEffect(() => {
    if (!ready) return;
    const id = sessionId();
    syncRef.current.id = id;
    const url = `/api/rides/${id}`;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (!id) throw new Error("no session id");
        let res = await fetch(`${url}?client=${client}`, { cache: "no-store" });
        if (res.status === 404) {
          // New session (or the server restarted): start it from this app's copy of the ride.
          const { notice: _n, hydrated: _h, ...seed } = stateRef.current;
          void _n;
          void _h;
          res = await fetch(url, { method: "POST", body: JSON.stringify({ seed, client }) });
        }
        if (!res.ok) throw new Error(String(res.status));
        if (!stopped) adopt(await res.json());
      } catch {
        syncRef.current.live = false;
        if (!stopped) setSync((s) => ({ ...s, status: "offline" }));
      }
      if (!stopped && id) timer = setTimeout(poll, document.hidden ? POLL_MS * 4 : POLL_MS);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [ready, client, adopt]);

  const dispatch = useCallback<Dispatch>(
    (a, opts) => {
      local(a);
      const sr = syncRef.current;
      if (!sr.live || !sr.id || !isSynced(a)) return;
      sr.pending++;
      fetch(`/api/rides/${sr.id}`, { method: "POST", body: JSON.stringify({ action: a, client, source: opts?.source }) })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((v: SessionView & { notice?: string }) => {
          sr.pending--;
          adopt(v, true);
          if (v.notice && a.type !== "ADJUST_SPEED") local({ type: "NOTIFY", text: v.notice });
        })
        .catch(() => {
          sr.pending--;
        });
    },
    [client, adopt],
  );

  // Simulation clock, at the session's time scale when synced so both apps move together.
  useEffect(() => {
    const id = setInterval(() => {
      const live = syncRef.current.live;
      local({ type: "TICK", dt: live ? syncRef.current.scale : timeScale, holdPhase: live });
    }, 1000);
    return () => clearInterval(id);
  }, [timeScale]);

  const appOnline = useRef(false);
  useEffect(() => {
    appOnline.current = sync.clients.app;
  }, [sync.clients.app]);

  // Road closures: the car that's driving reroutes (the in-car screens if open, else the phone's sim).
  const driver = client === "cabin" || !sync.clients.cabin;
  const routing = useRef(false);
  const reroute = useCallback(
    (c: Closure | null) => {
      if (!c || routing.current) return;
      routing.current = true;
      planDetour(stateRef.current, c)
        .then((a) => a && dispatch(a))
        .finally(() => {
          routing.current = false;
        });
    },
    [dispatch],
  );
  useEffect(() => {
    if (driver) reroute(closureAhead(state));
  }, [state, driver, reroute]);
  const closeRoad = useCallback(() => {
    const c = closureOnDemand(stateRef.current);
    if (c) reroute(c);
    else local({ type: "NOTIFY", text: stateRef.current.trip?.detour ? "Already on a detour." : "Road closures can be simulated while driving, with at least 500 m to go." });
  }, [reroute]);

  // Matching: nearest available car, then street routes for both legs.
  const requestedAt = state.trip?.requestedAt;
  useEffect(() => {
    if (state.phase !== "matching" || !state.trip) return;
    if (client === "cabin" && appOnline.current) return; // the phone that booked does the matching
    let cancelled = false;
    const { pickup, destination } = state.trip;
    (async () => {
      const started = Date.now();
      const nearest = nearbyCars(vehiclesRef.current, pickup.pos, 1)[0]?.v ?? vehiclesRef.current[0];
      const start: LatLng = [nearest.lat, nearest.lng];
      const [pickupRoute, tripRoute] = await Promise.all([fetchRoute(start, pickup.pos), fetchRoute(pickup.pos, destination.pos)]);
      await new Promise((r) => setTimeout(r, Math.max(0, MIN_MATCHING_MS - (Date.now() - started))));
      if (!cancelled) dispatch({ type: "MATCHED", vehicle: vehicleInfo(nearest), start, pickupRoute, tripRoute });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase, requestedAt]);

  // Simulated walk to the car at pickup (the rider's phone knows where they are).
  const atCar = state.trip?.riderAtCar;
  useEffect(() => {
    if (client !== "app" || state.phase !== "arrived_pickup" || atCar) return;
    const id = setTimeout(() => dispatch({ type: "RIDER_AT_CAR" }), 4000);
    return () => clearTimeout(id);
  }, [state.phase, atCar, client, dispatch]);

  // Toasts disappear on their own.
  useEffect(() => {
    if (!state.notice) return;
    const id = setTimeout(() => local({ type: "DISMISS_NOTICE" }), 3500);
    return () => clearTimeout(id);
  }, [state.notice]);

  return <Ctx.Provider value={{ state, dispatch, ready, sync, closeRoad, client }}>{children}</Ctx.Provider>;
}

export function useRide() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useRide must be used inside RideProvider");
  return ctx;
}
