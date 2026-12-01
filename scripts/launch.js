'use strict';
// Starts Electron with a clean environment. VS Code and some tools set
// ELECTRON_RUN_AS_NODE, which would make Electron behave like plain Node.
// Usage: node scripts/launch.js [entry] [...args]   (entry defaults to the app)

const { spawn } = require('node:child_process');
const path = require('node:path');

const electron = require('electron'); // resolves to the electron.exe path when run under Node
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const args = process.argv.slice(2);
const child = spawn(electron, args.length ? args : [path.join(__dirname, '..')], { stdio: 'inherit', env, windowsHide: false });
child.on('exit', (code) => { process.exitCode = code ?? 0; });
