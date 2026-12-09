const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const readmePath = path.join(root, 'README.md');
const check = process.argv.includes('--check');
const startMarker = '<!-- settings-table:start -->';
const endMarker = '<!-- settings-table:end -->';

function renderDefault(value) {
  if (Array.isArray(value)) return JSON.stringify(value);
  return String(value);
}

function escapeCell(value) {
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function renderTable() {
  const properties = packageJson.contributes.configuration.properties;
  const rows = Object.entries(properties).map(([name, setting]) => {
    const allowed = setting.enum ? ` Allowed: ${setting.enum.map((value) => `\`${value}\``).join(', ')}.` : '';
    return `| \`${name}\` | \`${escapeCell(renderDefault(setting.default))}\` | ${escapeCell(setting.description)}${allowed} |`;
  });
  return [
    startMarker,
    '| Setting | Default | Description |',
    '| --- | --- | --- |',
    ...rows,
    endMarker,
  ].join('\n');
}

const readme = fs.readFileSync(readmePath, 'utf8');
const start = readme.indexOf(startMarker);
const end = readme.indexOf(endMarker);
if (start === -1 || end === -1 || end < start) {
  throw new Error('README settings-table markers are missing or out of order.');
}

const expected = `${readme.slice(0, start)}${renderTable()}${readme.slice(end + endMarker.length)}`;
if (check) {
  if (expected !== readme) {
    console.error('README settings table is stale. Run npm run docs:settings.');
    process.exit(1);
  }
} else {
  fs.writeFileSync(readmePath, expected);
}
