// Site-manager actions and everything derived from depot state (KPIs, alerts, forecasts).
// Pure functions; the page re-derives on every tick so numbers always agree with the state.

import { actorCaps, CAP_META, ROLE_NAMES, ROLE_ORDER, rolesWith } from "./perms";
import {
  audit,
  available,
  busyTask,
  finishTask,
  qualified,
  startTask,
  SYSTEM,
  taskTarget,
  workable,
  workCap,
  type ActorRef,
  type AuditCategory,
  type AuditEntry,
  type Cap,
  type Role,
  carOn,
  chargerUsable,
  clockLabel,
  DRAIN,
  minutesToTarget,
  onBreak,
  RETURN_SOC,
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
  | { type: "START_TASK"; taskId: string }
  | { type: "COMPLETE_TASK"; taskId: string }
  | { type: "AUTO_ASSIGN"; on: boolean }
  | { type: "OPEN_WORK_ORDER"; chargerId: string }
  | { type: "REBOOT_CHARGER"; chargerId: string }
  | { type: "UNPLUG_TO_QUEUE"; carId: string }
  | { type: "PRIORITIZE"; taskId: string }
  | { type: "CLEAR_SAFETY"; id: string }
  | { type: "ACK"; alertId: string; title?: string }
  | { type: "PEAK_SHAVE" }
  | { type: "SET_ROLES"; staffId: string; roles: Role[] }
  | { type: "SET_CAP"; staffId: string; cap: Cap; mode: "grant" | "revoke" | "default" }
  | { type: "SET_SPEED"; scale: number }; // changes the shared shift clock; a no-op in the sim itself

const NEEDS: Record<DepotAction["type"], Cap | null> = {
  ASSIGN: "tasks.dispatch",
  START_TASK: null, // depends on the task
  COMPLETE_TASK: null,
  AUTO_ASSIGN: "tasks.dispatch",
  OPEN_WORK_ORDER: "chargers.workorder",
  REBOOT_CHARGER: "chargers.reboot",
  UNPLUG_TO_QUEUE: "cars.move",
  PRIORITIZE: "tasks.dispatch",
  CLEAR_SAFETY: "safety.clear",
  ACK: "alerts.ack",
  PEAK_SHAVE: "energy.manage",
  SET_ROLES: "access.manage",
  SET_CAP: "access.manage",
  SET_SPEED: "sim.control",
};

const lacks = (cap: Cap) => `Needs “${CAP_META[cap].label}” (${rolesWith(cap)})`;

// Why `actor` can't do `a` right now, or null if they can.
export function check(d: Depot, a: DepotAction, actor: ActorRef | null): string | null {
  if (!actor) return "View only";
  const caps = actorCaps(d, actor);
  const need = NEEDS[a.type];
  if (need && !caps.has(need)) return lacks(need);
  const task = "taskId" in a ? d.tasks.find((t) => t.id === a.taskId) : undefined;
  switch (a.type) {
    case "ASSIGN": {
      const s = d.staff.find((x) => x.id === a.staffId);
      if (!task || task.status !== "pending") return "Task isn't waiting";
      if (!s || !qualified(s, task.kind) || s.revokes.includes(workCap(task.kind))) return `${s?.name ?? "They"} isn't qualified`;
      if (!available(d, s)) return `${s.name} is busy`;
      if (!workable(d, task)) return task.kind === "repair" ? "Car isn't on a repair lift yet" : "Car isn't ready for this";
      return null;
    }
    case "START_TASK": {
      if (!task || task.status !== "pending") return "Task isn't waiting";
      const cap = workCap(task.kind);
      if (actor.kind !== "staff") return "Only crew on site can start work";
      if (!caps.has(cap)) return lacks(cap);
      const s = d.staff.find((x) => x.id === actor.id)!;
      if (busyTask(d, s.id)) return "Finish your current task first";
      if (!workable(d, task)) return task.kind === "repair" ? "Car isn't on a repair lift yet" : "Car isn't ready for this";
      return null;
    }
    case "COMPLETE_TASK": {
      if (!task || task.status !== "active" || task.kind === "charge") return "Task isn't in progress";
      if (caps.has("tasks.dispatch")) return null;
      if (task.assignee === actor.id && caps.has(workCap(task.kind))) return null;
      return task.assignee === actor.id ? lacks(workCap(task.kind)) : "Only the assigned tech or a dispatcher can close it";
    }
    case "OPEN_WORK_ORDER": {
      const ch = d.chargers.find((c) => c.id === a.chargerId);
      if (!ch || ch.health === "ok") return "Charger is healthy";
      if (d.tasks.some((t) => t.chargerId === ch.id && t.status !== "done")) return "A work order is already open";
      return null;
    }
    case "REBOOT_CHARGER": {
      const ch = d.chargers.find((c) => c.id === a.chargerId);
      return !ch || ch.health === "ok" ? "Charger is healthy" : null;
    }
    case "UNPLUG_TO_QUEUE": {
      const car = d.cars.find((c) => c.id === a.carId);
      return !car || car.spot.kind !== "charger" ? "Car isn't on a charger" : null;
    }
    case "PRIORITIZE":
      return !task || task.status !== "pending" ? "Task isn't waiting" : null;
    case "CLEAR_SAFETY": {
      const s = d.safety.find((x) => x.id === a.id);
      return !s || s.clearedAt ? "Already cleared" : null;
    }
    case "ACK":
      return d.acked.includes(a.alertId) ? "Already acknowledged" : null;
    case "PEAK_SHAVE":
      return d.cars.some((c) => c.spot.kind === "charger" && c.targetSoc > 80 && c.soc < 80) ? null : "No cars to cap";
    case "SET_ROLES":
    case "SET_CAP": {
      const s = d.staff.find((x) => x.id === a.staffId);
      if (!s) return "Unknown person";
      const remote = actor.kind === "remote";
      if (!remote && s.roles.includes("site_manager") && s.id !== actor.id) return "Only remote operations can change another depot manager";
      if (a.type === "SET_ROLES") {
        if (!a.roles.length) return "Keep at least one role";
        if (!remote && a.roles.includes("site_manager") !== s.roles.includes("site_manager")) return "Only remote operations can make or remove a depot manager";
        return null;
      }
      if (a.cap === "access.manage" && !remote) return "Only remote operations can change access management";
      if (!remote && s.id === actor.id) return "You can't change your own permissions";
      return null;
    }
    case "AUTO_ASSIGN":
    case "SET_SPEED":
      return null;
  }
}

export function act(d0: Depot, a: DepotAction, actor: ActorRef | null): Depot {
  if (check(d0, a, actor)) return d0;
  const by = actor!;
  const d = structuredClone(d0);
  const log = (category: AuditCategory, text: string, extra: Partial<AuditEntry> = {}) => {
    d.events.push({ at: d.clock, kind: "action", text });
    audit(d, { actor: by, category, text, ...extra });
  };
  const task = "taskId" in a ? d.tasks.find((t) => t.id === a.taskId) : undefined;
  switch (a.type) {
    case "ASSIGN":
      startTask(d, task!, d.staff.find((x) => x.id === a.staffId)!, by);
      return d;
    case "START_TASK":
      startTask(d, task!, d.staff.find((x) => x.id === by.id)!, by);
      return d;
    case "COMPLETE_TASK":
      finishTask(d, task!, by);
      return d;
    case "AUTO_ASSIGN":
      d.autoAssign = a.on;
      log("task", `${by.name} turned auto-assign ${a.on ? "on" : "off"}`);
      return d;
    case "OPEN_WORK_ORDER": {
      const ch = d.chargers.find((c) => c.id === a.chargerId)!;
      d.tasks.push({ id: `T${d.nextId++}`, kind: "charger_repair", chargerId: ch.id, status: "pending", createdAt: d.clock, dueAt: d.clock + TASK_META.charger_repair.slaMin, note: ch.fault, requestedBy: by.name });
      log("charger", `${by.name} opened a repair work order for ${ch.id}`, { target: ch.id, taskKind: "charger_repair" });
      return d;
    }
    case "REBOOT_CHARGER": {
      const ch = d.chargers.find((c) => c.id === a.chargerId)!;
      if (ch.health === "offline") {
        ch.health = "ok";
        ch.fault = undefined;
        log("charger", `${by.name} remotely rebooted ${ch.id}: back online`, { target: ch.id });
        const wo = d.tasks.find((t) => t.chargerId === ch.id && t.status !== "done");
        if (wo) {
          if (wo.status === "pending") wo.assignee = undefined;
          wo.status = "active";
          wo.startedAt ??= d.clock;
          finishTask(d, wo, SYSTEM);
        }
      } else {
        log("charger", `${by.name} remotely rebooted ${ch.id}: fault not cleared, needs a technician on site`, { target: ch.id });
      }
      return d;
    }
    case "UNPLUG_TO_QUEUE": {
      const car = d.cars.find((c) => c.id === a.carId)!;
      const ch = d.chargers.find((c) => c.id === (car.spot as { id: string }).id);
      if (ch) ch.carId = undefined;
      car.spot = { kind: "queue" };
      const charge = d.tasks.find((t) => t.carId === car.id && t.kind === "charge" && t.status === "active");
      if (charge) charge.status = "pending";
      log("car", `${by.name} moved ${car.id} off ${ch?.id} to the charger queue`, { target: car.id });
      return d;
    }
    case "PRIORITIZE":
      task!.dueAt = Math.min(task!.dueAt, d.clock - 0.1);
      log("task", `${by.name} moved ${TASK_META[task!.kind].label.toLowerCase()} on ${taskTarget(task!)} to the front of the queue`, { taskKind: task!.kind, target: taskTarget(task!) });
      return d;
    case "CLEAR_SAFETY": {
      const s = d.safety.find((x) => x.id === a.id)!;
      s.clearedAt = d.clock;
      s.clearedBy = by.name;
      log("safety", `${by.name} confirmed the lane is clear; autonomous moves resumed`, { target: "charging bay" });
      return d;
    }
    case "ACK":
      d.acked.push(a.alertId);
      log("alert", `${by.name} acknowledged: ${a.title ?? a.alertId}`);
      return d;
    case "PEAK_SHAVE": {
      let n = 0;
      for (const car of d.cars) {
        if (car.spot.kind === "charger" && car.targetSoc > 80 && car.soc < 80) {
          car.targetSoc = 80;
          n++;
        }
      }
      log("energy", `${by.name} capped charging at 80% for ${n} cars during peak pricing`);
      return d;
    }
    case "SET_ROLES": {
      const s = d.staff.find((x) => x.id === a.staffId)!;
      const before = s.roles.map((r) => ROLE_NAMES[r]).join(", ");
      s.roles = ROLE_ORDER.filter((r) => a.roles.includes(r));
      log("access", `${by.name} changed ${s.name}'s roles: ${before} → ${s.roles.map((r) => ROLE_NAMES[r]).join(", ")}`, { target: s.id });
      return d;
    }
    case "SET_CAP": {
      const s = d.staff.find((x) => x.id === a.staffId)!;
      s.grants = s.grants.filter((c) => c !== a.cap);
      s.revokes = s.revokes.filter((c) => c !== a.cap);
      if (a.mode === "grant") s.grants.push(a.cap);
      if (a.mode === "revoke") s.revokes.push(a.cap);
      const verb = a.mode === "grant" ? "granted" : a.mode === "revoke" ? "revoked" : "reset to role default:";
      log("access", `${by.name} ${verb} “${CAP_META[a.cap].label}” ${a.mode === "default" ? "for" : a.mode === "grant" ? "to" : "from"} ${s.name}`, { target: s.id });
      return d;
    }
    case "SET_SPEED":
      log("sim", `${by.name} set the demo speed to ${a.scale === 0 ? "paused" : `${a.scale}×`}`);
      return d;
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
  workOrder?: Task; // charger alerts: the open repair work order, if any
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
    const workOrder = d.tasks.find((t) => t.chargerId === c.id && t.status !== "done");
    const actions: Alert["actions"] = [];
    if (c.health === "offline") actions.push({ label: "Remote reboot", action: { type: "REBOOT_CHARGER", chargerId: c.id } });
    if (!repairing) actions.push({ label: "Open repair work order", action: { type: "OPEN_WORK_ORDER", chargerId: c.id } });
    if (car && c.health !== "derated") actions.push({ label: `Move ${car.id} to queue`, action: { type: "UNPLUG_TO_QUEUE", carId: car.id } });
    const stuck = car && c.health !== "derated";
    out.push({
      id: `charger-${c.id}-${c.health}`,
      severity: stuck ? "critical" : c.health === "derated" ? "medium" : "high",
      area: "Charging",
      title: stuck ? `${c.id} ${c.health} with ${car!.id} plugged in (${Math.round(car!.soc)}%)` : `${c.id} ${c.health === "derated" ? "running at half power" : c.health}`,
      detail: c.fault ?? "",
      actions,
      workOrder,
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
      actions: [{ label: "Acknowledge", action: { type: "ACK", alertId: `shortfall-${Math.floor(short.start / 15)}`, title: `charger shortfall forecast by ${clockLabel(short.start + 15)}` } }],
    });
  }

  const overdue = d.tasks.filter((t) => t.status !== "done" && t.kind !== "charge" && t.dueAt < d.clock).sort((a, b) => a.dueAt - b.dueAt);
  for (const t of overdue.slice(0, 4)) {
    const free = d.staff.filter((s) => qualified(s, t.kind) && available(d, s));
    out.push({
      id: `overdue-${t.id}`,
      severity: "high",
      area: "Tasks",
      title: `${TASK_META[t.kind].label} on ${t.carId ?? t.chargerId} is ${Math.round(d.clock - t.dueAt)} min past SLA`,
      detail: t.status === "active" ? `In progress with ${d.staff.find((s) => s.id === t.assignee)?.name}.` : free.length ? `${free.map((s) => s.name).join(", ")} available.` : `No ${ROLE_NAMES[TASK_META[t.kind].role ?? "maintenance"].toLowerCase()} free right now.`,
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
      actions: [{ label: "Acknowledge", action: { type: "ACK", alertId: `cap-${Math.floor(d.clock / 30)}`, title: "site at its grid limit" } }],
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
      actions: [{ label: "Acknowledge", action: { type: "ACK", alertId: `note-${t.id}`, title: `${t.carId}: ${t.note!.replace("Cabin camera: ", "")}` } }],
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
    return { staff: s, task: t as Task | undefined, onBreak: onBreak(d, s) };
  });
}
