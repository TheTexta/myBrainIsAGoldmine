import { imageTypes, MAX_IMAGE_BYTES } from './documents';

export const sharedVideoTypes = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska'] as const;
export const sharedVideoBytes = 10 * 1024 ** 3;
export const sharedUploadHint = 'Images up to 20 MiB. Videos up to 10 GiB and 30 minutes: MP4, WebM, MOV or MKV.';

export function sharedUploadLimit(type: string) {
    if (sharedVideoTypes.some(value => value === type)) return sharedVideoBytes;
    if (imageTypes.some(value => value === type)) return MAX_IMAGE_BYTES;
    return 0;
}
