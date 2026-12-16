export async function smoke({ request, authorize, username, password }) {
  const path = "collections/tasks/records";
  await request(path, "GET", undefined, [403]);
  const token = (
    await request("collections/_superusers/auth-with-password", "POST", {
      identity: username,
      password,
    })
  ).token;
  if (!token) throw new Error("Login failed");
  authorize(token);
  const collections = (await request("collections")).items;
  if (collections.length !== 1 || collections[0].name !== "tasks")
    throw new Error("Unexpected collection visible");
  const records = (await request(path)).items;
  const first = records.find((row) => row.name === "Refresh the docs");
  if (!first || records.length !== 3) throw new Error("Seed missing");
  const recordPath = path + "/" + first.id;
  await request(recordPath, "PATCH", { status: "Done" });
  if ((await request(recordPath)).status !== "Done")
    throw new Error("Task edit failed");
  for (const [path, method] of [
    ["settings", "PATCH"],
    ["collections", "POST"],
    ["backups", "GET"],
    ["batch", "POST"],
    ["collections/_superusers/records", "POST"],
    ["collections/_superusers/records", "GET"],
    ["collections/users/records", "GET"],
    [recordPath, "DELETE"],
  ]) {
    await request(path, method, method === "GET" ? undefined : {}, [403]);
  }
}

export const capture = { ready: "Invite beta testers" };
