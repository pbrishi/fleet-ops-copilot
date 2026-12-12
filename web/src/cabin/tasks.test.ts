import { describe, expect, it } from "vitest";
import { parseCommand, taskFromAction, taskStatus } from "./tasks";

describe("offline command parser", () => {
  it("orders coffee", () => {
    const r = parseCommand("Order me an oat latte and a muffin");
    expect(r.actions[0]).toMatchObject({ type: "order_coffee" });
    expect((r.actions[0] as { items: string[] }).items).toContain("Muffin");
  });
  it("books a table", () => {
    expect(parseCommand("Book a table for 4 at 7:30 pm").actions[0]).toEqual({ type: "reserve_table", party_size: 4, time: "7:30 PM" });
  });
  it("shares ETA with a named contact", () => {
    expect(parseCommand("Share my ETA with Priya").actions[0]).toEqual({ type: "share_eta", contact: "Priya" });
  });
  it("sets temperature", () => {
    expect(parseCommand("make it 68 degrees").actions[0]).toEqual({ type: "set_temperature", temp_f: 68 });
  });
  it("never drives: pull over only opens the emergency sheet", () => {
    expect(parseCommand("pull over now").actions).toEqual([{ type: "open_emergency" }]);
  });
  it("explains what it can do when it doesn't understand", () => {
    expect(parseCommand("what's the meaning of life").actions).toEqual([]);
  });
});

describe("task widgets", () => {
  it("coffee progresses received → preparing → ready", () => {
    const t = taskFromAction({ type: "order_coffee", items: ["Latte"] }, "Ferry Building", 0, "1")!;
    expect(taskStatus(t, 1000, false).label).toBe("Order received");
    expect(taskStatus(t, 20000, false).label).toBe("Preparing");
    expect(taskStatus(t, 55000, false).done).toBe(true);
  });
  it("ETA share completes on arrival", () => {
    const t = taskFromAction({ type: "share_eta", contact: "Sam" }, "Ferry Building", 0, "2")!;
    expect(taskStatus(t, 5000, false).done).toBe(false);
    expect(taskStatus(t, 5000, true).label).toMatch(/arrived/);
  });
});
