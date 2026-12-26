import { describe, expect, it, vi } from 'vitest'
import type { FolderSearchResult, FoundRepository, Repository } from '@/types/git'
import { useFolderSearchFlow } from '../folderSearchFlow'

const repo = (id: string, more: Partial<FoundRepository> = {}): FoundRepository => ({
  id,
  name: id,
  path: `C:\\dev\\${id}`,
  inside: '',
  listed: false,
  worktreeOf: null,
  ...more,
})

/** The flow on a source whose searches and adding the test answers itself. */
function setup() {
  const searches: { find(...found: FoundRepository[]): void; finish(result?: FolderSearchResult): void; fail(error: Error): void }[] = []
  const events: string[] = []
  const source = {
    findRepositories: vi.fn(
      (onFound: (found: FoundRepository[]) => void) =>
        new Promise<FolderSearchResult>((resolve, reject) => {
          searches.push({ find: (...found) => onFound(found), finish: (result = { unreadable: 0 }) => resolve(result), fail: reject })
        }),
    ),
    stopFinding: vi.fn(async () => void searches.at(-1)!.finish()),
    addFoundRepositories: vi.fn(async (ids: string[]) => ids.map((id) => ({ id: `listed-${id}`, name: id, worktreeOf: null }) as Repository)),
  }
  const report = { info: vi.fn(), notice: vi.fn(), warn: vi.fn(), failure: vi.fn(), retract: vi.fn() }
  const listAdded = vi.fn(async (added: Repository[]) => void events.push(`listed ${added.map(({ name }) => name).join(' ')}`))
  let otherOperationRuns = false
  let refreshed = Promise.resolve()
  const flow = useFolderSearchFlow({
    source,
    report,
    runAdding: async (work) => {
      if (!otherOperationRuns) await work(refreshed)
    },
    listAdded,
  })
  return { flow, source, report, listAdded, searches, whileAnotherOperationRuns: () => (otherOperationRuns = true), afterRefresh: (refresh: Promise<void>) => (refreshed = refresh) }
}

const tickedIn = (flow: ReturnType<typeof useFolderSearchFlow>) => [...flow.folderSearch.value!.ticked]
const settle = () => new Promise((resolve) => setTimeout(resolve))

describe('searching a folder for repositories to add', () => {
  it('shows them as they are found, ticking those that are new: not the listed, nor worktrees', async () => {
    const { flow, searches } = setup()
    void flow.searchFolder('C:\\dev')
    expect(flow.folderSearch.value).toMatchObject({ folder: 'C:\\dev', found: [], state: 'looking', error: null })
    searches[0]!.find(repo('api'), repo('web', { listed: true }))
    searches[0]!.find(repo('api-hotfix', { worktreeOf: 'api' }), repo('tools'))
    expect(flow.folderSearch.value!.found.map(({ id }) => id)).toEqual(['api', 'web', 'api-hotfix', 'tools'])
    expect(tickedIn(flow)).toEqual(['api', 'tools'])

    searches[0]!.finish({ unreadable: 2 })
    await settle()
    expect(flow.folderSearch.value).toMatchObject({ state: 'finished', unreadable: 2 })
  })

  it('adds those ticked in the order they were found, closes, and says how many', async () => {
    const { flow, source, searches, listAdded, report } = setup()
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'), repo('hotfix', { worktreeOf: 'api' }), repo('tools'), repo('web'))
    searches[0]!.finish()
    await settle()
    flow.toggleFound('api')
    flow.toggleFound('api')
    flow.toggleFound('web')
    flow.toggleFound('hotfix')
    await flow.addTicked()
    expect(source.addFoundRepositories).toHaveBeenCalledWith(['api', 'hotfix', 'tools'])
    expect(source.stopFinding).not.toHaveBeenCalled()
    expect(listAdded.mock.calls[0]![0].map(({ id }) => id)).toEqual(['listed-api', 'listed-hotfix', 'listed-tools'])
    expect(flow.folderSearch.value).toBeNull()
    expect(report.info).toHaveBeenCalledWith('Added 3 repositories')
  })

  it('counts repositories, not the worktrees that came with them', async () => {
    const { flow, source, searches, listAdded, report } = setup()
    source.addFoundRepositories.mockResolvedValueOnce([
      { id: 'api', name: 'api', worktreeOf: null },
      { id: 'hotfix', name: 'hotfix', worktreeOf: 'api' },
    ] as Repository[])
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'))
    await flow.addTicked()
    expect(listAdded.mock.calls[0]![0]).toHaveLength(2)
    expect(report.info).toHaveBeenCalledWith('Added 1 repository')
  })

  it('adds what is ticked while it still looks, and takes nothing found later', async () => {
    const { flow, source, searches } = setup()
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'))
    source.addFoundRepositories.mockImplementation(async (ids) => {
      searches[0]!.find(repo('late'))
      expect(flow.folderSearch.value).toMatchObject({ adding: true, state: 'stopped', found: [{ id: 'api' }] })
      return ids.map((id) => ({ id, name: id }) as Repository)
    })
    await flow.addTicked()
    expect(source.addFoundRepositories).toHaveBeenCalledWith(['api'])
  })

  it('stops looking and takes what is ticked as soon as it is asked to add, though a refresh has to end first', async () => {
    const { flow, source, searches, afterRefresh } = setup()
    let endRefresh = () => {}
    afterRefresh(new Promise((resolve) => (endRefresh = resolve)))
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'))
    const adding = flow.addTicked()
    searches[0]!.find(repo('late'))
    await flow.closeFolderSearch()
    expect(flow.folderSearch.value).toMatchObject({ adding: true, state: 'stopped', found: [{ id: 'api' }] })
    expect(source.stopFinding).toHaveBeenCalledTimes(1)
    expect(source.addFoundRepositories).not.toHaveBeenCalled()
    endRefresh()
    await adding
    expect(source.addFoundRepositories).toHaveBeenCalledWith(['api'])
  })

  it('keeps what was found when it is stopped', async () => {
    const { flow, source, searches } = setup()
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'))
    await flow.stopSearch()
    searches[0]!.find(repo('late'))
    await settle()
    expect(source.stopFinding).toHaveBeenCalledTimes(1)
    expect(flow.folderSearch.value).toMatchObject({ state: 'stopped', found: [{ id: 'api' }] })
    expect(tickedIn(flow)).toEqual(['api'])
    await flow.stopSearch()
    expect(source.stopFinding).toHaveBeenCalledTimes(1)
  })

  it('ticks and unticks every row but the listed, and what is found afterwards follows', () => {
    const { flow, searches } = setup()
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'), repo('web', { listed: true }), repo('hotfix', { worktreeOf: 'api' }))
    flow.untickAllFound()
    searches[0]!.find(repo('tools'))
    expect(tickedIn(flow)).toEqual([])
    flow.tickAllFound()
    searches[0]!.find(repo('docs'))
    expect(tickedIn(flow)).toEqual(['api', 'hotfix', 'tools', 'docs'])
  })

  it('closes adding nothing, ends the search, and shows none of what comes late for it', async () => {
    const { flow, source, searches, listAdded } = setup()
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'))
    flow.untickAllFound()
    await flow.closeFolderSearch()
    expect(flow.folderSearch.value).toBeNull()
    expect(source.stopFinding).toHaveBeenCalledTimes(1)

    void flow.searchFolder('D:\\work')
    searches[0]!.find(repo('late'))
    expect(flow.folderSearch.value).toMatchObject({ folder: 'D:\\work', found: [], state: 'looking' })
    // Unticking all was about the other folder.
    searches[1]!.find(repo('site'))
    expect(tickedIn(flow)).toEqual(['site'])
    searches[1]!.finish()
    await settle()
    await flow.closeFolderSearch()
    expect(source.stopFinding).toHaveBeenCalledTimes(1)
    expect(listAdded).not.toHaveBeenCalled()
  })

  it('says in the dialog why a folder couldn’t be searched', async () => {
    const { flow, searches } = setup()
    void flow.searchFolder('E:\\')
    searches[0]!.fail(new Error('E:\\ can’t be read'))
    await settle()
    expect(flow.folderSearch.value).toMatchObject({ state: 'stopped', error: 'E:\\ can’t be read', found: [] })
  })

  it('stays open with the reason when adding fails, so that it can be tried again', async () => {
    const { flow, source, searches, report, listAdded } = setup()
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'))
    source.addFoundRepositories.mockRejectedValueOnce(new Error('the list couldn’t be saved'))
    await flow.addTicked()
    expect(flow.folderSearch.value).toMatchObject({ adding: false, error: 'the list couldn’t be saved', found: [{ id: 'api' }] })
    expect(report.failure).toHaveBeenCalledWith('Failed: the list couldn’t be saved', { alreadyShown: true })
    expect(listAdded).not.toHaveBeenCalled()
    await flow.addTicked()
    expect(flow.folderSearch.value).toBeNull()
  })

  it('can’t be closed, or asked to add again, while it adds', async () => {
    const { flow, source, searches } = setup()
    void flow.searchFolder('C:\\dev')
    searches[0]!.find(repo('api'))
    let finishAdding = () => {}
    source.addFoundRepositories.mockReturnValueOnce(new Promise((resolve) => (finishAdding = () => resolve([]))))
    const adding = flow.addTicked()
    await flow.closeFolderSearch()
    await flow.addTicked()
    expect(flow.folderSearch.value).toMatchObject({ adding: true })
    finishAdding()
    await adding
    expect(source.addFoundRepositories).toHaveBeenCalledTimes(1)
  })

  it('adds nothing with nothing ticked, or while another operation runs', async () => {
    const { flow, source, searches, whileAnotherOperationRuns } = setup()
    void flow.searchFolder('C:\\dev')
    await flow.addTicked()
    searches[0]!.find(repo('api'))
    whileAnotherOperationRuns()
    await flow.addTicked()
    expect(source.addFoundRepositories).not.toHaveBeenCalled()
    expect(flow.folderSearch.value).toMatchObject({ state: 'looking', adding: false })
  })

  it('does nothing when the dialog is closed', async () => {
    const { flow, source } = setup()
    flow.toggleFound('api')
    flow.tickAllFound()
    flow.untickAllFound()
    await flow.stopSearch()
    await flow.addTicked()
    await flow.closeFolderSearch()
    expect(flow.folderSearch.value).toBeNull()
    expect(source.stopFinding).not.toHaveBeenCalled()
  })
})
