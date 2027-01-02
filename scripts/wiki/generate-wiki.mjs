#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const args = process.argv.slice(2);
const outArg = args.find((a) => a.startsWith('--out='));
const outDir = path.resolve(repoRoot, outArg ? outArg.slice('--out='.length) : 'wiki-build');
const docsDir = path.join(repoRoot, 'docs');
const checkOnly = args.includes('--check');

const MEDIA_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm']);
const VIDEO_EXTS = new Set(['.mp4', '.webm']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

const CATEGORY_ORDER = [
  { key: 'getting-started', label: 'Getting Started' },
  { key: 'gameplay', label: 'Gameplay & Core Systems' },
  { key: 'biology', label: 'Biology & Terraforming' },
  { key: 'construction', label: 'Construction & Infrastructure' },
  { key: 'multiplayer', label: 'Multiplayer & Server' },
  { key: 'qa', label: 'Testing, QA & Release' },
  { key: 'performance', label: 'Performance & Engineering' },
  { key: 'other', label: 'Guides & Audits' },
];

function walkFiles(dir, base = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, base));
    } else if (entry.isFile()) {
      results.push(path.relative(base, full).replace(/\\/g, '/'));
    }
  }
  return results;
}

function toTitle(str) {
  return str
    .replace(/\.md$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractTitle(content, relPath) {
  const match = content.match(/^#\s+(.+)$/m);
  if (match) {
    return match[1].replace(/[*_`]/g, '').trim();
  }
  const base = path.basename(relPath, '.md');
  if (base.toLowerCase() === 'readme') {
    const dirName = path.dirname(relPath);
    return dirName === '.' ? 'Documentation Home' : toTitle(path.basename(dirName));
  }
  return toTitle(base);
}

function toSlug(relPath, usedSlugs) {
  const withoutExt = relPath.replace(/\.md$/i, '');
  const parts = withoutExt.split('/').filter(Boolean);
  if (parts.length > 1 && parts[parts.length - 1].toLowerCase() === 'readme') {
    parts.pop();
  }
  let baseSlug = parts
    .join('-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!baseSlug || baseSlug.toLowerCase() === 'home') {
    baseSlug = 'Docs-Index';
  }
  let slug = baseSlug;
  let i = 2;
  while (usedSlugs.has(slug.toLowerCase())) {
    slug = `${baseSlug}-${i++}`;
  }
  usedSlugs.add(slug.toLowerCase());
  return slug;
}

function categorize(relPath) {
  const lower = relPath.toLowerCase();
  if (lower.startsWith('biology/') || lower.includes('botany')) return 'biology';
  if (lower.startsWith('construction/') || lower.startsWith('roads/') || lower.startsWith('transit/') || lower.includes('factory')) {
    return 'construction';
  }
  if (lower.includes('shared_colonies') || lower.includes('local_agent') || lower.includes('local_hermes')) {
    return 'multiplayer';
  }
  if (lower.startsWith('performance/') || lower.includes('terrain') || lower.includes('landmark') || lower.includes('excavat') || lower.includes('terr_')) {
    return 'performance';
  }
  if (lower.includes('playtest') || lower.includes('audit') || lower.includes('release') || lower.includes('testing') || lower.includes('incident') || lower.includes('native_linux')) {
    return 'qa';
  }
  if (lower.startsWith('gameplay-v1/') || lower.startsWith('progression/') || lower.includes('movement') || lower.includes('character_action') || lower.includes('solar_petals') || lower.includes('pioneer')) {
    return 'gameplay';
  }
  if (lower.startsWith('phase') || lower.includes('standards') || lower.includes('design/')) {
    return 'getting-started';
  }
  return 'other';
}

function rewriteLinks(content, relPath, pageSlugByPath, mediaSet) {
  const currentDir = path.posix.dirname(relPath);

  const resolveDocTarget = (rawTarget) => {
    if (!rawTarget || /^(https?:|mailto:|#)/i.test(rawTarget)) return null;
    const [targetPath, hash] = rawTarget.split('#');
    if (!targetPath) return null;
    const cleaned = decodeURIComponent(targetPath);
    const resolved = path.posix.normalize(path.posix.join(currentDir, cleaned)).replace(/^\/+/, '');
    return { resolved, hash: hash ? `#${hash}` : '' };
  };

  let brokenCount = 0;

  // Rewrite markdown images/links: ![alt](target) and [text](target)
  const rewritten = content.replace(/(!?\[[^\]]*\])\(([^)\s]+)(\s+"[^"]*")?\)/g, (full, label, target, title = '') => {
    const info = resolveDocTarget(target);
    if (!info) return full;

    const { resolved, hash } = info;
    if (mediaSet.has(resolved)) {
      return `${label}(media/${resolved}${title})`;
    }
    if (pageSlugByPath.has(resolved)) {
      return `${label}(${pageSlugByPath.get(resolved)}${hash}${title})`;
    }
    // Check directory README link
    const readmeCandidate = path.posix.join(resolved, 'README.md');
    if (pageSlugByPath.has(readmeCandidate)) {
      return `${label}(${pageSlugByPath.get(readmeCandidate)}${hash}${title})`;
    }
    if (resolved.endsWith('.md')) {
      brokenCount++;
    }
    return full;
  });

  return { rewritten, brokenCount };
}

function buildHomePage(pages, mediaFiles) {
  const videos = mediaFiles.filter((f) => VIDEO_EXTS.has(path.extname(f).toLowerCase()));
  const featuredImages = [
    { file: 'biology/colony.jpg', caption: 'Colony Overview' },
    { file: 'construction/marketplace.jpg', caption: 'Structure Marketplace & Drone Building' },
    { file: 'biology/botanical-atlas.jpg', caption: 'Botanical Atlas & Flora Progression' },
    { file: 'biology/forest-walk.jpg', caption: 'Living Martian Ecosystems' },
  ].filter((item) => mediaFiles.includes(item.file));

  const lines = [
    '# Terraform Together Wiki',
    '',
    'Welcome to the auto-generated **Terraform Together** documentation wiki. Every page here is built directly from [`docs/`](https://github.com/AshMartian/Terraform-Together/tree/main/docs) in the repository along with screenshots, GIFs, and gameplay videos.',
    '',
  ];

  if (featuredImages.length > 0) {
    lines.push('## Highlights', '');
    for (const img of featuredImages) {
      lines.push(`![${img.caption}](media/${img.file})`, '', `*${img.caption}*`, '');
    }
  }

  if (videos.length > 0) {
    lines.push('## Featured In-Game Footage', '');
    for (const v of videos.slice(0, 8)) {
      const label = toTitle(path.basename(v, path.extname(v)));
      const dir = path.posix.dirname(v);
      const section = dir === '.' ? '' : ` (${toTitle(dir)})`;
      lines.push(`- [${label}${section}](media/${v})`);
    }
    lines.push('', 'Browse every screenshot, GIF, and video on the [Media Gallery](Media-Gallery).', '');
  }

  lines.push('## Browse Documentation', '');
  for (const cat of CATEGORY_ORDER) {
    const items = pages.filter((p) => p.category === cat.key);
    if (items.length === 0) continue;
    lines.push(`### ${cat.label}`, '');
    for (const item of items) {
      lines.push(`- [${item.title}](${item.slug})`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function buildSidebar(pages) {
  const lines = [
    '### Terraform Together',
    '- [Home](Home)',
    '- [Media Gallery](Media-Gallery)',
    '',
  ];
  for (const cat of CATEGORY_ORDER) {
    const items = pages.filter((p) => p.category === cat.key);
    if (items.length === 0) continue;
    lines.push(`**${cat.label}**`);
    for (const item of items.slice(0, 12)) {
      lines.push(`- [${item.title}](${item.slug})`);
    }
    if (items.length > 12) {
      lines.push(`- *+${items.length - 12} more on [Home](Home)*`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function buildMediaGallery(mediaFiles) {
  const lines = [
    '# Media Gallery',
    '',
    'Auto-generated gallery of screenshots, GIFs, and MP4/WebM gameplay videos from `docs/`.',
    '',
  ];

  const byDir = new Map();
  for (const file of mediaFiles) {
    const dir = path.posix.dirname(file);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(file);
  }

  for (const [dir, files] of [...byDir.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const heading = dir === '.' ? 'General' : toTitle(dir);
    lines.push(`## ${heading}`, '');
    const videos = files.filter((f) => VIDEO_EXTS.has(path.extname(f).toLowerCase()));
    const images = files.filter((f) => IMAGE_EXTS.has(path.extname(f).toLowerCase()));

    if (videos.length > 0) {
      lines.push('### Videos', '');
      for (const v of videos) {
        lines.push(`- [${path.posix.basename(v)}](media/${v})`);
      }
      lines.push('');
    }
    if (images.length > 0) {
      lines.push('### Screenshots & GIFs', '');
      for (const img of images) {
        const alt = toTitle(path.posix.basename(img, path.extname(img)));
        lines.push(`![${alt}](media/${img})`, '', `*${img}*`, '');
      }
    }
  }

  return lines.join('\n');
}

function main() {
  const allFiles = walkFiles(docsDir).sort();
  const mdFiles = allFiles.filter((f) => f.toLowerCase().endsWith('.md'));
  const mediaFiles = allFiles.filter((f) => MEDIA_EXTS.has(path.extname(f).toLowerCase()));
  const mediaSet = new Set(mediaFiles);

  const usedSlugs = new Set(['home', 'media-gallery', '_sidebar', '_footer']);
  const pageSlugByPath = new Map();
  const pages = [];

  for (const relPath of mdFiles) {
    const full = path.join(docsDir, relPath);
    const content = fs.readFileSync(full, 'utf8');
    const slug = toSlug(relPath, usedSlugs);
    const title = extractTitle(content, relPath);
    const category = categorize(relPath);
    pageSlugByPath.set(relPath, slug);
    pages.push({ relPath, slug, title, category, content });
  }

  let totalBrokenLinks = 0;

  if (!checkOnly) {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
  }

  for (const page of pages) {
    const { rewritten, brokenCount } = rewriteLinks(page.content, page.relPath, pageSlugByPath, mediaSet);
    totalBrokenLinks += brokenCount;
    if (!checkOnly) {
      const dest = path.join(outDir, `${page.slug}.md`);
      fs.writeFileSync(dest, rewritten);
    }
  }

  if (!checkOnly) {
    for (const relMedia of mediaFiles) {
      const src = path.join(docsDir, relMedia);
      const dest = path.join(outDir, 'media', relMedia);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }

    fs.writeFileSync(path.join(outDir, 'Home.md'), buildHomePage(pages, mediaFiles));
    fs.writeFileSync(path.join(outDir, '_Sidebar.md'), buildSidebar(pages));
    fs.writeFileSync(
      path.join(outDir, '_Footer.md'),
      'Generated automatically from [`docs/`](https://github.com/AshMartian/Terraform-Together/tree/main/docs) via `npm run wiki:generate`.\n',
    );
    fs.writeFileSync(path.join(outDir, 'Media-Gallery.md'), buildMediaGallery(mediaFiles));
  }

  const videoCount = mediaFiles.filter((f) => VIDEO_EXTS.has(path.extname(f).toLowerCase())).length;
  const imageCount = mediaFiles.length - videoCount;

  console.log(
    `Wiki ${checkOnly ? 'check' : 'build'} complete: ${pages.length} doc pages, ${imageCount} images/GIFs, ${videoCount} videos, ${totalBrokenLinks} unresolved relative .md links.` +
      (checkOnly ? '' : ` Output: ${path.relative(repoRoot, outDir)}`),
  );
}

main();
