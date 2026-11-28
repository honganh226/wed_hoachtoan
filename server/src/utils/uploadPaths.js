import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Tests can isolate all files; the operational default stays server/uploads.
export const uploadsRoot = path.resolve(process.env.UPLOADS_DIR || fileURLToPath(new URL('../../uploads', import.meta.url)));
export const eirUploadsDirectory = path.join(uploadsRoot, 'eir');
