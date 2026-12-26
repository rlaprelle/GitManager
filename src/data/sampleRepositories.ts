import type { ConflictFile, TrackedBranch } from '@/types/git'
import type { SampleCommit, SampleFileChange, SampleRepository, SampleWorktree } from './sampleTypes'
import { CART_DRAWER_ON_REDESIGN, buildToolsReleaseWorkingTree, storefrontWorkingTree } from './sampleWorkingTree'
import {
  checkoutServiceDiff,
  ciCacheDiff,
  distrolessDiff,
  expiryJobDiff,
  generatedModelDiff,
  gitignoreIdeDiff,
  healthEndpointsDiff,
  lockfileUpgradeDiff,
  minifiedBundleDiff,
  paginateItemsDiff,
  pomBumpDiff,
  pricingClientDiff,
  readmeSetupDiff,
  reservationConfigDiff,
  reservationEntityDiff,
  reservationRepositoryDiff,
  skuLookupDiff,
  skuLookupTestDiff,
} from './sampleDiffs'

/** The design's "today" was Nov 10. Dates are stored relative to now, so the screen reads the same any day. */
const LOADED_AT = new Date()

/** ISO time `days` calendar days before today, at local `time` ('HH:MM'). */
function daysAgo(days: number, time: string): string {
  const [hours, minutes] = time.split(':').map(Number)
  const date = new Date(LOADED_AT.getFullYear(), LOADED_AT.getMonth(), LOADED_AT.getDate() - days, hours, minutes)
  return date.toISOString()
}

function minutesAgo(minutes: number): string {
  return new Date(LOADED_AT.getTime() - minutes * 60_000).toISOString()
}

/** What a sample branch tracks: origin's branch of its own name, as the branches of a clone do. */
function origin(branch: string): TrackedBranch {
  return { name: `origin/${branch}`, kind: 'remote', gone: false }
}

type LinearCommit = Omit<SampleCommit, 'parents'>

/** Single-line history: each commit's parent is the next one, and the last is the root. */
function linearHistory(commits: LinearCommit[]): SampleCommit[] {
  return commits.map((commit, index) => ({ ...commit, parents: index + 1 < commits.length ? [commits[index + 1]!.hash] : [] }))
}

const SKU_FIX_FILES: SampleFileChange[] = [
  { path: 'src/main/java/com/example/inventory/catalog/SkuLookup.java', status: 'M', hunks: skuLookupDiff },
  { path: 'src/test/java/com/example/inventory/catalog/SkuLookupTest.java', status: 'M', hunks: skuLookupTestDiff },
]

/** application.yml as main and the feature branch both started from it. */
const APPLICATION_YML = [
  'spring:',
  '  application:',
  '    name: inventory-service',
  'inventory:',
  '  reservations:',
  '    ttl-minutes: 15',
  '    max-per-order: 5',
  '  low-stock-threshold: 10',
  'management:',
  '  endpoints:',
  '    web:',
  '      exposure:',
  '        include: health',
  '',
]

function withLines(lines: string[], changes: Record<number, string[]>): string {
  return lines.flatMap((line, index) => changes[index] ?? [line]).join('\n')
}

/** Merging main into feature/stock-reservations: two files clash; each also has changes only one side made. */
const MAIN_INTO_RESERVATIONS: ConflictFile[] = [
  {
    path: 'src/main/resources/application.yml',
    base: APPLICATION_YML.join('\n'),
    ours: withLines(APPLICATION_YML, {
      3: ['inventory:', '  reservations-enabled: true'],
      5: ['    ttl-minutes: 30'],
      6: ['    max-per-order: 5', '    expiry-job-interval: PT1M'],
      7: ['  low-stock-threshold: 25'],
      12: ['        include: health,metrics'],
    }),
    theirs: withLines(APPLICATION_YML, {
      2: ['    name: inventory'],
      7: ['  low-stock-threshold: 5', '  reorder-enabled: true'],
      12: ['        include: health,info'],
    }),
  },
  {
    path: 'pom.xml',
    base: '<project>\n  <artifactId>inventory-service</artifactId>\n  <version>2.3.0</version>\n</project>\n',
    ours: '<project>\n  <artifactId>inventory-service</artifactId>\n  <version>2.4.0-SNAPSHOT</version>\n</project>\n',
    theirs: '<project>\n  <artifactId>inventory-service</artifactId>\n  <version>2.3.1</version>\n</project>\n',
  },
]

const inventoryService: SampleRepository = {
  id: 'inventory',
  name: 'inventory-service',
  path: 'C:\\dev\\inventory-service',
  currentBranch: 'feature/stock-reservations',
  workingTree: [],
  lastFetch: minutesAgo(12),
  mergeConflicts: { main: MAIN_INTO_RESERVATIONS },
  mergeUnsurePlaces: {
    'origin/main': [
      { path: 'docs/stock/counting.md', goesTo: 'docs/inventory/counting.md' },
      { path: 'scripts/reorder.sql', goesTo: null },
    ],
  },
  localBranches: [
    { name: 'feature/stock-reservations', ahead: 2, behind: 0, tipHash: '9f3a1c2', upstream: origin('feature/stock-reservations') },
    { name: 'main', ahead: 0, behind: 0, tipHash: 'c81f5a3', upstream: origin('main') },
    { name: 'bugfix/sku-null-check', ahead: 0, behind: 0, tipHash: '2d6e914', upstream: origin('bugfix/sku-null-check') },
  ],
  remoteBranches: [
    { name: 'origin/main', tipHash: 'c81f5a3', isDefault: true },
    { name: 'origin/bugfix/sku-null-check', tipHash: '2d6e914' },
    { name: 'origin/feature/stock-reservations', tipHash: 'a07c3be' },
    { name: 'origin/release/2.4', tipHash: 'e5d9a72' },
  ],
  commits: [
    {
      hash: '9f3a1c2',
      message: 'Add reservation expiry job',
      author: 'You',
      date: daysAgo(0, '11:42'),
      body: [
        'Reservations that are never checked out held their stock for ever. A',
        'scheduled job now releases every reservation older than',
        'inventory.reservations.ttl-minutes, once a minute.',
        '',
        'The job runs on one instance only: it takes the reservation table’s',
        'advisory lock first, and skips the run when another instance holds it.',
        'Releasing is idempotent, so a run that overlaps a checkout can at worst',
        'release a reservation that was about to be released anyway.',
        '',
        'Configuration:',
        '- inventory.reservations.ttl-minutes (default 15)',
        '- inventory.reservations.expiry-cron (default every minute)',
        '',
        'Not done yet: a metric for how many reservations expire, which needs',
        'the actuator work in release/2.4 to land first.',
        '',
        'Refs: INV-212',
      ].join('\n'),
      refs: ['feature/stock-reservations'],
      parents: ['4e7b0d9'],
      files: [
        {
          path: 'src/main/java/com/example/inventory/reservation/ReservationExpiryJob.java',
          status: 'A',
          hunks: expiryJobDiff,
        },
        { path: 'src/main/resources/application.yml', status: 'M', hunks: reservationConfigDiff },
      ],
    },
    {
      hash: '4e7b0d9',
      message: 'Reserve stock at checkout',
      author: 'You',
      date: daysAgo(0, '09:15'),
      refs: [],
      parents: ['a07c3be'],
      files: [
        {
          path: 'src/main/java/com/example/inventory/checkout/CheckoutService.java',
          status: 'M',
          hunks: checkoutServiceDiff,
        },
      ],
    },
    {
      hash: 'c81f5a3',
      message: "Merge branch 'bugfix/sku-null-check'",
      author: 'M. Okafor',
      date: daysAgo(1, '16:20'),
      body: 'Fixes the lookup that failed for items imported without a SKU.',
      refs: ['main', 'origin/main'],
      parents: ['6b2f0e1', '2d6e914'],
      files: SKU_FIX_FILES,
    },
    {
      hash: '2d6e914',
      message: 'Guard against null SKU in lookup',
      author: 'M. Okafor',
      date: daysAgo(1, '14:03'),
      refs: ['bugfix/sku-null-check', 'origin/bugfix/sku-null-check'],
      parents: ['e5d9a72'],
      files: SKU_FIX_FILES,
    },
    {
      hash: 'a07c3be',
      message: 'Add Reservation entity and repository',
      author: 'You',
      date: daysAgo(5, '17:48'),
      refs: ['origin/feature/stock-reservations'],
      parents: ['6b2f0e1'],
      files: [
        {
          path: 'src/main/java/com/example/inventory/reservation/Reservation.java',
          status: 'A',
          hunks: reservationEntityDiff,
        },
        {
          path: 'src/main/java/com/example/inventory/reservation/ReservationRepository.java',
          status: 'A',
          hunks: reservationRepositoryDiff,
        },
      ],
    },
    {
      hash: '6b2f0e1',
      message: 'Bump Spring Boot to 3.3.4',
      author: 'J. Lindqvist',
      date: daysAgo(5, '10:12'),
      refs: [],
      parents: ['e5d9a72'],
      files: [{ path: 'pom.xml', status: 'M', hunks: pomBumpDiff }],
    },
    {
      hash: 'e5d9a72',
      message: 'Extract pricing client',
      author: 'J. Lindqvist',
      date: daysAgo(6, '15:30'),
      refs: ['origin/release/2.4'],
      parents: ['18c4b6f'],
      files: [
        {
          path: 'src/main/java/com/example/inventory/pricing/PricingClient.java',
          status: 'A',
          hunks: pricingClientDiff,
        },
      ],
    },
    {
      hash: '18c4b6f',
      message: 'Paginate GET /items',
      author: 'You',
      date: daysAgo(7, '13:05'),
      // Rebased onto main by a colleague the next morning.
      committer: { name: 'J. Lindqvist', email: 'j.lindqvist@example.com', date: daysAgo(6, '08:51') },
      refs: [],
      parents: ['f3a0d28'],
      files: [
        {
          path: 'src/main/java/com/example/inventory/catalog/ItemController.java',
          status: 'M',
          hunks: paginateItemsDiff,
        },
      ],
    },
    {
      hash: 'f3a0d28',
      message: 'Cache Maven dependencies in CI',
      author: 'M. Okafor',
      date: daysAgo(9, '09:40'),
      refs: [],
      parents: ['b91e6c4'],
      files: [{ path: '.github/workflows/build.yml', status: 'M', hunks: ciCacheDiff }],
    },
    {
      hash: 'b91e6c4',
      message: 'Add actuator health endpoints',
      author: 'J. Lindqvist',
      date: daysAgo(11, '11:22'),
      refs: [],
      // Older than the sample shows, so the line runs on past the last row.
      parents: ['0d4c2aa'],
      files: [{ path: 'src/main/resources/application.yml', status: 'M', hunks: healthEndpointsDiff }],
    },
  ],
}

const pricingApi: SampleRepository = {
  id: 'pricing',
  name: 'pricing-api',
  path: 'C:\\dev\\pricing-api',
  currentBranch: 'main',
  workingTree: [],
  lastFetch: minutesAgo(12),
  localBranches: [{ name: 'main', ahead: 0, behind: 0, tipHash: '7c1d2e0', upstream: origin('main') }],
  remoteBranches: [
    { name: 'origin/main', tipHash: '7c1d2e0', isDefault: true },
    { name: 'origin/develop', tipHash: 'd24c8e7' },
  ],
  commits: linearHistory([
    {
      hash: '7c1d2e0',
      message: 'Use distroless base image',
      author: 'J. Lindqvist',
      date: daysAgo(0, '10:05'),
      refs: ['main', 'origin/main'],
      files: [{ path: 'Dockerfile', status: 'M', hunks: distrolessDiff }],
    },
    {
      hash: '3a9f4b1',
      message: 'Bump Spring Boot to 3.3.4',
      author: 'J. Lindqvist',
      date: daysAgo(5, '10:30'),
      refs: [],
      files: [{ path: 'pom.xml', status: 'M', hunks: pomBumpDiff }],
    },
    {
      hash: 'd24c8e7',
      message: 'Document local setup',
      author: 'You',
      date: daysAgo(8, '16:12'),
      refs: ['origin/develop'],
      files: [{ path: 'README.md', status: 'M', hunks: readmeSetupDiff }],
    },
    {
      hash: '0b7e3f5',
      message: 'Ignore IDE files',
      author: 'M. Okafor',
      date: daysAgo(13, '09:51'),
      refs: [],
      files: [{ path: '.gitignore', status: 'M', hunks: gitignoreIdeDiff }],
    },
    {
      hash: 'e6a1d09',
      message: 'Cache Maven dependencies in CI',
      author: 'M. Okafor',
      date: daysAgo(16, '14:37'),
      refs: [],
      files: [{ path: '.github/workflows/build.yml', status: 'M', hunks: ciCacheDiff }],
    },
  ]),
}

const storefrontWeb: SampleRepository = {
  id: 'storefront',
  name: 'storefront-web',
  path: 'C:\\dev\\storefront-web',
  currentBranch: 'develop',
  workingTree: storefrontWorkingTree,
  stashes: [
    {
      hash: 'e71a9b4c2d8f03146a9b1e2c5d7f8a0b3c4e6f12',
      message: 'Checkout promo code input',
      branch: 'develop',
      date: minutesAgo(125),
      files: [
        {
          path: 'src/checkout/PromoCodeInput.tsx',
          status: 'A',
          hunks: [
            {
              oldStart: 0,
              newStart: 1,
              context: '',
              lines: [
                '+export function PromoCodeInput({ onApply }: { onApply: (code: string) => void }) {',
                '+  return <input type="text" placeholder="Promo code" onBlur={(e) => onApply(e.target.value)} />',
                '+}',
              ],
            },
          ],
        },
      ],
    },
  ],
  lastFetch: minutesAgo(12),
  localBranches: [
    { name: 'develop', ahead: 1, behind: 0, tipHash: '5f8c2a4', upstream: origin('develop') },
    { name: 'main', ahead: 0, behind: 0, tipHash: '92d0f6c', upstream: origin('main') },
    { name: 'release/1.8', ahead: 0, behind: 0, tipHash: 'b3e7d10', upstream: null },
    { name: 'feature/cart-redesign', ahead: 0, behind: 0, tipHash: '92d0f6c', upstream: null },
  ],
  remoteBranches: [
    { name: 'origin/develop', tipHash: 'b3e7d10' },
    { name: 'origin/main', tipHash: '92d0f6c', isDefault: true },
  ],
  checkoutBlockedBy: {
    'release/1.8': { changed: ['src/cart/CartDrawer.tsx', 'src/styles/theme.css'] },
    'feature/cart-redesign': { changed: ['src/cart/CartDrawer.tsx'], onReturn: { conflicts: [CART_DRAWER_ON_REDESIGN] } },
  },
  mergeBlockedBy: {
    develop: ['src/cart/CartDrawer.tsx'],
  },
  commits: linearHistory([
    {
      hash: '5f8c2a4',
      message: 'Ignore IDE files',
      author: 'You',
      date: daysAgo(0, '08:58'),
      refs: ['develop'],
      files: [{ path: '.gitignore', status: 'M', hunks: gitignoreIdeDiff }],
    },
    {
      hash: 'b3e7d10',
      message: 'Use distroless base image',
      author: 'J. Lindqvist',
      date: daysAgo(4, '15:44'),
      refs: ['origin/develop'],
      files: [{ path: 'Dockerfile', status: 'M', hunks: distrolessDiff }],
    },
    {
      hash: '92d0f6c',
      message: 'Document local setup',
      author: 'You',
      date: daysAgo(9, '12:20'),
      refs: ['main', 'origin/main'],
      files: [{ path: 'README.md', status: 'M', hunks: readmeSetupDiff }],
    },
  ]),
}

const API_DOMAINS = [
  'billing', 'catalog', 'checkout', 'customers', 'delivery', 'discounts', 'events', 'fulfilment', 'identity',
  'inventory', 'invoices', 'ledger', 'loyalty', 'media', 'messaging', 'orders', 'payments', 'pricing', 'refunds',
  'reports', 'reviews', 'search', 'shipping', 'suppliers', 'warehouses',
]
const API_NOUNS = ['Order', 'Invoice', 'Customer', 'Shipment', 'Product', 'Payment', 'Refund', 'Coupon', 'Address', 'Supplier']
const API_SUFFIXES = ['', 'Request', 'Response', 'Summary', 'Page', 'Filter', 'Status', 'Event', 'Link', 'Error']

/** A commit with thousands of files: the API client as generated, 25 × 10 × 10 classes, and its bundle and lockfile. */
const GENERATED_CLIENT_FILES: SampleFileChange[] = [
  { path: 'dist/client.min.js', status: 'A', hunks: minifiedBundleDiff },
  { path: 'package-lock.json', status: 'M', hunks: lockfileUpgradeDiff },
  ...API_DOMAINS.flatMap((domain) =>
    API_NOUNS.flatMap((noun) =>
      API_SUFFIXES.map((suffix): SampleFileChange => ({
        path: `src/generated/api/${domain}/${noun}${suffix}.java`,
        status: 'A',
        hunks: generatedModelDiff(domain, `${noun}${suffix}`),
      })),
    ),
  ),
]

/** One with nothing uncommitted, one whose folder has gone, and one with a change. */
const buildToolsWorktrees: SampleWorktree[] = [
  {
    id: 'buildtools-gradle',
    name: 'build-tools-gradle',
    path: 'C:\\dev\\build-tools-gradle',
    currentBranch: 'spike/gradle-9',
    workingTree: [],
  },
  {
    id: 'buildtools-old',
    name: 'build-tools-old',
    path: 'C:\\dev\\build-tools-old',
    currentBranch: 'spike/bazel',
    workingTree: [],
    missing: true,
  },
  {
    id: 'buildtools-release',
    name: 'build-tools-release',
    path: 'C:\\dev\\build-tools-release',
    currentBranch: 'release/2.6',
    workingTree: buildToolsReleaseWorkingTree,
  },
]

const buildTools: SampleRepository = {
  id: 'buildtools',
  name: 'build-tools',
  path: 'C:\\dev\\build-tools',
  currentBranch: 'main',
  workingTree: [],
  lastFetch: minutesAgo(12),
  worktrees: buildToolsWorktrees,
  localBranches: [
    { name: 'main', ahead: 0, behind: 0, tipHash: '4c6b9e2', upstream: origin('main') },
    { name: 'release/2.6', ahead: 0, behind: 0, tipHash: '4c6b9e2', upstream: null },
    { name: 'spike/bazel', ahead: 0, behind: 0, tipHash: '4c6b9e2', upstream: null },
    { name: 'spike/gradle-9', ahead: 0, behind: 0, tipHash: '4c6b9e2', upstream: null },
  ],
  remoteBranches: [{ name: 'origin/main', tipHash: '4c6b9e2', isDefault: true }],
  commits: linearHistory([
    {
      hash: '4c6b9e2',
      message: 'Cache Maven dependencies in CI',
      author: 'M. Okafor',
      date: daysAgo(6, '11:02'),
      refs: ['main', 'release/2.6', 'spike/bazel', 'spike/gradle-9', 'origin/main'],
      files: [{ path: '.github/workflows/build.yml', status: 'M', hunks: ciCacheDiff }],
    },
    {
      hash: '5e8b1f4',
      message: 'Generate the API client from openapi.yaml',
      author: 'R. Castellanos',
      date: daysAgo(6, '08:30'),
      refs: [],
      files: GENERATED_CLIENT_FILES,
    },
    {
      hash: 'a8f13d7',
      message: 'Bump Spring Boot to 3.3.4',
      author: 'J. Lindqvist',
      date: daysAgo(7, '09:17'),
      refs: [],
      files: [{ path: 'pom.xml', status: 'M', hunks: pomBumpDiff }],
    },
    {
      hash: '1e5d7c0',
      message: 'Document local setup',
      author: 'You',
      date: daysAgo(20, '17:35'),
      refs: [],
      files: [{ path: 'README.md', status: 'M', hunks: readmeSetupDiff }],
    },
  ]),
}

const dotfiles: SampleRepository = {
  id: 'dotfiles',
  name: 'dotfiles',
  path: 'C:\\dev\\dotfiles',
  currentBranch: 'main',
  workingTree: [],
  lastFetch: null,
  withoutRemote: true,
  localBranches: [{ name: 'main', ahead: 0, behind: 0, tipHash: '6d2a0f8', upstream: null }],
  remoteBranches: [],
  commits: linearHistory([
    {
      hash: '6d2a0f8',
      message: 'Ignore IDE files',
      author: 'You',
      date: daysAgo(22, '20:11'),
      refs: ['main'],
      files: [{ path: '.gitignore', status: 'M', hunks: gitignoreIdeDiff }],
    },
    {
      hash: 'c47e91b',
      message: 'Document local setup',
      author: 'You',
      date: daysAgo(29, '18:40'),
      refs: [],
      files: [{ path: 'README.md', status: 'M', hunks: readmeSetupDiff }],
    },
  ]),
}

/** Its checked-out branch was merged and deleted on the remote. */
const supportPortal: SampleRepository = {
  id: 'support',
  name: 'support-portal',
  path: 'C:\\dev\\support-portal',
  fetchedWithOthers: 'signs-in',
  currentBranch: 'fix/ticket-filter',
  workingTree: [],
  lastFetch: daysAgo(3, '16:40'),
  localBranches: [
    { name: 'fix/ticket-filter', ahead: 0, behind: 0, tipHash: '81b7d3e', upstream: { ...origin('fix/ticket-filter'), gone: true } },
    { name: 'main', ahead: 0, behind: 0, tipHash: '3fe0c95', upstream: origin('main') },
  ],
  remoteBranches: [{ name: 'origin/main', tipHash: '3fe0c95', isDefault: true }],
  commits: linearHistory([
    {
      hash: '81b7d3e',
      message: 'Document the ticket filters',
      author: 'You',
      date: daysAgo(32, '15:20'),
      refs: ['fix/ticket-filter'],
      files: [{ path: 'README.md', status: 'M', hunks: readmeSetupDiff }],
    },
    {
      hash: '3fe0c95',
      message: 'Use distroless base image',
      author: 'M. Okafor',
      date: daysAgo(36, '11:15'),
      refs: ['main', 'origin/main'],
      files: [{ path: 'Dockerfile', status: 'M', hunks: distrolessDiff }],
    },
  ]),
}

/** On a branch that was never pushed, and never fetched since it was cloned. */
const themeTokens: SampleRepository = {
  id: 'tokens',
  name: 'theme-tokens',
  path: 'C:\\dev\\theme-tokens',
  fetchedWithOthers: { fails: 'could not resolve host: git.example.net' },
  currentBranch: 'spike/contrast',
  workingTree: [],
  lastFetch: null,
  localBranches: [
    { name: 'spike/contrast', ahead: 0, behind: 0, tipHash: 'a94c1f6', upstream: null },
    { name: 'main', ahead: 0, behind: 0, tipHash: '5d08be2', upstream: origin('main') },
  ],
  remoteBranches: [{ name: 'origin/main', tipHash: '5d08be2', isDefault: true }],
  commits: linearHistory([
    {
      hash: 'a94c1f6',
      message: 'Ignore IDE files',
      author: 'You',
      date: daysAgo(41, '17:05'),
      refs: ['spike/contrast'],
      files: [{ path: '.gitignore', status: 'M', hunks: gitignoreIdeDiff }],
    },
    {
      hash: '5d08be2',
      message: 'Document local setup',
      author: 'J. Lindqvist',
      date: daysAgo(44, '10:50'),
      refs: ['main', 'origin/main'],
      files: [{ path: 'README.md', status: 'M', hunks: readmeSetupDiff }],
    },
  ]),
}

/** Both its checked-out branch and the remote's have commits the other hasn't. */
const warehouseSync: SampleRepository = {
  id: 'warehouse',
  name: 'warehouse-sync',
  path: 'C:\\dev\\warehouse-sync',
  fetchedWithOthers: 'signs-in',
  currentBranch: 'feature/bin-locations',
  workingTree: [],
  lastFetch: daysAgo(1, '09:25'),
  localBranches: [
    { name: 'feature/bin-locations', ahead: 2, behind: 1, tipHash: 'f20a7c4', upstream: origin('feature/bin-locations') },
    { name: 'main', ahead: 0, behind: 0, tipHash: '7be61d8', upstream: origin('main') },
  ],
  remoteBranches: [
    { name: 'origin/main', tipHash: '7be61d8', isDefault: true },
    { name: 'origin/feature/bin-locations', tipHash: 'c5390ea' },
  ],
  commits: [
    {
      hash: 'f20a7c4',
      message: 'Report health for the probes',
      author: 'You',
      date: daysAgo(50, '16:30'),
      refs: ['feature/bin-locations'],
      parents: ['1d94b6f'],
      files: [{ path: 'src/main/resources/application.yml', status: 'M', hunks: healthEndpointsDiff }],
    },
    {
      hash: '1d94b6f',
      message: 'Ignore IDE files',
      author: 'You',
      date: daysAgo(51, '13:10'),
      refs: [],
      parents: ['7be61d8'],
      files: [{ path: '.gitignore', status: 'M', hunks: gitignoreIdeDiff }],
    },
    {
      hash: 'c5390ea',
      message: 'Cache Maven dependencies in CI',
      author: 'M. Okafor',
      date: daysAgo(52, '09:45'),
      refs: ['origin/feature/bin-locations'],
      parents: ['7be61d8'],
      files: [{ path: '.github/workflows/build.yml', status: 'M', hunks: ciCacheDiff }],
    },
    {
      hash: '7be61d8',
      message: 'Document local setup',
      author: 'J. Lindqvist',
      date: daysAgo(55, '14:00'),
      refs: ['main', 'origin/main'],
      parents: [],
      files: [{ path: 'README.md', status: 'M', hunks: readmeSetupDiff }],
    },
  ],
}

export const sampleRepositories: SampleRepository[] = [
  inventoryService,
  pricingApi,
  storefrontWeb,
  buildTools,
  dotfiles,
  supportPortal,
  themeTokens,
  warehouseSync,
]

export const SAMPLE_COMPARE_PATHS = {
  left: 'C:\\dev\\inventory-service\\src\\main\\resources\\application.yml',
  right: 'C:\\dev\\inventory-service\\src\\main\\resources\\application-prod.yml',
} as const
