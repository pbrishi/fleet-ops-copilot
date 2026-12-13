// Simulated driving for the in-cabin screen: what the car "sees" around it, and how it picks its
// speed and lane position. Pure and deterministic so the behaviour is unit-tested (drive.test.ts):
// it never collides, never brakes harder than COMFORT_DECEL, and never rolls past a stop line
// while a pedestrian or a red light is holding it.
//
// Coordinates are road-relative metres: `s` along the road (direction of travel), `x` across it
// (0 = centre of our lane, positive = right, towards the curb).

export const ROAD = {
  laneWidth: 3.5,
  oncomingX: -3.5,
  curbLaneX: 3.0, // bike / curb lane on the right
  curbR: 4.25,
  curbL: -5.25,
  sidewalkR: 6.4,
  sidewalkL: -7.4,
};

// Speed setting: the car drives at the posted limit plus a rider-chosen offset of 0 to +5 mph.
export const SPEED_LIMIT_MPH = 25;
export const MAX_OFFSET_MPH = 5;
const MPS_PER_MPH = 0.44704;
export const clampOffset = (mph: number) => Math.min(MAX_OFFSET_MPH, Math.max(0, Math.round(mph)));
export const cruiseMps = (offsetMph: number) => (SPEED_LIMIT_MPH + clampOffset(offsetMph)) * MPS_PER_MPH;

export const EGO = { length: 5.0, width: 2.0, height: 1.7 }; // a large coupé SUV (Audi Q8-sized)
export const COMFORT_DECEL = 2.5; // m/s², a firm but comfortable stop
const PLAN_DECEL = 2.0; // the profile the planner aims for, leaving headroom under the comfort limit
const ACCEL = 1.2;
const LAT_ACCEL = 0.7; // m/s², keeps lane changes gentle: ease in, ease out, no overshoot
const CURB_X = 2.5; // where the car stops when it pulls over
const STOP_MARGIN = 0.4;

export type AgentKind = "car" | "van" | "ambulance" | "pedestrian" | "cyclist";
export const SIZE: Record<AgentKind, { length: number; width: number; height: number }> = {
  car: { length: 4.6, width: 1.9, height: 1.5 },
  van: { length: 5.6, width: 2.1, height: 2.4 },
  ambulance: { length: 6.2, width: 2.3, height: 2.7 },
  pedestrian: { length: 0.6, width: 0.6, height: 1.75 },
  cyclist: { length: 1.8, width: 0.6, height: 1.7 },
};

export interface Agent {
  id: string;
  kind: AgentKind;
  s: number;
  x: number;
  v: number; // along the road, m/s (negative = oncoming)
  vx?: number; // across the road
  across?: boolean; // oriented across the road (cross traffic)
  hazards?: boolean; // flashing hazard / emergency lights
  scenario?: boolean; // part of the active scenario (never despawned mid-scenario)
}

export type ScenarioId = "crosswalk" | "red_light" | "double_parked" | "cyclist" | "ambulance";
export const SCENARIOS: ScenarioId[] = ["crosswalk", "cyclist", "red_light", "double_parked", "ambulance"];

export interface Scenario {
  id: ScenarioId;
  startT: number;
  anchorS: number; // the crosswalk, light, van... position
  stoppedSince?: number; // red light: when the car came to rest at the line
  greenAt?: number;
  nextCrossT?: number; // red light: next cross-traffic car
  passed?: boolean; // ambulance has gone by
}

export type DecisionKind =
  | "parked"
  | "pull_out"
  | "cruise"
  | "yield_ped"
  | "red_light"
  | "green_light"
  | "wait_gap"
  | "go_around"
  | "cyclist"
  | "ambulance"
  | "pull_over"
  | "arriving"
  | "all_clear";

export interface Decision {
  kind: DecisionKind;
  causeId?: string; // the agent the car is reacting to (highlighted on screen)
  stopAtS?: number; // where the planned path ends, if the car is holding
  targetX: number;
  targetV: number;
  gapM?: number; // cyclist: lateral room we're giving
}

export interface Feature {
  kind: "crosswalk" | "stop_line" | "light";
  s: number;
  color?: "red" | "green";
}

export interface World {
  t: number; // seconds since the screen started (real time, not trip time)
  egoS: number;
  egoV: number;
  egoX: number;
  egoVx: number; // lateral speed, m/s (positive = towards the curb)
  agents: Agent[];
  scenario?: Scenario;
  lastScenario?: { id: ScenarioId; endedT: number };
  rng: number;
  nextOncomingT: number;
  nextWalkerT: number;
  nextId: number;
  decision: Decision;
}

export type Mode =
  | { kind: "driving"; cruise: number; arriving?: boolean } // normal trip: the planner owns the speed
  | { kind: "pull_over" } // emergency: stop at the curb
  | { kind: "parked" };

// Deterministic pseudo-random numbers (mulberry32), carried in the world so replays match.
function rand(w: World): [number, World] {
  let a = (w.rng + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  a = a >>> 0;
  return [r, { ...w, rng: a }];
}

export function createWorld(seed = 1, parkedAtCurb = true): World {
  return {
    t: 0,
    egoS: 0,
    egoV: 0,
    egoX: parkedAtCurb ? CURB_X : 0,
    egoVx: 0,
    agents: [],
    rng: seed >>> 0,
    nextOncomingT: 1,
    nextWalkerT: 0.5,
    nextId: 1,
    decision: { kind: "parked", targetX: parkedAtCurb ? CURB_X : 0, targetV: 0 },
  };
}

// --- Scenarios -------------------------------------------------------------------------------

export function startScenario(w: World, id: ScenarioId): World {
  if (w.scenario) return w;
  let next: World = { ...w, scenario: { id, startT: w.t, anchorS: 0 } };
  const add = (a: Omit<Agent, "id">) => {
    next = { ...next, agents: [...next.agents, { ...a, id: `${a.kind}-${next.nextId}`, scenario: true }], nextId: next.nextId + 1 };
  };
  const s = w.egoS;
  switch (id) {
    case "crosswalk": {
      const anchorS = s + 40;
      next.scenario!.anchorS = anchorS;
      add({ kind: "pedestrian", s: anchorS, x: ROAD.sidewalkR - 0.6, v: 0, vx: -1.5 });
      break;
    }
    case "red_light":
      next.scenario = { ...next.scenario!, anchorS: s + 55, nextCrossT: w.t + 1.2 };
      break;
    case "double_parked": {
      const anchorS = s + 55;
      next.scenario!.anchorS = anchorS;
      add({ kind: "van", s: anchorS, x: 1.7, v: 0, hazards: true });
      add({ kind: "car", s: anchorS + 70, x: ROAD.oncomingX, v: -8.5 });
      break;
    }
    case "cyclist": {
      const anchorS = s + 30;
      next.scenario!.anchorS = anchorS;
      add({ kind: "cyclist", s: anchorS, x: ROAD.curbLaneX - 0.2, v: 3.8 });
      break;
    }
    case "ambulance":
      next.scenario!.anchorS = s;
      add({ kind: "ambulance", s: s - 75, x: -1.0, v: 13, hazards: true });
      break;
  }
  return next;
}

const scenarioAgent = (w: World, kind: AgentKind) => w.agents.find((a) => a.scenario && a.kind === kind);

// What the active scenario asks of the car: a place to stop, a speed cap, a lateral offset.
function scenarioConstraint(w: World, cruise: number): Partial<Decision> & { done?: boolean } {
  const sc = w.scenario;
  if (!sc) return {};
  const frontS = w.egoS + EGO.length / 2;
  switch (sc.id) {
    case "crosswalk": {
      const ped = scenarioAgent(w, "pedestrian");
      const stopLine = sc.anchorS - 3;
      // Yield while they're in the road or stepping off the curb on either side.
      const inConflict = !!ped && ped.x < ROAD.sidewalkR && ped.x > ROAD.curbL - 0.6;
      if (inConflict && frontS < stopLine + 0.5) return { kind: "yield_ped", causeId: ped!.id, stopAtS: stopLine };
      return { done: w.egoS > sc.anchorS + 12 };
    }
    case "red_light": {
      const stopLine = sc.anchorS - 4;
      const green = sc.greenAt !== undefined && w.t >= sc.greenAt;
      // Even on green, wait for cross traffic that's still in the intersection.
      const crossing = w.agents.find((a) => a.across && Math.abs(a.x) < 12);
      if ((!green || crossing) && frontS < stopLine + 0.5) return { kind: "red_light", causeId: crossing?.id, stopAtS: stopLine };
      if (green && w.egoS < sc.anchorS + 6) return { kind: "green_light" };
      return { done: w.egoS > sc.anchorS + 15 };
    }
    case "double_parked": {
      const van = scenarioAgent(w, "van")!;
      const vanRear = van.s - SIZE.van.length / 2;
      // Oncoming traffic that hasn't passed us yet and is near the van blocks the pass.
      const oncoming = w.agents.find((a) => a.kind !== "pedestrian" && a.v < 0 && a.x < -1.5 && a.x > ROAD.curbL && a.s > w.egoS - 6 && a.s < van.s + 60);
      const committed = w.egoX < -1.2;
      if (oncoming && !committed) return { kind: "wait_gap", causeId: van.id, stopAtS: vanRear - 9 };
      if (w.egoS < van.s + 9) {
        const nearVan = w.egoS > vanRear - 16;
        return { kind: "go_around", causeId: van.id, targetX: nearVan ? -2.3 : 0, targetV: Math.min(cruise, 4.5) };
      }
      return { done: w.egoS > van.s + 9 };
    }
    case "cyclist": {
      const bike = scenarioAgent(w, "cyclist")!;
      const behind = bike.s - w.egoS;
      if (behind > -6 && behind < 28) {
        const gap = bike.x - SIZE.cyclist.width / 2 - (w.egoX + EGO.width / 2);
        return { kind: "cyclist", causeId: bike.id, targetX: -0.75, targetV: behind < 12 ? Math.min(cruise, 6) : cruise, gapM: Math.round(gap * 10) / 10 };
      }
      return { done: behind <= -6 };
    }
    case "ambulance": {
      const amb = scenarioAgent(w, "ambulance")!;
      if (amb.s < w.egoS + 14) {
        const atCurb = Math.abs(w.egoX - CURB_X) < 0.35;
        return { kind: "ambulance", causeId: amb.id, targetX: CURB_X, targetV: atCurb ? 0 : Math.min(cruise, 4) };
      }
      // It has passed: pull back into the lane.
      return { done: Math.abs(w.egoX) < 0.2 };
    }
  }
}

// --- Planner and integration ---------------------------------------------------------------

function plan(w: World, mode: Mode): Decision & { done?: boolean } {
  if (mode.kind === "parked") return { kind: "parked", targetX: w.egoX, targetV: 0 };

  const cruise = mode.kind === "driving" ? mode.cruise : 0;
  // Scenario constraints apply even during an emergency pull-over: a crossing pedestrian still
  // holds the car.
  const c = scenarioConstraint(w, Math.max(cruise, 0.01));
  let kind: DecisionKind;
  let targetX: number;
  let targetV: number;
  if (mode.kind === "pull_over") {
    kind = c.stopAtS !== undefined ? c.kind! : "pull_over";
    targetX = CURB_X;
    // Keep rolling slowly while steering over (a car can't slide sideways), then stop at the curb.
    targetV = Math.abs(CURB_X - w.egoX) < 0.15 ? 0 : Math.max(1.5, Math.min(w.egoV, 3.5));
  } else {
    const recentlyCleared = !!w.lastScenario && w.t - w.lastScenario.endedT < 3;
    kind = c.kind ?? (mode.arriving ? "arriving" : recentlyCleared ? "all_clear" : w.egoX > 0.6 ? "pull_out" : "cruise");
    targetX = c.targetX ?? (mode.arriving ? CURB_X : 0);
    targetV = c.targetV ?? (mode.arriving ? Math.min(cruise, 4) : cruise);
  }

  if (c.stopAtS !== undefined) {
    const frontS = w.egoS + EGO.length / 2;
    const room = c.stopAtS - frontS - STOP_MARGIN;
    targetV = room <= 0 ? 0 : Math.min(targetV, Math.sqrt(2 * PLAN_DECEL * room));
  }
  return { kind, causeId: c.causeId, stopAtS: c.stopAtS, targetX, targetV, gapM: c.gapM, done: c.done };
}

export function step(w0: World, dt: number, mode: Mode): World {
  let w: World = { ...w0, t: w0.t + dt };
  const d = plan(w, mode);

  // Longitudinal: follow the target speed within comfort limits.
  const dv = d.targetV - w.egoV;
  const v = Math.max(0, w.egoV + Math.max(-COMFORT_DECEL * dt, Math.min(ACCEL * dt, dv)));
  let egoS = w.egoS + ((w.egoV + v) / 2) * dt;
  // Holding for a stop line: never creep past it.
  if (d.stopAtS !== undefined) egoS = Math.min(egoS, Math.max(w.egoS, d.stopAtS - EGO.length / 2 - 0.05));

  // Lateral: like steering, sideways speed builds up and bleeds off gradually, so a lane change
  // traces an S-curve. It's capped by forward speed (no crabbing sideways while stopped), and the
  // car starts straightening early enough to arrive without overshooting.
  const dx = d.targetX - w.egoX;
  const maxLat = Math.min(1.1, v * 0.35);
  const wantVx = Math.sign(dx) * Math.min(maxLat, Math.sqrt(2 * LAT_ACCEL * Math.abs(dx)));
  let egoVx = w.egoVx + Math.max(-LAT_ACCEL * dt, Math.min(LAT_ACCEL * dt, wantVx - w.egoVx));
  // Braking mid-manoeuvre: the heading holds, so sideways speed shrinks with forward speed.
  if (Math.abs(egoVx) > maxLat) egoVx = Math.sign(egoVx) * maxLat;
  let egoX = w.egoX + egoVx * dt;
  if (Math.abs(d.targetX - egoX) < 0.005 && Math.abs(egoVx) < LAT_ACCEL * dt) {
    egoX = d.targetX; // settled on the line
    egoVx = 0;
  }

  w = { ...w, egoS, egoV: v, egoX, egoVx, decision: { kind: d.kind, causeId: d.causeId, stopAtS: d.stopAtS, targetX: d.targetX, targetV: d.targetV, gapM: d.gapM } };
  w = updateScenario(w, d.done);
  w = moveAgents(w, dt);
  w = spawnAmbient(w);
  return w;
}

function updateScenario(w: World, done?: boolean): World {
  const sc = w.scenario;
  if (!sc) return w;
  if (done) return { ...w, scenario: undefined, lastScenario: { id: sc.id, endedT: w.t }, agents: w.agents.map((a) => ({ ...a, scenario: false })) };
  if (sc.id === "red_light") {
    let next = sc;
    if (w.egoV < 0.05 && next.stoppedSince === undefined && w.egoS > sc.anchorS - 20) next = { ...next, stoppedSince: w.t };
    // Green a few seconds after we stop (or after a while regardless, so it never hangs).
    if (next.greenAt === undefined && ((next.stoppedSince !== undefined && w.t - next.stoppedSince > 3.5) || w.t - sc.startT > 16)) next = { ...next, greenAt: w.t };
    if (next !== sc) return { ...w, scenario: next };
  }
  return w;
}

function moveAgents(w: World, dt: number): World {
  const sc = w.scenario;
  let agents = w.agents.map((a) => {
    let { s, x, vx } = a;
    s += a.v * dt;
    if (vx) {
      x += vx * dt;
      // Crossing pedestrians step onto the far sidewalk and stop crossing.
      if (a.kind === "pedestrian" && x < ROAD.sidewalkL + 0.4) vx = 0;
    }
    return { ...a, s, x, vx };
  });

  // The ambulance slows if it's still blocked by us (a safety net: the planner moves out of its way).
  agents = agents.map((a) => {
    if (a.kind !== "ambulance") return a;
    const blocked = a.s < w.egoS && w.egoS - a.s < 10 && Math.abs(w.egoX - a.x) < 2.5;
    return { ...a, v: blocked ? Math.min(13, w.egoV) : 13 };
  });

  // Red light: cross traffic flows while it's red.
  if (sc?.id === "red_light" && sc.greenAt === undefined && sc.nextCrossT !== undefined && w.t >= sc.nextCrossT) {
    const dir = Math.floor(w.t * 10) % 2 === 0 ? 1 : -1;
    agents = [...agents, { id: `car-${w.nextId}`, kind: "car", s: sc.anchorS + 7 + (dir > 0 ? 1.8 : -1.8), x: dir > 0 ? -30 : 30, v: 0, vx: 10 * dir, across: true }];
    w = { ...w, nextId: w.nextId + 1, scenario: { ...sc, nextCrossT: w.t + 2.4 } };
  }

  // Forget anything well behind us or out of the scene.
  agents = agents.filter((a) => a.s > w.egoS - (a.scenario ? 100 : 45) && a.s < w.egoS + 220 && Math.abs(a.x) < 32);
  return { ...w, agents };
}

function spawnAmbient(w: World): World {
  let r: number;
  // Oncoming traffic, except while we're waiting to pass the van (the scenario brings its own car).
  if (w.t >= w.nextOncomingT) {
    [r, w] = rand(w);
    if (w.scenario?.id !== "double_parked") {
      w = { ...w, agents: [...w.agents, { id: `car-${w.nextId}`, kind: r < 0.15 ? "van" : "car", s: w.egoS + 170, x: ROAD.oncomingX, v: -(8 + r * 3) }], nextId: w.nextId + 1 };
    }
    w = { ...w, nextOncomingT: w.t + 2.5 + r * 4 };
  }
  // People walking on both sidewalks.
  if (w.t >= w.nextWalkerT) {
    [r, w] = rand(w);
    const right = r < 0.5;
    w = {
      ...w,
      agents: [...w.agents, { id: `pedestrian-${w.nextId}`, kind: "pedestrian", s: w.egoS + 40 + r * 80, x: right ? ROAD.sidewalkR + 0.3 : ROAD.sidewalkL - 0.3, v: (r * 10) % 1 < 0.5 ? 1.3 : -1.3 }],
      nextId: w.nextId + 1,
      nextWalkerT: w.t + 3 + r * 4,
    };
  }
  return w;
}

// --- Read-outs for the screen ----------------------------------------------------------------

export function features(w: World): Feature[] {
  const sc = w.scenario;
  if (!sc) return [];
  if (sc.id === "crosswalk") return [{ kind: "crosswalk", s: sc.anchorS }, { kind: "stop_line", s: sc.anchorS - 3 }];
  if (sc.id === "red_light") {
    const green = sc.greenAt !== undefined && w.t >= sc.greenAt;
    return [{ kind: "stop_line", s: sc.anchorS - 4 }, { kind: "crosswalk", s: sc.anchorS - 1.5 }, { kind: "light", s: sc.anchorS, color: green ? "green" : "red" }];
  }
  return [];
}

export function detected(w: World) {
  const near = w.agents.filter((a) => a.s > w.egoS - 40 && a.s < w.egoS + 120);
  return {
    vehicles: near.filter((a) => ["car", "van", "ambulance"].includes(a.kind)).length,
    people: near.filter((a) => a.kind === "pedestrian").length,
    cyclists: near.filter((a) => a.kind === "cyclist").length,
  };
}

export interface Explanation {
  title: string;
  detail: string;
  tone: "calm" | "caution" | "good";
}

// What the car tells the rider about its decision, in plain language.
export function explain(d: Decision, scenario?: ScenarioId | null): Explanation {
  switch (d.kind) {
    case "parked":
      return { title: "Parked", detail: "We'll pull out once everyone is buckled and you tap Start.", tone: "calm" };
    case "pull_out":
      return { title: "Pulling out", detail: "Checked for traffic behind us. Merging into the lane.", tone: "calm" };
    case "cruise":
      return { title: "Driving", detail: "Road ahead is clear.", tone: "calm" };
    case "yield_ped":
      return { title: "Stopping for a pedestrian", detail: "Someone is crossing ahead. We'll go once they're across.", tone: "caution" };
    case "red_light":
      return { title: "Red light", detail: "Stopping at the line. Cross traffic has right of way.", tone: "caution" };
    case "green_light":
      return { title: "Light is green", detail: "Intersection is clear. Continuing.", tone: "good" };
    case "wait_gap":
      return { title: "Double-parked van ahead", detail: "Letting the oncoming car pass, then we'll go around.", tone: "caution" };
    case "go_around":
      return { title: "Going around the van", detail: "Oncoming lane is clear. Passing with plenty of room.", tone: "calm" };
    case "cyclist":
      return { title: "Giving a cyclist room", detail: `Slowing and keeping ${d.gapM !== undefined ? `${Math.max(1.5, d.gapM).toFixed(1)} m` : "extra space"} to their left as we pass.`, tone: "calm" };
    case "ambulance":
      return { title: "Ambulance behind us", detail: "Pulling to the right and stopping so it can pass.", tone: "caution" };
    case "pull_over":
      return { title: "Pulling over", detail: "Slowing to a stop at the curb, out of the traffic lane.", tone: "caution" };
    case "arriving":
      return { title: "Arriving", detail: "Pulling up to the curb on the right.", tone: "good" };
    case "all_clear":
      return { title: "All clear", detail: CLEAR_DETAIL[scenario ?? "crosswalk"], tone: "good" };
  }
}

const CLEAR_DETAIL: Record<ScenarioId, string> = {
  crosswalk: "The pedestrian is across. Continuing.",
  red_light: "Through the intersection.",
  double_parked: "Past the van and back in our lane.",
  cyclist: "Passed the cyclist safely.",
  ambulance: "The ambulance has passed. Rejoining traffic.",
};

// Boxes overlap (used by tests and as a safety assertion), with a small clearance margin.
export function overlaps(w: World, a: Agent, margin = 0.2) {
  const size = SIZE[a.kind];
  const [aLen, aWid] = a.across ? [size.width, size.length] : [size.length, size.width];
  return Math.abs(a.s - w.egoS) < (aLen + EGO.length) / 2 + margin && Math.abs(a.x - w.egoX) < (aWid + EGO.width) / 2 + margin;
}
