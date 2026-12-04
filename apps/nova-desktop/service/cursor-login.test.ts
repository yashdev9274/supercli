import { expect, test } from "bun:test"
import { cursorLoginUrl } from "./cursor-login"

const url = `https://cursor.com/loginDeepControl?challenge=${"a".repeat(43)}&uuid=12345678-1234-1234-1234-123456789abc&mode=login&redirectTarget=cli`

test("Cursor sign-in requires a complete CLI challenge and preserves all query parameters", () => {
  expect(cursorLoginUrl(`Open ${url} in your browser\n`)).toBe(url)
  for (const text of [url.replace("cursor.com", "cursor.com.attacker.test"), url.replace("https:", "http:"), url.replace("https://", "https://user:password@"), url.replace("&uuid=12345678-1234-1234-1234-123456789abc", ""), url.replace("&redirectTarget=cli", ""), url.replace("mode=login", "mode=other"), "https://cursor.com/loginDeepControl?challenge=partial", "no link"]) expect(cursorLoginUrl(text)).toBeNull()
})

test("reassembles Ink terminal wraps, including wraps inside the URL query", () => {
  for (const width of [20, 40, 78, 120]) {
    const wrapped = url.match(new RegExp(`.{1,${width}}`, "g"))!.join("\n  ")
    expect(cursorLoginUrl(`\u001b[2KAuthenticating…\n  Open: ${wrapped}\n  Waiting for browser authentication…`)).toBe(url)
  }
})

test("does not expose a partial URL while stdout arrives in separate chunks", () => {
  for (let index = 0; index < url.length; index++) expect(cursorLoginUrl(url.slice(0, index))).toBeNull()
  expect(cursorLoginUrl(url)).toBe(url)
})
