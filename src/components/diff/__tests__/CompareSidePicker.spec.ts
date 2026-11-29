import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { CompareChoice } from '@/composables/useGitManager'
import CompareSidePicker from '../CompareSidePicker.vue'

const workingTree: CompareChoice = { repoId: null, branch: null, path: 'config/application.yml', fileId: null }
const onBranch: CompareChoice = { repoId: 'pricing', branch: 'main', path: 'pom.xml', fileId: null }
/** A file the host's picker chose on disk: it belongs to no repository or branch. */
const pickedOnDisk: CompareChoice = { repoId: null, branch: null, path: 'C:\\notes\\draft.yml', fileId: 'file-1' }

function mountPicker(side: CompareChoice, canChooseFiles = false) {
  return mount(CompareSidePicker, {
    props: {
      which: 'left',
      heading: 'Left file',
      side,
      repositories: [
        { id: 'inventory', name: 'inventory-service' },
        { id: 'pricing', name: 'pricing-api' },
      ],
      openRepoId: 'inventory',
      branches: ['main', 'origin/release/2.4'],
      canChooseFiles,
    },
  })
}

type Picker = ReturnType<typeof mountPicker>

const repository = (wrapper: Picker) => wrapper.get<HTMLSelectElement>('select[aria-label="Left file: repository"]')
const version = (wrapper: Picker) => wrapper.get<HTMLSelectElement>('select[aria-label="Left file: version"]')
const path = (wrapper: Picker) => wrapper.get<HTMLInputElement>('#gm-left')
const browse = (wrapper: Picker) => wrapper.find('button[aria-label="Browse for the left file"]')

describe('CompareSidePicker', () => {
  it('shows the open repository’s working tree for a side that names neither', () => {
    const wrapper = mountPicker(workingTree)
    expect(wrapper.get('label').text()).toBe('Left file')
    expect(repository(wrapper).element.value).toBe('inventory')
    expect(version(wrapper).element.value).toBe('')
    expect(version(wrapper).element.selectedOptions[0]!.text).toBe('Working tree')
    expect(path(wrapper).element.value).toBe('config/application.yml')
  })

  it('shows another repository’s branch when the side names them', () => {
    const wrapper = mountPicker(onBranch)
    expect(repository(wrapper).element.value).toBe('pricing')
    expect(version(wrapper).element.value).toBe('main')
    expect(path(wrapper).element.value).toBe('pom.xml')
  })

  it('shows a file picked on disk as that, under the open repository, which can’t be changed for it', () => {
    const wrapper = mountPicker(pickedOnDisk, true)
    expect(version(wrapper).element.selectedOptions[0]!.text).toBe('File on disk')
    expect(version(wrapper).element.selectedOptions[0]!.disabled).toBe(true)
    expect(repository(wrapper).element.value).toBe('inventory')
    expect(repository(wrapper).attributes('disabled')).toBeDefined()
    expect(path(wrapper).element.value).toBe('C:\\notes\\draft.yml')
  })

  it('offers “File on disk” only while the side is one', () => {
    const options = (wrapper: Picker) => version(wrapper).findAll('option').map((option) => option.text())
    expect(options(mountPicker(workingTree))).toEqual(['Working tree', 'main', 'origin/release/2.4'])
    expect(options(mountPicker(pickedOnDisk))).toEqual(['File on disk', 'Working tree', 'main', 'origin/release/2.4'])
  })

  it('emits the repository, the version (null for the working tree) and the path that were chosen', async () => {
    const wrapper = mountPicker(onBranch)
    await repository(wrapper).setValue('inventory')
    await version(wrapper).setValue('origin/release/2.4')
    await version(wrapper).setValue('')
    await path(wrapper).setValue('README.md')
    expect(wrapper.emitted('repository')).toEqual([['inventory']])
    expect(wrapper.emitted('branch')).toEqual([['origin/release/2.4'], [null]])
    expect(wrapper.emitted('path')).toEqual([['README.md']])
  })

  it('Browse… lists a branch’s files, and opens the host’s file picker for the working tree', async () => {
    const branch = mountPicker(onBranch)
    await browse(branch).trigger('click')
    expect(branch.emitted('browseBranch')).toHaveLength(1)
    expect(branch.emitted('chooseFile')).toBeUndefined()

    const disk = mountPicker(workingTree, true)
    await browse(disk).trigger('click')
    expect(disk.emitted('chooseFile')).toHaveLength(1)
    expect(disk.emitted('browseBranch')).toBeUndefined()
  })

  it('has no Browse… for the working tree on a host without a file picker', () => {
    expect(browse(mountPicker(workingTree)).exists()).toBe(false)
  })
})
