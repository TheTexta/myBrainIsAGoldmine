import { BufferSource, EncodedPacketSink, Input, MP4, WEBM } from 'mediabunny';
import { HttpError } from './server';

// Serve originals without transcoding. A container signature alone also
// matches audio-only files and does not establish that there are video frames.
export async function verifyVideo(bytes: Uint8Array, type: string, gallery = false) {
    const mp4 = type === 'video/mp4';
    const input = new Input({ formats: [mp4 ? MP4 : WEBM], source: new BufferSource(bytes) });
    try {
        const track = await input.getPrimaryVideoTrack();
        const audio = await input.getPrimaryAudioTrack();
        if (!track || !(mp4 ? ['avc'] : ['vp8', 'vp9']).includes(await track.getCodec() ?? '')
            || (audio && !(mp4 ? ['aac'] : ['opus', 'vorbis']).includes(await audio.getCodec() ?? ''))
            || !await track.getCodedWidth() || !await track.getCodedHeight()
            || !(await new EncodedPacketSink(track).getFirstKeyPacket({ verifyKeyPackets: true }))?.byteLength) {
            throw new Error('Unsupported video track');
        }
        if (gallery) {
            const duration = await input.computeDuration();
            if (!Number.isFinite(duration) || duration <= 0 || duration > 30) {
                throw new HttpError(400, 'Choose a gallery video of 30 seconds or less.');
            }
            return { duration, width: await track.getDisplayWidth(), height: await track.getDisplayHeight() };
        }
    } catch (failure) {
        if (failure instanceof HttpError) throw failure;
        throw new HttpError(400, 'Choose a playable MP4 (H.264, AAC) or WebM (VP8 or VP9, Opus or Vorbis).');
    } finally {
        input.dispose();
    }
}
