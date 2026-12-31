import { describe, expect, it } from "vitest";
import { appendAction, newDoc, replay, Replayer, rollIfOver, simAt, stampAt, type LoggedAction } from "./shift";
import { END_CLOCK, START_CLOCK, type ActorRef } from "./sim";
import { SITES } from "./sites";

const site = SITES[0];
const T0 = 1_800_000_000_000;
const MGR: ActorRef = { id: "site_manager-0", name: "Mgr", kind: "staff" };
const strip = (x: unknown) => JSON.stringify(x);

describe("shared shift", () => {
  it("maps wall time to depot time and honours speed changes", () => {
    let doc = newDoc(site.id, T0);
    expect(simAt(doc.current, T0)).toBe(START_CLOCK);
    expect(simAt(doc.current, T0 + 60_000)).toBe(START_CLOCK + 30);
    doc = appendAction(site, doc, T0 + 60_000, MGR, { type: "SET_SPEED", scale: 0 }).doc;
    expect(simAt(doc.current, T0 + 10 * 60_000)).toBe(START_CLOCK + 30); // paused
  });

  it("incremental replay with late actions equals replay from scratch", () => {
    const actions: LoggedAction[] = [
      { seq: 1, at: START_CLOCK + 3, wall: 0, actor: MGR, action: { type: "OPEN_WORK_ORDER", chargerId: "C04" } },
      { seq: 2, at: START_CLOCK + 7, wall: 0, actor: MGR, action: { type: "REBOOT_CHARGER", chargerId: "C13" } },
      { seq: 3, at: START_CLOCK + 9, wall: 0, actor: MGR, action: { type: "AUTO_ASSIGN", on: false } },
    ];
    const target = START_CLOCK + 40;
    const scratch = new Replayer(site).sync(actions, target);
    // Incremental: the client runs ahead, then learns about actions stamped in its past.
    const r = new Replayer(site);
    r.sync([], START_CLOCK + 12);
    r.sync(actions.slice(0, 2), START_CLOCK + 20);
    const inc = r.sync(actions, target);
    expect(strip(inc)).toBe(strip(scratch));
  });

  it("stamps actions near the client's clock, never in the far past or before the last action", () => {
    const doc = newDoc(site.id, T0);
    const wall = T0 + 2 * 60_000; // depot clock START+60
    expect(stampAt(doc.current, wall, START_CLOCK + 59.5)).toBe(START_CLOCK + 59.5);
    expect(stampAt(doc.current, wall, START_CLOCK + 10)).toBe(START_CLOCK + 60);
    expect(stampAt(doc.current, wall)).toBe(START_CLOCK + 60);
  });

  it("server rejects actions the persona isn't allowed to take", () => {
    const doc = newDoc(site.id, T0);
    const cleaner: ActorRef = { id: "cleaning-0", name: "C", kind: "staff" };
    const r = appendAction(site, doc, T0 + 30_000, cleaner, { type: "PEAK_SHAVE" });
    expect(r.error).toMatch(/^Needs/);
    expect(r.doc).toBe(doc);
    const ok = appendAction(site, doc, T0 + 30_000, MGR, { type: "OPEN_WORK_ORDER", chargerId: "C04" });
    expect(ok.error).toBeUndefined();
    expect(ok.doc.current.actions).toHaveLength(1);
    const state = replay(site, ok.doc.current, START_CLOCK + 30);
    expect(state.audit.some((e) => e.text.includes("opened a repair work order for C04"))).toBe(true);
  });

  it("archives a finished shift and starts the next", () => {
    const doc = newDoc(site.id, T0);
    const over = T0 + ((END_CLOCK - START_CLOCK) / 30) * 60_000 + 1000;
    const next = rollIfOver(doc, over);
    expect(next.past).toHaveLength(1);
    expect(next.current.startedWall).toBe(over);
    expect(rollIfOver(next, over + 1000)).toBe(next);
  });
});
