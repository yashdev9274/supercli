export const SETTINGS_SECTIONS = [
  "general",
  "appearance",
  "profile",
  "projects",
  "models",
  "computer-use",
  "activity",
  "usage",
  "billing",
  "shortcuts",
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]

export function normalizeSettingsSection(value?: string | null): SettingsSectionId {
  if (value && (SETTINGS_SECTIONS as readonly string[]).includes(value)) {
    return value as SettingsSectionId
  }
  return "general"
}
