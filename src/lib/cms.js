import { handleAdminRequest } from "./admin-api.js";
import { handlePublicRequest } from "./public-api.js";
import { isAdminRoute, stripFunctionPrefix } from "./routing.js";

/** Route both public and admin traffic through one Supabase Edge Function. */
export async function handleCmsRequest(request, options) {
  const path = stripFunctionPrefix(new URL(request.url).pathname, options.pathPrefix || "");
  if (isAdminRoute(path)) return handleAdminRequest(request, options);
  return handlePublicRequest(request, options);
}
