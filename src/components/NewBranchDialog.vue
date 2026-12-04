<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { BranchStart, BranchLists, Commit, CreateBranchRequest } from '@/types/git'
import { shortHash } from '@/lib/format'
import { branchNameProblem } from '@/lib/newBranch'
import GmIcon from './GmIcon.vue'

const props = defineProps<{
  open: boolean
  /** True while the branch is being created: the form is locked. */
  creating: boolean
  /** Why the last attempt failed. */
  error: string | null
  /** The repository's branches: the ones a branch can start from, and the names already taken. */
  branches: BranchLists
  /** The repository's remotes by name, which may hold a slash ('team/sub'): how a remote branch's name splits. */
  remotes: string[]
  /** The history on screen: the commits a branch can start from. */
  commits: Commit[]
  /** The checked-out branch, the default start; '' when HEAD is detached. */
  currentBranch: string
  /** The commit selected in the history, the default when starting from a commit. */
  selectedCommit: string | null
}>()

const emit = defineEmits<{ create: [request: CreateBranchRequest]; close: [] }>()

type StartKind = 'branch' | 'commit'
type BranchChoice = Extract<BranchStart, { kind: 'local' | 'remote' }>

const name = ref('')
const checkout = ref(true)
const startKind = ref<StartKind>('branch')
/** Each dropdown keeps its own choice, so switching between them loses neither. */
const branchChoice = ref<BranchChoice | null>(null)
const commitChoice = ref<string | null>(null)
/** The name's problem shows once there is something to judge, not on an empty form. */
const nameTouched = ref(false)

const nameProblem = computed(() => branchNameProblem(name.value, props.branches, props.remotes))
/** Each kind of start is offered only when there is something to choose. */
const hasBranches = computed(() => props.branches.local.length + props.branches.remote.length > 0)
const hasCommits = computed(() => props.commits.length > 0)

/**
 * The chosen start, while the repository still has it. A refresh (the window regaining focus) can take
 * the chosen branch or commit away while the dialog is open: Create then waits for another choice,
 * rather than letting git refuse it.
 */
const start = computed<BranchStart | null>(() => {
  if (startKind.value === 'branch') {
    const choice = branchChoice.value
    return choice !== null && isListed(choice) ? choice : null
  }
  const hash = commitChoice.value
  return hash !== null && props.commits.some((commit) => commit.hash === hash) ? { kind: 'commit', hash } : null
})

function isListed(choice: BranchChoice): boolean {
  const listed = choice.kind === 'local' ? props.branches.local : props.branches.remote
  return listed.some((branch) => branch.name === choice.name)
}

const canCreate = computed(() => !props.creating && nameProblem.value === null && start.value !== null)

/** Every branch the dropdown offers, local ones first, as the dropdown lists them. */
function branchChoices(): BranchChoice[] {
  const local = props.branches.local.map((branch): BranchChoice => ({ kind: 'local', name: branch.name }))
  const remote = props.branches.remote.map((branch): BranchChoice => ({ kind: 'remote', name: branch.name }))
  return [...local, ...remote]
}

/**
 * A fresh form each time the dialog opens; a failed attempt keeps its form, since the dialog stays open.
 * It starts from the checked-out branch; with a detached HEAD there is none, so from the selected commit,
 * and the branch dropdown offers the first branch in case the user switches to it. With no commit to offer
 * either (the history hasn't loaded, or couldn't be read), it starts from that first branch.
 */
function reset(): void {
  name.value = ''
  checkout.value = true
  nameTouched.value = false
  const choices = branchChoices()
  const checkedOut = choices.find((choice) => choice.kind === 'local' && choice.name === props.currentBranch)
  startKind.value = checkedOut || !hasCommits.value ? 'branch' : 'commit'
  branchChoice.value = checkedOut ?? choices[0] ?? null
  commitChoice.value = props.selectedCommit ?? props.commits[0]?.hash ?? null
}

function editName(event: Event): void {
  name.value = (event.target as HTMLInputElement).value
  if (name.value !== '') nameTouched.value = true
}

function submit(): void {
  nameTouched.value = true
  if (canCreate.value && start.value) emit('create', { name: name.value, start: start.value, checkout: checkout.value })
}

const dialog = ref<HTMLDialogElement | null>(null)

// A native modal dialog, as CloneDialog: focus stays inside, and Esc (its cancel event) closes it,
// except while the branch is being created.
function sync(open: boolean): void {
  const element = dialog.value
  if (!element || element.open === open) return
  if (open) {
    reset()
    element.showModal()
  } else element.close()
}

function onEscape(event: Event): void {
  event.preventDefault()
  if (!props.creating) emit('close')
}

// Esc pressed again and again gets past a refused cancel: the browser closes the dialog itself on the
// third press, and the app wouldn't know. While it is meant to be open, it goes straight back up.
function onClosed(): void {
  const element = dialog.value
  if (props.open && element && !element.open) element.showModal()
}

watch(() => props.open, sync)
onMounted(() => sync(props.open))

const input =
  'box-border h-9 w-full min-w-0 rounded-lg border border-gm-line-input bg-gm-code px-3 font-mono text-[12px] text-gm-text disabled:text-gm-disabled'
const select =
  'box-border h-9 min-w-0 flex-auto rounded-lg border border-gm-line-input bg-gm-code px-2 font-mono text-[12px] text-gm-text disabled:text-gm-disabled'
const label = 'flex flex-col gap-1.5 text-[12px] text-gm-soft'
const radioRow = 'flex items-center gap-3'
const radioLabel =
  'flex w-[76px] flex-none cursor-pointer items-center gap-2 text-[13px] text-gm-text has-[:disabled]:cursor-default has-[:disabled]:text-gm-disabled'
const secondaryButton =
  'inline-flex h-9 flex-none cursor-pointer items-center gap-2 rounded-lg border border-gm-line-strong bg-gm-main px-3.5 text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled'
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="new-branch-title"
    class="m-auto w-[min(520px,calc(100vw-32px))] rounded-xl border border-gm-line-strong bg-gm-raised p-0 text-[13px] text-gm-text shadow-2xl backdrop:bg-gm-backdrop"
    @cancel="onEscape"
    @close="onClosed"
  >
    <form class="flex flex-col" novalidate @submit.prevent="submit">
      <div class="flex flex-col gap-4 p-5">
        <div class="flex items-center gap-3">
          <span class="flex size-8 flex-none items-center justify-center rounded-lg bg-gm-selected text-gm-accent">
            <GmIcon name="branch" :size="18" />
          </span>
          <h2 id="new-branch-title" class="m-0 text-[15px] font-semibold">New branch</h2>
        </div>

        <label :class="label">
          Branch name
          <input
            :value="name"
            type="text"
            :class="input"
            placeholder="feature/my-change"
            spellcheck="false"
            autocomplete="off"
            autofocus
            :disabled="creating"
            :aria-invalid="nameTouched && nameProblem !== null"
            @input="editName"
          />
          <span v-if="nameTouched && nameProblem" class="text-gm-warn [overflow-wrap:anywhere]">{{ nameProblem }}</span>
        </label>

        <fieldset class="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" :disabled="creating">
          <legend class="mb-1.5 p-0 text-[12px] text-gm-soft">Start from</legend>
          <div :class="radioRow">
            <label :class="radioLabel">
              <input
                v-model="startKind"
                type="radio"
                name="new-branch-start"
                value="branch"
                class="accent-gm-accent"
                :disabled="!hasBranches"
              />
              Branch
            </label>
            <select
              v-model="branchChoice"
              aria-label="Branch to start from"
              :class="select"
              :disabled="!hasBranches"
              @change="startKind = 'branch'"
            >
              <optgroup v-if="branches.local.length" label="Local">
                <option v-for="branch in branches.local" :key="branch.name" :value="{ kind: 'local', name: branch.name }">
                  {{ branch.name }}
                </option>
              </optgroup>
              <optgroup v-if="branches.remote.length" label="Remote">
                <option v-for="branch in branches.remote" :key="branch.name" :value="{ kind: 'remote', name: branch.name }">
                  {{ branch.name }}
                </option>
              </optgroup>
            </select>
          </div>
          <div :class="radioRow">
            <label :class="radioLabel">
              <input
                v-model="startKind"
                type="radio"
                name="new-branch-start"
                value="commit"
                class="accent-gm-accent"
                :disabled="!hasCommits"
              />
              Commit
            </label>
            <select
              v-model="commitChoice"
              aria-label="Commit to start from"
              :class="select"
              :disabled="!hasCommits"
              @change="startKind = 'commit'"
            >
              <option v-for="commit in commits" :key="commit.hash" :value="commit.hash">
                {{ shortHash(commit.hash) }} · {{ commit.message }}
              </option>
            </select>
          </div>
        </fieldset>

        <label class="flex cursor-pointer items-center gap-2 text-[13px]">
          <input v-model="checkout" type="checkbox" class="accent-gm-accent" :disabled="creating" />
          Check out the new branch
        </label>

        <!-- Git's refusals start lowercase to follow "Failed: " in the status bar; on their own here they start a sentence. -->
        <p
          v-if="error"
          class="m-0 rounded-lg bg-gm-warn-bg px-3 py-2 leading-[1.5] text-gm-warn [overflow-wrap:anywhere] first-letter:uppercase"
          role="alert"
        >
          {{ error }}
        </p>
      </div>

      <div class="flex justify-end gap-2 border-t border-gm-line px-5 py-3">
        <button type="button" :class="secondaryButton" :disabled="creating" @click="emit('close')">Cancel</button>
        <button
          type="submit"
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3.5 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-50"
          :disabled="!canCreate"
        >
          {{ creating ? 'Creating…' : 'Create branch' }}
        </button>
      </div>
    </form>
  </dialog>
</template>
