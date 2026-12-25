// Release manifest and text parity checks; no third-party test framework.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LAYOUT } from '../tools/layout.mjs';
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const missing = pkg.files.filter(f => !f.includes('*') && !fs.existsSync(f));
assert.deepEqual(missing, [], 'every literal published file exists');
assert.ok(!pkg.files.includes('pet/whale.xaml'), 'retired whale XAML is not in the manifest');
assert.ok(pkg.files.includes('pet/cat.xaml') && pkg.files.includes('pet/bubble.xaml'), 'cat stage and speech bubble XAML are published');
assert.ok(!pkg.files.includes('pet/peek.xaml') && !fs.existsSync('pet/peek.xaml'), 'hover peek popup XAML is retired');

// Ragdoll cat: 90 supersampled RGBA frames (40 loop/cheer + 50 bridge frames), each 176px, drawn at 88x88 DIP.
assert.equal(LAYOUT.stageDip, 88, 'stage is 88 DIP');
assert.equal(LAYOUT.spriteSize, 176, 'sprite PNG tile is 176px (2x supersampling)');
assert.equal(LAYOUT.cardWidth, 286, 'compact board default width');
const expectedSheets = [
  ['coding', 12], ['waiting', 12], ['sleeping', 8], ['cheer', 8],
  ['coding-waiting', 8], ['waiting-coding', 8], ['coding-sleeping', 10],
  ['sleeping-coding', 9], ['waiting-sleeping', 7], ['sleeping-waiting', 8],
];
const totalFrames = expectedSheets.reduce((sum, [, n]) => sum + n, 0);
assert.equal(totalFrames, 90);
assert.equal(fs.readdirSync('pet/hit-masks').filter(f => f.endsWith('.png')).length, totalFrames, `${totalFrames} alpha silhouette masks`);
assert.equal(fs.readdirSync('pet/frames').filter(f => f.endsWith('.png')).length, expectedSheets.length, `${expectedSheets.length} animation sheets`);
for (const [name, count] of expectedSheets) {
  const png = fs.readFileSync(`pet/frames/${name}.png`);
  assert.equal(png.subarray(1, 4).toString(), 'PNG', name + ' PNG header');
  assert.equal(png.readUInt32BE(16) / 176, count, name + ' sheet width implies frame count');
  assert.equal(png.readUInt32BE(20), 176, name + ' frame height');
  for (let i = 0; i < count; i++) assert.ok(fs.existsSync(`pet/hit-masks/${name}-${i}.png`), `mask ${name}-${i} exists`);
}
const strings = JSON.parse(fs.readFileSync('pet/strings.json', 'utf8'));
assert.deepEqual(Object.keys(strings.zh).sort(), Object.keys(strings.en).sort());
assert.deepEqual(Object.keys(strings.zh.States).sort(), ['cheer', 'coding', 'sleeping', 'waiting']);
for (const loc of Object.values(strings)) {
  assert.ok(Array.isArray(loc.BubbleIdle) && loc.BubbleIdle.length >= 5, 'idle sleep-talk bubble lines exist');
  assert.ok(Array.isArray(loc.BubbleBusy) && loc.BubbleBusy.length >= 5, 'busy bubble lines exist');
  assert.ok(Array.isArray(loc.BubbleWaiting) && loc.BubbleWaiting.length >= 5, 'waiting bubble lines exist');
}
for (const loc of Object.values(strings)) {
  for (const k of ['BoardName', 'BrandShort', 'Counts', 'OpenName', 'Disable', 'Opening', 'OpenFailed', 'MenuOpenBoard', 'MenuEdgeTuck', 'MenuHide']) {
    assert.equal(typeof loc[k], 'string', k);
  }
  for (const k of ['PeekRunTitle', 'PeekWaitTitle', 'PeekWaitHint', 'PeekIdleTitle', 'PeekIdleHint']) {
    assert.ok(!(k in loc), `${k} hover peek copy is retired`);
  }
  assert.ok(!JSON.stringify(loc).includes('小鲸鱼') && !JSON.stringify(loc).includes('whale') && !JSON.stringify(loc).includes('小蓝鲸'), 'no leftover whale copy');
}
const client = fs.readFileSync('client.js', 'utf8');
const keys = [...client.matchAll(/^      '([^']+)':/gm)].length;
for (const key of ['pet.label', 'pet.hint', 'pet.turningOn', 'pet.turningOff', 'pet.retry', 'pet.failedDetail']) {
  assert.ok(client.includes(`'${key}'`), key);
}
assert.ok(!client.includes("'settings.desktopPet'"), 'pet switch lives on the board home page, not reminder settings');
const indexSrc = fs.readFileSync('index.js', 'utf8');
assert.ok(indexSrc.includes("appName: WINDOWS_TOAST_APP_ID") && indexSrc.includes("WINDOWS_TOAST_APP_ID = 'com.deepseek.dsh'"), 'toasts use DeepSeek Harness AppUserModelID');
assert.ok(pkg.dependencies['@deepseek-ai/schemastery'], 'schemastery declared for volatile Config');
assert.ok(fs.existsSync('tests/switch-and-toast.test.mjs'), 'switch/toast regression tests exist');
assert.ok(client.includes('布偶猫'), 'settings UI describes the Ragdoll cat');
assert.ok(!client.includes('小蓝鲸'), 'settings UI no longer mentions the blue whale');
assert.ok(!fs.readFileSync('index.js', 'utf8').includes('.petdebug.log'), 'no debug logging to workspace');
assert.equal(fs.statSync('assets/toast-icon.png').size, 128820, 'notification art untouched');

// Runtime PowerShell files must survive Windows PowerShell 5.1 parsing and stay pure ASCII.
const ps = fs.readdirSync('pet').filter(f => f.endsWith('.ps1'));
assert.deepEqual(ps.sort(), ['animation.ps1', 'board_content.ps1', 'board_theme.ps1', 'board_ui.ps1', 'interaction.ps1', 'layout.ps1', 'native.ps1', 'pet.ps1', 'strings.ps1']);
for (const file of ['pet/native.ps1', 'pet/interaction.ps1']) assert.ok(pkg.files.includes(file), `${file} is published`);
for (const file of ps) assert.ok(/^[\x00-\x7f]*$/.test(fs.readFileSync(`pet/${file}`, 'utf8')), `${file} is ASCII for PowerShell 5.1`);
console.log(`release: ${pkg.files.length} manifest entries, ${expectedSheets.length} sheets (${totalFrames} frames) + ${totalFrames} masks, ${keys} client copy keys, all invariants passed`);
