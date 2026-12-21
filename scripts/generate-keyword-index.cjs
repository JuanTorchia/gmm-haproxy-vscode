#!/usr/bin/env node
// Regenerates server/src/data/haproxy-keyword-index.json from the official
// HAProxy configuration manual (doc/configuration.txt of every supported
// branch on git.haproxy.org). Run with `npm run catalog:generate`.
//
// The index records, per keyword family, the first supported version that
// documents each keyword and the last one that still does. The hand-written
// catalog in server/src/data/*.ts is checked against it by
// test/registry/upstreamCatalog.test.ts, so an upstream keyword we do not know,
// or a wrong `since`/`removed` tag, fails the unit tests.
//
//   --cache <dir>   keep downloaded manuals in <dir> and reuse them on later runs
//   --check         fail if the generated index differs from the committed one

const fs = require('node:fs');
const path = require('node:path');

const VERSIONS = ['2.4', '2.6', '2.8', '3.0', '3.1', '3.2', '3.3', '3.4', '3.5'];
const OUTPUT = path.resolve(__dirname, '..', 'server', 'src', 'data', 'haproxy-keyword-index.json');
const DEPRECATED = /\(deprecated\)/;
const manualUrl = (version) =>
  `https://git.haproxy.org/?p=haproxy-${version}.git;a=blob_plain;f=doc/configuration.txt`;

// Chapter titles of the non-proxy sections, mapped to the section keyword.
const SECTION_CHAPTERS = new Map([
  ['The resolvers section', 'resolvers'],
  ['Cache section', 'cache'],
  ['Fcgi-app section', 'fcgi-app'],
  ['Peers', 'peers'],
  ['Peers declaration', 'peers'],
  ['Userlists', 'userlist'],
  ['Mailers', 'mailers'],
  ['Programs', 'program'],
  ['HTTP-errors', 'http-errors'],
  ['Rings', 'ring'],
  ['Log forwarding', 'log-forward'],
  ['Log profiles', 'log-profile'],
  ['Traces', 'traces'],
  ['Certificate Storage', 'crt-store'],
  ['ACME', 'acme'],
  ['Healthchecks', 'healthcheck'],
  ['HTTP hardening', 'http-hardening'],
  ['Loggers', 'loggers'],
]);

const KEYWORD = /^[a-z0-9][a-z0-9._-]*$/;
const PROXY_COLUMNS = ['defaults', 'frontend', 'listen', 'backend'];
const ACTION_COLUMNS = ['quicIni', 'tcpRqCon', 'tcpRqSes', 'tcpRqCnt', 'tcpRsCnt', 'httpReq', 'httpRes', 'httpAft'];

function parseArgs(argv) {
  const args = { cache: undefined, check: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--cache') args.cache = argv[++i];
    else if (argv[i] === '--check') args.check = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

async function fetchManual(version, cacheDir) {
  const cacheFile = cacheDir ? path.join(cacheDir, `configuration-${version}.txt`) : undefined;
  if (cacheFile && fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile, 'utf8');
  const response = await fetch(manualUrl(version));
  if (!response.ok) throw new Error(`GET ${manualUrl(version)} -> ${response.status}`);
  const body = await response.text();
  if (cacheFile) {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cacheFile, body);
  }
  return body;
}

/** Splits the manual into chapters keyed by their numbered heading (`12.8. ACME`). */
function chapters(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const heading = /^(\d+(?:\.\d+)*)\. (\S.*)$/.exec(lines[i]);
    if (!heading || !/^-{3,}$/.test(lines[i + 1] ?? '')) continue;
    if (out.length > 0) out[out.length - 1].end = i;
    out.push({ number: heading[1], title: heading[2].trim(), start: i + 2, end: lines.length });
  }
  return out;
}

function chapter(all, title) {
  return all.find((c) => c.title === title);
}

const GLOBAL_CHAPTERS = new Set(['Process management and security', 'Performance tuning', 'Debugging', 'HTTPClient tuning']);

/**
 * Keywords listed under "The following keywords are supported in the "global"
 * section", plus those the global chapters define but the list forgets.
 */
function globalKeywords(lines, all, globalBlocks) {
  const intro = all.find((c) => c.title === 'Global section' || c.title === 'Global parameters');
  const out = new Map();
  for (let i = intro.start; i < intro.end; i++) {
    const item = /^ {3}- (\S+)\s*$/.exec(lines[i]);
    if (item && KEYWORD.test(item[1])) out.set(item[1], {});
  }
  for (const name of blockKeywords(globalBlocks).keys()) out.set(name, {});
  return out;
}

/** Rows of a keyword matrix: the keyword column, then one X/- cell per column. */
function matrixRows(lines, start, end, cells) {
  const rows = [];
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (/^\s|^-|^$/.test(line)) continue;
    const marks = line.match(/(?:\s+[X-](?: \(!\))?)+\s*$/);
    if (!marks) continue;
    const values = marks[0].trim().replace(/ \(!\)/g, '').split(/\s+/);
    if (values.length !== cells) continue;
    const head = line.slice(0, marks.index);
    const deprecated = /\(deprecated\)/.test(head);
    const name = head.replace(/\((?:\*|deprecated)\)/g, '').trim().replace(/\s+/g, ' ');
    if (!name.split(' ').every((word) => KEYWORD.test(word))) continue;
    rows.push({ name, deprecated, values: values.map((v) => v === 'X') });
  }
  return rows;
}

/**
 * Keywords of the proxy matrix, plus keywords the alphabetical reference
 * documents with a sections table but the matrix leaves out (`ssl-f-use`).
 */
function proxyKeywords(lines, all, referenceBlocks) {
  const matrix = chapter(all, 'Proxy keywords matrix');
  const out = new Map();
  for (const row of matrixRows(lines, matrix.start, matrix.end, PROXY_COLUMNS.length)) {
    out.set(row.name, { deprecated: row.deprecated, sections: PROXY_COLUMNS.filter((_, i) => row.values[i]) });
  }
  const matrixNames = [...out.keys()];
  for (const block of referenceBlocks) {
    for (const signature of block.signatures) {
      const name = leadingKeywords(signature);
      // `no option foo` is the inverted form of a keyword, and `redirect location` is `redirect` with an argument.
      if (!name || name.startsWith('no ')) continue;
      if (!block.sections) {
        // A form documented without a sections table (`compression direction`) is kept as a candidate, scoped
        // like the matrix keyword it extends; buildIndex keeps it only if some manual marks it deprecated.
        const parent = matrixNames.find((known) => name.startsWith(`${known} `));
        if (!out.has(name) && (parent || DEPRECATED.test(signature))) {
          out.set(name, { subform: true, sections: parent && out.get(parent).sections, contexts: block.contexts });
        }
        continue;
      }
      const row = out.get(name);
      if (row) {
        // The matrix and the reference occasionally disagree; accept the keyword wherever either allows it.
        const sections = PROXY_COLUMNS.filter((s) => row.sections.includes(s) || block.sections.includes(s));
        out.set(name, { ...row, sections, contexts: block.contexts });
      } else if (!matrixNames.some((known) => name.startsWith(`${known} `))) {
        out.set(name, { sections: block.sections, contexts: block.contexts });
      }
    }
  }
  return out;
}

/** The keyword words that open a signature, up to the first placeholder or option. */
function leadingKeywords(signature) {
  const words = [];
  for (const word of signature.split(/\s+/)) {
    if (!KEYWORD.test(word)) break;
    words.push(word);
  }
  return words.join(' ');
}

function actionKeywords(lines, all) {
  const matrix = chapter(all, 'Actions keywords matrix');
  const out = new Map();
  if (!matrix) return out;
  // The QUIC column was added in 3.1.
  const hasQuic = lines.slice(matrix.start, matrix.end).some((line) => /^ keyword\s+QUIC:/.test(line));
  const columns = hasQuic ? ACTION_COLUMNS : ACTION_COLUMNS.slice(1);
  for (const row of matrixRows(lines, matrix.start, matrix.end, columns.length)) {
    // `expect-proxy layer4` is the action `expect-proxy` with its only argument.
    out.set(row.name.split(' ')[0], { deprecated: row.deprecated, rulesets: columns.filter((_, i) => row.values[i]) });
  }
  return out;
}

const MAX_SIGNATURE_CHARS = 160;
const MAX_DESCRIPTION_CHARS = 240;

/**
 * Keyword definitions inside a reference chapter: a block that follows a blank
 * line, whose lines are either signatures at column 0 starting with a
 * lower-case keyword or their wrapped continuations, and that ends with text
 * indented by exactly two spaces.
 */
function definitionBlocks(lines, start, end) {
  const blocks = [];
  for (let i = start; i < end; i++) {
    if (!/^[a-z0-9]/.test(lines[i]) || (lines[i - 1] ?? '').trim() !== '') continue;
    const signatures = [];
    let next = i;
    for (; next < end && /^(?:[a-z0-9]|\s{4,}\S|\t)/.test(lines[next]); next++) {
      if (/^[a-z0-9]/.test(lines[next])) signatures.push(lines[next].trim());
      else if (signatures.length > 0) signatures[signatures.length - 1] += ` ${lines[next].trim()}`;
    }
    // Descriptions are indented by two spaces (three in a few older chapters).
    if (!/^ {2,3}\S/.test(lines[next] ?? '')) continue;
    blocks.push({
      signatures,
      description: firstSentence(lines, next, end),
      sections: sectionsTable(lines, next, end),
      contexts: contextsLine(lines, next, end),
    });
    i = next;
  }
  return blocks;
}

/** The proxy sections ticked in a "May be used in sections" table, if the block has one. */
function sectionsTable(lines, start, end) {
  for (let i = start; i < end && /^(?: {2}|$)/.test(lines[i]); i++) {
    if (!/^ {2}May be used in sections/.test(lines[i])) continue;
    const cells = (lines[i + 1] ?? '').split('|').map((cell) => cell.trim());
    if (cells.length !== PROXY_COLUMNS.length) return undefined;
    return PROXY_COLUMNS.filter((_, n) => cells[n].startsWith('yes'));
  }
  return undefined;
}

/** The proxy modes listed by "May be used in the following contexts: tcp, http". */
function contextsLine(lines, start, end) {
  for (let i = start; i < end && /^(?: {2}|$)/.test(lines[i]); i++) {
    const match = /^ {2}May be used in the following contexts: (.+)$/.exec(lines[i]);
    if (match) return match[1].split(/[\s,]+/).filter((mode) => mode === 'tcp' || mode === 'http');
  }
  return undefined;
}

/** The first sentence of the first descriptive paragraph, skipping usage tables. */
function firstSentence(lines, start, end) {
  let paragraph = [];
  for (let i = start; i < end && /^(?: {2,3}|$)/.test(lines[i]); i++) {
    const text = lines[i].trim();
    if (text === '') {
      if (paragraph.length > 0) break;
      continue;
    }
    if (paragraph.length === 0 && /^(?:Usable in:|May be used in|Arguments|[X-] +\|)/.test(text)) continue;
    if (paragraph.length === 0 && /\|/.test(text)) continue;
    paragraph.push(text);
  }
  const text = paragraph.join(' ').replace(/\s+/g, ' ');
  const sentence = /^.*?[.:](?=\s|$)/.exec(text)?.[0] ?? text;
  return clip(sentence, MAX_DESCRIPTION_CHARS);
}

function clip(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

// Keywords that only make sense with their first argument (`option foo`, `timeout client`).
const TWO_WORD_KEYWORDS = new Set(['option', 'timeout', 'http-check', 'tcp-check']);

function blockKeywords(blocks) {
  const out = new Map();
  for (const block of blocks) {
    for (const signature of block.signatures) {
      const words = signature.split(/[\s(]/);
      // `no option foo` is the inverted form of `option foo`, not a keyword of its own.
      if (words[0] === 'no') continue;
      const name = TWO_WORD_KEYWORDS.has(words[0]) && KEYWORD.test(words[1] ?? '') ? `${words[0]} ${words[1]}` : words[0];
      if (KEYWORD.test(words[0]) && !words[0].endsWith('.') && !out.has(name)) out.set(name, describe(block, name));
    }
  }
  return out;
}

/** Signature and description of `name` (possibly several words) from the matching block. */
function describe(block, name) {
  const signature = block.signatures.find((s) => s === name || new RegExp(`^${escape(name)}[\\s([{]`).test(s));
  if (!signature) return undefined;
  const deprecated = /\(deprecated\)/.test(signature);
  const clean = signature.replace(/\s*\(deprecated\)/, '').replace(/\s+/g, ' ');
  return { signature: clip(clean, MAX_SIGNATURE_CHARS), description: block.description, ...(deprecated ? { deprecated } : {}) };
}

function escape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Adds signature and description to each keyword from the first block that defines it. */
function withDocs(keywords, blocks, chapterNumber) {
  for (const [name, meta] of keywords) {
    for (const block of blocks) {
      const docs = describe(block, name);
      if (docs) {
        keywords.set(name, { ...meta, ...docs, deprecated: meta.deprecated || docs.deprecated, chapter: chapterNumber(block) });
        break;
      }
    }
  }
  return keywords;
}

/** The on/off controls of an http-hardening profile, listed as `  - <keyword>` items. */
function hardeningControls(lines, start, end) {
  const out = new Map();
  const list = lines.findIndex((line, i) => i >= start && i < end && /Supported http-hardening checks/.test(line));
  if (list === -1) return out;
  for (let i = list; i < end; i++) {
    const item = /^ {2}- ([a-z][a-z0-9-]*)(?:\s|$)/.exec(lines[i]);
    if (item) out.set(item[1], { signature: `${item[1]} { on | off }`, description: firstSentence(lines, i + 1, end), chapter: '12.10' });
  }
  return out;
}

function sectionKeywords(lines, all) {
  const families = new Map();
  for (const c of all) {
    const section = SECTION_CHAPTERS.get(c.title);
    if (!section) continue;
    // A chapter heading that is itself a section keyword (`acme <name>`) is not a keyword of that section.
    const blocks = definitionBlocks(lines, c.start, c.end);
    const defined = new Map([...blockKeywords(blocks)].map(([name, docs]) => [name, { ...docs, chapter: c.number }]));
    const keywords = new Map([...defined, ...(section === 'http-hardening' ? hardeningControls(lines, c.start, c.end) : [])]);
    keywords.delete(section);
    const family = `section:${section}`;
    families.set(family, new Map([...(families.get(family) ?? []), ...keywords]));
  }
  return families;
}

/** Definition blocks of the given chapters, each tagged with its chapter number. */
function chapterBlocks(lines, list) {
  return list.flatMap((c) => definitionBlocks(lines, c.start, c.end).map((block) => ({ ...block, chapter: c.number })));
}

function extract(text) {
  const lines = text.split(/\r?\n/);
  const all = chapters(lines);
  const server = chapter(all, 'Server and default-server options');
  const blocksOf = (...titles) => chapterBlocks(lines, all.filter((c) => titles.includes(c.title)));
  const globalBlocks = chapterBlocks(lines, all.filter((c) => /^3\.\d+$/.test(c.number) && GLOBAL_CHAPTERS.has(c.title)));
  const byChapter = (block) => block.chapter;
  const proxyBlocks = blocksOf('Alphabetically sorted keywords reference');
  const serverKeywords = new Map(
    [...blockKeywords(definitionBlocks(lines, server.start, server.end))].map(([name, docs]) => [name, { ...docs, chapter: server.number }])
  );
  return new Map([
    ['global', withDocs(globalKeywords(lines, all, globalBlocks), globalBlocks, byChapter)],
    ['proxy', withDocs(proxyKeywords(lines, all, proxyBlocks), proxyBlocks, byChapter)],
    ['action', withDocs(actionKeywords(lines, all), blocksOf('Alphabetically sorted actions reference'), byChapter)],
    ['server', serverKeywords],
    ...sectionKeywords(lines, all),
  ]);
}

/**
 * Folds the per-version keyword sets into one entry per keyword: the first
 * documenting version, the first version that marks it deprecated, and the
 * last documenting version when a later manual drops it. A manual dropping a
 * keyword does not prove the parser rejects it, so that is not a removal.
 */
function buildIndex(perVersion) {
  const families = {};
  const floors = {};
  const familyNames = new Set(perVersion.flatMap((entry) => [...entry.families.keys()]));
  for (const family of [...familyNames].sort()) {
    const keywords = new Set(perVersion.flatMap((entry) => [...(entry.families.get(family)?.keys() ?? [])]));
    const index = {};
    for (const keyword of [...keywords].sort()) {
      const present = perVersion.filter((entry) => entry.families.get(family)?.has(keyword));
      const metas = present.map((e) => e.families.get(family).get(keyword));
      if (metas.every((meta) => meta.subform) && !metas.some((meta) => meta.deprecated)) continue;
      const last = perVersion.indexOf(present[present.length - 1]);
      const entry = { since: present[0].version };
      const deprecated = present.find((e) => e.families.get(family).get(keyword).deprecated);
      if (deprecated) entry.deprecated = deprecated.version;
      if (last < perVersion.length - 1) entry.lastDocumented = perVersion[last].version;
      const { rulesets } = perVersion[last].families.get(family).get(keyword);
      // A later manual may document the keyword without a sections table; keep the last one that had it.
      const sections = [...metas].reverse().find((meta) => meta.sections)?.sections;
      const contexts = [...metas].reverse().find((meta) => meta.contexts?.length)?.contexts;
      if (sections) entry.sections = sections;
      if (contexts?.length) entry.contexts = contexts;
      if (rulesets) entry.rulesets = rulesets;
      const documented = [...present].reverse().map((e) => e.families.get(family).get(keyword)).find((meta) => meta.signature);
      if (documented) {
        entry.signature = documented.signature;
        entry.description = documented.description;
        entry.chapter = documented.chapter;
      }
      index[keyword] = entry;
    }
    families[family] = index;
    floors[family] = perVersion.find((entry) => entry.families.get(family)?.size).version;
  }
  return {
    source: 'doc/configuration.txt of each branch on https://git.haproxy.org/',
    versions: VERSIONS,
    // First version whose manual documents the family; a `since` equal to it means "at or before".
    floors,
    families,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const perVersion = [];
  for (const version of VERSIONS) {
    perVersion.push({ version, families: extract(await fetchManual(version, args.cache)) });
  }
  const output = `${JSON.stringify(buildIndex(perVersion), null, 2)}\n`;
  if (args.check) {
    const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, 'utf8') : '';
    if (current !== output) {
      console.error('haproxy-keyword-index.json is out of date with the upstream manuals. Run `npm run catalog:generate`.');
      process.exitCode = 1;
      return;
    }
    console.log('haproxy-keyword-index.json matches the upstream manuals.');
    return;
  }
  fs.writeFileSync(OUTPUT, output);
  console.log(`Wrote ${path.relative(process.cwd(), OUTPUT)}.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
