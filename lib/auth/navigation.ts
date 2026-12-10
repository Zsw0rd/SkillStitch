export const LEARNER_PATHS = new Set([
  "/dashboard",
  "/onboarding",
  "/profile",
  "/resume",
  "/careers",
  "/careers/job-gap",
  "/skill-passport",
  "/daily-test",
  "/practice-test",
  "/roadmap",
  "/practical",
  "/practical/sql",
  "/practical/spreadsheet",
  "/progress",
  "/skill-graph",
  "/ai-insights",
  "/mentor-chat",
  "/agent",
  "/account",
  "/checkout",
  "/roadmap/saved",
  "/interview-prep",
  "/performance",
]);
// Dynamic learner pages the exact-match set cannot list. Kept strict (UUID only) because
// these paths are accepted as post-login `next` destinations.
const DYNAMIC_LEARNER_PATH = /^\/skill-check\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isLearnerPath(pathname: string) {
  return LEARNER_PATHS.has(pathname) || DYNAMIC_LEARNER_PATH.test(pathname);
}
const STAFF_PATHS = new Set([
  "/admin/dashboard",
  "/admin/users",
  "/admin/mentors",
  "/admin/flagged",
  "/admin/profile",
  "/admin/content-quality",
  "/admin/mentor",
  "/admin/mentor/chat",
  "/admin/mentor/reviews",
  "/admin/account-requests",
]);

// Accept only application destinations. Never turn an OAuth `next` into an open redirect.
export function safeNextPath(value: unknown, fallback = "/dashboard") {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u0020\u007f]/.test(value)
  )
    return fallback;
  try {
    const url = new URL(value, "https://skillstitch.invalid");
    if (
      url.origin !== "https://skillstitch.invalid" ||
      (url.pathname !== "/pricing" && !isLearnerPath(url.pathname) && !STAFF_PATHS.has(url.pathname))
    )
      return fallback;
    return url.pathname + url.search;
  } catch {
    return fallback;
  }
}

export function signInDestination({
  role,
  onboarded,
  next,
}: {
  role?: string | null;
  onboarded: boolean;
  next?: unknown;
}) {
  const requested = safeNextPath(next);
  const pathname = requested.split("?")[0];
  if (pathname === "/pricing") return requested;
  if (pathname === "/account" || pathname === "/checkout") return requested;
  if (role === "mentor")
    return ["/admin/mentor", "/admin/mentor/chat", "/admin/mentor/reviews", "/admin/profile"].includes(
      pathname,
    )
      ? requested
      : "/admin/mentor";
  if (role === "admin" || role === "super_admin")
    return STAFF_PATHS.has(pathname) ? requested : "/admin/dashboard";
  if (!onboarded) return "/onboarding";
  return isLearnerPath(pathname) && pathname !== "/onboarding"
    ? requested
    : "/dashboard";
}

export const AUTH_ERRORS: Record<string, string> = {
  oauth_cancelled:
    "Google sign-in was cancelled. You can try again or use your email.",
  oauth_failed:
    "Google sign-in could not be completed. Please try again from this page.",
  invalid_callback:
    "This sign-in link is missing or has expired. Please start sign-in again.",
  invalid_recovery:
    "This password reset link is missing, expired, or belongs to a different browser. Request a fresh reset link.",
  profile_unavailable:
    "You signed in, but your learning profile could not be prepared. Please try again.",
  staff_required:
    "This account is not registered as staff. Use learner sign-in or contact your administrator.",
};

/** The home workspace for a signed-in account, by staff role. */
export function workspaceHome(role?: string | null) {
  if (role === "mentor") return "/admin/mentor";
  if (role === "admin" || role === "super_admin") return "/admin/dashboard";
  return "/dashboard";
}
