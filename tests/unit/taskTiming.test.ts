import { describe, expect, it } from 'vitest'
import type { TaskRow } from '@/api/tasks'
import { avgText, firstGenerationText, firstQueueText, initialImageCount } from '@/utils/taskRow'

function task(overrides: Partial<TaskRow>): TaskRow {
  return {
    created_at: '2026-12-21T04:00:00.000Z',
    first_started_at: '2026-12-21T04:10:00.000Z',
    first_completed_at: '2026-12-21T04:22:00.000Z',
    image_count: 3,
    initial_subtemplate_ids: ['a', 'b', 'c'],
    ...overrides
  } as TaskRow
}

describe('task timing definitions', () => {
  it('calculates queue, generation and average durations as defined', () => {
    const row = task({})
    expect(firstQueueText(row)).toBe('10分0秒')
    expect(firstGenerationText(row)).toBe('12分0秒')
    expect(avgText(row)).toBe('4分0秒')
  })

  it('keeps queue time visible while completion time is not written yet', () => {
    const row = task({ first_completed_at: null })
    expect(firstQueueText(row)).toBe('10分0秒')
    expect(firstGenerationText(row)).toBe('—')
    expect(avgText(row)).toBe('—')
  })

  it('uses the number of images selected for the first run as the average denominator', () => {
    const row = task({
      created_at: '2026-12-21T07:30:00.000Z',
      first_started_at: '2026-12-21T07:40:00.000Z',
      first_completed_at: '2026-12-21T07:41:00.000Z',
      image_count: 6,
      initial_subtemplate_ids: ['a', 'b', 'c', 'd']
    })
    expect(firstQueueText(row)).toBe('10分0秒')
    expect(firstGenerationText(row)).toBe('1分0秒')
    expect(avgText(row)).toBe('15秒')
  })

  it('keeps the initially created image count after more images are added', () => {
    const row = task({
      image_count: 5,
      initial_subtemplate_ids: ['a', 'b']
    })
    expect(initialImageCount(row)).toBe(2)
  })
})
