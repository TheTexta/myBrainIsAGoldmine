import { readFile } from 'node:fs/promises';
import { BufferSource, BufferTarget, EncodedPacketSink, EncodedVideoPacketSource, Input, MP4, Mp4OutputFormat, Output } from 'mediabunny';
import { expect, it } from 'vitest';
import { verifyVideo } from '../../src/lib/video-server';

// Re-mux a real keyframe so duration checks exercise the server's MP4 reader
// without an external encoder or a long binary fixture.
async function clip(duration: number) {
    const input = new Input({ formats: [MP4], source: new BufferSource(await readFile('tests/fixtures/clip.mp4')) });
    try {
        const track = (await input.getPrimaryVideoTrack())!;
        const frame = (await new EncodedPacketSink(track).getFirstKeyPacket())!;
        const target = new BufferTarget();
        const output = new Output({ format: new Mp4OutputFormat(), target });
        const source = new EncodedVideoPacketSource('avc');
        output.addVideoTrack(source);
        await output.start();
        await source.add(frame.clone({ timestamp: 0, duration }), { decoderConfig: (await track.getDecoderConfig())! });
        await output.finalize();
        return new Uint8Array(target.buffer!);
    } finally { input.dispose(); }
}

it('accepts a 30-second loop and restricts longer clips to posts', async () => {
    await expect(verifyVideo(await clip(30), 'video/mp4', true)).resolves.toMatchObject({ duration: 30 });
    const long = await clip(31);
    await expect(verifyVideo(long, 'video/mp4', true)).rejects.toThrow('30 seconds');
    await expect(verifyVideo(long, 'video/mp4')).resolves.toBeUndefined();
});
