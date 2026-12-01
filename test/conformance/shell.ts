import { spawn } from 'node:child_process';
import { appendFile } from 'node:fs/promises';

/** What a finished command printed and how it exited. */
export interface CommandResult {
  readonly code: number;
  readonly output: string;
}

/**
 * Runs commands for one module, with a fixed environment that keeps package managers
 * non-interactive, and appends everything they print to a log file.
 */
export class Shell {
  /**
   * @param log - The file every command and its output is appended to.
   * @param environment - Variables set on top of the current process's for every command.
   */
  public constructor(
    private readonly log: string,
    private readonly environment: Readonly<Record<string, string>>,
  ) {}

  /**
   * Runs `command` in `cwd` and settles with its exit code and output, whether or not it succeeded.
   *
   * @param command - The executable.
   * @param args - Its arguments.
   * @param cwd - The directory it runs in.
   * @returns The exit code and the interleaved stdout and stderr.
   */
  public async attempt(
    command: string,
    args: readonly string[],
    cwd: string,
  ): Promise<CommandResult> {
    await appendFile(this.log, `\n$ (${cwd}) ${command} ${args.join(' ')}\n`);
    const result = await new Promise<CommandResult>((resolve) => {
      const chunks: string[] = [];
      const child = spawn(command, [...args], {
        cwd,
        env: { ...Shell.inherited(), ...this.environment },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('data', (chunk: Buffer) => chunks.push(String(chunk)));
      child.stderr.on('data', (chunk: Buffer) => chunks.push(String(chunk)));
      child.on('error', (error) =>
        resolve({ code: 1, output: `${chunks.join('')}${String(error)}` }),
      );
      child.on('close', (code) =>
        resolve({ code: code ?? 1, output: chunks.join('') }),
      );
    });
    await appendFile(this.log, `${result.output}\n[exit ${result.code}]\n`);
    return result;
  }

  /**
   * Runs `command` in `cwd` and fails when it exits non-zero.
   *
   * @param command - The executable.
   * @param args - Its arguments.
   * @param cwd - The directory it runs in.
   * @returns What it printed.
   * @throws {Error} With the tail of its output when it exits non-zero.
   */
  public async run(
    command: string,
    args: readonly string[],
    cwd: string,
  ): Promise<string> {
    const result = await this.attempt(command, args, cwd);
    if (result.code !== 0) {
      throw new Error(
        `${command} ${args.join(' ')} exited with ${result.code}\n${result.output.slice(-4000)}`,
      );
    }
    return result.output;
  }

  /**
   * Runs a shell command line with `bash -c`, failing when it exits non-zero.
   *
   * @param line - The command line.
   * @param cwd - The directory it runs in.
   * @returns What it printed.
   * @throws {Error} When it exits non-zero.
   */
  public async script(line: string, cwd: string): Promise<string> {
    return this.run('bash', ['-c', line], cwd);
  }

  /**
   * The current process's environment without `NODE_ENV`, which the test runner sets to `test`
   * and which would change how the package managers and builds behave.
   *
   * @returns The inherited variables.
   */
  private static inherited(): Record<string, string | undefined> {
    return Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key !== 'NODE_ENV'),
    );
  }
}
