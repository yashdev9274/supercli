import { describe, expect, test } from "bun:test"

import { browserEmbedUrl, browserLiveViewUrl } from "./browser-view"

describe("Browserbase Live View URL", () => {
  test("accepts the documented HTTPS devtools surface", () => {
    expect(browserLiveViewUrl("https://www.browserbase.com/devtools/inspector.html?sessionId=test")).toBe("https://www.browserbase.com/devtools/inspector.html?sessionId=test")
  })
  test("accepts the fullscreen surface returned by Browserbase", () => {
    expect(browserLiveViewUrl("https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=test")).toBe("https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=test")
  })
  test("upgrades legacy viewer links without altering signed parameters", () => {
    const url = new URL(browserEmbedUrl("https://www.browserbase.com/devtools/inspector.html?wss=wss%3A%2F%2Fconnect.browserbase.com%2F%3Ftoken%3Da%2Bb&navbar=true")!)
    expect(url.pathname).toBe("/devtools-fullscreen/inspector.html")
    expect(url.searchParams.get("navbar")).toBe("false")
    expect(url.searchParams.get("wss")).toBe("wss://connect.browserbase.com/?token=a+b")
    expect(url.searchParams.getAll("navbar")).toEqual(["false"])
    expect(browserEmbedUrl(url.href)).toBe(url.href)
  })
  test("accepts Browserbase's fullscreen redirect destination", () => {
    const url = "https://www.browserbase.com/devtools-fullscreen-compiled/index.html?wss=test"
    expect(browserLiveViewUrl(url)).toBe(url)
    expect(browserEmbedUrl(url)).toBe(`${url}&navbar=false`)
  })
  test("does not re-encode signed query values", () => {
    const url = "https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=hello%20world%2btest&token=a%2fb"
    expect(browserEmbedUrl(url)).toBe(`${url}&navbar=false`)
  })
  test("can reveal the address bar for navigating an empty remote page", () => {
    expect(browserEmbedUrl("https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=test&navbar=false", true))
      .toBe("https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=test&navbar=true")
  })
  test("adds navbar=false to fullscreen URLs with no existing query", () => {
    expect(browserEmbedUrl("https://www.browserbase.com/devtools-fullscreen/inspector.html"))
      .toBe("https://www.browserbase.com/devtools-fullscreen/inspector.html?navbar=false")
  })
  test("rejects other origins, credentials, ports, scripts and paths", () => {
    for (const value of [null, "javascript:alert(1)", "http://www.browserbase.com/devtools/a", "https://www.browserbase.com.evil.test/devtools/a", "https://evil.test/devtools/a", "https://user:pass@www.browserbase.com/devtools/a", "https://www.browserbase.com:444/devtools/a", "https://www.browserbase.com/login"]) {
      expect(browserLiveViewUrl(value)).toBeNull()
      expect(browserEmbedUrl(value)).toBeNull()
    }
  })
})
