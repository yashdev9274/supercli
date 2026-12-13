// Disposable integration fixture: deliberately killed after a simulated effect.
import { mock } from "bun:test"
import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "../../../../../packages/db/src/generated"

const raw = process.env.PHASE3_TEST_DATABASE_URL
if (!raw) throw new Error("Missing disposable database URL")
const url = new URL(raw)
const schema = url.searchParams.get("schema") ?? ""
if (!["127.0.0.1", "localhost"].includes(url.hostname) || !/^\/nova_phase3_test[A-Za-z0-9_-]*$/.test(url.pathname) || !/^nova_phase3_[a-f0-9]+$/.test(schema)) throw new Error("Unsafe worker fixture database")
const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: raw, options: `-c search_path=${schema}` }, { schema }) })
mock.module("@super/db", () => ({ default: client }))
const { claimRoutineRun } = await import("../routines/lifecycle")
const runId = process.argv[2]!
if (await claimRoutineRun(runId, "killed-worker", new Date()) !== "claimed") throw new Error("Fixture could not claim delivery")
await client.$executeRaw`INSERT INTO phase3_effect (delivery_id) VALUES (${runId})`
console.log("effect-applied")
setInterval(() => {}, 1000)
await new Promise(() => {})
