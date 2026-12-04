export type ChatAppearance = {
  background: string
  ascii: string
  text: string | null
  image?: "night" | "clouds"
  effect?: "ascii" | "image" | "video"
  brightness?: number
  blur?: number
  imageOpacity?: number
  bottomFade?: number
  overlayOpacity?: number
  inputOpacity?: number
}

export const BACKGROUND_DEFAULTS = {
  effect: "video" as const,
  brightness: 100,
  blur: 0,
  imageOpacity: 100,
  bottomFade: 40,
  overlayOpacity: 0,
  inputOpacity: 85,
}

export const DEFAULT_CHAT_APPEARANCE: ChatAppearance = {
  background: "#0e0e10",
  ascii: "#a3aaa7",
  text: null,
}

export const CHAT_APPEARANCE_PRESETS = [
  { name: "Graphite", background: DEFAULT_CHAT_APPEARANCE.background, ascii: "#a3aaa7" },
  { name: "Midnight", background: "#0b172b", ascii: "#60a5fa" },
  { name: "Forest", background: "#0c211b", ascii: "#6ee7b7" },
  { name: "Ember", background: "#25140e", ascii: "#fb923c" },
  { name: "Paper", background: "#f1eee7", ascii: "#786c58" },
] as const

const HEX_COLOR = /^#[0-9a-f]{6}$/i

export function parseChatAppearance(raw: string | null): ChatAppearance {
  try {
    const value: unknown = JSON.parse(raw ?? "null")
    if (!value || typeof value !== "object") return DEFAULT_CHAT_APPEARANCE
    const record = value as Record<string, unknown>
    const color = (key: string, fallback: string) =>
      typeof record[key] === "string" && HEX_COLOR.test(record[key]) ? record[key] : fallback
    const adjustments: Partial<ChatAppearance> = {}
    for (const [key, max] of [["brightness", 200], ["blur", 20], ["imageOpacity", 100], ["bottomFade", 100], ["overlayOpacity", 100], ["inputOpacity", 100]] as const) {
      const number = record[key]
      if (typeof number === "number" && Number.isFinite(number)) adjustments[key] = Math.max(0, Math.min(max, number))
    }
    return {
      background: color("background", DEFAULT_CHAT_APPEARANCE.background),
      ascii: color("ascii", DEFAULT_CHAT_APPEARANCE.ascii),
      text: typeof record.text === "string" && HEX_COLOR.test(record.text) ? record.text : null,
      ...(record.image === "clouds" ? { image: "clouds" as const } : {}),
      ...(["ascii", "image", "video"].includes(String(record.effect)) ? { effect: record.effect as ChatAppearance["effect"] } : {}),
      ...adjustments,
    }
  } catch {
    return DEFAULT_CHAT_APPEARANCE
  }
}

export function contrastingText(background: string): string {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(background.slice(offset, offset + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  return luminance > 0.179 ? "#000000" : "#ffffff"
}
