// Writes meta/<id> = note length for notes saved before lengths were stored.
// Dry run:  node scripts/backfill-meta.mjs
// Write:    node scripts/backfill-meta.mjs --apply
// Note text stays in memory and is never printed or saved.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const target = ['--project', 'shared-edit', '--instance', 'shared-edit-default-rtdb'];
const firebase = (...args) => execFileSync('npx', ['--yes', 'firebase-tools@latest', ...args, ...target], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 256 * 1024 * 1024,
});
// the JSON is on the last line; the CLI may print notices before it
const read = (path) => JSON.parse(firebase('database:get', path).trim().split('\n').pop());

const notes = {public: read('/public'), ...read('/all')};
const lengths = Object.fromEntries(Object.entries(notes)
    .filter(([, text]) => typeof text === 'string')
    .map(([id, text]) => [id, text.length]));

const total = Object.keys(lengths).length;
const withText = Object.values(lengths).filter((n) => n > 0).length;
console.log(`${total} notes found, ${withText} with text.`);

if (!process.argv.includes('--apply')) {
    console.log('Dry run, nothing written. Add --apply to write the lengths.');
} else {
    const dir = mkdtempSync(join(tmpdir(), 'meta-'));
    try {
        const file = join(dir, 'meta.json');
        writeFileSync(file, JSON.stringify(lengths));
        firebase('database:update', '/meta', file, '--force');
        console.log('Lengths written to /meta.');
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}
