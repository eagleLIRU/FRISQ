import { describe, expect, it } from 'vitest';
import { createPinnedFetch } from '../../worker/security/pinned-fetch';

describe('pinned fetch (DNS-rebinding guard)', () => {
  const pinned = createPinnedFetch([]);

  it('refuses IP literals in private, loopback and link-local ranges', async () => {
    for (const u of ['http://127.0.0.1/', 'http://10.0.0.5/', 'http://169.254.169.254/latest', 'http://[::1]/']) {
      await expect(pinned(u, { redirect: 'manual' })).rejects.toMatchObject({ code: 'blocked_target' });
    }
  });

  it('refuses hostnames that resolve to loopback', async () => {
    await expect(pinned('http://localhost:9/', { redirect: 'manual' })).rejects.toMatchObject({ code: 'blocked_target' });
  });
});
