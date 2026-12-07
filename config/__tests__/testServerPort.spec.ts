// @vitest-environment node
import { createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { TEST_SERVER_PORT_VARIABLE, testServerPort } from '../testServerPort'

/** Listens on this port for as long as the callback runs: proof that nothing else had it. */
async function whileListeningOn<T>(port: number, callback: () => Promise<T>): Promise<T> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, 'localhost', resolve)
  })
  try {
    return await callback()
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

describe('testServerPort', () => {
  it('picks a port nothing is listening on, and records it for the workers', async () => {
    const env: NodeJS.ProcessEnv = {}

    const port = await testServerPort(env)

    expect(env[TEST_SERVER_PORT_VARIABLE]).toBe(String(port))
    await whileListeningOn(port, async () => {})
  })

  it('gives a worker the port its run recorded, without looking for another', async () => {
    await expect(testServerPort({ [TEST_SERVER_PORT_VARIABLE]: '4317' })).resolves.toBe(4317)
  })

  it('never picks a port another run is listening on', async () => {
    const first = await testServerPort({})

    const second = await whileListeningOn(first, () => testServerPort({}))

    expect(second).not.toBe(first)
  })

  it.each(['', 'abc', '0', '65536', '43.5', ' 4317'])('refuses %j as a recorded port', async (recorded) => {
    await expect(testServerPort({ [TEST_SERVER_PORT_VARIABLE]: recorded })).rejects.toThrow(
      `${TEST_SERVER_PORT_VARIABLE} must be a port number (1–65535), not "${recorded}"`,
    )
  })
})
