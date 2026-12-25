const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function checkShowcase(origin, backend) {
  assert.notEqual(origin, backend);
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const failures = [];
    const apiCalls = new Set();
    page.on("pageerror", (error) => failures.push(error.message));
    page.on("response", (res) => {
      const url = new URL(res.url());
      if (url.origin === backend) apiCalls.add(url.pathname);
      if ([origin, backend].includes(url.origin) && res.status() >= 400)
        failures.push([res.status(), res.url()]);
    });
    const password = randomUUID();
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto(origin);
    await button("Create account").click();
    for (const action of ["Create account", "Sign in"]) {
      await page.locator("#login-email").fill("demo@example.org");
      await page.locator("#login-password").fill(password);
      await button(action).click();
      await page.getByText("Live", { exact: true }).first().waitFor();
      await page.getByText("Staff & roster", { exact: true }).first().waitFor();
      if (action === "Create account") await button("Sign out").click();
    }
    await page.reload();
    await page.getByText("Book a ride").click();
    await page.getByText("Request an ambulance", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("Request an ambulance", { exact: true }).waitFor();
    await page.getByText("Hospital portal").click();
    await button("Sign out").click();
    await page.setViewportSize({ width: 375, height: 800 });
    await page.getByText("Book an ambulance", { exact: true }).click();
    await page.getByText("Request an ambulance", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).origin, origin);
    await page.goto(origin + "/operations");
    await button("Sign in").waitFor();
    assert.deepEqual(failures, []);
    for (const path of ["/api/auth/demo", "/api/auth/login", "/api/public/me", "/socket.io/"])
      assert.ok(apiCalls.has(path), "Expected backend request to " + path);
    console.log("Chrome passed cross-origin signup, login, live updates, booking and operations");
  } finally {
    await browser.close();
  }
};
