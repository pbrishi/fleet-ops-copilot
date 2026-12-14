import { describe, expect, it } from "vitest";
import { makeRoute, type LatLng } from "../rider-app/geo";
import { RIDER_HOME, SUGGESTED_PLACES } from "../rider-app/places";
import { reducer, tripProgress, type Action } from "../rider-app/trip";
import { CLOSURES, alongRoute, closureAhead } from "./closures";
import { APP_TIME_SCALE, CABIN_TIME_SCALE, TRANSITIONS, advance, applyCommand, newSession, parseAction, timeScale, touch, type RideSession, type Source } from "./machine";

const vehicle = { id: "AV-1029", model: "Sedan G5", color: "Pearl white", roofLight: { name: "teal", hex: "#2dd4bf" } };
const pickup = { name: RIDER_HOME.name, pos: RIDER_HOME.pos };
const ferry = SUGGESTED_PLACES[0];
const quote = { fare: 12, miles: 2, minutes: 8 };
const line = (a: LatLng, b: LatLng) => makeRoute([a, b]);

const T0 = 1_000_000;
function run(s: RideSession, steps: [Action, Source][], at = T0) {
  for (const [a, src] of steps) s = applyCommand(s, a, src, at).session;
  return s;
}

describe("shared ride session", () => {
  it("one trip driven from both apps: every step logged with who did it", () => {
    let s = newSession("abc123", T0);
    s = run(s, [
      [{ type: "SIGN_IN", name: "Sam" }, "app"],
      [{ type: "REQUEST", destination: ferry, pickup, quote }, "app"],
      [{ type: "MATCHED", vehicle, start: pickup.pos, pickupRoute: line(pickup.pos, pickup.pos), tripRoute: line(pickup.pos, ferry.pos) }, "app"],
    ]);
    s = advance(s, T0 + 1000); // the car reaches the pickup on its own
    expect(s.state.phase).toBe("arrived_pickup");
    s = run(s, [
      [{ type: "RIDER_AT_CAR" }, "app"],
      [{ type: "UNLOCK" }, "app"],
      [{ type: "BOARD" }, "app"],
      [{ type: "BELT", seat: "rear_right" }, "cabin"],
      [{ type: "START" }, "cabin"],
    ], T0 + 1000);
    expect(s.state.phase).toBe("in_trip");
    const log = s.log.map((e) => `${e.source}:${e.type}:${e.from}>${e.to}`);
    expect(log).toEqual([
      "app:SIGN_IN:signed_out>home",
      "app:REQUEST:home>matching",
      "app:MATCHED:matching>en_route",
      "system:TICK:en_route>arrived_pickup",
      "app:RIDER_AT_CAR:arrived_pickup>arrived_pickup",
      "app:UNLOCK:arrived_pickup>arrived_pickup",
      "app:BOARD:arrived_pickup>boarding",
      "cabin:BELT:boarding>boarding",
      "cabin:START:boarding>in_trip",
    ]);
    expect(s.log.every((e) => e.ok)).toBe(true);
  });

  it("refused commands are logged with the reason and change nothing", () => {
    let s = run(newSession("abc123", T0), [[{ type: "HAIL", riderName: "Sam", destination: ferry, pickup, quote, vehicle, tripRoute: line(pickup.pos, ferry.pos) }, "demo"]]);
    const r = applyCommand(s, { type: "START" }, "app", T0);
    expect(r.notice).toMatch(/seatbelt/);
    s = r.session;
    expect(s.state.phase).toBe("boarding");
    expect(s.log.at(-1)).toMatchObject({ source: "app", type: "START", ok: false });
  });

  it("the same command from both apps applies once", () => {
    const route = line(pickup.pos, ferry.pos);
    let s = run(newSession("abc123", T0), [[{ type: "SIGN_IN", name: "Sam" }, "app"], [{ type: "REQUEST", destination: ferry, pickup, quote }, "app"]]);
    const matched: Action = { type: "MATCHED", vehicle, start: pickup.pos, pickupRoute: route, tripRoute: route };
    s = applyCommand(s, matched, "app", T0).session;
    const again = applyCommand(s, matched, "cabin", T0);
    expect(again.changed).toBe(false);
    expect(again.session.log.length).toBe(s.log.length);
  });

  it("never steps outside the transition table", () => {
    for (const [from, edges] of Object.entries(TRANSITIONS)) for (const to of Object.values(edges)) expect(TRANSITIONS[to as keyof typeof TRANSITIONS], `${from} → ${to}`).toBeDefined();
    // Signing out mid-trip would strand the car: the reducer allows it, the session doesn't.
    const s = run(newSession("abc123", T0), [[{ type: "HAIL", riderName: "Sam", destination: ferry, pickup, quote, vehicle, tripRoute: line(pickup.pos, ferry.pos) }, "demo"]]);
    const r = applyCommand(s, { type: "SIGN_OUT" }, "app", T0);
    expect(r.session.state.phase).toBe("boarding");
    expect(r.notice).toBeTruthy();
  });

  it("the trip clock runs slower while the in-car screens are open and driving", () => {
    let s = run(newSession("abc123", T0), [
      [{ type: "HAIL", riderName: "Sam", destination: ferry, pickup, quote, vehicle, tripRoute: line(pickup.pos, ferry.pos) }, "demo"],
      [{ type: "BELT", seat: "rear_right" }, "cabin"],
      [{ type: "START" }, "cabin"],
    ]);
    expect(timeScale(s, T0)).toBe(APP_TIME_SCALE);
    s = touch(s, "cabin", T0);
    expect(timeScale(s, T0 + 1000)).toBe(CABIN_TIME_SCALE);
    const before = s.state.trip!.travelledM;
    s = advance(s, T0 + 1000);
    expect(s.state.trip!.travelledM - before).toBeCloseTo(s.state.trip!.speedMps * CABIN_TIME_SCALE, 5);
  });

  it("a synced app's local clock never moves the phase on before the server does", () => {
    let s = run(newSession("abc123", T0), [
      [{ type: "HAIL", riderName: "Sam", destination: ferry, pickup, quote, vehicle, tripRoute: line(pickup.pos, ferry.pos) }, "demo"],
      [{ type: "BELT", seat: "rear_right" }, "cabin"],
      [{ type: "START" }, "cabin"],
    ]);
    const local = reducer(s.state, { type: "TICK", dt: 10_000, holdPhase: true });
    expect(local.phase).toBe("in_trip");
    s = advance(s, T0 + 1_000_000);
    expect(s.state.phase).toBe("arrived_destination");
  });

  it("rejects malformed or internal commands", () => {
    expect(parseAction({ type: "TICK", dt: 1e9 })).toBeNull();
    expect(parseAction({ type: "RESTORE", state: {} })).toBeNull();
    expect(parseAction({ type: "BELT", seat: "roof" })).toBeNull();
    expect(parseAction({ type: "SIGN_IN", name: "x".repeat(500) })).toBeNull();
    expect(parseAction({ type: "REROUTE", route: { points: [[1, 2]] }, reason: "x", where: "y", closedAt: [1, 2] })).toBeNull();
    expect(parseAction({ type: "START", extra: "ignored" })).toEqual({ type: "START" });
  });
});

describe("road closure detour", () => {
  const oracle = SUGGESTED_PLACES.find((p) => p.id === "oracle")!;
  const closure = CLOSURES[0];
  // Union Square → 5th & Market (the closure) → Oracle Park
  const original = makeRoute([pickup.pos, [37.7862, -122.4095], closure.closedAt, oracle.pos]);
  const boarded = reducer(reducer(reducer(newSession("abc123", T0).state, { type: "HAIL", riderName: "Sam", destination: oracle, pickup, quote, vehicle, tripRoute: original }), { type: "BELT", seat: "rear_right" }), { type: "START" });

  it("warns a block before the closure on trips to Oracle Park, not elsewhere", () => {
    const at = alongRoute(original, closure.closedAt)!;
    expect(closureAhead({ ...boarded, trip: { ...boarded.trip!, travelledM: 10 } })).toBeNull();
    expect(closureAhead({ ...boarded, trip: { ...boarded.trip!, travelledM: at - 150 } })).toBe(closure);
    const toFerry = { ...boarded, trip: { ...boarded.trip!, destination: ferry, travelledM: at - 150 } };
    expect(closureAhead(toFerry)).toBeNull();
  });

  it("reroutes from where the car is, keeps the distance driven and the quoted fare", () => {
    const at = alongRoute(original, closure.closedAt)!;
    const driving = { ...boarded, trip: { ...boarded.trip!, travelledM: at - 150, tripDistanceM: at - 150 } };
    const detour = makeRoute([[37.785, -122.408], closure.via, oracle.pos]);
    const s = reducer(driving, { type: "REROUTE", route: detour, reason: closure.reason, where: closure.where, closedAt: closure.closedAt });
    expect(s.trip!.detour?.reason).toBe("Protest march");
    expect(s.trip!.travelledM).toBe(0);
    expect(s.trip!.distanceBeforeM).toBeCloseTo(at - 150);
    expect(tripProgress(s.trip)).toBeGreaterThan(0.1); // progress carries over instead of restarting at 0
    expect(closureAhead(s)).toBeNull(); // once is enough
    expect(reducer(s, { type: "REROUTE", route: detour, reason: "x", where: "y", closedAt: closure.closedAt }).notice).toMatch(/detour/);
    // Drive to the end: the fare is the quote, distance includes both routes.
    let end = s;
    for (let i = 0; i < 200 && end.phase === "in_trip"; i++) end = reducer(end, { type: "TICK", dt: 5 });
    expect(end.phase).toBe("arrived_destination");
    expect(end.trip!.tripDistanceM).toBeCloseTo(at - 150 + detour.lengthM, 0);
    expect(reducer(end, { type: "END_TRIP" }).trip!.finalFare).toBe(quote.fare);
  });
});
