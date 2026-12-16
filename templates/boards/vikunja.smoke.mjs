export async function smoke({ request, authorize, username, password }) {
  const path = "v1/tasks/1";
  await request(path, "GET", undefined, [401, 403]);
  const login = await request("v1/login", "POST", { username, password });
  if (!login.token) throw new Error("Missing login token");
  authorize("Bearer " + login.token);
  const task = await request(path);
  if (task.title !== "Write release notes")
    throw new Error("Missing launch task");
  await request(path, "POST", { ...task, title: "Draft release notes" });
  if ((await request(path)).title !== "Draft release notes")
    throw new Error("Task edit failed");
  await request("v2/register", "POST", {}, [403]);
  await request("v1/projects/2/webhooks", "PUT", {}, [403]);
}

export const capture = {
  ready: "Invite beta testers",
  viewport: { width: 1400, height: 875 },
  scale: 0.8,
};
