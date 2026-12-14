import { type Route } from "../rider-app/geo";
import { RIDER_HOME, type Place } from "../rider-app/places";
import { initialState, reducer, type State, type VehicleInfo } from "../rider-app/trip";

// A rider already sitting in the car at Union Square, through the real state machine (HAIL runs
// request → match → arrive → unlock → board), so every safety rule still applies from here on.
export function boardedState(opts: { riderName: string; destination: Place; quote: { fare: number; miles: number; minutes: number }; vehicle: VehicleInfo; tripRoute: Route; simTime?: number }): State {
  const pickup = { name: RIDER_HOME.name, pos: RIDER_HOME.pos };
  return reducer({ ...initialState, simTime: opts.simTime ?? 0 }, { type: "HAIL", riderName: opts.riderName, destination: opts.destination, pickup, quote: opts.quote, vehicle: opts.vehicle, tripRoute: opts.tripRoute });
}
