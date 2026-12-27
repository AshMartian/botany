import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const dir = path.resolve(process.argv[2] ?? '');
const report = JSON.parse(await fs.readFile(path.join(dir, 'report.json'), 'utf8'));
if (!report.video)
  throw new Error(
    'A finalized recording is required; aborted recordings are not acceptance evidence.'
  );
const video = path.join(dir, report.video),
  meta = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_type,width,height,r_frame_rate',
        '-of',
        'json',
        video,
      ],
      { encoding: 'utf8' }
    )
  );
if (!Number.isFinite(Number(meta.format.duration)))
  throw new Error('Recording duration unavailable');
const duration = Number(meta.format.duration),
  clips = [];
await fs.mkdir(path.join(dir, 'clips'), { recursive: true });
for (const m of report.milestones.filter((m) => !m.name.includes('fresh-save'))) {
  const start = Math.max(0, m.seconds - 8),
    end = Math.min(duration, m.seconds + 12),
    file = `clips/${m.name}.mp4`;
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-ss',
      String(start),
      '-i',
      video,
      '-t',
      String(end - start),
      '-an',
      '-c:v',
      'libopenh264',
      '-b:v',
      '1800k',
      '-movflags',
      '+faststart',
      path.join(dir, file),
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  clips.push({ name: m.name, file, start, end, sourceTimestamp: m.seconds });
}
await fs.writeFile(
  path.join(dir, 'clips.json'),
  JSON.stringify({ metadata: meta, source: report.video, clips }, null, 2)
);
console.log(
  JSON.stringify({
    duration,
    clips: clips.length,
    hasAudio: meta.streams.some((s) => s.codec_type === 'audio'),
  })
);
