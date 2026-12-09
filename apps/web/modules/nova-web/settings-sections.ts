export const SETTINGS_SECTIONS = [
  "profile",
  "general",
  "appearance",
  "shortcuts",
  "models",
  "usage",
  "billing",
  "computer-use",
  "projects",
  "activity",
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]

export function normalizeSettingsSection(value?: string | null): SettingsSectionId {
  if (value && (SETTINGS_SECTIONS as readonly string[]).includes(value)) {
    return value as SettingsSectionId
  }
  return "general"
}
