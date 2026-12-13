import { expect, test } from "bun:test"

import { browserViewport, browserViewportConnection, resizeBrowserViewport } from "./browser-viewport"

test("remote viewport fits the full panel, with bounds and optional navigation space", () => {
  expect(browserViewport(744.9, 780.8, false)).toEqual({ width: 744, height: 780 })
  expect(browserViewport(744, 780, true)).toEqual({ width: 744, height: 752 })
  expect(browserViewport(5000, 5000, false)).toEqual({ width: 2560, height: 1600 })
  expect(browserViewport(0, 700, false)).toBeNull()
  expect(browserViewport(NaN, 700, false)).toBeNull()
})

test("only uses the existing live view's Browserbase websocket credential", () => {
  const live = (connection: string) => `https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=${encodeURIComponent(connection)}`
  expect(browserViewportConnection(live("connect.browserbase.com/debug/test?token=a+b"))).toBe("wss://connect.browserbase.com/debug/test?token=a+b")
  expect(browserViewportConnection(live("connect-v2.usw2.browserbase.com/debug/test"))).toBe("wss://connect-v2.usw2.browserbase.com/debug/test")
  for (const address of ["evil.test/path", "user:pass@connect.browserbase.com/test", "connect.browserbase.com.evil.test/test", "connect.browserbase.com:444/test"]) {
    expect(browserViewportConnection(live(address))).toBeNull()
  }
  expect(browserViewportConnection("https://evil.test/?wss=connect.browserbase.com")).toBeNull()
})

function socketFactory(browserScoped = false) {
  const calls: Array<{ id: number; method: string; params: object; sessionId?: string }> = []
  let closed = false
  const create = () => {
    const socket = new EventTarget() as EventTarget & { readyState: number; send: (value: string) => void; close: () => void }
    socket.readyState = 1
    socket.send = (value) => {
      const call = JSON.parse(value)
      calls.push(call)
      queueMicrotask(() => socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({
        id: call.id,
        ...(browserScoped && call.method === "Emulation.setDeviceMetricsOverride" && !call.sessionId
          ? { error: { message: "page domain requires session" } }
          : { result: call.method === "Target.getTargets" ? { targetInfos: [{ targetId: "page", type: "page" }] }
            : call.method === "Target.attachToTarget" ? { sessionId: "attached" } : {} }),
      }) })))
    }
    socket.close = () => { closed = true; socket.readyState = 3; socket.dispatchEvent(new Event("close")) }
    queueMicrotask(() => socket.dispatchEvent(new Event("open")))
    return socket as unknown as WebSocket
  }
  return { calls, create, closed: () => closed }
}

test("keeps the fitted viewport until cleanup without navigation or browser release", async () => {
  const socket = socketFactory()
  const controller = new AbortController()
  await resizeBrowserViewport("https://www.browserbase.com/devtools/inspector.html?wss=connect.browserbase.com/debug/test", { width: 740, height: 780 }, controller.signal, socket.create)
  expect(socket.calls.map((call) => call.method)).toEqual(["Emulation.setDeviceMetricsOverride"])
  expect(socket.calls[0].params).toEqual({ width: 740, height: 780, mobile: false, deviceScaleFactor: 1 })
  expect(socket.closed()).toBe(false)
  controller.abort()
  expect(socket.closed()).toBe(true)
})

test("attaches to the default page when the view exposes a browser-scoped socket", async () => {
  const socket = socketFactory(true)
  const controller = new AbortController()
  await resizeBrowserViewport("https://www.browserbase.com/devtools/inspector.html?wss=connect.browserbase.com/debug/test", { width: 740, height: 780 }, controller.signal, socket.create)
  expect(socket.calls.map((call) => call.method)).toEqual(["Emulation.setDeviceMetricsOverride", "Target.getTargets", "Target.attachToTarget", "Emulation.setDeviceMetricsOverride"])
  expect(socket.calls[3].sessionId).toBe("attached")
  expect(socket.closed()).toBe(false)
  controller.abort()
  expect(socket.closed()).toBe(true)
})

test("cancelled or invalid live views never open a resize connection", async () => {
  const socket = socketFactory()
  const controller = new AbortController()
  controller.abort()
  await resizeBrowserViewport("https://www.browserbase.com/devtools/inspector.html?wss=connect.browserbase.com/debug/test", { width: 740, height: 780 }, controller.signal, socket.create)
  expect(socket.calls).toHaveLength(0)
})
