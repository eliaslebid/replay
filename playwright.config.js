// Serves the static site exactly as GitHub Pages does and drives Chromium.
const { defineConfig } = require("@playwright/test");
// PORT lets a second checkout run its suite beside this one without sharing a server.
const port = process.env.PORT || 4173;
module.exports = defineConfig({
  testDir: "e2e",
  timeout: 60000,
  use: { baseURL: "http://localhost:" + port, viewport: { width: 1440, height: 900 } },
  webServer: {
    command: "python3 e2e/serve.py " + port,   // http.server with a listen queue deep enough for every worker
    url: "http://localhost:" + port + "/app/",
    reuseExistingServer: true,
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
