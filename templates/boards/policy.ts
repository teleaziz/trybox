// Only the pre-seeded board and dashboard need writes. Keep setup APIs local.
export function allowed(board: boolean, method: string, path: string) {
  if (!path.startsWith("/") || /[%\\#]|\.\.|\/\//.test(path)) return false;
  const read = method === "GET" || method === "HEAD";
  if (board) {
    if (read)
      return (
        !path.startsWith("/api/") ||
        /^\/api\/v[12]\/(info|avatar|user|projects|tasks|labels|notifications|teams|filters)(\/|$)/.test(
          path,
        )
      );
    if (method === "POST")
      return (
        /^\/api\/v[12]\/(login|user\/token\/refresh)$/.test(path) ||
        /^\/api\/v1\/tasks\/\d+$/.test(path) ||
        path === "/api/v2/projects/2/tasks"
      );
    if (method === "PUT" || method === "PATCH")
      return /^\/api\/v2\/(tasks\/\d+(\/position)?|projects\/2\/views\/12\/buckets\/\d+\/tasks)$/.test(
        path,
      );
    return false;
  }
  if (read)
    return (
      /^\/(|login|logout|d\/black-friday\/black-friday|public\/.*|avatar\/.*|favicon.ico)$/.test(
        path,
      ) ||
      /^\/api\/(user|access-control\/user\/actions|user\/orgs|org|annotations|search|datasources|frontend\/settings|plugins\/grafana-testdata-datasource\/settings|dashboards\/uid\/black-friday)$/.test(
        path,
      ) ||
      /^\/apis\/(discovery|preferences\.grafana\.app|collections\.grafana\.app|dashboard\.grafana\.app|userstorage\.grafana\.app)\//.test(
        path,
      )
    );
  if (method === "POST")
    return [
      "/login",
      "/api/ds/query",
      "/api/dashboards/db",
      "/ofrep/v1/evaluate/flags",
    ].includes(path);
  return (
    method === "PUT" &&
    /^\/apis\/dashboard\.grafana\.app\/v\w+\/namespaces\/default\/dashboards\/black-friday$/.test(
      path,
    )
  );
}
