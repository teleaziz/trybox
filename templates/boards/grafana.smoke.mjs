export async function smoke({ request, authorize, username, password }) {
  const path = "dashboards/uid/black-friday";
  await request(path, "GET", undefined, [401, 403]);
  authorize(
    "Basic " + Buffer.from(username + ":" + password).toString("base64"),
  );
  if (
    (await request("user")).isGrafanaAdmin !== false ||
    (await request("user/orgs"))[0]?.role !== "Editor"
  )
    throw new Error("Expected an editor account");
  const { dashboard } = await request(path);
  if (dashboard.panels.length !== 4)
    throw new Error("Missing dashboard panels");
  dashboard.panels[0].title = "Request rate";
  await request("dashboards/db", "POST", { dashboard, overwrite: true });
  if ((await request(path)).dashboard.panels[0].title !== "Request rate")
    throw new Error("Dashboard edit failed");
  await request("admin/users", "POST", {}, [403]);
  await request("datasources", "POST", {}, [403]);
}

export const capture = {
  viewport: { width: 1120, height: 760 },
  async afterLogin(page) {
    await page.getByText("Checkout latency").first().waitFor();
    await page.locator("canvas").first().waitFor();
    await page.waitForTimeout(1200);
  },
};
