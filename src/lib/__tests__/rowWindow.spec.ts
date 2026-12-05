import { describe, expect, it } from 'vitest'
import { OVERSCAN_ROWS, UNMEASURED_ROWS, rowWindow, rowsToDraw } from '../rowWindow'

/** A list of 1,000 rows 44 px apart, starting 30 px down its scroller, in a view 440 px tall. */
const view = { scrollTop: 0, viewHeight: 440, listTop: 30, rowPitch: 44, count: 1000 }

describe('rowWindow', () => {
  it('draws the rows in sight at the top, and a few more below', () => {
    // 440 px from 30 px down shows rows 0 to 9 (row 9 begins at 30 + 396 = 426 px).
    expect(rowWindow(view)).toEqual({ first: 0, end: 10 + OVERSCAN_ROWS })
  })

  it('draws the rows in sight further down, and a few either side', () => {
    // Scrolled to 30 + 44 × 100: row 100 is at the top, and rows up to 109 are in sight.
    expect(rowWindow({ ...view, scrollTop: 30 + 44 * 100 })).toEqual({ first: 100 - OVERSCAN_ROWS, end: 110 + OVERSCAN_ROWS })
  })

  it('counts a row cut by the bottom edge as in sight, and one just below it as not', () => {
    // Row 9 begins 396 px into the list, 426 px down the view; row 10 at 470 px.
    expect(rowWindow({ ...view, overscan: 0, viewHeight: 427 })).toEqual({ first: 0, end: 10 })
    expect(rowWindow({ ...view, overscan: 0, viewHeight: 470 })).toEqual({ first: 0, end: 10 })
    expect(rowWindow({ ...view, overscan: 0, viewHeight: 471 })).toEqual({ first: 0, end: 11 })
  })

  it('stops at the end of the list', () => {
    expect(rowWindow({ ...view, scrollTop: 30 + 44 * 995 })).toEqual({ first: 995 - OVERSCAN_ROWS, end: 1000 })
  })

  it('draws nothing past the end of a list that has shrunk under the scroll', () => {
    // A commit with fewer files replaced a long list scrolled far down, before the browser scrolled back.
    expect(rowWindow({ ...view, count: 10, scrollTop: 30 + 44 * 500 })).toEqual({ first: 10, end: 10 })
  })

  it('draws every row of a short list', () => {
    expect(rowWindow({ ...view, count: 3 })).toEqual({ first: 0, end: 3 })
    expect(rowWindow({ ...view, count: 0 })).toEqual({ first: 0, end: 0 })
  })

  it('draws the first rows where nothing can be measured', () => {
    expect(rowWindow({ ...view, viewHeight: 0 })).toEqual({ first: 0, end: UNMEASURED_ROWS })
    expect(rowWindow({ ...view, viewHeight: 0, count: 3 })).toEqual({ first: 0, end: 3 })
    expect(rowWindow({ ...view, rowPitch: 0 })).toEqual({ first: 0, end: UNMEASURED_ROWS })
  })
})

describe('rowsToDraw', () => {
  it('lists the window’s rows in order', () => {
    expect(rowsToDraw({ first: 4, end: 7 }, 5, 1000)).toEqual([4, 5, 6])
  })

  it('adds the selected row where it is out of the window, so the focus on it stays', () => {
    expect(rowsToDraw({ first: 4, end: 7 }, 900, 1000)).toEqual([4, 5, 6, 900])
    expect(rowsToDraw({ first: 4, end: 7 }, 1, 1000)).toEqual([1, 4, 5, 6])
  })

  it('adds nothing for no selection, or one past the end of the list', () => {
    expect(rowsToDraw({ first: 0, end: 2 }, -1, 1000)).toEqual([0, 1])
    // A commit with fewer files replaced the list while a later file was selected.
    expect(rowsToDraw({ first: 0, end: 2 }, 2, 2)).toEqual([0, 1])
  })
})
