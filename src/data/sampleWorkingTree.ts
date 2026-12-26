import { changeFromTexts } from '@/services/mockWorkingTree'
import type { ConflictFile } from '@/types/git'
import type { SampleWorkingTreeChange } from './sampleTypes'

// The sample repositories' uncommitted changes, each with the diff the diff area shows for it.

const plain = { kind: 'file', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: null, conflicted: false } as const

/** The cart drawer as the last commit has it. */
const CART_DRAWER_HEAD = [
  "import { Drawer } from '@/ui/Drawer'",
  "import { CartLine } from './CartLine'",
  "import { formatPrice } from '@/lib/money'",
  "import { useCart } from './useCart'",
  '',
  'interface CartDrawerProps {',
  '  open: boolean',
  '  onClose: () => void',
  '}',
  '',
  'export function CartDrawer({ open, onClose }: CartDrawerProps) {',
  '  const { items, total } = useCart()',
  '  if (items.length === 0) return null',
  '',
  '  return (',
  '    <Drawer open={open} onClose={onClose}>',
  '      <ul className="cart-lines">',
  '        {items.map((item) => (',
  '          <CartLine key={item.id} item={item} />',
  '        ))}',
  '      </ul>',
  '      <p className="cart-total">Total {formatPrice(total)}</p>',
  '      <button onClick={onClose}>Close</button>',
  '    </Drawer>',
  '  )',
  '}',
]

/** The empty cart is staged: its import, and the panel shown instead of nothing. */
const CART_DRAWER_INDEX = CART_DRAWER_HEAD.flatMap((line) => {
  if (line.includes('{ Drawer }')) return [line, "import { EmptyCart } from './EmptyCart'"]
  return line.includes('return null') ? ['  if (items.length === 0) return <EmptyCart onClose={onClose} />'] : [line]
})

/** Then, not staged, four runs in one hunk: what `remove` takes, the drawer's title, `onRemove`, and a note under the total. */
const CART_DRAWER_WORKING_TREE = CART_DRAWER_INDEX.flatMap((line) => {
  if (line.includes('const { items, total }')) return ['  const { items, total, remove } = useCart()']
  if (line.includes('<Drawer ')) return ['    <Drawer open={open} onClose={onClose} title="Your cart">']
  if (line.includes('<CartLine ')) return ['          <CartLine key={item.id} item={item} onRemove={remove} />']
  return line.includes('cart-total') ? [line, '      <p className="cart-note">Shipping is worked out at checkout</p>'] : [line]
})

const CART_DRAWER = {
  head: lines(CART_DRAWER_HEAD),
  index: lines(CART_DRAWER_INDEX),
  workingTree: lines(CART_DRAWER_WORKING_TREE),
}

/** What feature/cart-redesign made of it: the drawer has a title of its own, and the button says where it goes. */
const CART_DRAWER_REDESIGNED = CART_DRAWER_HEAD.flatMap((line) => {
  if (line.includes('<Drawer ')) return ['    <Drawer open={open} onClose={onClose} title="Your basket" side="right">']
  return line.includes('<button ') ? ['      <button onClick={onClose}>Back to the shop</button>'] : [line]
})

/** The cart drawer's uncommitted changes brought to feature/cart-redesign: the title clashes, and the note with the button next to it. */
export const CART_DRAWER_ON_REDESIGN: ConflictFile = {
  path: 'src/cart/CartDrawer.tsx',
  base: CART_DRAWER.head,
  ours: lines(CART_DRAWER_REDESIGNED),
  theirs: CART_DRAWER.workingTree,
}

function lines(texts: string[]): string {
  return texts.map((line) => `${line}\n`).join('')
}

/**
 * storefront-web, on develop: one change of each kind a file can have, an untracked folder, and its design
 * tokens, a submodule moved on and edited inside. The cart drawer is partly staged, with several runs of changes in
 * a hunk, and its texts, so that one run at a time can be staged.
 */
export const storefrontWorkingTree: SampleWorkingTreeChange[] = [
  changeFromTexts('src/cart/CartDrawer.tsx', CART_DRAWER),
  {
    ...plain,
    path: 'src/cart/useCart.ts',
    oldPath: 'src/cart/useBasket.ts',
    status: 'R',
    staged: 'all',
    stagedHalf: { status: 'R', oldPath: 'src/cart/useBasket.ts' },
    diff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 3,
          newStart: 3,
          context: '',
          lines: [" import { cartStore } from './cartStore'", ' ', '-export function useBasket() {', '+export function useCart() {', '   return useStore(cartStore)'],
        },
      ],
    },
  },
  {
    ...plain,
    path: 'src/styles/theme.css',
    status: 'M',
    unstagedHalf: { status: 'M' },
    diff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 1,
          newStart: 1,
          context: '',
          lines: [' :root {', '-  --accent: #2f6fde;', '+  --accent: #1f5bc4;', '+  --accent-soft: #e4ecfb;', '   --radius: 8px;'],
        },
      ],
    },
  },
  {
    ...plain,
    path: 'src/legacy/analytics.js',
    status: 'D',
    unstagedHalf: { status: 'D' },
    diff: {
      kind: 'hunks',
      hunks: [{ oldStart: 1, newStart: 0, context: '', lines: ['-window.dataLayer = window.dataLayer || []', '-export const track = (event) => window.dataLayer.push(event)'] }],
    },
  },
  {
    ...plain,
    path: 'vendor/design-tokens',
    status: 'M',
    kind: 'submodule',
    unstagedHalf: { status: 'M' },
    diff: {
      kind: 'submodule',
      from: '3b9e1f04c2d87a6e5f1032bb9c4e7d81a6f2c590',
      to: 'e47a20d9b83f1c6e2d5a90f7b14c38e6d2a1f9b3',
      changesInside: true,
    },
  },
  {
    ...plain,
    path: 'docs/checkout/',
    status: 'A',
    kind: 'folder',
    untracked: true,
    unstagedHalf: { status: 'A' },
    diff: { kind: 'folder', files: ['docs/checkout/empty-cart.png', 'docs/checkout/flow.md'], more: 0 },
    folderFiles: {
      // A picture: git shows no lines for it.
      'docs/checkout/empty-cart.png': { kind: 'hunks', hunks: [] },
      'docs/checkout/flow.md': {
        kind: 'hunks',
        hunks: [
          {
            oldStart: 0,
            newStart: 1,
            context: '',
            lines: ['+# Checkout flow', '+', '+1. Cart drawer opens; an empty cart shows the EmptyCart panel.', '+2. Checkout asks for the address, then payment.'],
          },
        ],
      },
    },
  },
  {
    ...plain,
    path: '.env.example',
    status: 'A',
    untracked: true,
    unstagedHalf: { status: 'A' },
    diff: {
      kind: 'hunks',
      hunks: [{ oldStart: 0, newStart: 1, context: '', lines: ['+VITE_API_URL=http://localhost:8080', '+VITE_FEATURE_EMPTY_CART=true'] }],
    },
  },
]

/** build-tools' release worktree, on release/2.6: one change, not staged. */
export const buildToolsReleaseWorkingTree: SampleWorkingTreeChange[] = [
  {
    ...plain,
    path: 'pom.xml',
    status: 'M',
    unstagedHalf: { status: 'M' },
    diff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 12,
          newStart: 12,
          context: '<project>',
          lines: ['   <artifactId>build-tools</artifactId>', '-  <version>2.6.0-SNAPSHOT</version>', '+  <version>2.6.0</version>', '   <packaging>pom</packaging>'],
        },
      ],
    },
  },
]
