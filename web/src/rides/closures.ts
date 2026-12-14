import { distanceM, pointAt, type LatLng, type Route } from "../rider-app/geo";
import { fetchRoute } from "../rider-app/routing";
import type { Action, State } from "../rider-app/trip";

// Simulated road closures. Trips to Oracle Park run into a protest march that has closed 5th Street
// at Market; the car routes around it via Stockton St and 4th St. Others can be triggered on demand.
export interface Closure {
  destinationId?: string;
  reason: string;
  where: string;
  closedAt: LatLng;
  via: LatLng; // a point on the detour, so the router goes around the closure
  detour: string; // spoken-style summary of the new route
}

export const CLOSURES: Closure[] = [
  {
    destinationId: "oracle",
    reason: "Protest march",
    where: "5th St closed at Market St",
    closedAt: [37.7839, -122.4078],
    via: [37.7841, -122.404],
    detour: "Rerouting via Stockton St and 4th St",
  },
];

const WARN_AHEAD_M = 260; // the car hears about the closure about a block before it
const ON_ROUTE_M = 120;

// Distance along the route to the point nearest `p`, if the route passes close to it.
export function alongRoute(route: Route, p: LatLng) {
  let best = Infinity;
  let at = -1;
  route.points.forEach((q, i) => {
    const d = distanceM(q, p);
    if (d < best) [best, at] = [d, route.cumulative[i]];
  });
  return best <= ON_ROUTE_M ? at : null;
}

// The closure the car should react to right now, if any.
export function closureAhead(state: State): Closure | null {
  const t = state.trip;
  if (state.phase !== "in_trip" || !t?.tripRoute || t.detour) return null;
  const c = CLOSURES.find((x) => x.destinationId === t.destination.id);
  if (!c) return null;
  const at = alongRoute(t.tripRoute, c.closedAt);
  if (at === null) return null;
  const ahead = at - t.travelledM;
  return ahead > 0 && ahead < WARN_AHEAD_M ? c : null;
}

// A closure on any route, a short way ahead of the car (demo button).
export function closureOnDemand(state: State): Closure | null {
  const t = state.trip;
  const route = t?.tripRoute;
  if (state.phase !== "in_trip" || !route || t.detour) return null;
  const left = route.lengthM - t.travelledM;
  if (left < 500) return null;
  const closedAt = pointAt(route, t.travelledM + 180);
  const a = pointAt(route, t.travelledM + 150);
  const b = pointAt(route, t.travelledM + 260);
  // A point ~250 m to the side of the closed block: the router finds the parallel street.
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const side: LatLng = [closedAt[0] + ((b[1] - a[1]) / len) * 0.0022, closedAt[1] - ((b[0] - a[0]) / len) * 0.0022];
  return { reason: "Road closed", where: "Street closed ahead by police", closedAt, via: side, detour: "Rerouting around the closure" };
}

export async function planDetour(state: State, c: Closure): Promise<Extract<Action, { type: "REROUTE" }> | null> {
  const t = state.trip;
  if (!t?.carPos) return null;
  const route = await fetchRoute(t.carPos, t.destination.pos, [c.via]);
  return { type: "REROUTE", route, reason: c.reason, where: c.where, closedAt: c.closedAt };
}
