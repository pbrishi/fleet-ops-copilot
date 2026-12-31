// Shared depot shifts, event-sourced.
// The server stores, per depot: when the shift started, how fast its clock runs, and every
// action people took (stamped with the depot-clock minute it applies at). Every browser replays
// that log through the same deterministic simulation, so everyone sees the same depot and the
// same audit history without the server running the simulation continuously.

import { act, check, type DepotAction } from "./ops";
import { advance, createDepot, END_CLOCK, START_CLOCK, type ActorRef, type Depot } from "./sim";
import type { Site } from "./sites";

export const STEP = 0.5; // depot minutes per simulation step
export const DEFAULT_SCALE = 30; // depot minutes per real minute (a 6-hour shift takes ~13 minutes)
export const MAX_PAST_SHIFTS = 3;
const MAX_CHECKPOINTS = 12; // one per 5 depot minutes: the last hour

export interface Segment {
  wall: number; // ms
  sim: number; // depot clock at `wall`
  scale: number; // depot minutes per real minute; 0 = paused
}

export interface LoggedAction {
  seq: number;
  at: number; // depot clock minute, a multiple of STEP
  wall: number;
  actor: ActorRef;
  action: DepotAction;
}

export interface Shift {
  id: string;
  siteId: string;
  startedWall: number;
  segments: Segment[];
  actions: LoggedAction[];
  endedWall?: number;
}

export interface DepotDoc {
  siteId: string;
  version: number;
  current: Shift;
  past: Shift[];
}

export const quantize = (t: number) => START_CLOCK + Math.floor((t - START_CLOCK) / STEP + 1e-9) * STEP;

export function simAt(shift: Shift, wall: number): number {
  let seg = shift.segments[0];
  for (const s of shift.segments) if (s.wall <= wall) seg = s;
  return Math.min(END_CLOCK, seg.sim + (Math.max(0, wall - seg.wall) / 60000) * seg.scale);
}

export const currentScale = (shift: Shift) => shift.segments[shift.segments.length - 1].scale;

export function newShift(siteId: string, wall: number): Shift {
  return { id: `${siteId}-${wall}`, siteId, startedWall: wall, segments: [{ wall, sim: START_CLOCK, scale: DEFAULT_SCALE }], actions: [] };
}

export function newDoc(siteId: string, wall: number): DepotDoc {
  return { siteId, version: 1, current: newShift(siteId, wall), past: [] };
}

// When the shift reaches its end, archive it and start the next one.
export function rollIfOver(doc: DepotDoc, wall: number): DepotDoc {
  if (simAt(doc.current, wall) < END_CLOCK) return doc;
  return { ...doc, version: doc.version + 1, past: [{ ...doc.current, endedWall: wall }, ...doc.past].slice(0, MAX_PAST_SHIFTS), current: newShift(doc.siteId, wall) };
}

// ---------- replay ----------

export const initialDepot = (site: Site) => createDepot(site.name, site.seed, { faults: site.faults });

// Replays a shift's action log up to a target depot time, keeping checkpoints so late-arriving
// actions (stamped a little in the past) only re-run the last few minutes.
export class Replayer {
  private checkpoints: { clock: number; state: Depot }[] = [];
  private applied = new Set<number>();
  private known = 0;
  state: Depot;

  constructor(private site: Site) {
    this.state = initialDepot(site);
  }

  sync(actions: LoggedAction[], target: number): Depot {
    const sorted = [...actions].sort((a, b) => a.at - b.at || a.seq - b.seq);
    let owned = false; // whether this.state is a private copy we may change in place
    if (actions.length !== this.known) {
      const fresh = sorted.filter((a) => !this.applied.has(a.seq));
      if (fresh.length) {
        const earliest = Math.min(...fresh.map((a) => a.at));
        if (earliest < this.state.clock - 1e-6) {
          this.rewind(earliest, sorted);
          owned = true;
        }
      }
      this.known = actions.length;
    }
    for (;;) {
      const c = this.state.clock;
      if (Math.abs((c - START_CLOCK) % 5) < 1e-6 && !this.checkpoints.some((k) => Math.abs(k.clock - c) < 1e-6)) {
        this.checkpoints.push({ clock: c, state: structuredClone(this.state) });
        if (this.checkpoints.length > MAX_CHECKPOINTS) this.checkpoints.shift(); // older rewinds replay from the start
      }
      for (const a of sorted) {
        if (a.at > c + 1e-6) break;
        if (this.applied.has(a.seq)) continue;
        const next = act(this.state, a.action, a.actor);
        if (next !== this.state) owned = true;
        this.state = next;
        this.applied.add(a.seq);
      }
      if (c + STEP > target + 1e-6) break;
      if (!owned) {
        this.state = structuredClone(this.state);
        owned = true;
      }
      advance(this.state, STEP);
    }
    return this.state;
  }

  private rewind(to: number, sorted: LoggedAction[]) {
    const cp = [...this.checkpoints].reverse().find((k) => k.clock <= to);
    if (!cp) {
      this.state = initialDepot(this.site);
      this.checkpoints = [];
      this.applied = new Set();
      return;
    }
    this.state = structuredClone(cp.state);
    this.checkpoints = this.checkpoints.filter((k) => k.clock <= cp.clock);
    this.applied = new Set(sorted.filter((a) => a.at < cp.clock - 1e-6).map((a) => a.seq));
  }
}

// One-shot replay (server validation, past shifts, overview).
export function replay(site: Site, shift: Shift, target: number): Depot {
  return new Replayer(site).sync(shift.actions, target);
}

// Where a new action lands: the client's clock if it's recent, otherwise the server's now.
export function stampAt(shift: Shift, wall: number, proposed?: number): number {
  const now = quantize(simAt(shift, wall));
  const last = shift.actions.length ? shift.actions[shift.actions.length - 1].at : START_CLOCK;
  const p = proposed !== undefined && Number.isFinite(proposed) ? quantize(proposed) : now;
  const at = p >= now - 1 && p <= now + STEP ? p : now;
  return Math.max(at, last);
}

// Validate and append an action. Returns the reason if it isn't allowed.
export function appendAction(site: Site, doc: DepotDoc, wall: number, actor: ActorRef, action: DepotAction, proposed?: number): { doc: DepotDoc; error?: string; logged?: LoggedAction } {
  const shift = doc.current;
  const at = stampAt(shift, wall, proposed);
  const state = replay(site, shift, at);
  const why = check(state, action, actor);
  if (why) return { doc, error: why };
  const logged: LoggedAction = { seq: (shift.actions.at(-1)?.seq ?? 0) + 1, at, wall, actor, action };
  let segments = shift.segments;
  if (action.type === "SET_SPEED") segments = [...segments, { wall, sim: simAt(shift, wall), scale: action.scale }];
  return { doc: { ...doc, version: doc.version + 1, current: { ...shift, segments, actions: [...shift.actions, logged] } }, logged };
}
