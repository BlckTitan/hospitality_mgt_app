import { describe, expect, it } from "vitest";
import { isPersonName, pickPersonName } from "./personName";

describe("isPersonName", () => {
  it("accepts a real name", () => {
    expect(isPersonName("Ada Desk")).toBe(true);
  });

  it("rejects emails, the User placeholder, and empty values", () => {
    expect(isPersonName("ada@example.com")).toBe(false);
    expect(isPersonName("User")).toBe(false);
    expect(isPersonName("")).toBe(false);
  });
});

describe("pickPersonName", () => {
  it("returns the first usable candidate", () => {
    expect(pickPersonName(["ada@example.com", "Ada Desk"])).toBe("Ada Desk");
    expect(pickPersonName(["User", ""])).toBe("");
  });
});
