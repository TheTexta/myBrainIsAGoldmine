import { readFile } from 'node:fs/promises';

// Deliberately read-only: no installs, environment files, remote checks or builds.
const root = new URL('../', import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'));
const pkg = await readJson('package.json');
const lock = await readJson('package-lock.json');
const [major, minor, patch] = process.versions.node.split('.').map(Number);
const supported = major === 24 || (major === 22 && (minor > 23 || (minor === 23 && patch >= 4)));
let failures = supported ? 0 : 1;
console.log(`${supported ? 'OK' : 'FAIL'} Node ${process.versions.node} (required ${pkg.engines.node})`);
for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    try {
        const installed = await readJson(`node_modules/${name}/package.json`);
        const expected = lock.packages[`node_modules/${name}`]?.version;
        if (!expected || installed.version !== expected) {
            failures++;
            console.log(`FAIL ${name}: installed version differs from package-lock.json`);
        }
    } catch {
        failures++;
        console.log(`FAIL ${name}: missing or unreadable; install dependencies before verification`);
    }
}
console.log(`${failures ? 'FAIL' : 'OK'} Local dependency metadata (${Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length} packages checked). No services contacted or files changed.`);
process.exitCode = failures ? 1 : 0;
