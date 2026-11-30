import { describe, it, expect, vi } from 'vitest';
import { GpuPriority, GpuSchedulerService } from './gpu-scheduler.service';

describe('GpuSchedulerService', () => {
  it('serializes heavy GPU jobs and unloads other models when switching', async () => {
    const unloadOtherModels = vi.fn().mockResolvedValue([]);
    const scheduler = new GpuSchedulerService({ unloadOtherModels } as any);

    const events: string[] = [];
    const job1 = scheduler.runOnGpu('qwen3:14b', GpuPriority.BACKGROUND, 'bg-1', async () => {
      events.push('start:bg-1');
      await new Promise((r) => setTimeout(r, 20));
      events.push('end:bg-1');
      return 'r1';
    });

    const job2 = scheduler.runOnGpu('qwen2.5-coder:14b', GpuPriority.INTERACTIVE, 'ui-1', async () => {
      events.push('start:ui-1');
      events.push('end:ui-1');
      return 'r2';
    });

    const job3 = scheduler.runOnGpu('qwen2.5vl:7b', GpuPriority.BACKGROUND, 'bg-2', async () => {
      events.push('start:bg-2');
      events.push('end:bg-2');
      return 'r3';
    });

    const results = await Promise.all([job1, job2, job3]);
    expect(results).toEqual(['r1', 'r2', 'r3']);
    // bg-1 started first, then INTERACTIVE ui-1 jumped ahead of BACKGROUND bg-2
    expect(events).toEqual([
      'start:bg-1',
      'end:bg-1',
      'start:ui-1',
      'end:ui-1',
      'start:bg-2',
      'end:bg-2',
    ]);
    expect(unloadOtherModels).toHaveBeenCalledTimes(3);
    expect(unloadOtherModels).toHaveBeenNthCalledWith(1, 'qwen3:14b');
    expect(unloadOtherModels).toHaveBeenNthCalledWith(2, 'qwen2.5-coder:14b');
    expect(unloadOtherModels).toHaveBeenNthCalledWith(3, 'qwen2.5vl:7b');
  });

  it('bypasses the GPU queue for CPU-resident embedding models like bge-m3', async () => {
    const unloadOtherModels = vi.fn().mockResolvedValue([]);
    const scheduler = new GpuSchedulerService({ unloadOtherModels } as any);

    const res = await scheduler.runOnGpu('bge-m3', GpuPriority.TOOL, 'embed', async () => 'ok');
    expect(res).toBe('ok');
    expect(unloadOtherModels).not.toHaveBeenCalled();
    expect(scheduler.getActiveModel()).toBeNull();
  });
});
