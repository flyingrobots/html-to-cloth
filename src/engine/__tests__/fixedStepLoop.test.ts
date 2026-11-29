import { beforeEach, describe, expect, it, vi } from 'vitest'

import { FixedStepLoop } from '../fixedStepLoop'

describe('FixedStepLoop', () => {
  let step: ReturnType<typeof vi.fn>
  let loop: FixedStepLoop

  beforeEach(() => {
    step = vi.fn()
    loop = new FixedStepLoop({
      fixedDelta: 0.01,
      maxSubSteps: 5,
      step,
    })
  })

  it('consumes elapsed time in fixed-sized steps using an accumulator', () => {
    loop.update(0.025)
    expect(step).toHaveBeenCalledTimes(2)
    expect(step).toHaveBeenNthCalledWith(1, 0.01)
    expect(step).toHaveBeenNthCalledWith(2, 0.01)

    loop.update(0.005)
    expect(step).toHaveBeenCalledTimes(3)
  })

  it('caps the number of steps to avoid spiral of death', () => {
    loop.update(0.5)
    expect(step).toHaveBeenCalledTimes(5)
  })

  // The leftovers below are 0.008, well clear of a step boundary. With 0.005 the sums land a
  // rounding error under 0.01 (0.015 - 0.01 + 0.015 - 0.01 = 0.009999999999999997), so the step
  // count is the same whether the leftover is kept or dropped.
  it('discards accumulated time when paused and steps again after resuming', () => {
    loop.update(0.018)
    expect(step).toHaveBeenCalledTimes(1)

    loop.setPaused(true)
    loop.update(0.018)
    expect(step).toHaveBeenCalledTimes(1)

    // Kept, the 0.008 left over would make this 0.026 and two more steps.
    loop.setPaused(false)
    loop.update(0.018)
    expect(step).toHaveBeenCalledTimes(2)
  })

  it('resets accumulator when requested', () => {
    loop.update(0.018)
    expect(step).toHaveBeenCalledTimes(1)

    // Kept, the 0.008 left over would make this 0.014 and one more step.
    loop.reset()
    loop.update(0.006)
    expect(step).toHaveBeenCalledTimes(1)
  })
})
