// Server-side helpers for the depot API: load-or-create docs, parse requests, resolve actors.

import type { DepotAction } from "./ops";
import { ALL_CAPS, REMOTE_OPS, ROLE_ORDER } from "./perms";
import { newDoc, rollIfOver, type DepotDoc } from "./shift";
import type { ActorRef, Cap, Role } from "./sim";
import { SITES, siteById, type Site } from "./sites";
import { depotStore, mutateDoc } from "./store";
import { initialDepot } from "./shift";

export async function ensureDoc(id: string, now: number): Promise<DepotDoc> {
  return mutateDoc(id, (cur) => {
    if (!cur) {
      const d = newDoc(id, now);
      return { next: d, write: true, result: d };
    }
    const rolled = rollIfOver(cur, now);
    return { next: rolled, write: rolled !== cur, result: rolled };
  });
}

export async function allDocs(now: number): Promise<DepotDoc[]> {
  const docs = await depotStore.getMany(SITES.map((s) => s.id));
  return Promise.all(docs.map((d, i) => (d && rollIfOver(d, now) === d ? d : ensureDoc(SITES[i].id, now))));
}

const str = (v: unknown, max = 64) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);

export function parseAction(v: unknown): DepotAction | null {
  if (!v || typeof v !== "object") return null;
  const a = v as Record<string, unknown>;
  switch (a.type) {
    case "ASSIGN":
      return str(a.taskId) && str(a.staffId) ? { type: "ASSIGN", taskId: a.taskId as string, staffId: a.staffId as string } : null;
    case "START_TASK":
    case "COMPLETE_TASK":
    case "PRIORITIZE":
      return str(a.taskId) ? { type: a.type, taskId: a.taskId as string } : null;
    case "AUTO_ASSIGN":
      return typeof a.on === "boolean" ? { type: "AUTO_ASSIGN", on: a.on } : null;
    case "OPEN_WORK_ORDER":
    case "REBOOT_CHARGER":
      return str(a.chargerId, 8) ? { type: a.type, chargerId: a.chargerId as string } : null;
    case "UNPLUG_TO_QUEUE":
      return str(a.carId, 16) ? { type: "UNPLUG_TO_QUEUE", carId: a.carId as string } : null;
    case "CLEAR_SAFETY":
      return str(a.id, 16) ? { type: "CLEAR_SAFETY", id: a.id as string } : null;
    case "ACK":
      return str(a.alertId, 200) ? { type: "ACK", alertId: a.alertId as string, title: str(a.title, 200) } : null;
    case "PEAK_SHAVE":
      return { type: "PEAK_SHAVE" };
    case "SET_ROLES": {
      const roles = Array.isArray(a.roles) ? (a.roles.filter((r) => ROLE_ORDER.includes(r as Role)) as Role[]) : [];
      return str(a.staffId) && Array.isArray(a.roles) && roles.length === a.roles.length ? { type: "SET_ROLES", staffId: a.staffId as string, roles } : null;
    }
    case "SET_CAP":
      return str(a.staffId) && ALL_CAPS.includes(a.cap as Cap) && (a.mode === "grant" || a.mode === "revoke" || a.mode === "default")
        ? { type: "SET_CAP", staffId: a.staffId as string, cap: a.cap as Cap, mode: a.mode }
        : null;
    case "SET_SPEED":
      return [0, 1, 30, 120].includes(a.scale as number) ? { type: "SET_SPEED", scale: a.scale as number } : null;
    default:
      return null;
  }
}

// Personas aren't authenticated (it's a demo), but the server still enforces what each one may do.
export function resolveActor(site: Site, persona: unknown): ActorRef | null {
  if (!persona || typeof persona !== "object") return null;
  const p = persona as Record<string, unknown>;
  if (p.kind === "remote") {
    const r = REMOTE_OPS.find((x) => x.id === p.id);
    return r ? { id: r.id, name: r.name, kind: "remote" } : null;
  }
  if (p.kind === "staff" && p.depotId === site.id) {
    const s = initialDepot(site).staff.find((x) => x.id === p.staffId);
    return s ? { id: s.id, name: s.name, kind: "staff" } : null;
  }
  return null;
}

export { siteById };
