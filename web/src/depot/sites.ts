// Depot network (US only). Cities are real; depot names, sizes and problems are simulated.

import type { DepotOptions } from "./sim";

export interface Site {
  id: string;
  name: string;
  city: string;
  state: string; // two-letter code
  seed: number;
  faults: NonNullable<DepotOptions["faults"]>;
}

export const STATES: Record<string, string> = { CA: "California", AZ: "Arizona", TX: "Texas", GA: "Georgia" };

export const SITES: Site[] = [
  { id: "sf-mission-bay", name: "Mission Bay Depot", city: "San Francisco", state: "CA", seed: 7, faults: { 3: "faulted", 8: "derated", 12: "offline" } },
  { id: "sf-soma", name: "SoMa Hub", city: "San Francisco", state: "CA", seed: 11, faults: { 5: "derated" } },
  { id: "sf-bayview", name: "Bayview Yard", city: "San Francisco", state: "CA", seed: 23, faults: { 1: "offline", 10: "faulted" } },
  { id: "la-santa-monica", name: "Santa Monica Yard", city: "Los Angeles", state: "CA", seed: 31, faults: {} },
  { id: "la-arts-district", name: "Arts District Hub", city: "Los Angeles", state: "CA", seed: 37, faults: { 6: "faulted" } },
  { id: "phx-tempe", name: "Tempe Depot", city: "Phoenix", state: "AZ", seed: 41, faults: { 2: "derated", 9: "derated" } },
  { id: "phx-chandler", name: "Chandler Depot", city: "Phoenix", state: "AZ", seed: 43, faults: {} },
  { id: "atx-east", name: "East Austin Depot", city: "Austin", state: "TX", seed: 53, faults: { 4: "offline" } },
  { id: "dal-deep-ellum", name: "Deep Ellum Hub", city: "Dallas", state: "TX", seed: 59, faults: { 7: "faulted", 11: "offline" } },
  { id: "atl-midtown", name: "Midtown Depot", city: "Atlanta", state: "GA", seed: 61, faults: { 0: "derated" } },
];

export const siteById = (id: string) => SITES.find((s) => s.id === id);
export const DEFAULT_SITE = SITES[0].id;
