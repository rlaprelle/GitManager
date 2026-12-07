import type { SampleWorkingTreeChange } from './sampleTypes'

// The sample repositories' uncommitted changes, each with the diff the diff area shows for it.

const plain = { kind: 'file', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: null, conflicted: false } as const

const CART_DRAWER_CONTEXT = 'export function CartDrawer({ open, onClose }: CartDrawerProps) {'

/**
 * storefront-web, on develop: one change of each kind a file can have, an untracked folder, and its design
 * tokens, a submodule moved on and edited inside.
 */
export const storefrontWorkingTree: SampleWorkingTreeChange[] = [
  {
    ...plain,
    path: 'src/cart/CartDrawer.tsx',
    status: 'M',
    staged: 'part',
    stagedHalf: { status: 'M' },
    unstagedHalf: { status: 'M' },
    // The empty cart is staged; the drawer's title came after, and isn't.
    stagedDiff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 14,
          newStart: 14,
          context: CART_DRAWER_CONTEXT,
          lines: [
            '   const { items, total } = useCart()',
            '-  if (items.length === 0) return null',
            '+  if (items.length === 0) return <EmptyCart onClose={onClose} />',
            ' ',
            '   return (',
            '     <Drawer open={open} onClose={onClose}>',
          ],
        },
      ],
    },
    unstagedDiff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 15,
          newStart: 15,
          context: CART_DRAWER_CONTEXT,
          lines: [
            '   if (items.length === 0) return <EmptyCart onClose={onClose} />',
            ' ',
            '   return (',
            '-    <Drawer open={open} onClose={onClose}>',
            '+    <Drawer open={open} onClose={onClose} title="Your cart">',
          ],
        },
      ],
    },
    diff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 14,
          newStart: 14,
          context: CART_DRAWER_CONTEXT,
          lines: [
            '   const { items, total } = useCart()',
            '-  if (items.length === 0) return null',
            '+  if (items.length === 0) return <EmptyCart onClose={onClose} />',
            ' ',
            '   return (',
            '-    <Drawer open={open} onClose={onClose}>',
            '+    <Drawer open={open} onClose={onClose} title="Your cart">',
          ],
        },
      ],
    },
  },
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
