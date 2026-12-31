import { describe, expect, it } from "vitest";
import { act, arrivalProfile, attention, kpis } from "./ops";
import { chargeKw, createDepot, siteLoadKw, step, type ActorRef, type Depot } from "./sim";

const MGR: ActorRef = { id: "site_manager-0", name: "Manager", kind: "staff" };

const run = (d: Depot, minutes: number, dt = 0.5) => {
  for (let t = 0; t < minutes; t += dt) d = step(d, dt);
  return d;
};

describe("depot sim", () => {
  it("is deterministic for a seed", () => {
    const a = run(createDepot("Mission Bay Depot", 7), 30);
    const b = run(createDepot("Mission Bay Depot", 7), 30);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("starts with the scripted problems", () => {
    const d = createDepot("Mission Bay Depot", 7);
    const health = Object.fromEntries(d.chargers.map((c) => [c.id, c.health]));
    expect(health.C04).toBe("faulted");
    expect(health.C09).toBe("derated");
    expect(health.C13).toBe("offline");
    const a = attention(d);
    expect(a[0].severity).toBe("critical");
    expect(a.some((x) => x.title.startsWith("C04 faulted with"))).toBe(true);
  });

  it("tapers charging above 80% and gives nothing on a faulted charger", () => {
    expect(chargeKw(50, 150, "ok")).toBe(150);
    expect(chargeKw(90, 150, "ok")).toBeLessThan(150);
    expect(chargeKw(50, 150, "derated")).toBe(75);
    expect(chargeKw(50, 150, "faulted")).toBe(0);
  });

  it("never draws more than the site cap", () => {
    let d = createDepot("Mission Bay Depot", 7);
    for (let i = 0; i < 120; i++) {
      d = step(d, 0.5);
      expect(siteLoadKw(d)).toBeLessThanOrEqual(d.siteCapKw + 0.5);
    }
  });

  it("moves cars through charge, tasks, ready and out to the road", () => {
    const d0 = createDepot("Mission Bay Depot", 7);
    const d = run(d0, 120);
    expect(d.turnarounds.length).toBeGreaterThan(d0.turnarounds.length);
    expect(d.events.some((e) => e.kind === "departure")).toBe(true);
    expect(d.events.some((e) => e.kind === "arrival")).toBe(true);
    // Every car on a charger is on a charger that lists it.
    for (const c of d.cars.filter((x) => x.spot.kind === "charger")) {
      expect(d.chargers.find((ch) => ch.carId === c.id)).toBeTruthy();
    }
    // Nobody works two tasks at once.
    const active = d.tasks.filter((t) => t.status === "active" && t.assignee);
    expect(new Set(active.map((t) => t.assignee)).size).toBe(active.length);
  });

  it("conserves cars between depot and road", () => {
    const d0 = createDepot("Mission Bay Depot", 7);
    const d = run(d0, 90);
    expect(d.cars.length + d.road.length).toBe(d0.cars.length + d0.road.length);
  });

  it("fires the camera safety event and clears it on confirmation", () => {
    let d = run(createDepot("Mission Bay Depot", 7), 8);
    const s = attention(d).find((a) => a.area === "Safety");
    expect(s).toBeTruthy();
    d = act(d, s!.actions[0].action, MGR);
    expect(attention(d).some((a) => a.area === "Safety")).toBe(false);
  });

  it("a charging tech repairs a faulted charger once dispatched", () => {
    let d = createDepot("Mission Bay Depot", 7);
    d = act(d, { type: "OPEN_WORK_ORDER", chargerId: "C04" }, MGR);
    d = run(d, 60);
    expect(d.chargers.find((c) => c.id === "C04")!.health).toBe("ok");
  });

  it("remote reboot fixes an offline charger but not a ground fault", () => {
    let d = createDepot("Mission Bay Depot", 7);
    d = act(d, { type: "REBOOT_CHARGER", chargerId: "C13" }, MGR);
    d = act(d, { type: "REBOOT_CHARGER", chargerId: "C04" }, MGR);
    expect(d.chargers.find((c) => c.id === "C13")!.health).toBe("ok");
    expect(d.chargers.find((c) => c.id === "C04")!.health).toBe("faulted");
  });

  it("manual assignment respects role and availability", () => {
    let d = createDepot("Mission Bay Depot", 7);
    d = act(d, { type: "AUTO_ASSIGN", on: false }, MGR);
    const t = d.tasks.find((x) => x.status === "pending" && x.kind === "interior")!;
    const wrong = d.staff.find((s) => s.id === "maintenance-1")!; // maintenance only
    expect(act(d, { type: "ASSIGN", taskId: t.id, staffId: wrong.id }, MGR)).toBe(d);
  });

  it("arrival profile counts every road car once", () => {
    const d = createDepot("Mission Bay Depot", 7);
    const { buckets, later } = arrivalProfile(d);
    const n = buckets.reduce((s, b) => s + b.in_trip + b.waiting + b.returning, 0) + later;
    expect(n).toBe(d.road.length);
    expect(kpis(d).onRoad).toBe(d.road.length);
  });
});
