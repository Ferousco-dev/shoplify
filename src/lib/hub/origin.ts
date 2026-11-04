/** Resolve the app's public origin for server-initiated fetches (runner kicks). */
export function getAppOrigin(): string {
  // Local testing must kick the LOCAL runner, not a deployed instance — otherwise
  // jobs are processed by prod code against the shared DB.
  if (process.env.LOCAL_MODE === "1") {
    return `http://localhost:${process.env.PORT || 3000}`;
  }
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")
  );
}
