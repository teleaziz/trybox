import { tasks, panels } from "./samples.ts";
export type Call = <T = unknown>(
  path: string,
  method?: string,
  body?: unknown,
  auth?: string,
) => Promise<T>;

export async function seedBoard(
  call: Call,
  username: string,
  password: string,
) {
  await call("/api/v1/register", "POST", {
    username,
    password,
    email: username + "@example.com",
  });
  const { token } = await call<{ token: string }>("/api/v1/login", "POST", {
    username,
    password,
  });
  const auth = "Bearer " + token;
  const project = await call<{
    id: number;
    views: { id: number; view_kind: string }[];
  }>(
    "/api/v1/projects",
    "PUT",
    { title: "Product launch", hex_color: "18a889" },
    auth,
  );
  const view = project.views.find((v) => v.view_kind === "kanban");
  if (!view) throw new Error("Kanban view missing");
  const base = "/api/v1/projects/" + project.id;
  const buckets = base + "/views/" + view.id + "/buckets";
  const stages = await call<{ id: number; title: string }[]>(
    buckets,
    "GET",
    undefined,
    auth,
  );
  const doing = stages.find((s) => s.title === "Doing");
  if (!doing || project.id !== 2 || view.id !== 12)
    throw new Error("Unexpected board layout");
  for (const [i, title] of tasks.entries()) {
    const task = await call<{ id: number }>(
      base + "/tasks",
      "PUT",
      {
        title,
        priority: [3, 4, 2, 2, 1, 3][i],
        done: i >= 4,
        due_date: new Date(Date.now() + 86400000 * (i + 1)).toISOString(),
      },
      auth,
    );
    if (i === 2 || i === 3)
      await call(
        buckets + "/" + doing.id + "/tasks",
        "POST",
        { task_id: task.id },
        auth,
      );
  }
}

export async function seedDashboard(
  call: Call,
  admin: string,
  username: string,
  password: string,
) {
  const auth = "Basic " + Buffer.from("bootstrap:" + admin).toString("base64");
  await call(
    "/api/admin/users",
    "POST",
    {
      name: "Trial editor",
      login: username,
      email: username + "@example.com",
      password,
    },
    auth,
  );
  const datasource = { type: "grafana-testdata-datasource", uid: "sample" };
  await call(
    "/api/datasources",
    "POST",
    {
      ...datasource,
      name: "Simulated traffic",
      access: "proxy",
      isDefault: true,
    },
    auth,
  );
  const dashboard = {
    uid: "black-friday",
    title: "Black Friday",
    schemaVersion: 41,
    editable: true,
    time: { from: "now-1h", to: "now" },
    timezone: "browser",
    panels: panels.map(([title, unit, color, values], i) => ({
      id: i + 1,
      title,
      type: "timeseries",
      gridPos: { x: (i % 2) * 12, y: Math.floor(i / 2) * 8, w: 12, h: 8 },
      datasource,
      targets: [
        {
          datasource,
          refId: "A",
          scenarioId: "csv_metric_values",
          stringInput: values.join(","),
          alias: title,
        },
      ],
      fieldConfig: {
        defaults: {
          unit,
          min: 0,
          color: { mode: "fixed", fixedColor: color },
          custom: {
            lineWidth: 2,
            fillOpacity: 18,
            lineInterpolation: "smooth",
          },
        },
        overrides: [],
      },
      options: { legend: { showLegend: false } },
    })),
  };
  await call("/api/dashboards/db", "POST", { dashboard }, auth);
}
