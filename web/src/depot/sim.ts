// Depot operations simulation. Everything here is synthetic and deterministic:
// the same seed and the same sequence of actions always give the same depot.
// Pure functions only; the page drives it with step() on a timer.

export type ChargerHealth = "ok" | "derated" | "faulted" | "offline";
export type TaskKind = "charge" | "sensors" | "interior" | "exterior" | "inspection" | "repair" | "charger_repair";
export type Role = "site_manager" | "maintenance" | "cleaning" | "charging";
export type TaskStatus = "pending" | "active" | "done";
export type RoadState = "in_trip" | "to_pickup" | "waiting" | "returning";

export interface Charger {
  id: string;
  ratedKw: number;
  health: ChargerHealth;
  fault?: string;
  uptimePct: number; // last 7 days
  tempC: number;
  carId?: string;
  kw: number; // power delivered right now
}

export interface Task {
  id: string;
  kind: TaskKind;
  carId?: string;
  chargerId?: string;
  status: TaskStatus;
  assignee?: string;
  createdAt: number; // depot clock, minutes since midnight
  dueAt: number;
  startedAt?: number;
  doneAt?: number;
  note?: string;
  requestedBy?: string; // work orders: who opened it
}

export type Spot = { kind: "charger"; id: string } | { kind: "repair"; id: string } | { kind: "queue" } | { kind: "parking" };

export interface DepotCar {
  id: string;
  soc: number; // percent
  targetSoc: number;
  arrivedAt: number;
  spot: Spot;
  fault?: string;
  readyAt?: number;
}

export interface RoadCar {
  id: string;
  state: RoadState;
  soc: number;
  returnAt?: number; // set once the car has been told to come back
  reason?: string;
}

// Things a person can be allowed to do. Roles give defaults; the depot manager can grant or revoke.
export type Cap =
  | "tasks.dispatch" // assign anyone, reprioritize, auto-assign, close anyone's task
  | "tasks.work.maintenance" // start / complete own repairs and inspections
  | "tasks.work.charging" // start / complete own charger repairs
  | "tasks.work.cleaning" // start / complete own cleaning tasks
  | "chargers.workorder" // open a charger repair work order
  | "chargers.reboot"
  | "cars.move" // move a car off a charger
  | "safety.clear"
  | "alerts.ack"
  | "energy.manage"
  | "access.manage"
  | "sim.control"; // demo: pause / speed up the shift

export interface Staff {
  id: string;
  name: string;
  roles: Role[]; // qualifications; a person can hold several
  grants: Cap[];
  revokes: Cap[];
  shift: string;
  onBreakUntil?: number;
}

export interface ActorRef {
  id: string;
  name: string;
  kind: "staff" | "remote" | "system";
}
export const SYSTEM: ActorRef = { id: "system", name: "System", kind: "system" };

export type AuditCategory = "task" | "charger" | "car" | "safety" | "alert" | "energy" | "access" | "sim";
export interface AuditEntry {
  n: number;
  at: number; // depot clock
  actor: ActorRef; // who acted (for a completed task: who marked it done, or the system)
  category: AuditCategory;
  text: string;
  worker?: string; // staff id who did the work, for task entries
  taskKind?: TaskKind;
  target?: string; // car or charger id
}

export interface DepotEvent {
  at: number;
  text: string;
  kind: "arrival" | "departure" | "task" | "charger" | "safety" | "action";
}

export interface SafetyEvent {
  id: string;
  camera: CameraId;
  at: number;
  text: string;
  clearedAt?: number;
  clearedBy?: string;
}

export type CameraId = "charging" | "repair" | "entrance" | "exit";

export interface Depot {
  name: string;
  seed: number;
  clock: number;
  siteCapKw: number;
  chargers: Charger[];
  repairBays: string[];
  cars: DepotCar[];
  road: RoadCar[];
  tasks: Task[];
  staff: Staff[];
  hourlyKwh: number[]; // index = hour of day, today
  peakKw: number;
  autoAssign: boolean;
  acked: string[];
  safety: SafetyEvent[];
  events: DepotEvent[];
  turnarounds: number[]; // minutes from arrival to ready, most recent last
  arrivals: { id: string; at: number }[];
  departures: { id: string; at: number }[];
  nextId: number;
  safetyAt: number; // when the scripted camera safety event fires
  audit: AuditEntry[];
}

export const BATTERY_KWH = 82;
export const BUILDING_KW = 35; // lights, compressors, wash bay
export const RETURN_SOC = 22; // cars head home below this
export const DRAIN = { in_trip: 0.42, to_pickup: 0.36, waiting: 0.06, returning: 0.3 } as const; // % per minute

export const TASK_META: Record<TaskKind, { label: string; minutes: number; role?: Role; slaMin: number }> = {
  charge: { label: "Charge", minutes: 0, slaMin: 90 },
  sensors: { label: "Sensor clean", minutes: 6, role: "cleaning", slaMin: 30 },
  interior: { label: "Interior clean", minutes: 12, role: "cleaning", slaMin: 45 },
  exterior: { label: "Exterior wash", minutes: 10, role: "cleaning", slaMin: 60 },
  inspection: { label: "Inspection", minutes: 8, role: "maintenance", slaMin: 45 },
  repair: { label: "Repair", minutes: 35, role: "maintenance", slaMin: 120 },
  charger_repair: { label: "Charger repair", minutes: 20, role: "charging", slaMin: 30 },
};

export const ROLE_LABEL: Record<Role, string> = {
  site_manager: "Site manager",
  maintenance: "Maintenance tech",
  cleaning: "Cleaning tech",
  charging: "Charging tech",
};

// Illustrative time-of-use rates ($/kWh), not a real tariff.
export function touRate(hour: number): number {
  if (hour >= 16 && hour < 21) return 0.49;
  if (hour >= 0 && hour < 6) return 0.19;
  return 0.31;
}
export function touBand(hour: number): "peak" | "off_peak" | "mid" {
  const r = touRate(hour);
  return r >= 0.49 ? "peak" : r <= 0.19 ? "off_peak" : "mid";
}

export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function clockLabel(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${ap}`;
}

// ---------- charging ----------

// DC fast charging tapers above 80%.
export function chargeKw(soc: number, ratedKw: number, health: ChargerHealth): number {
  if (health === "faulted" || health === "offline") return 0;
  const rated = health === "derated" ? ratedKw / 2 : ratedKw;
  const taper = soc < 80 ? 1 : Math.max(0.12, (100 - soc) / 20);
  return rated * taper;
}

// Minutes until a car reaches its target on its charger (ignores the site cap).
export function minutesToTarget(car: DepotCar, charger: Charger | undefined): number {
  if (!charger || car.soc >= car.targetSoc) return 0;
  const kw = chargeKw(car.soc, charger.ratedKw, charger.health);
  if (kw <= 0) return Infinity;
  let soc = car.soc;
  let min = 0;
  while (soc < car.targetSoc && min < 600) {
    soc += (chargeKw(soc, charger.ratedKw, charger.health) / 60 / BATTERY_KWH) * 100;
    min++;
  }
  return min;
}

// ---------- initial state ----------

const NAMES: Record<Role, string[]> = {
  site_manager: ["Dana Ortiz", "Morgan Chen", "Riley Adebayo"],
  maintenance: ["Marcus Lee", "Priya Natarajan", "Elena Petrova", "Kwame Mensah"],
  cleaning: ["Sam Rivera", "Ana Lopes", "Jo Kim", "Luis Ferreira", "Mei Tanaka"],
  charging: ["Theo Grant", "Nadia Haddad"],
};

const CAR_FAULTS = ["BRK-220 Brake pad wear above 80%", "TPM-011 Low tire pressure (rear-right)", "CAM-108 Rear camera lens obstruction", "RDR-031 Front radar calibration drift"];
const CHARGER_FAULTS = {
  faulted: "GFI-12 Ground fault on connector — session stopped",
  derated: "Cable over-temperature — derated to half power",
  offline: "No network heartbeat — charger unreachable",
};

export interface DepotOptions {
  startClock?: number;
  // Charger index -> starting problem. Default: C04 ground fault, C09 derated, C13 offline.
  faults?: Partial<Record<number, "faulted" | "derated" | "offline">>;
}
export const START_CLOCK = 17 * 60 + 10;
export const END_CLOCK = 23 * 60 + 30;

export function createDepot(name: string, seed: number, opts: DepotOptions = {}): Depot {
  const startClock = opts.startClock ?? START_CLOCK;
  const faults = opts.faults ?? { 3: "faulted", 8: "derated", 12: "offline" };
  const rand = mulberry32(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
  const prefix = name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  let n = 100 + Math.floor(rand() * 50);
  const nextCar = () => `${prefix}-${n++}`;

  const chargers: Charger[] = Array.from({ length: 14 }, (_, i) => ({
    id: `C${String(i + 1).padStart(2, "0")}`,
    ratedKw: i < 10 ? 150 : 62.5,
    health: "ok" as ChargerHealth,
    uptimePct: r1(97 + rand() * 2.8),
    tempC: Math.round(28 + rand() * 6),
    kw: 0,
  }));
  for (const [i, h] of Object.entries(faults)) {
    const c = chargers[Number(i)];
    if (!c || !h) continue;
    chargers[Number(i)] = { ...c, health: h, fault: CHARGER_FAULTS[h], uptimePct: h === "derated" ? c.uptimePct : h === "faulted" ? 88.4 : 91.2, tempC: h === "derated" ? 61 : c.tempC };
  }
  const offline = new Set(Object.entries(faults).filter(([, h]) => h === "offline").map(([i]) => Number(i)));
  const groundFault = Object.entries(faults).find(([, h]) => h === "faulted")?.[0];

  const cars: DepotCar[] = [];
  const tasks: Task[] = [];
  let tid = 1;
  const addTask = (kind: TaskKind, carId: string | undefined, createdAt: number, extra: Partial<Task> = {}) => {
    tasks.push({ id: `T${tid++}`, kind, carId, status: "pending", createdAt, dueAt: createdAt + TASK_META[kind].slaMin, ...extra });
  };

  // Cars already on chargers (offline chargers stay empty; C14 is left free for the queue).
  const plugged = chargers.map((_, i) => i).filter((i) => i < 12 && !offline.has(i));
  plugged.forEach((ci, k) => {
    const id = nextCar();
    const arrivedAt = startClock - 8 - Math.floor(rand() * 70);
    const soc = r1(String(ci) === groundFault ? 34 : 18 + rand() * 70);
    cars.push({ id, soc, targetSoc: 90, arrivedAt, spot: { kind: "charger", id: chargers[ci].id } });
    chargers[ci].carId = id;
    addTask("charge", id, arrivedAt, { status: "active", startedAt: arrivedAt });
    const cleanDone = arrivedAt < startClock - 35 || rand() < 0.4;
    addTask("sensors", id, arrivedAt, cleanDone ? { status: "done", doneAt: arrivedAt + 9 } : {});
    addTask("interior", id, arrivedAt, cleanDone && rand() < 0.7 ? { status: "done", doneAt: arrivedAt + 20 } : {});
    if (k % 3 === 0) addTask("exterior", id, arrivedAt);
    if (k % 4 === 1) addTask("inspection", id, arrivedAt);
  });
  // Lost item and a spill flagged by the cabin camera.
  const lost = tasks.find((t) => t.kind === "interior" && t.status === "pending");
  if (lost) lost.note = "Cabin camera: item left on rear seat (umbrella). Log in lost & found.";
  const spill = tasks.filter((t) => t.kind === "interior" && t.status === "pending")[1];
  if (spill) spill.note = "Cabin camera: drink spill, rear-left seat.";

  // Two cars in the repair bays with faults.
  ["R1", "R2"].forEach((bay, i) => {
    const id = nextCar();
    const arrivedAt = startClock - 40 - i * 25;
    cars.push({ id, soc: r1(40 + rand() * 30), targetSoc: 90, arrivedAt, spot: { kind: "repair", id: bay }, fault: CAR_FAULTS[i] });
    addTask("repair", id, arrivedAt, i === 0 ? { note: CAR_FAULTS[i] } : { note: CAR_FAULTS[i] });
    addTask("charge", id, arrivedAt);
  });
  // One car waiting for a charger.
  {
    const id = nextCar();
    const arrivedAt = startClock - 9;
    cars.push({ id, soc: 14.5, targetSoc: 90, arrivedAt, spot: { kind: "queue" } });
    addTask("charge", id, arrivedAt);
    addTask("sensors", id, arrivedAt);
    addTask("interior", id, arrivedAt);
  }
  // Two cars parked and ready.
  for (let i = 0; i < 2; i++) {
    const id = nextCar();
    cars.push({ id, soc: 91 + i * 3, targetSoc: 90, arrivedAt: startClock - 95 - i * 20, spot: { kind: "parking" }, readyAt: startClock - 4 - i * 6 });
  }

  // Cars on the road that belong to this depot.
  const road: RoadCar[] = [];
  const plan: [RoadState, number][] = [["in_trip", 20], ["to_pickup", 8], ["waiting", 11], ["returning", 4]];
  plan.forEach(([state, count]) => {
    for (let i = 0; i < count; i++) {
      const soc = state === "returning" ? r1(12 + rand() * 9) : r1(26 + rand() * 66);
      road.push({
        id: nextCar(),
        state,
        soc,
        ...(state === "returning" ? { returnAt: startClock + 4 + Math.floor(rand() * 18), reason: pick(["Low battery", "Low battery", "Cleaning flagged by rider"]) } : {}),
      });
    }
  });

  // Today's energy so far: heavy overnight charging, lighter mid-day.
  const hourlyKwh = Array.from({ length: 24 }, (_, h) => {
    if (h > Math.floor(startClock / 60)) return 0;
    const base = h < 6 ? 820 : h < 10 ? 380 : h < 16 ? 520 : 690;
    const v = base + (rand() - 0.5) * 140;
    return Math.round(h === Math.floor(startClock / 60) ? (v * (startClock % 60)) / 60 : v);
  });

  // Some people are qualified for more than one role.
  const crew: [Role, number, Role[], string][] = [
    ["site_manager", 0, ["site_manager"], "2:00 PM – 10:30 PM"],
    ["maintenance", 0, ["maintenance", "charging"], "2:00 PM – 10:30 PM"],
    ["maintenance", 1, ["maintenance"], "2:00 PM – 10:30 PM"],
    ["cleaning", 0, ["cleaning"], "3:00 PM – 11:30 PM"],
    ["cleaning", 1, ["cleaning", "charging"], "3:00 PM – 11:30 PM"],
    ["cleaning", 2, ["cleaning"], "3:00 PM – 11:30 PM"],
    ["charging", 0, ["charging", "maintenance"], "2:00 PM – 10:30 PM"],
  ];
  const staff: Staff[] = crew.map(([pool, i, roles, shift]) => {
    const names = NAMES[pool];
    return { id: `${pool}-${i}`, name: names[(seed + i) % names.length], roles, grants: [], revokes: [], shift };
  });
  staff.find((s) => s.id === "cleaning-2")!.onBreakUntil = startClock + 12;

  const d: Depot = {
    name,
    seed,
    clock: startClock,
    siteCapKw: 1200,
    chargers,
    repairBays: ["R1", "R2"],
    cars,
    road,
    tasks,
    staff,
    hourlyKwh,
    peakKw: 1080,
    autoAssign: true,
    acked: [],
    safety: [],
    events: [],
    turnarounds: [62, 71, 55, 88, 64, 59, 77],
    arrivals: [],
    departures: [],
    nextId: tid,
    safetyAt: startClock + 6,
    audit: [],
  };
  // Staff already busy at the start.
  assignIdle(d);
  d.events.push({ at: startClock, kind: "action", text: `Shift started at ${name}` });
  return powerFlow(d);
}

// ---------- helpers ----------

export const carOn = (d: Depot, chargerId: string) => d.cars.find((c) => c.spot.kind === "charger" && c.spot.id === chargerId);
export const chargerOf = (d: Depot, car: DepotCar) => (car.spot.kind === "charger" ? d.chargers.find((c) => c.id === (car.spot as { id: string }).id) : undefined);
export const tasksFor = (d: Depot, carId: string) => d.tasks.filter((t) => t.carId === carId);
export const busyTask = (d: Depot, staffId: string) => d.tasks.find((t) => t.status === "active" && t.assignee === staffId);
export const chargerUsable = (c: Charger) => c.health === "ok" || c.health === "derated";

export function isReady(d: Depot, car: DepotCar): boolean {
  return car.soc >= car.targetSoc - 0.05 && tasksFor(d, car.id).every((t) => t.status === "done");
}

// Can this task be worked on right now? Repairs need the car in a repair bay.
export function workable(d: Depot, t: Task): boolean {
  if (t.status !== "pending" || !TASK_META[t.kind].role) return false;
  if (t.kind === "charger_repair") return true;
  const car = d.cars.find((c) => c.id === t.carId);
  if (!car) return false;
  if (t.kind === "repair") return car.spot.kind === "repair";
  return car.spot.kind !== "queue" || t.kind === "sensors";
}

export const onBreak = (d: Depot, s: Staff) => !!(s.onBreakUntil && s.onBreakUntil > d.clock);
export const qualified = (s: Staff, kind: TaskKind) => {
  const role = TASK_META[kind].role;
  return !!role && s.roles.includes(role);
};

export function available(d: Depot, s: Staff): boolean {
  return s.roles.some((r) => r !== "site_manager") && !onBreak(d, s) && !busyTask(d, s.id);
}

export function audit(d: Depot, e: Omit<AuditEntry, "n" | "at">) {
  d.audit.push({ n: d.audit.length + 1, at: d.clock, ...e });
}

export const taskTarget = (t: Task) => t.carId ?? t.chargerId ?? "";
const taskLabel = (t: Task) => `${TASK_META[t.kind].label.toLowerCase()} on ${taskTarget(t)}`;

// by: who started it. The worker themself, a dispatcher assigning them, or the system's auto-assign.
export function startTask(d: Depot, t: Task, s: Staff, by: ActorRef) {
  t.status = "active";
  t.assignee = s.id;
  t.startedAt = d.clock;
  s.onBreakUntil = undefined;
  const text =
    by.kind === "system" ? `Auto-assigned ${s.name} to ${taskLabel(t)}` : by.id === s.id ? `${s.name} started ${taskLabel(t)}` : `${by.name} assigned ${s.name} to ${taskLabel(t)}`;
  d.events.push({ at: d.clock, kind: "task", text });
  audit(d, { actor: by, category: "task", text, worker: s.id, taskKind: t.kind, target: taskTarget(t) });
}

// Close a task and apply its effects. closedBy: the system (timer or sensor) or a person.
export function finishTask(d: Depot, t: Task, closedBy: ActorRef) {
  t.status = "done";
  t.doneAt = d.clock;
  const worker = d.staff.find((s) => s.id === t.assignee);
  const who = worker?.name ?? "Tech";
  const how = closedBy.kind === "system" ? "" : closedBy.id === worker?.id ? " (marked done)" : ` (closed by ${closedBy.name})`;
  const text = `${who} completed ${taskLabel(t)}${how}`;
  d.events.push({ at: d.clock, kind: "task", text });
  audit(d, { actor: closedBy, category: "task", text, worker: worker?.id, taskKind: t.kind, target: taskTarget(t) });
  if (t.kind === "charger_repair") {
    const ch = d.chargers.find((c) => c.id === t.chargerId);
    if (ch) {
      ch.health = "ok";
      ch.fault = undefined;
      d.events.push({ at: d.clock, kind: "charger", text: `${ch.id} back in service` });
      audit(d, { actor: SYSTEM, category: "charger", text: `${ch.id} back in service (charger self-test passed)`, target: ch.id });
    }
  }
  if (t.kind === "repair") {
    const car = d.cars.find((c) => c.id === t.carId);
    if (car) {
      car.fault = undefined;
      car.spot = { kind: "queue" };
    }
  }
}

// Auto-dispatch: each free person takes the most urgent task they're qualified for.
function assignIdle(d: Depot) {
  if (!d.autoAssign) return;
  for (const s of d.staff) {
    if (!available(d, s)) continue;
    const next = d.tasks.filter((t) => qualified(s, t.kind) && !s.revokes.includes(workCap(t.kind)) && workable(d, t)).sort((a, b) => a.dueAt - b.dueAt)[0];
    if (next) startTask(d, next, s, SYSTEM);
  }
}

export const workCap = (kind: TaskKind): Cap => `tasks.work.${TASK_META[kind].role ?? "maintenance"}` as Cap;

// Distribute power under the site cap (proportional load management).
function powerFlow(d: Depot): Depot {
  let total = 0;
  const want = d.chargers.map((c) => {
    const car = c.carId ? d.cars.find((x) => x.id === c.carId) : undefined;
    const kw = car && car.soc < car.targetSoc ? chargeKw(car.soc, c.ratedKw, c.health) : 0;
    total += kw;
    return kw;
  });
  const budget = d.siteCapKw - BUILDING_KW;
  const scale = total > budget ? budget / total : 1;
  d.chargers.forEach((c, i) => (c.kw = r1(want[i] * scale)));
  return d;
}

export const siteLoadKw = (d: Depot) => r1(d.chargers.reduce((s, c) => s + c.kw, 0) + BUILDING_KW);

// ---------- step ----------

export function step(d0: Depot, dtMin: number): Depot {
  const d = structuredClone(d0);
  advance(d, dtMin);
  return d;
}

// Same as step() but changes `d` in place (used for fast replay).
export function advance(d: Depot, dtMin: number): void {
  const rand = mulberry32(d.seed ^ Math.round(d.clock * 997));
  const t0 = d.clock;
  d.clock = r1(d.clock + dtMin);

  // Energy.
  powerFlow(d);
  const load = siteLoadKw(d);
  d.peakKw = Math.max(d.peakKw, load);
  const hour = Math.floor(t0 / 60) % 24;
  d.hourlyKwh[hour] = r1(d.hourlyKwh[hour] + (load * dtMin) / 60);

  // Charging.
  for (const c of d.chargers) {
    const car = c.carId ? d.cars.find((x) => x.id === c.carId) : undefined;
    if (!car) continue;
    car.soc = Math.min(100, r1(car.soc + ((c.kw * dtMin) / 60 / BATTERY_KWH) * 100));
    c.tempC = Math.round(Math.min(70, 26 + c.kw / 6 + (c.health === "derated" ? 22 : 0)));
    const charge = d.tasks.find((t) => t.carId === car.id && t.kind === "charge" && t.status !== "done");
    if (charge && car.soc >= car.targetSoc) {
      charge.status = "done";
      charge.doneAt = d.clock;
      audit(d, { actor: SYSTEM, category: "task", text: `Charging complete on ${car.id} at ${c.id} (${Math.round(car.soc)}%)`, taskKind: "charge", target: car.id });
    }
  }

  // Finish active tasks.
  for (const t of d.tasks) {
    if (t.status !== "active" || t.kind === "charge" || t.startedAt === undefined) continue;
    if (d.clock >= t.startedAt + TASK_META[t.kind].minutes) finishTask(d, t, SYSTEM);
  }

  // Cars waiting for a charger take the first usable free one (fault-free cars only).
  for (const car of d.cars.filter((c) => c.spot.kind === "queue").sort((a, b) => a.arrivedAt - b.arrivedAt)) {
    const free = d.chargers.filter((c) => chargerUsable(c) && !c.carId).sort((a, b) => b.ratedKw - a.ratedKw)[0];
    if (!free) break;
    car.spot = { kind: "charger", id: free.id };
    free.carId = car.id;
    const ct = d.tasks.find((t) => t.carId === car.id && t.kind === "charge");
    if (ct && ct.status === "pending") {
      ct.status = "active";
      ct.startedAt = d.clock;
    }
    d.events.push({ at: d.clock, kind: "charger", text: `${car.id} plugged in at ${free.id}` });
  }
  // Cars waiting for a repair bay.
  for (const car of d.cars.filter((c) => c.fault && c.spot.kind === "parking")) {
    const bay = d.repairBays.find((b) => !d.cars.some((c) => c.spot.kind === "repair" && c.spot.id === b));
    if (bay) car.spot = { kind: "repair", id: bay };
  }

  // Readiness and dispatch.
  for (const car of [...d.cars]) {
    if (car.readyAt === undefined && isReady(d, car)) {
      car.readyAt = d.clock;
      d.turnarounds.push(Math.round(d.clock - car.arrivedAt));
      if (car.spot.kind === "charger") {
        const ch = d.chargers.find((c) => c.id === (car.spot as { id: string }).id);
        if (ch) ch.carId = undefined;
        car.spot = { kind: "parking" };
      }
      d.events.push({ at: d.clock, kind: "task", text: `${car.id} ready to dispatch` });
      audit(d, { actor: SYSTEM, category: "car", text: `${car.id} ready to dispatch (${Math.round(d.clock - car.arrivedAt)} min turnaround)`, target: car.id });
    }
    // Ready cars leave for the evening peak after a short wait.
    if (car.readyAt !== undefined && d.clock - car.readyAt >= 6) {
      d.cars = d.cars.filter((c) => c.id !== car.id);
      d.road.push({ id: car.id, state: "waiting", soc: car.soc });
      d.departures.push({ id: car.id, at: d.clock });
      d.events.push({ at: d.clock, kind: "departure", text: `${car.id} left the depot for service` });
      audit(d, { actor: SYSTEM, category: "car", text: `${car.id} left the depot for service`, target: car.id });
    }
  }

  // Cars on the road.
  for (const rc of d.road) {
    rc.soc = r1(Math.max(3, rc.soc - DRAIN[rc.state] * dtMin));
    if (rc.state !== "returning") {
      if (rc.soc <= RETURN_SOC) {
        rc.state = "returning";
        rc.reason = "Low battery";
        rc.returnAt = d.clock + 8 + Math.floor(rand() * 14);
      } else if (rc.state === "waiting" && rand() < 0.003 * dtMin) {
        // Riders flag a dirty cabin now and then; the car comes back for cleaning.
        rc.state = "returning";
        rc.reason = "Cleaning flagged by rider";
        rc.returnAt = d.clock + 10 + Math.floor(rand() * 15);
      } else if (rand() < 0.04 * dtMin) {
        rc.state = rc.state === "waiting" ? "to_pickup" : rc.state === "to_pickup" ? "in_trip" : "waiting";
      }
    }
  }
  const arriving = d.road.filter((rc) => rc.state === "returning" && rc.returnAt !== undefined && rc.returnAt <= d.clock);
  for (const rc of arriving) arrive(d, rc, rand);
  d.road = d.road.filter((rc) => !arriving.includes(rc));

  // Breaks end.
  d.staff.forEach((s) => s.onBreakUntil && s.onBreakUntil <= d.clock && (s.onBreakUntil = undefined));

  // Scripted safety event a few minutes into the shift.
  if (t0 < d.safetyAt && d.clock >= d.safetyAt) {
    d.safety.push({ id: `S${d.nextId++}`, camera: "charging", at: d.clock, text: "Person on foot in the AV travel lane, charging bay row B" });
    d.events.push({ at: d.clock, kind: "safety", text: "Camera: person detected in AV travel lane (charging bay)" });
    audit(d, { actor: SYSTEM, category: "safety", text: "Camera CAM-01 detected a person in the AV travel lane; autonomous moves paused", target: "charging bay" });
  }

  assignIdle(d);
  powerFlow(d);
  d.events = d.events.slice(-60);
  d.arrivals = d.arrivals.filter((a) => d.clock - a.at < 3);
  d.departures = d.departures.filter((a) => d.clock - a.at < 3);
}

function arrive(d: Depot, rc: RoadCar, rand: () => number) {
  const id = rc.id;
  const fault = rand() < 0.12 ? CAR_FAULTS[Math.floor(rand() * CAR_FAULTS.length)] : undefined;
  const car: DepotCar = { id, soc: rc.soc, targetSoc: 90, arrivedAt: d.clock, spot: { kind: fault ? "parking" : "queue" }, fault };
  d.cars.push(car);
  const add = (kind: TaskKind, note?: string) =>
    d.tasks.push({ id: `T${d.nextId++}`, kind, carId: id, status: "pending", createdAt: d.clock, dueAt: d.clock + TASK_META[kind].slaMin, note });
  add("charge");
  add("sensors");
  add("interior", rc.reason === "Cleaning flagged by rider" ? "Rider reported a mess in the cabin" : undefined);
  if (rand() < 0.3) add("exterior");
  if (fault) add("repair", fault);
  d.arrivals.push({ id, at: d.clock });
  d.events.push({ at: d.clock, kind: "arrival", text: `${id} arrived (${rc.reason ?? "returning"}, ${Math.round(rc.soc)}%)` });
  audit(d, { actor: SYSTEM, category: "car", text: `${id} arrived: ${rc.reason ?? "returning"}, ${Math.round(rc.soc)}%${fault ? `, fault ${fault.split(" ")[0]}` : ""}`, target: id });
}
