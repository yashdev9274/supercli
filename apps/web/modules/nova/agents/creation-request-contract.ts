import { z } from "zod"

export const creationRequestId = z.string().uuid()
