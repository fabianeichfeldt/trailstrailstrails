// Page side of the sun worker: one calculation at a time, only the latest request waits.
import type { SunFrame, SunJob, SunStats } from './sunEngine'

export type SunMessage = { type: 'load'; job: SunJob } | { type: 'compute'; seq: number; utcMs: number }
export type SunReply =
  | { type: 'loaded'; stats: SunStats }
  | { type: 'frame'; seq: number; frame: SunFrame }
  | { type: 'error' }

export interface SunClient {
  request(utcMs: number): void
  destroy(): void
}

const spawnWorker = () => new Worker(new URL('./sunWorker.ts', import.meta.url), { type: 'module' })

export function createSunClient(
  job: SunJob,
  on: { frame(frame: SunFrame): void; error(): void },
  spawn: () => Worker = spawnWorker,
): SunClient {
  let worker: Worker | null = null
  let seq = 0
  let running = 0
  let waiting: number | null = null

  function send(utcMs: number) {
    running = ++seq
    worker!.postMessage({ type: 'compute', seq, utcMs } satisfies SunMessage)
  }
  function destroy() {
    worker?.terminate()
    worker = null
    waiting = null
  }
  function fail() {
    if (!worker) return
    destroy()
    on.error()
  }

  try {
    worker = spawn()
    worker.onmessage = ({ data }: MessageEvent<SunReply>) => {
      // A terminated worker's queued messages may still arrive.
      if (!worker) return
      if (data.type === 'error') return fail()
      if (data.type !== 'frame' || data.seq !== running) return
      running = 0
      on.frame(data.frame)
      if (worker && waiting !== null) {
        send(waiting)
        waiting = null
      }
    }
    worker.onerror = fail
    worker.postMessage({ type: 'load', job } satisfies SunMessage)
  }
  catch {
    worker = null
    queueMicrotask(on.error)
  }

  return {
    request(utcMs) {
      if (!worker) return
      if (running) waiting = utcMs
      else send(utcMs)
    },
    destroy,
  }
}
