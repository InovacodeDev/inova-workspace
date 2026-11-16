export interface DriveKeyInput {
  ownerId: string;
  fileId: string;
  filename: string;
}

export function sanitizeFilename(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? 'file';
  const cleaned = base.replace(/[^\w.\- ()]/g, '_').trim();
  return cleaned.length > 0 ? cleaned : 'file';
}

export function buildDriveObjectKey(input: DriveKeyInput): string {
  const safeName = sanitizeFilename(input.filename);
  return `drive/${input.ownerId}/${input.fileId}/${safeName}`;
}
