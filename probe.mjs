import { Input, BlobSource, MP4, QTFF, MATROSKA, WEBM, OGG } from 'mediabunny';

export async function checkTracks(blob, expected = 0) {
  const movie = new Input({ source: new BlobSource(blob), formats: [MP4, QTFF, MATROSKA, WEBM, OGG] });
  try {
    const [video, audio] = await Promise.all([
      movie.getPrimaryVideoTrack(),
      movie.getPrimaryAudioTrack(),
    ]);
    if (!video || !audio) return { video: !!video, audio: !!audio };
    const [width, height] = await Promise.all([video.getDisplayWidth(), video.getDisplayHeight()]);
    if (expected !== 0) {
      const tails = await Promise.all(
        [video, audio].map((t) => new EncodedPacketSink(t).getPacket(Infinity)),
      );
      if (tails.some((t) => !t?.data?.byteLength)) throw Error('文件不完整');
      const [vd, ad] = await Promise.all([video.computeDuration(), audio.computeDuration()]);
      if (
        Math.min(vd, ad) <= 0 ||
        Math.min(vd, ad) < expected - 2 ||
        Math.abs(vd - ad) > Math.max(2, vd * 0.02)
      )
        throw Error('时长不符');
    }
    return { video: true, audio: true, width, height };
  } finally {
    movie.dispose();
  }
}

import {
  Output,
  Mp4OutputFormat,
  BufferTarget,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  EncodedAudioPacketSource,
} from 'mediabunny';

// Remux the encoded packets. Keep decode order, presentation times and codec configuration.
async function copyPackets(track, source) {
  let meta = { decoderConfig: await track.getDecoderConfig() },
    count = 0;
  for await (const packet of new EncodedPacketSink(track).packets()) {
    await source.add(packet, meta);
    meta = undefined;
    count++;
  }
  source.close();
  if (!count) throw Error('轨道为空');
}
export async function mergeTracks(video, audio, expectedDuration = 0) {
  const inputs = [video, audio].map(
    (blob) => new Input({ source: new BlobSource(blob), formats: [MP4, WEBM] }),
  );
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  try {
    const [v, a] = await Promise.all([
      inputs[0].getPrimaryVideoTrack(),
      inputs[1].getPrimaryAudioTrack(),
    ]);
    if (!v || !a) throw Error('音视频轨道不完整');
    const vs = new EncodedVideoPacketSource(await v.getCodec());
    const as = new EncodedAudioPacketSource(await a.getCodec());
    output.addVideoTrack(vs);
    output.addAudioTrack(as);
    await output.start();
    await Promise.all([copyPackets(v, vs), copyPackets(a, as)]);
    await output.finalize();
    const result = new Blob([target.buffer], { type: 'video/mp4' });
    const file = new Input({ source: new BlobSource(result), formats: [MP4] });
    try {
      const [videoTrack, audioTrack] = await Promise.all([
        file.getPrimaryVideoTrack(),
        file.getPrimaryAudioTrack(),
      ]);
      if (!videoTrack || !audioTrack) throw Error('音视频合并失败');
      const [vd, ad] = await Promise.all([videoTrack.computeDuration(), audioTrack.computeDuration()]);
      if (
        Math.min(vd, ad) <= 0 ||
        Math.abs(vd - ad) > Math.max(2, vd * 0.02) ||
        vd < expectedDuration - 2
      )
        throw Error('音视频时长不完整');
    } finally {
      file.dispose();
    }
    return result;
  } finally {
    if (output.state === 'started') await output.cancel().catch(() => {});
    for (const file of inputs) file.dispose();
  }
}
