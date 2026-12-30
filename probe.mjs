import { Input, BlobSource, MP4, QTFF, MATROSKA, WEBM, OGG } from 'mediabunny';

export async function checkTracks(blob) {
  const movie = new Input({ source: new BlobSource(blob), formats: [MP4, QTFF, MATROSKA, WEBM, OGG] });
  try {
    const [video, audio] = await Promise.all([
      movie.getPrimaryVideoTrack(),
      movie.getPrimaryAudioTrack(),
    ]);
    return { video: !!video, audio: !!audio };
  } finally {
    movie.dispose();
  }
}
