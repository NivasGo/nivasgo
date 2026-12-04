// whatwg-fetch (React Native's fetch polyfill) ships no types; test/request-body.test.ts uses its classes in
// place of the standard ones they implement.
declare module "whatwg-fetch" {
  export const Headers: typeof globalThis.Headers;
  export const Request: typeof globalThis.Request;
  export const Response: typeof globalThis.Response;
}
