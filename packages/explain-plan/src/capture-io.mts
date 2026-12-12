import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import type { PlanCapture } from './capture-file.mts'
import { parsePlanCapture } from './capture-parse.mts'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

const isGzipPath = (path: string): boolean => path.endsWith('.gz')

/** Writes a capture as JSON, gzip-compressed when the path ends in `.gz`. Creates parent folders. */
export async function writePlanCaptureFile(path: string, capture: PlanCapture): Promise<void> {
  const json = JSON.stringify(capture)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, isGzipPath(path) ? await gzipAsync(json) : json)
}

/** Reads and checks a capture written by `writePlanCaptureFile`. */
export async function readPlanCaptureFile(path: string): Promise<PlanCapture> {
  const bytes = await readFile(path)
  const text = isGzipPath(path)
    ? (await gunzipAsync(bytes)).toString('utf8')
    : bytes.toString('utf8')
  return parsePlanCapture(text)
}
