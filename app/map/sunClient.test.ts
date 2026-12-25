import { describe, expect, it, vi } from 'vitest'
import { createSunClient, type SunReply } from './sunClient'
import type { SunFrame } from './sunEngine'

function setup() {
  const posted: any[] = []
  const worker = {
    onmessage: null as ((e: { data: SunReply }) => void) | null,
    onerror: null as (() => void) | null,
    postMessage: (m: unknown) => posted.push(m),
    terminate: vi.fn(),
  }
  const on = { frame: vi.fn(), error: vi.fn() }
  const client = createSunClient({ area: [], lat: 0, lng: 0, tracks: [] }, on, () => worker as unknown as Worker)
  const reply = (data: SunReply) => worker.onmessage!({ data })
  const frame = (seq: number) => reply({ type: 'frame', seq, frame: { ms: seq } as SunFrame })
  const computes = () => posted.filter(m => m.type === 'compute')
  return { client, worker, on, reply, frame, computes, posted }
}

describe('sun client', () => {
  it('loads first, then computes one moment at a time and keeps only the latest one waiting', () => {
    const { client, frame, computes, posted, on } = setup()
    expect(posted[0].type).toBe('load')
    client.request(1)
    client.request(2)
    client.request(3)
    expect(computes().map(m => m.utcMs)).toEqual([1])
    frame(computes()[0].seq)
    expect(computes().map(m => m.utcMs)).toEqual([1, 3])
    frame(computes()[1].seq)
    expect(on.frame).toHaveBeenCalledTimes(2)
  })

  it('ignores a result that is not the one it is waiting for', () => {
    const { client, frame, on } = setup()
    client.request(1)
    frame(99)
    expect(on.frame).not.toHaveBeenCalled()
  })

  it('ignores anything that arrives after destroy', () => {
    const { client, worker, frame, computes, on } = setup()
    client.request(1)
    client.destroy()
    frame(computes()[0].seq)
    client.request(2)
    expect(on.frame).not.toHaveBeenCalled()
    expect(computes()).toHaveLength(1)
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it.each(['message', 'crash'])('terminates the worker and reports an error (%s)', (how) => {
    const { worker, reply, on } = setup()
    if (how === 'message') reply({ type: 'error' })
    else worker.onerror!()
    expect(on.error).toHaveBeenCalledOnce()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('reports an error where workers cannot start', async () => {
    const on = { frame: vi.fn(), error: vi.fn() }
    createSunClient({ area: [], lat: 0, lng: 0, tracks: [] }, on, () => { throw new Error('no workers') })
    await Promise.resolve()
    expect(on.error).toHaveBeenCalledOnce()
  })
})
