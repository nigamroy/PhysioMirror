/**
 * Base URL of the PhysioMirror API service.
 *
 * In the browser, `NEXT_PUBLIC_API_URL` is inlined at build time.
 * Falls back to the local dev default used by the FastAPI service.
 */
export const API_BASE_URL: string = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';
