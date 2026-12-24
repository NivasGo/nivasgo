import { describe, expect, it } from "vitest";
import { fcmTokenOf, rotatedToken } from "../src/push-core";

const FCM = "cAbC123_def-ghi:APA91bExampleExampleExampleExample_0123456789";

describe("fcmTokenOf", () => {
  it("returns the Android FCM token as the API accepts it", () => {
    expect(fcmTokenOf({ type: "android", data: FCM })).toBe(FCM);
  });
  it("refuses anything that is not an Android FCM token", () => {
    expect(fcmTokenOf({ type: "ios", data: FCM })).toBeNull(); // an APNs token is not an FCM token
    expect(fcmTokenOf({ type: "android", data: "short" })).toBeNull();
    expect(fcmTokenOf({ type: "android", data: { x: 1 } })).toBeNull();
    expect(fcmTokenOf({ type: "android", data: "ExponentPushToken[abc]" })).toBeNull();
    expect(fcmTokenOf(null)).toBeNull();
  });
});

describe("rotatedToken", () => {
  it("registers a token only when it differs from the one already sent", () => {
    expect(rotatedToken({ type: "android", data: FCM }, null)).toBe(FCM);
    expect(rotatedToken({ type: "android", data: FCM }, FCM)).toBeNull(); // the echo of our own fetch: no loop
    expect(rotatedToken({ type: "android", data: `${FCM}x` }, FCM)).toBe(`${FCM}x`);
    expect(rotatedToken({ type: "ios", data: FCM }, null)).toBeNull();
  });
});
