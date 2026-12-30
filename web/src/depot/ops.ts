// Site-manager actions and everything derived from depot state (KPIs, alerts, forecasts).
// Pure functions; the page re-derives on every tick so numbers always agree with the state.

import {
  busyTask,
  carOn,
  chargerUsable,
  clockLabel,
  DRAIN,
  minutesToTarget,
  RETURN_SOC,
  ROLE_LABEL,
  siteLoadKw,
  TASK_META,
  touRate,
  type Depot,
  type DepotCar,
  type RoadState,
  type Task,
} from "./sim";

// ---------- actions ----------

export type DepotAction =
  | { type: "ASSIGN"; taskId: string; staffId: string }
  | { type: "AUTO_ASSIGN"; on: boolean }
  | { type: "DISPATCH_CHARGER_TECH"; chargerId: string }
  | { type: "REBOOT_CHARGER"; chargerId: string }
  | { type: "UNPLUG_TO_QUEUE"; carId: string }
  | { type: "PRIORITIZE"; taskId: string }
  | { type: "CLEAR_SAFETY"; id: string }
  | { type: "ACK"; alertId: string }
  | { type: "PEAK_SHAVE" };

export function act(d0: Depot, a: DepotAction): Depot {
  const d = structuredClone(d0);
  const log = (text: string) => d.events.push({ at: d.clock, kind: "action", text });
  const manager = d.staff.find((s) => s.role === "site_manager")?.name ?? "Site manager";
  switch (a.type) {
    case "ASSIGN": {
      const t = d.tasks.find((x) => x.id === a.taskId);
      const s = d.staff.find((x) => x.id === a.staffId);
      if (!t || !s || t.status !== "pending" || TASK_META[t.kind].role !== s.role || busyTask(d, s.id)) return d0;
      const car = d.cars.find((c) => c.id === t.carId);
      if (t.kind === "repair" && car?.spot.kind !== "repair") return d0;
      t.status = "active";
      t.assignee = s.id;
      t.startedAt = d.clock;
      s.onBreakUntil = undefined;
      log(`${manager} assigned ${s.name} to ${TASK_META[t.kind].label.toLowerCase()} on ${t.carId ?? t.chargerId}`);
      return d;
    }
    case "AUTO_ASSIGN":
      d.autoAssign = a.on;
      log(`Auto-assign turned ${a.on ? "on" : "off"}`);
      return d;
    case "DISPATCH_CHARGER_TECH": {
      const ch = d.chargers.find((c) => c.id === a.chargerId);
      if (!ch || ch.health === "ok" || d.tasks.some((t) => t.chargerId === ch.id && t.status !== "done")) return d0;
      d.tasks.push({ id: `T${d.nextId++}`, kind: "charger_repair", chargerId: ch.id, status: "pending", createdAt: d.clock, dueAt: d.clock + TASK_META.charger_repair.slaMin, note: ch.fault });
      log(`${manager} opened a charger repair for ${ch.id}`);
      return d;
    }
    case "REBOOT_CHARGER": {
      const ch = d.chargers.find((c) => c.id === a.chargerId);
      if (!ch || ch.health === "ok") return d0;
      if (ch.health === "offline") {
        ch.health = "ok";
        ch.fault = undefined;
        log(`Remote reboot of ${ch.id} succeeded; back online`);
      } else {
        log(`Remote reboot of ${ch.id} did not clear the fault; needs a technician on site`);
      }
      return d;
    }
    case "UNPLUG_TO_QUEUE": {
      const car = d.cars.find((c) => c.id === a.carId);
      if (!car || car.spot.kind !== "charger") return d0;
      const ch = d.chargers.find((c) => c.id === (car.spot as { id: string }).id);
      if (ch) ch.carId = undefined;
      car.spot = { kind: "queue" };
      const charge = d.tasks.find((t) => t.carId === car.id && t.kind === "charge" && t.status === "active");
      if (charge) charge.status = "pending";
      log(`${car.id} moved off ${ch?.id} to the charger queue`);
      return d;
    }
    case "PRIORITIZE": {
      const t = d.tasks.find((x) => x.id === a.taskId);
      if (!t || t.status !== "pending") return d0;
      t.dueAt = Math.min(t.dueAt, d.clock - 0.1);
      log(`${manager} moved ${TASK_META[t.kind].label.toLowerCase()} on ${t.carId ?? t.chargerId} to the front of the queue`);
      return d;
    }
    case "CLEAR_SAFETY": {
      const s = d.safety.find((x) => x.id === a.id);
      if (!s || s.clearedAt) return d0;
      s.clearedAt = d.clock;
      log(`${manager} confirmed the area is clear: ${s.text}`);
      return d;
    }
    case "ACK":
      if (d.acked.includes(a.alertId)) return d0;
      d.acked.push(a.alertId);
      log(`${manager} acknowledged: ${a.alertId}`);
      return d;
    case "PEAK_SHAVE": {
      let n = 0;
      for (const car of d.cars) {
        if (car.spot.kind === "charger" && car.targetSoc > 80 && car.soc < 80) {
          car.targetSoc = 80;
          n++;
        }
      }
      if (!n) return d0;
      log(`Charge target lowered to 80% for ${n} cars during peak pricing`);
      return d;
    }
  }
}

// ---------- KPIs ----------

export function energyToday(d: Depot) {
  const kwh = d.hourlyKwh.reduce((s, v) => s + v, 0);
  const cost = d.hourlyKwh.reduce((s, v, h) => s + v * touRate(h), 0);
  return { kwh: Math.round(kwh), cost: Math.round(cost) };
}

export function kpis(d: Depot) {
  const work = d.tasks.filter((t) => t.kind !== "charge" && t.kind !== "charger_repair");
  const recent = d.turnarounds.slice(-10);
  return {
    inDepot: d.cars.length,
    charging: d.chargers.filter((c) => c.kw > 0).length,
    ready: d.cars.filter((c) => c.readyAt !== undefined).length,
    queued: d.cars.filter((c) => c.spot.kind === "queue").length,
    loadKw: siteLoadKw(d),
    capKw: d.siteCapKw,
    usableChargers: d.chargers.filter(chargerUsable).length,
    totalChargers: d.chargers.length,
    openTasks: work.filter((t) => t.status !== "done").length,
    doneTasks: work.filter((t) => t.status === "done").length,
    avgTurnaround: Math.round(recent.reduce((s, v) => s + v, 0) / Math.max(1, recent.length)),
    onRoad: d.road.length,
    ...energyToday(d),
  };
}

// ---------- arrivals ----------

// When we expect a car on the road to come back to the depot.
export function projectedReturn(d: Depot, rc: { state: RoadState; soc: number; returnAt?: number }): number {
  if (rc.state === "returning" && rc.returnAt !== undefined) return rc.returnAt;
  const drain = rc.state === "waiting" ? 0.3 : DRAIN[rc.state]; // waiting cars pick up trips soon: blended rate
  return d.clock + Math.max(0, rc.soc - RETURN_SOC) / drain + 12;
}

export const TYPICAL_SESSION_MIN = 45; // arrival to unplug, charging and cleaning in parallel

export interface Bucket {
  start: number;
  in_trip: number;
  waiting: number;
  returning: number;
  freeStalls: number; // forecast free usable chargers at the start of the bucket (before its arrivals)
  shortfall: number; // arrivals in this bucket forecast to wait more than 10 min for a charger
}

export function arrivalProfile(d: Depot, horizon = 180, size = 15): { buckets: Bucket[]; later: number } {
  const n = Math.ceil(horizon / size);
  const buckets: Bucket[] = Array.from({ length: n }, (_, i) => ({ start: d.clock + i * size, in_trip: 0, waiting: 0, returning: 0, freeStalls: 0, shortfall: 0 }));
  let later = 0;
  const arrivals: { at: number; b: number }[] = [];
  for (const rc of d.road) {
    const at = projectedReturn(d, rc);
    const i = Math.floor((at - d.clock) / size);
    if (i >= n) {
      later++;
      continue;
    }
    const b = buckets[Math.max(0, i)];
    if (rc.state === "returning") b.returning++;
    else if (rc.state === "waiting") b.waiting++;
    else b.in_trip++; // in trip or driving to a pickup: both carrying (or about to carry) a rider
    arrivals.push({ at, b: Math.max(0, i) });
  }
  // Queue forecast: each usable charger frees when its car is done, then takes the next car
  // (queue first, then arrivals in order) for a typical session. Arrivals that would wait
  // more than 10 minutes count as a shortfall in their bucket.
  const freeAt = d.chargers.filter(chargerUsable).map((c) => {
    const car = carOn(d, c.id);
    return car ? d.clock + estimateRemaining(d, car) : d.clock;
  });
  const take = (at: number) => {
    let k = 0;
    for (let j = 1; j < freeAt.length; j++) if (freeAt[j] < freeAt[k]) k = j;
    if (k >= freeAt.length) return Infinity;
    const start = Math.max(at, freeAt[k]);
    freeAt[k] = start + TYPICAL_SESSION_MIN;
    return start;
  };
  d.cars.filter((c) => c.spot.kind === "queue").forEach(() => take(d.clock));
  arrivals.sort((x, y) => x.at - y.at);
  for (const b of buckets) b.freeStalls = freeAt.filter((t) => t <= b.start).length;
  for (const a of arrivals) if (take(a.at) - a.at > 10) buckets[a.b].shortfall++;
  return { buckets, later };
}

// Minutes until a car could leave its charger: charging and the longest remaining task.
export function estimateRemaining(d: Depot, car: DepotCar): number {
  const ch = car.spot.kind === "charger" ? d.chargers.find((c) => c.id === (car.spot as { id: string }).id) : undefined;
  const charge = car.soc >= car.targetSoc ? 0 : minutesToTarget(car, ch);
  const work = d.tasks
    .filter((t) => t.carId === car.id && t.status !== "done" && t.kind !== "charge")
    .reduce((s, t) => s + (t.status === "active" && t.startedAt !== undefined ? Math.max(0, t.startedAt + TASK_META[t.kind].minutes - d.clock) : TASK_META[t.kind].minutes + 5), 0);
  if (!Number.isFinite(charge)) return Infinity; // stuck on a charger that can't deliver power
  return Math.min(600, Math.max(charge, work));
}

// ---------- attention ----------

export type Severity = "critical" | "high" | "medium";
export interface Alert {
  id: string;
  severity: Severity;
  area: "Safety" | "Charging" | "Tasks" | "Energy" | "Capacity" | "Lost & found";
  title: string;
  detail: string;
  actions: { label: string; action: DepotAction }[];
}

const SEV_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2 };

export function attention(d: Depot): Alert[] {
  const out: Alert[] = [];
  const openRepair = (id: string) => d.tasks.some((t) => t.chargerId === id && t.status !== "done");

  for (const s of d.safety.filter((x) => !x.clearedAt)) {
    out.push({
      id: s.id,
      severity: "critical",
      area: "Safety",
      title: s.text,
      detail: `Camera ${s.camera} at ${clockLabel(s.at)}. Autonomous moves in that row are paused until someone confirms the lane is clear.`,
      actions: [{ label: "Confirm area clear", action: { type: "CLEAR_SAFETY", id: s.id } }],
    });
  }

  for (const c of d.chargers) {
    if (c.health === "ok") continue;
    const car = carOn(d, c.id);
    const repairing = openRepair(c.id);
    const actions: Alert["actions"] = [];
    if (c.health === "offline") actions.push({ label: "Remote reboot", action: { type: "REBOOT_CHARGER", chargerId: c.id } });
    if (!repairing) actions.push({ label: "Dispatch charging tech", action: { type: "DISPATCH_CHARGER_TECH", chargerId: c.id } });
    if (car && c.health !== "derated") actions.push({ label: `Move ${car.id} to queue`, action: { type: "UNPLUG_TO_QUEUE", carId: car.id } });
    const stuck = car && c.health !== "derated";
    out.push({
      id: `charger-${c.id}-${c.health}`,
      severity: stuck ? "critical" : c.health === "derated" ? "medium" : "high",
      area: "Charging",
      title: stuck ? `${c.id} ${c.health} with ${car!.id} plugged in (${Math.round(car!.soc)}%)` : `${c.id} ${c.health === "derated" ? "running at half power" : c.health}`,
      detail: `${c.fault ?? ""}${repairing ? " · Charger repair is open." : ""}`,
      actions,
    });
  }

  const queued = d.cars.filter((c) => c.spot.kind === "queue");
  const longWait = queued.filter((c) => d.clock - c.arrivedAt >= 10);
  if (longWait.length) {
    out.push({
      id: `queue-${longWait.map((c) => c.id).join(",")}`,
      severity: "high",
      area: "Capacity",
      title: `${longWait.length} car${longWait.length > 1 ? "s" : ""} waiting over 10 min for a charger`,
      detail: longWait.map((c) => `${c.id} (${Math.round(c.soc)}%, ${Math.round(d.clock - c.arrivedAt)} min)`).join(", "),
      actions: [],
    });
  }

  const { buckets } = arrivalProfile(d);
  const short = buckets.find((b) => b.shortfall > 0 && b.start > d.clock);
  if (short) {
    out.push({
      id: `shortfall-${Math.floor(short.start / 15)}`,
      severity: "high",
      area: "Capacity",
      title: `Charger shortfall forecast by ${clockLabel(short.start + 15)}`,
      detail: `${short.shortfall} arriving car${short.shortfall > 1 ? "s" : ""} would wait for a stall. Clearing faulted chargers or lowering charge targets frees capacity.`,
      actions: [{ label: "Acknowledge", action: { type: "ACK", alertId: `shortfall-${Math.floor(short.start / 15)}` } }],
    });
  }

  const overdue = d.tasks.filter((t) => t.status !== "done" && t.kind !== "charge" && t.dueAt < d.clock).sort((a, b) => a.dueAt - b.dueAt);
  for (const t of overdue.slice(0, 4)) {
    const free = d.staff.filter((s) => TASK_META[t.kind].role === s.role && !busyTask(d, s.id));
    out.push({
      id: `overdue-${t.id}`,
      severity: "high",
      area: "Tasks",
      title: `${TASK_META[t.kind].label} on ${t.carId ?? t.chargerId} is ${Math.round(d.clock - t.dueAt)} min past SLA`,
      detail: t.status === "active" ? `In progress with ${d.staff.find((s) => s.id === t.assignee)?.name}.` : free.length ? `${free.map((s) => s.name).join(", ")} available.` : `No ${ROLE_LABEL[TASK_META[t.kind].role ?? "maintenance"].toLowerCase()} free right now.`,
      actions:
        t.status === "pending"
          ? free.length
            ? [{ label: `Assign ${free[0].name.split(" ")[0]}`, action: { type: "ASSIGN", taskId: t.id, staffId: free[0].id } }]
            : [{ label: "Move to front", action: { type: "PRIORITIZE", taskId: t.id } }]
          : [],
    });
  }

  const load = siteLoadKw(d);
  if (load >= d.siteCapKw * 0.95) {
    out.push({
      id: `cap-${Math.floor(d.clock / 30)}`,
      severity: "medium",
      area: "Energy",
      title: `Site load ${Math.round(load)} kW, at the ${d.siteCapKw} kW grid limit`,
      detail: "Load management is sharing power across chargers, so every car charges slower.",
      actions: [{ label: "Acknowledge", action: { type: "ACK", alertId: `cap-${Math.floor(d.clock / 30)}` } }],
    });
  }
  const hour = Math.floor(d.clock / 60) % 24;
  const shaveable = d.cars.filter((c) => c.spot.kind === "charger" && c.targetSoc > 80 && c.soc < 80 && c.soc >= 55).length;
  if (touRate(hour) >= 0.49 && shaveable >= 2) {
    out.push({
      id: `peak-${hour}`,
      severity: "medium",
      area: "Energy",
      title: `Peak rate ($${touRate(hour).toFixed(2)}/kWh) until 9:00 PM`,
      detail: `${shaveable} cars could stop at 80% and top up after 9 PM. That frees chargers sooner and cuts peak energy.`,
      actions: [{ label: "Cap at 80% during peak", action: { type: "PEAK_SHAVE" } }],
    });
  }

  for (const t of d.tasks.filter((x) => x.note?.startsWith("Cabin camera"))) {
    out.push({
      id: `note-${t.id}`,
      severity: "medium",
      area: "Lost & found",
      title: `${t.carId}: ${t.note!.replace("Cabin camera: ", "")}`,
      detail: `Attached to ${TASK_META[t.kind].label.toLowerCase()} (${t.status}).`,
      actions: [{ label: "Acknowledge", action: { type: "ACK", alertId: `note-${t.id}` } }],
    });
  }

  return out.filter((a) => !d.acked.includes(a.id)).sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
}

// ---------- per-car view ----------

export function carRows(d: Depot) {
  const order = { queue: 0, repair: 1, charger: 2, parking: 3 } as const;
  return [...d.cars]
    .sort((a, b) => order[a.spot.kind] - order[b.spot.kind] || a.arrivedAt - b.arrivedAt)
    .map((car) => {
      const tasks = d.tasks.filter((t) => t.carId === car.id);
      return {
        car,
        tasks,
        done: tasks.filter((t) => t.status === "done").length,
        etaReady: car.readyAt !== undefined ? 0 : estimateRemaining(d, car),
      };
    });
}

export function staffRows(d: Depot) {
  return d.staff.map((s) => {
    const t = busyTask(d, s.id);
    return { staff: s, task: t as Task | undefined, onBreak: !!(s.onBreakUntil && s.onBreakUntil > d.clock) };
  });
}
