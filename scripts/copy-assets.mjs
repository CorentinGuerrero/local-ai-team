import { cp } from 'node:fs/promises';

for (const asset of ['database/migrations', 'capabilities/capabilities.d.ts', 'communication/video']) {
  await cp('packages/' + asset, 'dist/packages/' + asset, {
    recursive: true, filter: path => !path.endsWith('.ts') || path.endsWith('.d.ts'),
  });
}
