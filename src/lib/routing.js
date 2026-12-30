/** Normalize the optional Supabase Edge Function mount point.
 *
 * Supabase serves a function at /functions/v1/<name>. The CMS keeps the same
 * internal /admin and /v1 routes after that mount point is removed. Paths that
 * merely start with the prefix (for example /functions/v1/cms-other) are not
 * rewritten.
 */
export function normalizeFunctionBasePath(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (!raw.startsWith("/")) return `/${raw}`.replace(/\/+$/, "");
  return raw.replace(/\/+$/, "") || "/";
}

export function stripFunctionPrefix(pathname, prefix = "") {
  const path = String(pathname || "/");
  const base = normalizeFunctionBasePath(prefix);
  if (!base || base === "/") return path || "/";
  const candidates = [base];
  // Supabase gateways may expose either the full /functions/v1/<slug>
  // prefix or just /<slug> before the function's internal routes.
  if (base.startsWith("/functions/v1/")) {
    const slug = base.slice("/functions/v1/".length);
    if (slug && !slug.includes("/")) candidates.push(`/${slug}`);
  }
  for (const candidate of candidates) {
    if (path === candidate) return "/";
    if (path.startsWith(`${candidate}/`)) return path.slice(candidate.length) || "/";
  }
  return path;
}

export function isAdminRoute(pathname) {
  const path = String(pathname || "/");
  return path === "/" || path === "/admin" || path === "/admin/" || path.startsWith("/admin/");
}
