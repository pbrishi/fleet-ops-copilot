import { describe, expect, it } from "vitest";
import { act, attention, check } from "./ops";
import { resolveViewer, staffCaps } from "./perms";
import { createDepot, step, type ActorRef, type Depot } from "./sim";

const who = (d: Depot, id: string): ActorRef => ({ id, name: d.staff.find((s) => s.id === id)!.name, kind: "staff" });
const REMOTE: ActorRef = { id: "rops-1", name: "Avery Brooks", kind: "remote" };
const run = (d: Depot, minutes: number) => {
  for (let t = 0; t < minutes; t += 0.5) d = step(d, 0.5);
  return d;
};
const fresh = () => createDepot("Mission Bay Depot", 7);

describe("role-based permissions", () => {
  it("guests can't do anything", () => {
    const d = fresh();
    expect(check(d, { type: "PEAK_SHAVE" }, null)).toBe("View only");
    expect(resolveViewer(d, "x", { kind: "viewer" }).caps.size).toBe(0);
  });

  it("only the manager (or remote ops) dispatches, acknowledges and manages energy", () => {
    const d = fresh();
    expect(check(d, { type: "AUTO_ASSIGN", on: false }, who(d, "site_manager-0"))).toBeNull();
    expect(check(d, { type: "AUTO_ASSIGN", on: false }, REMOTE)).toBeNull();
    for (const id of ["maintenance-0", "cleaning-0", "charging-0"]) {
      expect(check(d, { type: "AUTO_ASSIGN", on: false }, who(d, id))).toMatch(/^Needs/);
      expect(check(d, { type: "PEAK_SHAVE" }, who(d, id))).toMatch(/^Needs/);
    }
  });

  it("crew can act only within their roles", () => {
    const d = fresh();
    expect(check(d, { type: "REBOOT_CHARGER", chargerId: "C13" }, who(d, "charging-0"))).toBeNull();
    expect(check(d, { type: "REBOOT_CHARGER", chargerId: "C13" }, who(d, "maintenance-1"))).toMatch(/^Needs/);
    expect(check(d, { type: "OPEN_WORK_ORDER", chargerId: "C04" }, who(d, "maintenance-1"))).toBeNull();
    expect(check(d, { type: "OPEN_WORK_ORDER", chargerId: "C04" }, who(d, "cleaning-0"))).toMatch(/^Needs/);
    // cleaning-1 is also qualified as a charging tech, so they can.
    expect(check(d, { type: "OPEN_WORK_ORDER", chargerId: "C04" }, who(d, "cleaning-1"))).toBeNull();
  });

  it("people with several roles get each role's permissions and tasks", () => {
    const d = fresh();
    const caps = staffCaps(d.staff.find((s) => s.id === "maintenance-0")!);
    expect(caps.has("tasks.work.maintenance") && caps.has("tasks.work.charging") && caps.has("chargers.reboot")).toBe(true);
  });

  it("a tech starts and completes their own task; others can't close it", () => {
    let d = act(fresh(), { type: "AUTO_ASSIGN", on: false }, who(fresh(), "site_manager-0"));
    d = run(d, 20); // let auto-assigned work finish so people are free
    const t = d.tasks.find((x) => x.status === "pending" && x.kind === "sensors" && d.cars.find((c) => c.id === x.carId)?.spot.kind !== "queue");
    expect(t).toBeTruthy();
    const cleaner = d.staff.find((s) => s.roles.includes("cleaning") && !d.tasks.some((x) => x.status === "active" && x.assignee === s.id) && !(s.onBreakUntil && s.onBreakUntil > d.clock))!;
    const maint = who(d, "maintenance-1");
    expect(check(d, { type: "START_TASK", taskId: t!.id }, maint)).toMatch(/^Needs/);
    d = act(d, { type: "START_TASK", taskId: t!.id }, who(d, cleaner.id));
    expect(d.tasks.find((x) => x.id === t!.id)!.status).toBe("active");
    expect(check(d, { type: "COMPLETE_TASK", taskId: t!.id }, maint)).toMatch(/assigned tech/);
    expect(check(d, { type: "COMPLETE_TASK", taskId: t!.id }, who(d, "site_manager-0"))).toBeNull();
    d = act(d, { type: "COMPLETE_TASK", taskId: t!.id }, who(d, cleaner.id));
    expect(d.tasks.find((x) => x.id === t!.id)!.status).toBe("done");
    const entry = d.audit.filter((e) => e.target === t!.carId && e.taskKind === "sensors").at(-1)!;
    expect(entry.worker).toBe(cleaner.id);
    expect(entry.actor.id).toBe(cleaner.id);
  });

  it("access: manager edits crew but not other managers, can't grant access management, remote can", () => {
    const d = fresh();
    const mgr = who(d, "site_manager-0");
    expect(check(d, { type: "SET_CAP", staffId: "cleaning-0", cap: "chargers.reboot", mode: "grant" }, mgr)).toBeNull();
    expect(check(d, { type: "SET_CAP", staffId: "cleaning-0", cap: "access.manage", mode: "grant" }, mgr)).toMatch(/remote operations/);
    expect(check(d, { type: "SET_CAP", staffId: "cleaning-0", cap: "access.manage", mode: "grant" }, REMOTE)).toBeNull();
    expect(check(d, { type: "SET_ROLES", staffId: "cleaning-0", roles: ["site_manager"] }, mgr)).toMatch(/remote operations/);
    expect(check(d, { type: "SET_CAP", staffId: "site_manager-0", cap: "alerts.ack", mode: "revoke" }, mgr)).toMatch(/own/);
    expect(check(d, { type: "SET_CAP", staffId: "charging-0", cap: "access.manage", mode: "grant" }, who(d, "charging-0"))).toMatch(/^Needs/);
  });

  it("granted and revoked permissions take effect and are audited", () => {
    const mgr = who(fresh(), "site_manager-0");
    let d = act(fresh(), { type: "SET_CAP", staffId: "cleaning-0", cap: "chargers.reboot", mode: "grant" }, mgr);
    expect(check(d, { type: "REBOOT_CHARGER", chargerId: "C13" }, who(d, "cleaning-0"))).toBeNull();
    d = act(d, { type: "SET_CAP", staffId: "charging-0", cap: "chargers.reboot", mode: "revoke" }, mgr);
    expect(check(d, { type: "REBOOT_CHARGER", chargerId: "C13" }, who(d, "charging-0"))).toMatch(/^Needs/);
    expect(d.audit.filter((e) => e.category === "access")).toHaveLength(2);
  });

  it("charger work order goes requested → in progress → done, by the system", () => {
    let d = act(fresh(), { type: "OPEN_WORK_ORDER", chargerId: "C04" }, who(fresh(), "maintenance-1"));
    const wo = () => d.tasks.find((t) => t.kind === "charger_repair" && t.chargerId === "C04")!;
    expect(wo().status).toBe("pending");
    expect(wo().requestedBy).toBe(d.staff.find((s) => s.id === "maintenance-1")!.name);
    expect(attention(d).find((a) => a.title.startsWith("C04"))!.workOrder?.id).toBe(wo().id);
    d = run(d, 60);
    expect(wo().status).toBe("done");
    expect(d.chargers.find((c) => c.id === "C04")!.health).toBe("ok");
    expect(d.audit.some((e) => e.text.includes("completed charger repair on C04") && e.actor.kind === "system")).toBe(true);
  });

  it("remote reboot closes an open work order for an offline charger", () => {
    const mgr = who(fresh(), "site_manager-0");
    let d = act(fresh(), { type: "OPEN_WORK_ORDER", chargerId: "C13" }, mgr);
    d = act(d, { type: "REBOOT_CHARGER", chargerId: "C13" }, mgr);
    expect(d.tasks.find((t) => t.chargerId === "C13")!.status).toBe("done");
  });
});
