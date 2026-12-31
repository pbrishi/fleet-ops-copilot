// Role-based permissions for depot actions.
// A person's permissions = union of their roles' defaults + grants - revokes.
// Remote operations staff get depot-manager permissions at every depot.

import type { ActorRef, Cap, Depot, Role, Staff } from "./sim";

export const CAP_META: Record<Cap, { label: string; group: "Tasks" | "Chargers" | "Site" | "Admin" }> = {
  "tasks.dispatch": { label: "Assign & reprioritize tasks", group: "Tasks" },
  "tasks.work.maintenance": { label: "Work maintenance tasks", group: "Tasks" },
  "tasks.work.charging": { label: "Work charger repairs", group: "Tasks" },
  "tasks.work.cleaning": { label: "Work cleaning tasks", group: "Tasks" },
  "chargers.workorder": { label: "Open charger work orders", group: "Chargers" },
  "chargers.reboot": { label: "Remote-reboot chargers", group: "Chargers" },
  "cars.move": { label: "Move cars off chargers", group: "Chargers" },
  "safety.clear": { label: "Clear safety stops", group: "Site" },
  "alerts.ack": { label: "Acknowledge alerts", group: "Site" },
  "energy.manage": { label: "Manage charging targets", group: "Site" },
  "access.manage": { label: "Manage access", group: "Admin" },
  "sim.control": { label: "Control demo speed", group: "Admin" },
};
export const ALL_CAPS = Object.keys(CAP_META) as Cap[];

const MANAGER_CAPS: Cap[] = ["tasks.dispatch", "chargers.workorder", "chargers.reboot", "cars.move", "safety.clear", "alerts.ack", "energy.manage", "access.manage", "sim.control"];

export const ROLE_CAPS: Record<Role, Cap[]> = {
  site_manager: MANAGER_CAPS,
  maintenance: ["tasks.work.maintenance", "chargers.workorder"],
  charging: ["tasks.work.charging", "chargers.workorder", "chargers.reboot", "cars.move"],
  cleaning: ["tasks.work.cleaning"],
};

export const ROLE_ORDER: Role[] = ["site_manager", "maintenance", "charging", "cleaning"];

// Who is looking at / acting on the console.
export type Persona = { kind: "remote"; id: string } | { kind: "staff"; depotId: string; staffId: string } | { kind: "viewer" };

export const REMOTE_OPS = [
  { id: "rops-1", name: "Avery Brooks", title: "Remote operations lead, US" },
  { id: "rops-2", name: "Jordan Patel", title: "Remote operations, West region" },
];

export interface Viewer {
  actor: ActorRef | null; // null: read-only guest
  caps: Set<Cap>;
  staff?: Staff; // when the persona is a crew member of this depot
  remote: boolean;
  label: string;
  roleLabel: string;
  elsewhere?: boolean; // a staff persona looking at a different depot
}

export function roleBaseCaps(roles: Role[]): Set<Cap> {
  return new Set(roles.flatMap((r) => ROLE_CAPS[r]));
}

export function staffCaps(s: Staff): Set<Cap> {
  const caps = roleBaseCaps(s.roles);
  s.grants.forEach((c) => caps.add(c));
  s.revokes.forEach((c) => caps.delete(c));
  return caps;
}

export function remoteActor(id: string): ActorRef | null {
  const r = REMOTE_OPS.find((x) => x.id === id);
  return r ? { id: r.id, name: r.name, kind: "remote" } : null;
}

export const ROLE_NAMES: Record<Role, string> = {
  site_manager: "Depot manager",
  maintenance: "Maintenance tech",
  charging: "Charging tech",
  cleaning: "Cleaning tech",
};

export function resolveViewer(d: Depot, depotId: string, p: Persona): Viewer {
  if (p.kind === "remote") {
    const r = REMOTE_OPS.find((x) => x.id === p.id) ?? REMOTE_OPS[0];
    return { actor: { id: r.id, name: r.name, kind: "remote" }, caps: new Set(MANAGER_CAPS), remote: true, label: r.name, roleLabel: r.title };
  }
  if (p.kind === "staff" && p.depotId === depotId) {
    const s = d.staff.find((x) => x.id === p.staffId);
    if (s) return { actor: { id: s.id, name: s.name, kind: "staff" }, caps: staffCaps(s), staff: s, remote: false, label: s.name, roleLabel: s.roles.map((r) => ROLE_NAMES[r]).join(" · ") };
  }
  return { actor: null, caps: new Set(), remote: false, label: "Guest", roleLabel: "View only", elsewhere: p.kind === "staff" };
}

// Resolve the acting identity from what's stored in the action log.
export function actorCaps(d: Depot, actor: ActorRef): Set<Cap> {
  if (actor.kind === "remote") return remoteActor(actor.id) ? new Set(MANAGER_CAPS) : new Set();
  if (actor.kind === "system") return new Set(ALL_CAPS);
  const s = d.staff.find((x) => x.id === actor.id);
  return s ? staffCaps(s) : new Set();
}

// Which roles grant a capability by default (for "needs …" hints).
export function rolesWith(cap: Cap): string {
  const roles = ROLE_ORDER.filter((r) => ROLE_CAPS[r].includes(cap)).map((r) => ROLE_NAMES[r].toLowerCase());
  return roles.length ? roles.join(", ") : "depot manager";
}
