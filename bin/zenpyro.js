#!/usr/bin/env node
// Kept to old syntax, so an old Node.js gets this message and not a syntax error.
var major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
  console.error('Zenpyro needs Node.js 22 or newer (this is ' + process.version + '). Get it from https://nodejs.org, then run npx github:zenpyrodigital/zenpyro again.');
  process.exit(1);
}
import('../src/main.mjs').then(function (m) { return m.main(process.argv.slice(2)); }).catch(function (error) {
  console.error(error && error.message ? error.message : error);
  process.exit(1);
});
