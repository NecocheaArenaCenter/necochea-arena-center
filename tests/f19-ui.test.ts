import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function read(relative: string): string {
  return readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");
}

describe("F19 pilot card wiring", () => {
  it("renders the pilot controls, feedback and destructive confirmation", () => {
    const card = read("admin/src/components/PilotCard.tsx");
    expect(card).toContain("Aviso 15 min");
    expect(card).toContain("Aviso 5 min");
    expect(card).toContain("window.confirm");
    expect(card).toContain('role="status"');
    expect(card).toContain("sendAgentCommand");
    expect(card).toContain("disabled");
    // Controls are gated on a settled request and a registered, online agent.
    expect(card).toContain("busy || !pilot.online || !pilot.registered");
    // A declined reboot confirmation must abort the command (early return).
    expect(card).toMatch(/if \(!window\.confirm[\s\S]{0,160}?return;/);
    // 15/5 presets share the operator-triggered duration constant.
    expect(card).toContain("PRESET_WARNING_SECONDS");
  });

  it("keeps the boxes screen wired to the pilot and the 5s poll", () => {
    const screen = read("admin/src/screens/Boxes.tsx");
    expect(screen).toContain("data.pilot");
    expect(screen).toContain("PilotCard");
    expect(screen).toContain("pollMs: 5000");
    // F18 skeleton assertions must keep passing.
    expect(screen).toContain("pc.controls.actions");
    expect(screen).toContain("disabled");
    expect(screen).toContain("Agente:");
  });

  it("exposes the agents API, pilot types and polling hook", () => {
    const api = read("admin/src/api.ts");
    expect(api).toContain('"/api/agents"');
    expect(api).not.toContain('"/api/agents/register"');
    expect(read("admin/src/types.ts")).toContain("PcPilot");
    const hook = read("admin/src/useApi.ts");
    expect(hook).toContain("pollMs");
    expect(hook).toContain("visibilitychange");
  });
});
