import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertQaAdmission } from './host-resources.mjs';

export const FOOTAGE_SCHEMA = 'terraform-qa-footage/v1';
const json = (value) => JSON.stringify(value, null, 2) + '\n';
const finite = (value, name, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Invalid ${name}`);
  return n;
};

export function clipPlan(info, options = {}) {
  const duration = finite(info.duration, 'source duration', 0.01, 86400);
  const start = finite(options.start ?? 0, 'start', 0, duration);
  const end = finite(options.end ?? duration, 'end', 0, duration);
  if (end <= start) throw new Error('end must be after start');
  const speed = finite(options.speed ?? 8, 'speed', 1, 128);
  const fps = finite(options.fps ?? 24, 'fps', 1, 60);
  const width = Math.floor(finite(options.width ?? 1280, 'width', 160, 3840) / 2) * 2;
  return {
    start,
    end,
    speed,
    fps,
    width,
    expectedDuration: (end - start) / speed,
    fullRange: start === 0 && end === duration,
    filter: `setpts=(PTS-STARTPTS)/${speed},fps=${fps},scale=w='trunc(min(${width},iw)/2)*2':h=-2`,
  };
}

export function replayGaps(recipe = {}) {
  const missing = [];
  const need = (ok, name) => {
    if (!ok) missing.push(name);
  };
  need(/^[a-f0-9]{40,64}$/i.test(recipe.code?.commit ?? ''), 'code.commit');
  need(typeof recipe.code?.dirty === 'boolean', 'code.dirty');
  need(
    typeof recipe.code?.sourceRef === 'string' && recipe.code.sourceRef.length > 0,
    'code.sourceRef'
  );
  need(/^refs\/terraform-qa\//.test(recipe.code?.retainedRef ?? ''), 'code.retainedRef');
  need(/^[a-f0-9]{40,64}$/i.test(recipe.code?.runnerCommit ?? ''), 'code.runnerCommit');
  need(
    /^refs\/terraform-qa\//.test(recipe.code?.runnerRetainedRef ?? ''),
    'code.runnerRetainedRef'
  );
  if (recipe.code?.dirty) need(Boolean(recipe.artifacts?.dirtySnapshot), 'artifacts.dirtySnapshot');
  for (const name of ['lockfile', 'scenario', 'outcomes'])
    need(Boolean(recipe.artifacts?.[name]), `artifacts.${name}`);
  need(
    typeof recipe.environment?.browserVersion === 'string' &&
      /\d+\.\d+/.test(recipe.environment.browserVersion) &&
      !/unknown|unrecorded|not recorded/i.test(recipe.environment.browserVersion),
    'environment.browserVersion'
  );
  need(Boolean(recipe.environment?.nodeVersion), 'environment.nodeVersion');
  need(Boolean(recipe.environment?.renderer), 'environment.renderer');
  need(
    Array.isArray(recipe.command) &&
      recipe.command.length > 0 &&
      recipe.command.every((x) => typeof x === 'string'),
    'command'
  );
  need(['fixture', 'fresh'].includes(recipe.setup?.mode), 'setup.mode');
  need(recipe.setup?.location != null, 'setup.location');
  need(recipe.setup?.assistance != null, 'setup.assistance');
  if (recipe.continuation) {
    need(Boolean(recipe.artifacts?.checkpoint), 'artifacts.checkpoint');
    need(Boolean(recipe.artifacts?.priorReport), 'artifacts.priorReport');
  }
  if (recipe.sharedWorld) {
    need(Boolean(recipe.sharedWorld.protectedState?.length), 'sharedWorld.protectedState');
    need(Boolean(recipe.sharedWorld.recoveryInstructions), 'sharedWorld.recoveryInstructions');
  }
  return missing;
}

export function footageReleaseEligibility(metadata) {
  const reasons = [];
  if (metadata?.schema !== FOOTAGE_SCHEMA) reasons.push('unknown-schema');
  for (const check of ['probe', 'fullDecode', 'duration', 'frames'])
    if (metadata?.validation?.[check] !== true) reasons.push(`unverified-${check}`);
  if (
    metadata?.review?.status !== 'approved' ||
    !metadata.review.reviewedBy ||
    !metadata.review.reviewedAt
  )
    reasons.push('visual-review-required');
  if (
    metadata?.replay?.complete !== true ||
    !Array.isArray(metadata.replay.missing) ||
    metadata.replay.missing.length
  )
    reasons.push('incomplete-replay');
  if (
    !metadata?.replay?.artifact ||
    !/^[a-f0-9]{64}$/.test(metadata?.replay?.sha256 ?? '') ||
    !metadata?.output?.path ||
    !/^[a-f0-9]{64}$/.test(metadata?.output?.sha256 ?? '') ||
    !metadata?.source?.path ||
    !/^[a-f0-9]{64}$/.test(metadata?.source?.sha256 ?? '')
  )
    reasons.push('missing-artifacts');
  if (metadata?.source?.fullRange !== true) reasons.push('highlight-does-not-replace-full-run');
  if (
    !metadata?.pins ||
    metadata.pins.heroMaster !== false ||
    metadata.pins.unresolvedTimingBug !== false
  )
    reasons.push('raw-pinned');
  return { eligible: reasons.length === 0, reasons };
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function regular(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile()) throw new Error(`Expected a regular file: ${file}`);
  return stat;
}

async function command(binary, args, timeoutMs = 1800000) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '',
      stderr = '',
      timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (data) => {
      stdout = (stdout + data).slice(-2097152);
    });
    child.stderr.on('data', (data) => {
      stderr = (stderr + data).slice(-2097152);
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && !timedOut) resolve(stdout);
      else
        reject(
          new Error(
            `${binary} ${timedOut ? 'timed out' : `exited ${code}`}: ${stderr.slice(-4000)}`
          )
        );
    });
  });
}

export async function chooseCpuEncoder() {
  const available = await command('ffmpeg', ['-hide_banner', '-encoders'], 30000);
  for (const encoder of ['libx264', 'libopenh264', 'mpeg4']) {
    if (new RegExp(`\\b${encoder}\\b`).test(available)) return encoder;
  }
  throw new Error('FFmpeg needs a CPU video encoder: libx264, libopenh264 or mpeg4.');
}

export function cpuEncoderArgs(encoder) {
  if (encoder === 'libx264')
    return ['-c:v', encoder, '-threads', '2', '-preset', 'fast', '-crf', '25'];
  if (encoder === 'libopenh264') return ['-c:v', encoder, '-threads', '2', '-b:v', '2M'];
  if (encoder === 'mpeg4') return ['-c:v', encoder, '-threads', '2', '-q:v', '5'];
  throw new Error(`Unsupported CPU video encoder: ${encoder}`);
}

export async function inspectFootage(file) {
  assertQaAdmission();
  const source = path.resolve(file);
  const stat = await regular(source);
  const probe = JSON.parse(
    await command(
      'ffprobe',
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', source],
      30000
    )
  );
  const video = probe.streams.find((stream) => stream.codec_type === 'video');
  if (!video) throw new Error('Source has no video stream');
  return {
    path: source,
    bytes: stat.size,
    duration: Number(probe.format.duration ?? video.duration),
    width: video.width,
    height: video.height,
    codec: video.codec_name,
    frameRate: video.avg_frame_rate,
    frames: Number(video.nb_frames) || null,
    audio: probe.streams.some((stream) => stream.codec_type === 'audio'),
  };
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.pending`;
  await fs.writeFile(tmp, json(value), { mode: 0o600, flag: 'wx' });
  await fs.rename(tmp, file);
}

async function retainedSourceGaps(recipe, base) {
  const missing = [];
  for (const [commitKey, refKey] of [
    ['commit', 'retainedRef'],
    ['runnerCommit', 'runnerRetainedRef'],
  ]) {
    const commit = recipe.code?.[commitKey],
      ref = recipe.code?.[refKey];
    if (!recipe.code?.sourceRef || !/^refs\/terraform-qa\//.test(ref ?? '')) continue;
    try {
      const actual = (
        await command(
          'git',
          [
            '-C',
            path.resolve(base, recipe.code.sourceRef),
            'rev-parse',
            '--verify',
            `${ref}^{commit}`,
          ],
          30000
        )
      ).trim();
      if (actual !== commit) missing.push(`code.${refKey}.mismatch`);
    } catch {
      missing.push(`code.${refKey}.unavailable`);
    }
  }
  return missing;
}

export async function verifyReplayBundle(file) {
  assertQaAdmission();
  const base = path.dirname(path.resolve(file));
  const recipe = JSON.parse(await fs.readFile(file, 'utf8'));
  const missing = [...replayGaps(recipe), ...(await retainedSourceGaps(recipe, base))];
  if (recipe.complete !== true || recipe.missing?.length || missing.length)
    throw new Error(`Incomplete replay bundle: ${missing.join(', ')}`);
  for (const [name, ref] of Object.entries(recipe.artifacts ?? {})) {
    if (!ref?.path || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? ''))
      throw new Error(`Unhashed replay artifact: ${name}`);
    const target = path.resolve(base, ref.path);
    if (target === base || !target.startsWith(base + path.sep))
      throw new Error(`Replay artifact escapes package: ${name}`);
    await regular(target);
    if ((await fs.realpath(target)) !== target || (await sha256(target)) !== ref.sha256)
      throw new Error(`Replay artifact changed: ${name}`);
  }
  for (const ref of recipe.sharedWorld?.protectedState ?? []) {
    await regular(ref.path);
    if (
      !ref.retain ||
      !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '') ||
      (await sha256(ref.path)) !== ref.sha256
    )
      throw new Error('Protected shared state changed or is missing');
  }
  return recipe;
}

async function bundleReplay(recipeFile, out) {
  const recipe = recipeFile ? JSON.parse(await fs.readFile(recipeFile, 'utf8')) : {};
  const base = recipeFile ? path.dirname(path.resolve(recipeFile)) : process.cwd();
  const missing = replayGaps(recipe);
  missing.push(...(await retainedSourceGaps(recipe, base)));
  const bundled = {
    ...recipe,
    code: recipe.code
      ? { ...recipe.code, sourceRef: path.resolve(base, recipe.code.sourceRef ?? '.') }
      : undefined,
    schema: 'terraform-qa-replay/v1',
    artifacts: {},
  };
  await fs.mkdir(path.join(out, 'replay-artifacts'), { mode: 0o700 });
  for (const [name, ref] of Object.entries(recipe.artifacts ?? {})) {
    if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(name)) throw new Error(`Invalid artifact name: ${name}`);
    const source = path.resolve(base, typeof ref === 'string' ? ref : ref.path);
    const stat = await regular(source);
    const target = path.join('replay-artifacts', `${name}${path.extname(source)}`);
    await fs.copyFile(source, path.join(out, target), fs.constants.COPYFILE_EXCL);
    await fs.chmod(path.join(out, target), 0o600);
    const hash = await sha256(path.join(out, target));
    if (typeof ref === 'object' && ref.sha256 && ref.sha256 !== hash)
      throw new Error(`Artifact hash mismatch: ${name}`);
    bundled.artifacts[name] = { path: target, sha256: hash, bytes: stat.size };
  }
  // Shared-world credentials stay at their private location; pin them independently.
  if (recipe.sharedWorld) {
    bundled.sharedWorld = { ...recipe.sharedWorld, protectedState: [] };
    for (const ref of recipe.sharedWorld.protectedState ?? []) {
      const source = path.resolve(base, typeof ref === 'string' ? ref : ref.path);
      const stat = await regular(source);
      bundled.sharedWorld.protectedState.push({
        path: source,
        bytes: stat.size,
        sha256: await sha256(source),
        retain: true,
      });
    }
  }
  bundled.complete = missing.length === 0;
  bundled.missing = missing;
  await writeJsonAtomic(path.join(out, 'replay.json'), bundled);
  return {
    complete: bundled.complete,
    missing,
    artifact: 'replay.json',
    sha256: await sha256(path.join(out, 'replay.json')),
    protectedPaths: bundled.sharedWorld?.protectedState?.map((ref) => ref.path) ?? [],
  };
}

export async function exportFootage(options) {
  assertQaAdmission();
  const source = await inspectFootage(options.source);
  const plan = clipPlan(source, options);
  const out = path.resolve(options.out);
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.mkdir(out, { mode: 0o700 }); // Exclusive package ownership: never reuse an iteration.
  try {
    const sourceHash = await sha256(source.path);
    const ffmpegVersion = (await command('ffmpeg', ['-version'], 30000)).split('\n')[0];
    const encoder = await chooseCpuEncoder();
    const replay = await bundleReplay(options.recipe, out);
    const pending = path.join(out, 'timelapse.pending.mp4');
    await command('ffmpeg', [
      '-nostdin',
      '-hide_banner',
      '-v',
      'error',
      '-xerror',
      '-n',
      '-threads',
      '2',
      '-ss',
      String(plan.start),
      '-t',
      String(plan.end - plan.start),
      '-i',
      source.path,
      '-map',
      '0:v:0',
      '-an',
      '-sn',
      '-dn',
      '-vf',
      plan.filter,
      '-filter_threads',
      '2',
      ...cpuEncoderArgs(encoder),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      pending,
    ]);
    const result = await inspectFootage(pending);
    const progress = await command('ffmpeg', [
      '-nostdin',
      '-hide_banner',
      '-v',
      'error',
      '-xerror',
      '-threads',
      '2',
      '-i',
      pending,
      '-map',
      '0:v:0',
      '-an',
      '-filter_threads',
      '2',
      '-threads',
      '2',
      '-f',
      'null',
      '-progress',
      'pipe:1',
      '-',
    ]);
    const frameMatches = [...progress.matchAll(/^frame=(\d+)$/gm)];
    const decodedFrames = Number(frameMatches.at(-1)?.[1] ?? 0);
    const durationValid =
      Math.abs(result.duration - plan.expectedDuration) <= Math.max(0.25, 2 / plan.fps);
    const framesValid =
      Math.abs(decodedFrames - plan.expectedDuration * plan.fps) <= Math.max(2, plan.fps * 0.25);
    if (!durationValid || !framesValid || result.audio)
      throw new Error('Timelapse duration/frame/audio verification failed');
    // Detect replaced/edited sources before declaring the derivative valid.
    if (sourceHash !== (await sha256(source.path))) throw new Error('Source changed during export');
    const outputHash = await sha256(pending);
    await fs.chmod(pending, 0o600);
    await fs.rename(pending, path.join(out, 'timelapse.mp4'));
    const metadata = {
      schema: FOOTAGE_SCHEMA,
      createdAt: new Date().toISOString(),
      source: {
        ...source,
        sha256: sourceHash,
        startSeconds: plan.start,
        endSeconds: plan.end,
        fullRange: plan.fullRange,
      },
      transform: {
        speed: plan.speed,
        fps: plan.fps,
        maxWidth: plan.width,
        silent: true,
        encoder,
        filter: plan.filter,
        ffmpegVersion,
      },
      output: { ...result, path: 'timelapse.mp4', sha256: outputHash, decodedFrames },
      replay,
      validation: { probe: true, fullDecode: true, duration: durationValid, frames: framesValid },
      review: { status: 'pending' },
      pins: {
        heroMaster: [true, 'true'].includes(options['hero-master']),
        unresolvedTimingBug: [true, 'true'].includes(options['timing-bug']),
      },
      limitations: [
        'Time-compressed footage does not establish real-time performance, latency or natural progression.',
      ],
    };
    metadata.release = footageReleaseEligibility(metadata);
    await writeJsonAtomic(path.join(out, 'footage.json'), metadata);
    return metadata;
  } catch (error) {
    await fs.writeFile(
      path.join(out, 'export-failed.json'),
      json({ error: error.message, source: source.path }),
      { mode: 0o600 }
    );
    throw error; // Preserve failed evidence; raw is never removed here.
  }
}

async function approveReview(options) {
  if (!options.reviewer || !options.note)
    throw new Error('review requires --reviewer and --note after viewing the output');
  const file = path.resolve(options.metadata);
  const metadata = JSON.parse(await fs.readFile(file, 'utf8'));
  if (metadata.schema !== FOOTAGE_SCHEMA) throw new Error('Unknown footage schema');
  const video = path.resolve(path.dirname(file), metadata.output.path);
  if ((await sha256(video)) !== metadata.output.sha256)
    throw new Error('Output changed since validation');
  metadata.review = {
    status: 'approved',
    reviewedBy: options.reviewer,
    reviewedAt: new Date().toISOString(),
    note: options.note,
  };
  metadata.release = footageReleaseEligibility(metadata);
  await writeJsonAtomic(file, metadata);
  return metadata.release;
}

export async function buildFootageReleaseProof(metadataFile, reason) {
  assertQaAdmission();
  const file = path.resolve(metadataFile);
  const metadata = JSON.parse(await fs.readFile(file, 'utf8'));
  const eligibility = footageReleaseEligibility(metadata);
  if (!eligibility.eligible)
    throw new Error(`Raw remains pinned: ${eligibility.reasons.join(', ')}`);
  if (!reason) throw new Error('A release reason is required');
  await verifyReplayBundle(path.resolve(path.dirname(file), metadata.replay.artifact));
  const resolveArtifact = async (ref, expected) => {
    const target = path.resolve(path.dirname(file), ref);
    await regular(target);
    const hash = await sha256(target);
    if (expected && expected !== hash) throw new Error(`Artifact changed: ${ref}`);
    return { path: target, sha256: hash };
  };
  return {
    reason,
    export: { ...(await resolveArtifact(path.basename(file))), reviewed: true },
    replay: {
      ...(await resolveArtifact(metadata.replay.artifact, metadata.replay.sha256)),
      validated: true,
    },
    timelapse: await resolveArtifact(metadata.output.path, metadata.output.sha256),
    raw: await resolveArtifact(metadata.source.path, metadata.source.sha256),
    protectedPaths: metadata.replay.protectedPaths ?? [],
    pins: metadata.pins,
  };
}

async function main(argv) {
  const [action, ...args] = argv;
  if (!action || action === '--help') {
    console.log(
      'footage.mjs inspect --source=VIDEO\nfootage.mjs export --source=VIDEO --out=NEW_DIRECTORY [--recipe=JSON --speed=8 --start=0 --end=SECONDS --width=1280 --fps=24 --hero-master --timing-bug]\nfootage.mjs review --metadata=footage.json --reviewer=NAME --note=VISUAL_FINDINGS\nfootage.mjs proof --metadata=footage.json --reason=REASON\nUse host-resources.mjs run --kind=build -- node scripts/qa/footage.mjs ... on Ashbox. Export never deletes raw.'
    );
    return;
  }
  const options = {};
  for (const arg of args) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) throw new Error(`Expected --key=value: ${arg}`);
    options[match[1]] = match[2] ?? true;
  }
  assertQaAdmission();
  const result =
    action === 'inspect'
      ? await inspectFootage(options.source)
      : action === 'export'
        ? await exportFootage(options)
        : action === 'review'
          ? await approveReview(options)
          : action === 'proof'
            ? await buildFootageReleaseProof(options.metadata, options.reason)
            : null;
  if (!result) throw new Error(`Unknown action: ${action}`);
  console.log(json(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = error.exitCode ?? 1;
  });
