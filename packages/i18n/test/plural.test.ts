import { describe, expect, it } from "vitest";
import { t } from "../src/index";

describe("a count of 1 uses the .one variant", () => {
  it("says 1 month, never 1 months (en, te, hi)", () => {
    expect(t("en", "review.stayed", { months: 1 })).toBe("Stayed 1 month");
    expect(t("en", "review.stayed", { months: 2 })).toBe("Stayed 2 months");
    expect(t("te", "review.stayed", { months: 1 })).toBe("1 నెల ఉన్నారు");
    expect(t("te", "review.stayed", { months: 3 })).toBe("3 నెలలు ఉన్నారు");
    expect(t("hi", "review.stayed", { months: 1 })).toBe("1 महीना रहे");
    expect(t("hi", "review.stayed", { months: 3 })).toBe("3 महीने रहे");
  });
  it("covers days and hours too", () => {
    expect(t("en", "sent.replyWithin", { hours: 1, when: "6 PM" })).toBe(
      "The owner usually replies within 1 hour (by 6 PM).",
    );
    expect(t("en", "days.n", { n: 1 })).toBe("1 day");
    expect(t("te", "days.n", { n: 1 })).toBe("1 రోజు");
  });
});
