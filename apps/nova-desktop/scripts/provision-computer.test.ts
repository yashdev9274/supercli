import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { computerArtifact, verifyComputerArchive } from "./provision-computer"

test("desktop targets use pinned runtimes and reject unsupported targets", () => {
  expect(computerArtifact("aarch64-apple-darwin")).toEqual(computerArtifact("x86_64-apple-darwin"))
  expect(computerArtifact("x86_64-pc-windows-msvc").binary).toBe("cua-driver.exe")
  expect(() => computerArtifact("unknown")).toThrow("Unsupported")
})

test("a modified archive cannot be staged as the bundled runtime", () => {
  const bytes = Buffer.from("verified archive")
  const digest = createHash("sha256").update(bytes).digest("hex")
  verifyComputerArchive(bytes, digest)
  expect(() => verifyComputerArchive(Buffer.from("modified archive"), digest)).toThrow("checksum mismatch")
})
