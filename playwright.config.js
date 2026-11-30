// Serves the static site exactly as GitHub Pages does and drives Chromium.
const { defineConfig } = require("@playwright/test");
module.exports = defineConfig({
  testDir: "e2e",
  timeout: 60000,
  use: { baseURL: "http://localhost:4173", viewport: { width: 1440, height: 900 } },
  webServer: {
    command: "python3 -m http.server 4173",
    url: "http://localhost:4173/app/",
    reuseExistingServer: true,
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
