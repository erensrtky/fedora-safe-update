import { test } from 'node:test';
import assert from 'node:assert/strict';

import { getPendingWatchedPackages } from '../lib/packageDetector.js';

function runSubprocessFor({ pkcon = '', dnf = '', pkconFails = false, dnfFails = false } = {}) {
  return async (argv) => {
    if (argv[0] === 'pkcon') {
      if (pkconFails) throw new Error('pkcon unavailable');
      return pkcon;
    }
    if (argv[0] === 'dnf') {
      if (dnfFails) throw new Error('dnf unavailable');
      return dnf;
    }
    throw new Error(`unexpected command: ${argv.join(' ')}`);
  };
}

test('a pending subpackage counts as its watched source package being pending', async () => {
  // Real Fedora systems never have a plain "mesa" binary RPM installed —
  // only subpackages like "mesa-libGL" — but Bodhi tracks updates by the
  // "mesa" source package. The detector must report "mesa" (what Bodhi
  // indexes), not the subpackage name, when only subpackages are pending.
  const pkconOutput = [
    'Normal      kernel-7.2.8-200.fc44.x86_64            (updates)',
    'Security    mesa-libGL-24.0-1.fc44.x86_64           (updates)',
    'Security    mesa-dri-drivers-24.0-1.fc44.x86_64     (updates)',
    'Low         vim-enhanced-9.1-1.fc44.x86_64          (updates)',
  ].join('\n');

  const result = await getPendingWatchedPackages(['kernel', 'mesa', 'nvidia-driver'], {
    runSubprocess: runSubprocessFor({ pkcon: pkconOutput, dnf: pkconOutput }),
  });

  assert.deepEqual(result.sort(), ['kernel', 'mesa']);
});

test('does not match an unrelated package that merely shares a name prefix with no hyphen boundary', async () => {
  const output = 'Normal      mesalib-1.0-1.fc44.x86_64            (updates)';

  const result = await getPendingWatchedPackages(['mesa'], {
    runSubprocess: runSubprocessFor({ pkcon: output, dnf: output }),
  });

  assert.deepEqual(result, []);
});

test('matches watch-list entries case-insensitively', async () => {
  const output = 'Normal      kernel-7.2.8-200.fc44.x86_64            (updates)';

  const result = await getPendingWatchedPackages(['Kernel'], {
    runSubprocess: runSubprocessFor({ pkcon: output, dnf: output }),
  });

  assert.deepEqual(result, ['Kernel']);
});

test('pkcon and dnf results are unioned, not intersected', async () => {
  // pkcon only sees kernel; dnf only sees mesa. Neither alone has the full
  // picture, but the watched package must be flagged either way — the
  // whole point is that one tool's blind spot doesn't erase the other's.
  const result = await getPendingWatchedPackages(['kernel', 'mesa'], {
    runSubprocess: runSubprocessFor({
      pkcon: 'Normal kernel-7.2.8-200.fc44.x86_64 (updates)',
      dnf: 'mesa-libGL.x86_64 24.0-1.fc44 updates',
    }),
  });

  assert.deepEqual(result.sort(), ['kernel', 'mesa']);
});

test('pkcon reporting nothing pending does not hide a package dnf still sees', async () => {
  // This is the real-world case that motivated the union: PackageKit's own
  // update cache can momentarily report zero updates (no exception, just
  // an empty result) even though the package genuinely has one pending —
  // dnf's independently-fetched view backs it up.
  const result = await getPendingWatchedPackages(['kernel'], {
    runSubprocess: runSubprocessFor({ pkcon: '', dnf: 'kernel-core.x86_64 7.2.9-201.fc44 updates' }),
  });

  assert.deepEqual(result, ['kernel']);
});

test('one tool throwing does not block the other from reporting pending packages', async () => {
  const result = await getPendingWatchedPackages(['kernel'], {
    runSubprocess: runSubprocessFor({
      pkconFails: true,
      dnf: 'kernel-core.x86_64 7.2.9-201.fc44 updates',
    }),
  });

  assert.deepEqual(result, ['kernel']);
});

test('returns an empty list when nothing watched is pending', async () => {
  const result = await getPendingWatchedPackages(['kernel'], {
    runSubprocess: runSubprocessFor({ pkcon: '', dnf: '' }),
  });

  assert.deepEqual(result, []);
});

test('propagates failure when both pkcon and dnf fail, instead of silently reporting nothing pending', async () => {
  await assert.rejects(() =>
    getPendingWatchedPackages(['kernel'], {
      runSubprocess: runSubprocessFor({ pkconFails: true, dnfFails: true }),
    })
  );
});
