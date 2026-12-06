import { describe, expect, it } from "vitest";
import { formatNumericDate, maskNumericDate, parseNumericDate } from "../src";

// Numeric dates are DD/MM/YYYY (en-IN) on every screen; the API keeps ISO (follow-up 9).
describe("numeric dates", () => {
  it("formats ISO as DD/MM/YYYY", () => {
    expect(formatNumericDate("2026-12-01")).toBe("01/12/2026");
    expect(formatNumericDate("2027-01-20T10:00:00+05:30")).toBe("20/01/2027");
    expect(formatNumericDate("")).toBe("");
    expect(formatNumericDate(null)).toBe("");
  });

  it("parses DD/MM/YYYY (not the US order) and pasted ISO", () => {
    expect(parseNumericDate("12/01/2026")).toBe("2026-01-12");
    expect(parseNumericDate("1/2/2027")).toBe("2027-02-01");
    expect(parseNumericDate("31-12-2026")).toBe("2026-12-31");
    expect(parseNumericDate("2027-01-20")).toBe("2027-01-20");
  });

  it("refuses dates that don't exist", () => {
    for (const bad of ["31/02/2027", "29/02/2027", "00/01/2027", "12/13/2026", "1/1/27", "", "abc"])
      expect(parseNumericDate(bad)).toBeNull();
    expect(parseNumericDate("29/02/2028")).toBe("2028-02-29");
  });

  it("masks typing into DD/MM/YYYY", () => {
    expect(maskNumericDate("3")).toBe("3");
    expect(maskNumericDate("311")).toBe("31/1");
    expect(maskNumericDate("31122026")).toBe("31/12/2026");
    expect(maskNumericDate("311220261")).toBe("31/12/2026");
    expect(maskNumericDate("3/")).toBe("03/");
    expect(maskNumericDate("03/1/")).toBe("03/01/");
    expect(maskNumericDate("31/12/2026")).toBe("31/12/2026");
    expect(maskNumericDate("2027-01-20")).toBe("20/01/2027");
  });
});
