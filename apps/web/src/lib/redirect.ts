/** Sends the browser to another site (an OAuth consent page). In its own module so tests can replace it. */
export function redirectTo(url: string): void {
  window.location.assign(url)
}
