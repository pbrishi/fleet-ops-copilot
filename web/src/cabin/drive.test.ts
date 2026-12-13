import { describe, expect, it } from "vitest";
import { COMFORT_DECEL, EGO, SCENARIOS, createWorld, cruiseMps, explain, overlaps, startScenario, step, type Mode, type ScenarioId, type World } from "./drive";

const DT = 1 / 30;
const CRUISE = 7.2;
const driving: Mode = { kind: "driving", cruise: CRUISE };

// Drive until the scenario finishes, checking safety on every frame.
function runScenario(id: ScenarioId, seed = 7, cruise = CRUISE) {
  const driving: Mode = { kind: "driving", cruise };
  let w: World = createWorld(seed, false);
  w = { ...w, egoV: cruise };
  for (let i = 0; i < 60; i++) w = step(w, DT, driving); // settle at cruise
  w = startScenario(w, id);
  const log = { maxDecel: 0, collisions: [] as string[], kinds: new Set<string>(), maxSpeed: 0, overranStop: false, frames: 0 };
  for (let i = 0; i < 90 / DT && w.scenario; i++) {
    const prev = w;
    w = step(w, DT, driving);
    log.frames++;
    log.maxDecel = Math.max(log.maxDecel, (prev.egoV - w.egoV) / DT);
    log.maxSpeed = Math.max(log.maxSpeed, w.egoV);
    log.kinds.add(w.decision.kind);
    for (const a of w.agents) if (overlaps(w, a, 0)) log.collisions.push(`${a.kind} at t=${w.t.toFixed(1)}`);
    const stop = prev.decision.stopAtS;
    if (stop !== undefined && w.egoS + EGO.length / 2 > stop + 0.01) log.overranStop = true;
  }
  return { w, log };
}

describe("driving scenarios", () => {
  // At the trip's average pace, at the posted limit, and at the highest speed setting (limit +5).
  for (const [label, cruise] of [["16 mph", CRUISE], ["limit", cruiseMps(0)], ["limit +5", cruiseMps(5)]] as const) {
    for (const id of SCENARIOS) {
      it(`${id} at ${label}: finishes with no contact, comfortable braking, never above the set speed`, () => {
        const { w, log } = runScenario(id, 7, cruise);
        expect(w.scenario, "scenario should finish").toBeUndefined();
        expect(log.collisions).toEqual([]);
        expect(log.maxDecel).toBeLessThanOrEqual(COMFORT_DECEL + 1e-6);
        expect(log.maxSpeed).toBeLessThanOrEqual(cruise + 1e-6);
        expect(log.overranStop).toBe(false);
      });
    }
  }

  it("speed setting is the limit plus 0 to 5 mph, never more", () => {
    expect(cruiseMps(0) * 2.237).toBeCloseTo(25, 0);
    expect(cruiseMps(5) * 2.237).toBeCloseTo(30, 0);
    expect(cruiseMps(9)).toBe(cruiseMps(5));
    expect(cruiseMps(-3)).toBe(cruiseMps(0));
  });

  it("stops for a pedestrian in the crosswalk and explains why", () => {
    const { log } = runScenario("crosswalk");
    expect(log.kinds.has("yield_ped")).toBe(true);
    expect(explain({ kind: "yield_ped", targetX: 0, targetV: 0 }).title).toMatch(/pedestrian/i);
  });

  it("waits at a red light, then goes on green", () => {
    const { log } = runScenario("red_light");
    expect(log.kinds.has("red_light")).toBe(true);
    expect(log.kinds.has("green_light")).toBe(true);
  });

  it("waits for the oncoming car before passing a double-parked van", () => {
    const { log } = runScenario("double_parked");
    expect(log.kinds.has("wait_gap")).toBe(true);
    expect(log.kinds.has("go_around")).toBe(true);
  });

  it("keeps at least 1.5 m from a cyclist while passing", () => {
    let w: World = { ...createWorld(3, false), egoV: CRUISE };
    w = startScenario(w, "cyclist");
    let minGap = Infinity;
    while (w.scenario) {
      w = step(w, DT, driving);
      const bike = w.agents.find((a) => a.kind === "cyclist")!;
      const alongside = Math.abs(bike.s - w.egoS) < EGO.length / 2 + 1;
      if (alongside) minGap = Math.min(minGap, bike.x - 0.3 - (w.egoX + EGO.width / 2));
    }
    expect(minGap).toBeGreaterThanOrEqual(1.5);
  });

  it("changes lanes smoothly: gentle sideways acceleration, no overshoot", () => {
    let w: World = { ...createWorld(7, false), egoV: CRUISE };
    for (let i = 0; i < 60; i++) w = step(w, DT, driving);
    w = startScenario(w, "double_parked");
    let maxLatAccel = 0;
    let minX = 0;
    while (w.scenario) {
      const prev = w;
      w = step(w, DT, driving);
      maxLatAccel = Math.max(maxLatAccel, Math.abs(w.egoVx - prev.egoVx) / DT);
      minX = Math.min(minX, w.egoX);
    }
    expect(minX).toBeLessThan(-2); // it did go around the van
    expect(minX).toBeGreaterThanOrEqual(-2.3 - 0.02); // and never swung past its target line
    // Steering eases sideways speed in and out; braking can shrink it a little faster.
    expect(maxLatAccel).toBeLessThanOrEqual(0.7 + 0.35 * COMFORT_DECEL + 1e-6);
  });

  it("pulls to the curb and stops for an ambulance", () => {
    const { log } = runScenario("ambulance");
    expect(log.kinds.has("ambulance")).toBe(true);
  });

  it("emergency pull-over ends stopped at the curb", () => {
    let w: World = { ...createWorld(1, false), egoV: CRUISE };
    for (let i = 0; i < 15 / DT; i++) w = step(w, DT, { kind: "pull_over" });
    expect(w.egoV).toBe(0);
    expect(w.egoX).toBeGreaterThan(2);
  });

  it("a crossing pedestrian still holds the car during an emergency pull-over", () => {
    let w: World = { ...createWorld(1, false), egoV: CRUISE };
    w = startScenario(w, "crosswalk");
    let overran = false;
    for (let i = 0; i < 20 / DT; i++) {
      const stop = w.decision.stopAtS;
      w = step(w, DT, { kind: "pull_over" });
      if (stop !== undefined && w.egoS + EGO.length / 2 > stop + 0.01) overran = true;
    }
    expect(overran).toBe(false);
  });

  it("is deterministic for a given seed", () => {
    const a = runScenario("double_parked", 42).w;
    const b = runScenario("double_parked", 42).w;
    expect(a.egoS).toBe(b.egoS);
    expect(a.agents.length).toBe(b.agents.length);
  });
});
