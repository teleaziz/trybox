migrate((app) => {
  const email = $os.getenv("TRYBOX_USERNAME");
  const password = $os.getenv("TRYBOX_PASSWORD");
  if (
    !/^trial-[a-f0-9]{12}@example\.com$/.test(email) ||
    !/^[A-Za-z0-9_-]{32}$/.test(password)
  ) {
    throw new Error("Missing or invalid trial credentials");
  }
  const admin = new Record(app.findCollectionByNameOrId("_superusers"));
  admin.setEmail(email);
  admin.setPassword(password);
  admin.setVerified(true);
  app.save(admin);

  const tasks = new Collection({
    name: "tasks",
    type: "base",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { name: "name", type: "text", required: true, max: 100 },
      {
        name: "status",
        type: "select",
        required: true,
        maxSelect: 1,
        values: ["Planned", "In progress", "Done"],
      },
    ],
  });
  app.save(tasks);
  for (const [name, status] of [
    ["Refresh the docs", "In progress"],
    ["Update the landing page", "Planned"],
    ["Invite beta testers", "Done"],
  ]) {
    const task = new Record(tasks);
    task.set("name", name);
    task.set("status", status);
    app.save(task);
  }
});
