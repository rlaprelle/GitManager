import type { SampleWorkingTreeChange } from './sampleTypes'

// The sample repositories' uncommitted changes, each with the diff the diff area shows for it.

const plain = { kind: 'file', untracked: false, staged: 'none', conflicted: false } as const

/** inventory-service, on feature/stock-reservations: one change of each kind a file can have, and an untracked folder. */
export const inventoryWorkingTree: SampleWorkingTreeChange[] = [
  {
    ...plain,
    path: 'src/main/java/com/example/inventory/reservation/ReservationExpiryJob.java',
    status: 'M',
    staged: 'part',
    diff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 18,
          newStart: 18,
          context: 'public class ReservationExpiryJob {',
          lines: [
            '     @Scheduled(fixedDelayString = "${inventory.reservations.sweep-interval}")',
            '     public void releaseExpired() {',
            '-        reservations.findExpiredBefore(Instant.now(clock))',
            '-                .forEach(Reservation::release);',
            '+        Instant cutoff = Instant.now(clock);',
            '+        int released = reservations.releaseExpiredBefore(cutoff);',
            '+        log.info("Released {} expired reservations", released);',
            '     }',
            ' }',
          ],
        },
      ],
    },
  },
  {
    ...plain,
    path: 'src/main/java/com/example/inventory/reservation/ReservationWindow.java',
    oldPath: 'src/main/java/com/example/inventory/reservation/ReservationTtl.java',
    status: 'R',
    staged: 'all',
    diff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 5,
          newStart: 5,
          context: '',
          lines: [' import java.time.Duration;', ' ', '-public record ReservationTtl(Duration value) {', '+public record ReservationWindow(Duration value) {', ' }'],
        },
      ],
    },
  },
  {
    ...plain,
    path: 'src/main/resources/application.yml',
    status: 'M',
    diff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 4,
          newStart: 4,
          context: 'inventory:',
          lines: ['   reservations:', '-    ttl-minutes: 15', '+    ttl-minutes: 20', '+    sweep-interval: PT1M', '     max-per-order: 5'],
        },
      ],
    },
  },
  {
    ...plain,
    path: 'src/test/resources/reservations-legacy.json',
    status: 'D',
    diff: {
      kind: 'hunks',
      hunks: [{ oldStart: 1, newStart: 0, context: '', lines: ['-[', '-  { "sku": "A-100", "quantity": 2, "ttl": 15 }', '-]'] }],
    },
  },
  {
    ...plain,
    path: 'docs/reservations/',
    status: 'A',
    kind: 'folder',
    untracked: true,
    diff: { kind: 'folder', files: ['docs/reservations/expiry.md', 'docs/reservations/overview.md'], more: 0 },
  },
  {
    ...plain,
    path: 'requests.http',
    status: 'A',
    untracked: true,
    diff: {
      kind: 'hunks',
      hunks: [
        {
          oldStart: 0,
          newStart: 1,
          context: '',
          lines: ['+POST http://localhost:8080/reservations', '+Content-Type: application/json', '+', '+{ "sku": "A-100", "quantity": 2 }'],
        },
      ],
    },
  },
]

/** storefront-web, on develop: its design tokens, a submodule, moved on and edited inside. */
export const storefrontWorkingTree: SampleWorkingTreeChange[] = [
  {
    ...plain,
    path: 'vendor/design-tokens',
    status: 'M',
    kind: 'submodule',
    diff: {
      kind: 'submodule',
      from: '3b9e1f04c2d87a6e5f1032bb9c4e7d81a6f2c590',
      to: 'e47a20d9b83f1c6e2d5a90f7b14c38e6d2a1f9b3',
      changesInside: true,
    },
  },
]
