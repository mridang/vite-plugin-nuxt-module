#!/usr/bin/env node
import { PrepareCommand } from './prepare-command.js';

try {
  const command = PrepareCommand.parse(process.argv.slice(2));
  if (typeof command === 'string') {
    console.log(command);
  } else {
    await command.run();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  // eslint-disable-next-line functional/immutable-data -- the exit code is how a command line reports a failure, and the process ends by itself once its handles close
  process.exitCode = 1;
}
