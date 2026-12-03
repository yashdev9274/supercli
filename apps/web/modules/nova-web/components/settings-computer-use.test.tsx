import { describe, expect, it } from "bun:test"
import { normalizeSettingsSection } from "../settings-sections"
import { renderToStaticMarkup } from "react-dom/server"
import { ComputerUseSection } from "./settings-computer-use"

describe("Computer use settings", () => {
  it("supports direct navigation", () => {
    expect(normalizeSettingsSection("computer-use")).toBe("computer-use")
    expect(normalizeSettingsSection("unknown")).toBe("general")
  })
  it("explains browser screen capture without desktop setup", () => {
    const html = renderToStaticMarkup(<ComputerUseSection userId="user" />)
    expect(html).toContain("Capture screen")
    expect(html).toContain("review before sending")
    expect(html).not.toContain("Nova desktop")
  })
})
