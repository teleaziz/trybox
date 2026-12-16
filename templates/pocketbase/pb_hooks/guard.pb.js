// A dashboard login normally grants unrestricted access. Limit all API traffic
// to metadata, authentication and task edits, including for superusers.
routerUse((e) => {
  const method = e.request.method;
  const path = e.request.url.path;
  if (method === "GET" && (path.startsWith("/_/") || path === "/api/health")) {
    return e.next();
  }
  const match = path.match(
    /^\/api\/collections\/([_a-zA-Z0-9]+)\/(auth-with-password|auth-refresh|auth-methods|records)(?:\/([a-z0-9]{15}))?$/,
  );
  if (
    match &&
    !match[3] &&
    ["_superusers", $app.findCollectionByNameOrId("_superusers").id].includes(
      match[1],
    )
  ) {
    if (
      (method === "POST" &&
        ["auth-with-password", "auth-refresh"].includes(match[2])) ||
      (method === "GET" && match[2] === "auth-methods")
    )
      return e.next();
  }
  if (!e.hasSuperuserAuth()) throw new ForbiddenError("Sign in to this trial.");
  // The dashboard opens the first collection it receives. Only advertise the
  // editable one. Authentication and record access are still checked separately.
  if (method === "GET" && path === "/api/collections") {
    const tasks = $app.findCollectionByNameOrId("tasks");
    const page = Number(e.request.url.query().get("page")) || 1;
    const perPage = Number(e.request.url.query().get("perPage")) || 30;
    return e.json(200, {
      page, perPage, totalItems: 1, totalPages: 1, items: page === 1 ? [tasks] : [],
    });
  }
  if (
    method === "GET" &&
    (path === "/api/settings" ||
      path === "/api/collections/meta/scaffolds" ||
      path === "/api/collections/meta/oauth2-providers" ||
      path === "/api/collections/tasks" ||
      path === "/api/collections/" + $app.findCollectionByNameOrId("tasks").id)
  )
    return e.next();
  if (
    match &&
    match[2] === "records" &&
    ["tasks", $app.findCollectionByNameOrId("tasks").id].includes(match[1])
  ) {
    if (
      method === "GET" ||
      (method === "PATCH" && match[3]) ||
      (method === "POST" && !match[3])
    ) {
      return e.next();
    }
  }
  throw new ForbiddenError(
    "This trial only supports viewing and editing tasks.",
  );
});
