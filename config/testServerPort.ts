import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'

/**
 * Where a browser-suite run records the port its own Vite server listens on. Playwright loads its config in the
 * runner and again in every worker; the runner picks the port and sets this, and the workers, which inherit
 * the runner's environment, read it back, so all of them agree. Set it yourself to choose the port.
 */
export const TEST_SERVER_PORT_VARIABLE = 'GIT_MANAGER_E2E_PORT'

const PORT = /^[1-9]\d{0,4}$/
const HIGHEST_PORT = 65535

/**
 * The browser suite's server port: the one this run recorded, or else one nothing is listening on now, which
 * it records. A port picked per run is what lets two worktrees run the suite at once. The server still starts
 * with --strictPort and is never reused, so if something takes the port before Vite does, the run fails
 * rather than testing someone else's server.
 */
export async function testServerPort(env: NodeJS.ProcessEnv): Promise<number> {
  const recorded = env[TEST_SERVER_PORT_VARIABLE]
  if (recorded !== undefined) return portFrom(recorded)
  const port = await freePort()
  env[TEST_SERVER_PORT_VARIABLE] = String(port)
  return port
}

function portFrom(recorded: string): number {
  if (!PORT.test(recorded) || Number(recorded) > HIGHEST_PORT) {
    throw new Error(`${TEST_SERVER_PORT_VARIABLE} must be a port number (1–65535), not "${recorded}"`)
  }
  return Number(recorded)
}

/** A port the system hands out as unused, on the host Vite listens on (localhost). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, 'localhost', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}
