import type { FastifyRequest } from 'fastify'
import { z } from 'zod'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
export const fail = (status: number, message: string): never => { throw new HttpError(status, message) }

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const r = schema.safeParse(input ?? {})
  if (r.success) return r.data
  const i = r.error.issues[0]
  throw new HttpError(400, i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)
}
export const idOf = (req: FastifyRequest, key = 'id') => {
  const n = Number((req.params as Record<string, string>)[key])
  return Number.isSafeInteger(n) && n > 0 ? n : fail(404, 'Not found.')
}
