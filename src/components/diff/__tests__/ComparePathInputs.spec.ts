import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { CompareChoice } from '@/composables/useGitManager'
import ComparePathInputs, { type CompareView } from '../ComparePathInputs.vue'

type Which = 'left' | 'right'

const workingTree: CompareChoice = { repoId: null, branch: null, path: 'config/application.yml', fileId: null }
const onBranch: CompareChoice = { repoId: null, branch: 'main', path: 'pom.xml', fileId: null }

/** The two sides as given; a host with a file picker, so both kinds of side offer Browse…. */
function mountInputs(sides: Pick<CompareView, 'leftSide' | 'rightSide'>) {
  const view: CompareView = {
    ...sides,
    leftBranches: ['main', 'origin/release/2.4'],
    rightBranches: ['main', 'origin/release/2.4'],
    repositories: [
      { id: 'inventory', name: 'inventory-service' },
      { id: 'pricing', name: 'pricing-api' },
    ],
    openRepoId: 'inventory',
    canChooseFiles: true,
  }
  return mount(ComparePathInputs, { props: { view } })
}

const heading = (which: Which) => (which === 'left' ? 'Left file' : 'Right file')

describe('ComparePathInputs', () => {
  it('gives each side its own choices', () => {
    const wrapper = mountInputs({ leftSide: workingTree, rightSide: onBranch })
    expect(wrapper.get<HTMLInputElement>('#gm-left').element.value).toBe('config/application.yml')
    expect(wrapper.get<HTMLInputElement>('#gm-right').element.value).toBe('pom.xml')
    expect(wrapper.get<HTMLSelectElement>('select[aria-label="Left file: version"]').element.value).toBe('')
    expect(wrapper.get<HTMLSelectElement>('select[aria-label="Right file: version"]').element.value).toBe('main')
  })

  it.each<Which>(['left', 'right'])('says which side a change on the %s came from', async (which) => {
    const wrapper = mountInputs({ leftSide: workingTree, rightSide: workingTree })
    await wrapper.get(`#gm-${which}`).setValue('README.md')
    await wrapper.get(`select[aria-label="${heading(which)}: repository"]`).setValue('pricing')
    await wrapper.get(`select[aria-label="${heading(which)}: version"]`).setValue('main')
    expect(wrapper.emitted('path')).toEqual([[which, 'README.md']])
    expect(wrapper.emitted('repository')).toEqual([[which, 'pricing']])
    expect(wrapper.emitted('branch')).toEqual([[which, 'main']])
  })

  it.each<Which>(['left', 'right'])('says which side’s Browse… was pressed, on the %s', async (which) => {
    const onDisk = mountInputs({ leftSide: workingTree, rightSide: workingTree })
    await onDisk.get(`button[aria-label="Browse for the ${which} file"]`).trigger('click')
    expect(onDisk.emitted('chooseFile')).toEqual([[which]])

    const inGit = mountInputs({ leftSide: onBranch, rightSide: onBranch })
    await inGit.get(`button[aria-label="Browse for the ${which} file"]`).trigger('click')
    expect(inGit.emitted('browseBranch')).toEqual([[which]])
  })

  it('asks to swap the two sides', async () => {
    const wrapper = mountInputs({ leftSide: workingTree, rightSide: onBranch })
    await wrapper.get('button[aria-label="Swap left and right files"]').trigger('click')
    expect(wrapper.emitted('swap')).toHaveLength(1)
  })
})
