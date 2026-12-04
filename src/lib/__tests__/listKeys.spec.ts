import { describe, expect, it } from 'vitest'
import { DEFAULT_PAGE_SIZE, isPressKey, rowAfterKey, rowsPerPage, stopAfterKey } from '../listKeys'

/** A list of ten rows, five to a page, with the keys on `from`. */
const from = (row: number) => ({ from: row, count: 10, pageSize: 5 })

describe('rowAfterKey', () => {
  it('moves by a row with the arrows', () => {
    expect(rowAfterKey('ArrowDown', from(3))).toBe(4)
    expect(rowAfterKey('ArrowUp', from(3))).toBe(2)
  })

  it('moves by a page with Page Up and Page Down', () => {
    expect(rowAfterKey('PageDown', from(2))).toBe(7)
    expect(rowAfterKey('PageUp', from(7))).toBe(2)
  })

  it('goes to the ends with Home and End', () => {
    expect(rowAfterKey('Home', from(6))).toBe(0)
    expect(rowAfterKey('End', from(6))).toBe(9)
  })

  it('stops at either end instead of wrapping round', () => {
    expect(rowAfterKey('ArrowDown', from(9))).toBe(9)
    expect(rowAfterKey('ArrowUp', from(0))).toBe(0)
    expect(rowAfterKey('PageDown', from(8))).toBe(9)
    expect(rowAfterKey('PageUp', from(3))).toBe(0)
  })

  it('starts at the first row when the keys are on none', () => {
    expect(rowAfterKey('ArrowDown', from(-1))).toBe(0)
    expect(rowAfterKey('ArrowUp', from(-1))).toBe(0)
    expect(rowAfterKey('PageDown', from(-1))).toBe(5)
    expect(rowAfterKey('End', from(-1))).toBe(9)
  })

  it('counts from the last row when told of a row the list no longer has', () => {
    expect(rowAfterKey('ArrowUp', from(40))).toBe(8)
    expect(rowAfterKey('ArrowDown', from(40))).toBe(9)
  })

  it('moves nowhere in an empty list', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End']) {
      expect(rowAfterKey(key, { from: 0, count: 0, pageSize: 5 }), key).toBeNull()
    }
  })

  it('leaves every other key alone', () => {
    for (const key of ['ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Tab', 'a', 'Escape']) {
      expect(rowAfterKey(key, from(3)), key).toBeNull()
    }
  })
})

describe('rowsPerPage', () => {
  it('is one fewer than the rows that fit, so the last row of a page stays in sight', () => {
    expect(rowsPerPage(320, 32)).toBe(9)
    expect(rowsPerPage(330, 32)).toBe(9)
  })

  it('is never less than a row', () => {
    expect(rowsPerPage(40, 32)).toBe(1)
    expect(rowsPerPage(10, 32)).toBe(1)
  })

  it('falls back to a fixed page where nothing can be measured', () => {
    expect(rowsPerPage(0, 32)).toBe(DEFAULT_PAGE_SIZE)
    expect(rowsPerPage(320, 0)).toBe(DEFAULT_PAGE_SIZE)
  })
})

describe('isPressKey', () => {
  it('takes Enter and Space for a click on the row, and nothing else', () => {
    expect(isPressKey('Enter')).toBe(true)
    expect(isPressKey(' ')).toBe(true)
    for (const key of ['ArrowDown', 'Tab', 'a', 'Escape']) expect(isPressKey(key), key).toBe(false)
  })
})

describe('stopAfterKey', () => {
  /** A row with three stops (its own button, Checkout and Delete), with the keys on `stop`. */
  const on = (stop: number) => ({ from: stop, count: 3 })

  it('moves along the row with Right and Left', () => {
    expect(stopAfterKey('ArrowRight', on(0))).toBe(1)
    expect(stopAfterKey('ArrowRight', on(1))).toBe(2)
    expect(stopAfterKey('ArrowLeft', on(2))).toBe(1)
  })

  it('stays at either end of the row', () => {
    expect(stopAfterKey('ArrowRight', on(2))).toBe(2)
    expect(stopAfterKey('ArrowLeft', on(0))).toBe(0)
  })

  it('leaves every other key alone, the keys that move between rows among them', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Tab', 'a']) {
      expect(stopAfterKey(key, on(1)), key).toBeNull()
    }
  })

  it('has nowhere to go in a row with no stops', () => {
    expect(stopAfterKey('ArrowRight', { from: 0, count: 0 })).toBeNull()
  })

  it('counts a place outside the row as its nearest end', () => {
    expect(stopAfterKey('ArrowLeft', { from: 7, count: 3 })).toBe(1)
    expect(stopAfterKey('ArrowRight', { from: -1, count: 3 })).toBe(1)
  })
})
