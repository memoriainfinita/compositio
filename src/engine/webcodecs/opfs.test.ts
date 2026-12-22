import { describe, expect, it } from 'vitest';
import { orphans } from './opfs.ts';

describe('outputs in OPFS', () => {
  it('only those of closed tabs are swept', () => {
    const names = ['open~a-0.mp4', 'closed~a-0.mp4', 'old-0.mp4'];
    expect(orphans(names, ['compositio-tab-open', 'compositio-session', 'another-app'])).toEqual(['closed~a-0.mp4', 'old-0.mp4']);
  });
});
