/**
 * Base URL for the PhysioMirror API (services/api).
 * Override per-environment with EXPO_PUBLIC_API_URL (see .env.example).
 */
export const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000';
