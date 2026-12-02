import { homedir } from "node:os"
import { join } from "node:path"

export const CONFIG_DIR = join(homedir(), ".better-auth")
export const TOKEN_FILE = join(CONFIG_DIR, "token.json")
