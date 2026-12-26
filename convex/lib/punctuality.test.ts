import { describe, expect, it } from "vitest";
import { classifyArrival, minutesFromHHmm } from "./punctuality";

describe("minutesFromHHmm", () => {
  it("parses a valid clock time", () => {
    expect(minutesFromHHmm("08:15")).toBe(8 * 60 + 15);
  });

  it("rejects an impossible hour", () => {
    expect(minutesFromHHmm("24:00")).toBeNull();
    expect(minutesFromHHmm(undefined)).toBeNull();
  });
});

describe("classifyArrival", () => {
  it("marks an arrival inside the grace window as on time", () => {
    expect(classifyArrival("08:00", "08:05", 5)).toEqual({
      minutesLate: 5,
      punctualityStatus: "on_time",
    });
  });

  it("marks an arrival after grace as late", () => {
    expect(classifyArrival("08:00", "08:06", 5)).toEqual({
      minutesLate: 6,
      punctualityStatus: "late",
    });
  });

  it("treats a missing expected start as unscheduled", () => {
    expect(classifyArrival(undefined, "08:00", 5)).toEqual({
      minutesLate: 0,
      punctualityStatus: "unscheduled",
    });
  });
});
