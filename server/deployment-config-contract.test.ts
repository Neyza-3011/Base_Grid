import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("deployment configuration contract", () => {
  it("keeps Render health checks enabled while preserving manual production deploy approval", () => {
    const renderConfig = readFileSync(path.resolve(process.cwd(), "render.yaml"), "utf8");
    expect(renderConfig).toMatch(/^\s+healthCheckPath:\s*\/health\s*$/m);
    expect(renderConfig).toMatch(/^\s+autoDeploy:\s*false\s*$/m);
  });

  it("guards the CI-gated Render deployment workflow", () => {
    const workflow = readFileSync(
      path.resolve(process.cwd(), ".github/workflows/deploy-render.yml"),
      "utf8",
    );
    expect(workflow).toContain('workflows: ["CI"]');
    expect(workflow).toContain("RENDER_DEPLOY_HOOK_URL");
    expect(workflow).toContain("ref=\u0024{EXPECTED_SHA}");
    expect(workflow).toContain(".commit == $sha");
    const app = readFileSync(path.resolve(process.cwd(), "server/app.ts"), "utf8");
    expect(app).toContain("process.env.RENDER_GIT_COMMIT || null");
    expect(workflow).toContain("/ready");
  });

  it("keeps Vercel Git auto-deploy disabled and routes API calls to the Render backend", () => {
    const vercelConfig = JSON.parse(
      readFileSync(path.resolve(process.cwd(), "frontend/vercel.json"), "utf8"),
    );
    expect(vercelConfig.git?.deploymentEnabled).toBe(false);
    expect(vercelConfig.rewrites).toContainEqual({
      source: "/api/:path*",
      destination: "https://base-grid.onrender.com/api/:path*",
    });
  });
});
