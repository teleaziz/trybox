import { expect, it } from "vitest";
import { allowed } from "../templates/boards/policy";
import { specs } from "../src/catalog";

it("permits Vikunja task moves, keeps registration and integration settings private", () => {
  expect(allowed(true, "GET", specs.vikunja.open)).toBe(true);
  expect(
    allowed(true, "PUT", "/api/v2/projects/2/views/12/buckets/8/tasks"),
  ).toBe(true);
  expect(allowed(true, "PUT", "/api/v2/tasks/1/position")).toBe(true);
  for (const path of [
    "/api/v2/register",
    "/api/v1/register",
    "/api/v2/user/settings",
    "/api/v2/projects/2/webhooks",
    "/api/v1/tokens",
    "/api/v2/tasks/1/../register",
  ]) {
    for (const method of ["POST", "PATCH", "DELETE", "PUT"])
      expect(allowed(true, method, path)).toBe(false);
  }
});
it("permits Grafana panel saves and blocks administration, proxy and data source writes", () => {
  expect(allowed(false, "GET", specs.grafana.open)).toBe(true);
  expect(
    allowed(
      false,
      "PUT",
      "/apis/dashboard.grafana.app/v2/namespaces/default/dashboards/black-friday",
    ),
  ).toBe(true);
  expect(allowed(false, "POST", "/api/ds/query")).toBe(true);
  for (const path of [
    "/api/admin/users",
    "/api/datasources/proxy/1",
    "/api/plugins/install",
    "/api/alerting",
    "/public/../api/admin/users",
  ]) {
    for (const method of ["GET", "POST", "PATCH", "DELETE", "PUT"])
      expect(allowed(false, method, path)).toBe(false);
  }
  expect(allowed(false, "POST", "/api/datasources")).toBe(false);
});
