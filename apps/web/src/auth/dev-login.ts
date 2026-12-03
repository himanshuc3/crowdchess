/**
 * Whether the page offers the development sign-in (next to the real Google sign-in). True in
 * `vite dev` and in a build made with VITE_DEV_LOGIN=true; the API honours it only with
 * ALLOW_DEV_LOGIN=true and never in production.
 */
export const DEV_LOGIN_ENABLED = import.meta.env.DEV || import.meta.env.VITE_DEV_LOGIN === 'true'

/** The name the development sign-in uses. */
export const DEV_LOGIN_NAME = 'Streamer'
