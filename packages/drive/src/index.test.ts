import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDriveObjectKey, sanitizeFilename } from './index.ts';

void describe('drive helpers', async () => {
  await it('strips path traversal from filenames', () => {
    assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
    assert.equal(
      buildDriveObjectKey({ ownerId: 'usr_1', fileId: 'fil_1', filename: 'contrato final.pdf' }),
      'drive/usr_1/fil_1/contrato final.pdf',
    );
  });
});
