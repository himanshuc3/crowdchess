/**
 * Whether the page offers the development sign-in. True in `vite dev` and in a build made with
 * VITE_DEV_LOGIN=true (the Docker image); the API only honours it outside production.
 * Real streamer sign-in (Google) is not built yet.
 */
export const DEV_LOGIN_ENABLED = import.meta.env.DEV || import.meta.env.VITE_DEV_LOGIN === 'true'

/** The name the development sign-in uses. */
export const DEV_LOGIN_NAME = 'Streamer'
