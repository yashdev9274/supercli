import { expect, test } from "bun:test"
import { isComputerRequestOrigin } from "./request-origin"

const request = (origin: string, extra: Record<string, string> = {}) => new Request("http://localhost:3003/api/nova/computer-use/link", {
  method: "POST", headers: { origin, host: "nova.localhost:3003", "sec-fetch-site": "same-origin", ...extra },
})

test("computer access accepts Nova's public dev Host when Next normalizes the URL", () => {
  expect(isComputerRequestOrigin(request("http://nova.localhost:3003"))).toBe(true)
  expect(isComputerRequestOrigin(new Request("http://localhost:3003/api/nova/computer-use", { headers: { origin: "http://localhost:3003" } }))).toBe(true)
  expect(isComputerRequestOrigin(request("https://nova.supercodeai.tech", { host: "nova.supercodeai.tech", "x-forwarded-proto": "http" }))).toBe(true)
})

test("computer access rejects cross-site, wrong-port and forged forwarded origins", () => {
  for (const origin of ["http://nova.localhost:3000", "http://nova.localhost:3003/", "http://localhost:3003", "null", "https://evil.example", "http://nova.localhost:3003.evil.example", ""]) {
    expect(isComputerRequestOrigin(request(origin))).toBe(false)
  }
  expect(isComputerRequestOrigin(request("http://nova.localhost:3003", { "sec-fetch-site": "cross-site" }))).toBe(false)
  expect(isComputerRequestOrigin(request("https://evil.example", { "x-forwarded-host": "evil.example" }))).toBe(false)
  expect(isComputerRequestOrigin(request("http://nova.supercodeai.tech", { host: "nova.supercodeai.tech" }))).toBe(false)
  for (const host of ["nova.localhost:3003/path", "user@nova.localhost:3003", "nova.localhost:3003,evil.example", "nova.localhost:bad"]) {
    expect(isComputerRequestOrigin(request("http://nova.localhost:3003", { host }))).toBe(false)
  }
})
