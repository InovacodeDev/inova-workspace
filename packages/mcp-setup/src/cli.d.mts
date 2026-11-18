export function runCli(
  argv: string[],
  options?: {
    homeDir?: string;
    cwd?: string;
    stdin?: NodeJS.ReadableStream;
    stdout?: NodeJS.WritableStream;
    stderr?: NodeJS.WritableStream;
    isTty?: boolean;
    fetchImpl?: typeof fetch;
  },
): Promise<number>;
