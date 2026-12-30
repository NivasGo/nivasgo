/**
 * Base URL of the NivasGo API. On a phone with Expo Go this must be your PC's LAN IP
 * (see apps/mobile/.env.example); "localhost" would be the phone itself.
 */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8000";
