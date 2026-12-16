export async function smoke({ request, authorize, username, password }) {
  const path = "notes/Release%20checklist";
  await request(path, "GET", undefined, [401, 403]);
  const token = (await request("token", "POST", { username, password }))
    .access_token;
  if (!token) throw new Error("Login failed");
  authorize("Bearer " + token);
  if (!(await request(path)).content.includes("Launch the beta"))
    throw new Error("Seed missing");
  await request(path, "PATCH", { newContent: "Launch approved" });
  if ((await request(path)).content !== "Launch approved")
    throw new Error("Note edit failed");
}

export const capture = {
  async afterLogin(page) {
    await page.getByText("Search performance", { exact: true }).first().click();
    await page
      .getByText(/Our initial query/)
      .first()
      .waitFor();
  },
};
