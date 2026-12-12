export type CompanionConfigPatch = Record<string, unknown>

export function createConfigWriteQueue(endpoint: string, fetcher?: typeof fetch) {
  let tail: Promise<unknown> = Promise.resolve()
  return (patch: CompanionConfigPatch): Promise<Record<string, unknown>> => {
    const execute = async () => {
      const response = await (fetcher ?? fetch)(endpoint, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) throw new Error(`settings write failed: ${response.status}`)
      return (await response.json()) as Record<string, unknown>
    }
    const result = tail.then(execute, execute)
    tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}

const enqueue = createConfigWriteQueue('/plugins/maid-whale-webui/config')
const enabledListeners = new Set<(enabled: boolean) => void>()

// The sidebar toggle and settings card can be visible at the same time.
export function onCompanionEnabled(listener: (enabled: boolean) => void) {
  enabledListeners.add(listener)
  return () => {
    enabledListeners.delete(listener)
  }
}

export async function writeCompanionConfig(patch: CompanionConfigPatch) {
  const config = await enqueue(patch)
  if ('enabled' in patch && typeof config.enabled === 'boolean') {
    for (const listener of enabledListeners) listener(config.enabled)
  }
  return config
}
