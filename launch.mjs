import { runCli } from './cli.mjs';

// Windows runs chat.cmd; this file handles the "checker" part and forwards options.
const [command, ...args] = process.argv.slice(2);
if (command?.toLowerCase() !== 'checker') {
  console.error('Usage: chat checker [options]\nTry: chat checker --help');
  process.exitCode = 1;
} else {
  process.exitCode = await runCli({ args });
}
