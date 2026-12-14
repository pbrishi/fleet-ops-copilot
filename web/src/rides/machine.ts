// Server-side ride session: the one source of truth that the rider phone app (/ride) and the
// in-car screens (/cabin) both follow. Every command, from either app, goes through the same trip
// state machine (rider-app/trip.ts) and is written to an activity log with who initiated it.
//
// Time is lazy: the session stores when it was last advanced, and every read or write first moves
// the trip forward by the real time since then (at the demo time scale). No background job needed,
// and transitions caused by time (car arrived, stopped safely) are logged as "system" events.

import { makeRoute, type LatLng, type Maneuver, type Route } from "../rider-app/geo";
import type { Place } from "../rider-app/places";
import { SEATS, blockedReason, initialState, migrateState, reducer, type Action, type Phase, type State, type VehicleInfo } from "../rider-app/trip";

export type Source = "app" | "cabin" | "demo" | "system";
export type Client = "app" | "cabin";

export interface ActivityEvent {
  seq: number;
  at: number; // epoch ms
  source: Source;
  type: string; // action type, or a system event
  label: string; // what happened, in plain words
  from: Phase;
  to: Phase;
  ok: boolean; // false: the state machine refused it
  reason?: string; // why it was refused
}

export interface RideSession {
  id: string;
  version: number; // bumps on every stored change (optimistic concurrency)
  state: State;
  tickedAt: number; // epoch ms the trip clock was last advanced to
  seen: Partial<Record<Client, number>>; // last time each app checked in
  log: ActivityEvent[];
  nextSeq: number;
}

// The allowed phase changes. The reducer implements them; this table is the reviewable contract,
// and the session refuses (and logs) anything that would step outside it.
export const TRANSITIONS: Record<Phase, Partial<Record<string, Phase>>> = {
  signed_out: { SIGN_IN: "home", HAIL: "boarding" },
  home: { REQUEST: "matching", HAIL: "boarding", SIGN_OUT: "signed_out" },
  matching: { MATCHED: "en_route", CANCEL: "home" },
  en_route: { TICK: "arrived_pickup", CANCEL: "home" },
  arrived_pickup: { BOARD: "boarding", CANCEL: "home" },
  boarding: { START: "in_trip" },
  in_trip: { TICK: "arrived_destination", EMERGENCY_STOP: "pulling_over" },
  pulling_over: { TICK: "stopped_safe" },
  stopped_safe: { RESUME: "in_trip", END_TRIP: "payment" },
  arrived_destination: { END_TRIP: "payment" },
  payment: { PAID: "complete" },
  complete: { DONE: "home" },
};

// Commands the apps may send. TICK and RESTORE are internal; NOTIFY / DISMISS_NOTICE are local UI.
export const CLIENT_ACTIONS = [
  "SIGN_IN", "SIGN_OUT", "REQUEST", "HAIL", "MATCHED", "CANCEL", "RIDER_AT_CAR", "UNLOCK", "BOARD", "SEAT_OCCUPIED", "SEAT_VACATED",
  "BELT", "START", "EMERGENCY_STOP", "RESUME", "ADJUST_SPEED", "REROUTE", "END_TRIP", "PAID", "DONE",
] as const;
const QUIET = new Set(["ADJUST_SPEED"]); // driving telemetry: applied, not logged
const LOG_MAX = 200;

export const isSynced = (a: Action) => (CLIENT_ACTIONS as readonly string[]).includes(a.type);

// Trip clock: 10× so a phone-only demo ride takes about a minute; 2× while the in-car screens are
// open and driving, so road events have time to play out.
export const APP_TIME_SCALE = 10;
export const CABIN_TIME_SCALE = 2;
const PRESENT_MS = 8000;

export const connected = (s: RideSession, c: Client, now: number) => now - (s.seen[c] ?? 0) < PRESENT_MS;
export function timeScale(s: RideSession, now: number) {
  return ["in_trip", "pulling_over"].includes(s.state.phase) && connected(s, "cabin", now) ? CABIN_TIME_SCALE : APP_TIME_SCALE;
}

export function newSession(id: string, now: number, seed?: State): RideSession {
  const state = seed ? { ...migrateState(seed), notice: undefined, hydrated: undefined } : initialState;
  return { id, version: 1, state, tickedAt: now, seen: {}, log: [], nextSeq: 1 };
}

const SEAT_NAME: Record<string, string> = { front_right: "front seat", rear_left: "rear left seat", rear_middle: "rear middle seat", rear_right: "rear right seat" };

function describe(a: Action, before: State, after: State): string {
  const t = after.trip ?? before.trip;
  switch (a.type) {
    case "SIGN_IN": return `Signed in as ${a.name}`;
    case "SIGN_OUT": return "Signed out";
    case "REQUEST": return `Requested a ride to ${a.destination.name}`;
    case "HAIL": return `Rider at the car, heading to ${a.destination.name}`;
    case "MATCHED": return `Car ${a.vehicle.id} assigned, driving to pickup`;
    case "CANCEL": return "Trip cancelled";
    case "RIDER_AT_CAR": return "Rider reached the car";
    case "UNLOCK": return "Doors unlocked";
    case "BOARD": return "Rider got in · door open";
    case "SEAT_OCCUPIED": return `Passenger sat in the ${SEAT_NAME[a.seat]}`;
    case "SEAT_VACATED": return `Passenger left the ${SEAT_NAME[a.seat]}`;
    case "BELT": return `Seatbelt fastened · ${SEAT_NAME[a.seat]}`;
    case "START": return "Ride started · doors closed and locked";
    case "EMERGENCY_STOP": return "Emergency: pulling over";
    case "RESUME": return `Continuing to ${t?.destination.name ?? "the destination"}`;
    case "REROUTE": return `${a.reason}: ${a.where}. New route${after.trip?.detour?.addedM ? ` (+${Math.round(after.trip.detour.addedM)} m)` : ""}`;
    case "END_TRIP": return before.phase === "stopped_safe" ? "Trip ended early at the curb" : "Trip ended";
    case "PAID": return `Paid $${(t?.finalFare ?? t?.quote.fare ?? 0).toFixed(2)}`;
    case "DONE": return "Trip closed";
    default: return a.type;
  }
}

function append(s: RideSession, e: Omit<ActivityEvent, "seq">): RideSession {
  return { ...s, log: [...s.log, { ...e, seq: s.nextSeq }].slice(-LOG_MAX), nextSeq: s.nextSeq + 1 };
}

const SYSTEM_LABEL: Partial<Record<Phase, string>> = {
  arrived_pickup: "Car arrived at pickup · parked",
  arrived_destination: "Arrived at destination · doors unlocked",
  stopped_safe: "Stopped safely at the curb",
};

// Move the trip clock forward to `now`. Returns the same object when nothing changed.
export function advance(s: RideSession, now: number): RideSession {
  let simDt = (Math.max(0, now - s.tickedAt) / 1000) * timeScale(s, now);
  if (simDt <= 0) return s;
  let state = s.state;
  let out: RideSession = s;
  let changed = false;
  // Small steps, so a gentle pull-over decelerates the same way however long since the last read.
  for (let i = 0; i < 720 && simDt > 0; i++) {
    const dt = Math.min(simDt, 5);
    simDt -= dt;
    const next = reducer(state, { type: "TICK", dt });
    if (next.phase !== state.phase) {
      out = append(out, { at: now, source: "system", type: "TICK", label: SYSTEM_LABEL[next.phase] ?? `Now ${next.phase}`, from: state.phase, to: next.phase, ok: true });
      changed = true;
    }
    if (state.trip?.leftDoorsLocked && next.trip && !next.trip.leftDoorsLocked) {
      out = append(out, { at: now, source: "system", type: "TRAFFIC_CLEARED", label: "Traffic passed · left doors unlocked", from: next.phase, to: next.phase, ok: true });
      changed = true;
    }
    state = next;
  }
  return { ...out, state, tickedAt: now, version: changed ? out.version + 1 : out.version };
}

export interface CommandResult {
  session: RideSession;
  notice?: string; // the refusal reason, for the sender's toast
  changed: boolean;
}

export function applyCommand(s0: RideSession, action: Action, source: Source, now: number): CommandResult {
  const s = advance(s0, now);
  const changedByTime = s.version !== s0.version; // a pure clock advance isn't worth a write
  const before = s.state;
  const reason = blockedReason(before, action) ?? transitionRefusal(before, action);
  if (reason) {
    if (QUIET.has(action.type)) return { session: s, notice: reason, changed: changedByTime };
    const logged = append(s, { at: now, source, type: action.type, label: describe(action, before, before), from: before.phase, to: before.phase, ok: false, reason });
    return { session: { ...logged, version: logged.version + 1 }, notice: reason, changed: true };
  }
  const after = { ...reducer(before, action), notice: undefined, hydrated: undefined };
  const noop = JSON.stringify(after) === JSON.stringify({ ...before, notice: undefined, hydrated: undefined });
  if (noop) return { session: s, changed: changedByTime }; // e.g. a second MATCHED from the other app
  let next: RideSession = { ...s, state: after, version: s.version + 1 };
  if (!QUIET.has(action.type)) next = append(next, { at: now, source, type: action.type, label: describe(action, before, after), from: before.phase, to: after.phase, ok: true });
  return { session: next, changed: true };
}

function transitionRefusal(state: State, action: Action): string | null {
  const to = reducer(state, action).phase;
  if (to === state.phase) return null;
  return TRANSITIONS[state.phase][action.type] === to ? null : `Not allowed while ${state.phase.replace("_", " ")}.`;
}

export function touch(s: RideSession, client: Client, now: number): RideSession {
  // Only store presence every few seconds, not on every poll.
  if (now - (s.seen[client] ?? 0) < 3000) return s;
  return { ...s, seen: { ...s.seen, [client]: now } };
}

// What the apps get back.
export function view(s: RideSession, now: number) {
  return {
    id: s.id,
    version: s.version,
    state: s.state,
    timeScale: timeScale(s, now),
    clients: { app: connected(s, "app", now), cabin: connected(s, "cabin", now) },
    log: s.log.slice(-80),
  };
}
export type SessionView = ReturnType<typeof view>;

// --- Input validation: the API is public, so commands are rebuilt from checked fields only. ---------

const str = (v: unknown, max = 120) => (typeof v === "string" && v.length <= max ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
function latLng(v: unknown): LatLng | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [a, b] = [num(v[0]), num(v[1])];
  return a !== null && b !== null && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : null;
}
function route(v: unknown): Route | null {
  const r = v as { points?: unknown; maneuvers?: unknown };
  if (!r || !Array.isArray(r.points) || r.points.length < 2 || r.points.length > 5000) return null;
  const points = r.points.map(latLng);
  if (points.some((p) => !p)) return null;
  const maneuvers = Array.isArray(r.maneuvers)
    ? r.maneuvers.slice(0, 200).flatMap((m: Partial<Maneuver>) => {
        const atM = num(m?.atM);
        const instruction = str(m?.instruction, 160);
        const direction = ["left", "right", "straight", "uturn"].includes(m?.direction as string) ? (m!.direction as Maneuver["direction"]) : null;
        return atM !== null && instruction && direction ? [{ atM, instruction, direction }] : [];
      })
    : undefined;
  return makeRoute(points as LatLng[], maneuvers);
}
function place(v: unknown): Place | null {
  const p = v as Partial<Place>;
  const pos = latLng(p?.pos);
  const [id, name, subtitle, emoji] = [str(p?.id, 60), str(p?.name), str(p?.subtitle ?? ""), str(p?.emoji ?? "", 16)];
  return pos && id && name && subtitle !== null && emoji !== null ? { id, name, subtitle, emoji, pos } : null;
}
function quote(v: unknown) {
  const q = v as Record<string, unknown>;
  const [fare, miles, minutes] = [num(q?.fare), num(q?.miles), num(q?.minutes)];
  return fare !== null && miles !== null && minutes !== null && fare >= 0 && fare < 1000 ? { fare, miles, minutes } : null;
}
function vehicle(v: unknown): VehicleInfo | null {
  const x = v as Partial<VehicleInfo>;
  const [id, model, color, ln, hex] = [str(x?.id, 40), str(x?.model, 60), str(x?.color, 40), str(x?.roofLight?.name, 30), str(x?.roofLight?.hex, 9)];
  return id && model && color && ln && hex && /^#[0-9a-f]{3,8}$/i.test(hex) ? { id, model, color, roofLight: { name: ln, hex } } : null;
}
const seat = (v: unknown) => ((SEATS as readonly string[]).includes(v as string) ? (v as (typeof SEATS)[number]) : null);
function pickup(v: unknown) {
  const p = v as { name?: unknown; pos?: unknown };
  const [name, pos] = [str(p?.name), latLng(p?.pos)];
  return name && pos ? { name, pos } : null;
}

export function parseAction(raw: unknown): Action | null {
  const a = raw as Record<string, unknown>;
  if (!a || typeof a.type !== "string" || !(CLIENT_ACTIONS as readonly string[]).includes(a.type)) return null;
  switch (a.type) {
    case "SIGN_IN": {
      const name = str(a.name, 40);
      return name ? { type: "SIGN_IN", name } : null;
    }
    case "REQUEST": {
      const [destination, p, q] = [place(a.destination), pickup(a.pickup), quote(a.quote)];
      return destination && p && q ? { type: "REQUEST", destination, pickup: p, quote: q } : null;
    }
    case "HAIL": {
      const [riderName, destination, p, q, v, r] = [str(a.riderName, 40), place(a.destination), pickup(a.pickup), quote(a.quote), vehicle(a.vehicle), route(a.tripRoute)];
      return riderName && destination && p && q && v && r ? { type: "HAIL", riderName, destination, pickup: p, quote: q, vehicle: v, tripRoute: r } : null;
    }
    case "MATCHED": {
      const [v, start, pr, tr] = [vehicle(a.vehicle), latLng(a.start), route(a.pickupRoute), route(a.tripRoute)];
      return v && start && pr && tr ? { type: "MATCHED", vehicle: v, start, pickupRoute: pr, tripRoute: tr } : null;
    }
    case "SEAT_OCCUPIED":
    case "SEAT_VACATED":
    case "BELT": {
      const s = seat(a.seat);
      return s ? { type: a.type, seat: s } : null;
    }
    case "ADJUST_SPEED": {
      const mps = num(a.mps);
      return mps !== null ? { type: "ADJUST_SPEED", mps } : null;
    }
    case "REROUTE": {
      const [r, reason, where, closedAt] = [route(a.route), str(a.reason, 60), str(a.where, 120), latLng(a.closedAt)];
      return r && reason && where && closedAt ? { type: "REROUTE", route: r, reason, where, closedAt } : null;
    }
    default:
      return { type: a.type } as Action;
  }
}

export const validSessionId = (id: string) => /^[a-z0-9]{6,32}$/.test(id);
