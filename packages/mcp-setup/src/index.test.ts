import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';
import { runCli } from './cli.mjs';
import { applyProviderConfig, maskToken } from './configurators.mjs';

function createBufferStream() {
  let content = '';
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      content += String(chunk);
      callback();
    },
  });
  return {
    stream,
    read: () => content,
  };
}

void describe('inova-flow-mcp setup CLI', async () => {
  await it('configures all local providers while preserving existing servers and formatting', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'inova-mcp-test-'));
    const homeDir = join(tempRoot, 'home');
    const cwd = join(tempRoot, 'repo');
    mkdirSync(join(homeDir, '.cursor'), { recursive: true });
    mkdirSync(join(homeDir, '.codex'), { recursive: true });
    mkdirSync(cwd, { recursive: true });

    writeFileSync(
      join(homeDir, '.cursor', 'mcp.json'),
      JSON.stringify({ mcpServers: { existing: { url: 'https://other.dev/mcp' } } }, null, 2),
      'utf8',
    );
    writeFileSync(
      join(homeDir, '.codex', 'config.toml'),
      'model = "gpt-5"\n\n[mcp_servers.inova-flow]\nurl = "https://old.dev/mcp"\n',
      'utf8',
    );

    try {
      const token = 'inova_ai_TestSecretToken9988';
      const url = 'https://flow.inovacode.dev/api/v1/mcp';
      const stdoutBuf = createBufferStream();
      const stderrBuf = createBufferStream();

      const code = await runCli(
        ['--token', token, '--url', url, '--providers', 'all', '--verify'],
        {
          homeDir,
          cwd,
          isTty: false,
          stdout: stdoutBuf.stream,
          stderr: stderrBuf.stream,
          fetchImpl: () =>
            Promise.resolve(
              new Response(
                JSON.stringify({
                  jsonrpc: '2.0',
                  id: 1,
                  result: {
                    tools: [{ name: 'kanban_list_projects' }, { name: 'docs_list_pages' }],
                  },
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
              ),
            ),
        },
      );

      assert.equal(code, 0, stderrBuf.read());
      assert.equal(stdoutBuf.read().includes(token), false);
      assert.ok(stdoutBuf.read().includes(maskToken(token)));
      assert.ok(stdoutBuf.read().includes('2 ferramentas disponiveis'));

      const cursorCfg = JSON.parse(readFileSync(join(homeDir, '.cursor', 'mcp.json'), 'utf8')) as {
        mcpServers: Record<string, { url: string; headers: Record<string, string> }>;
      };
      assert.equal(cursorCfg.mcpServers.existing?.url, 'https://other.dev/mcp');
      assert.equal(cursorCfg.mcpServers['inova-flow']?.url, url);
      assert.equal(cursorCfg.mcpServers['inova-flow']?.headers.Authorization, `Bearer ${token}`);

      const antigravityCfg = JSON.parse(
        readFileSync(join(homeDir, '.gemini', 'antigravity', 'mcp_config.json'), 'utf8'),
      ) as {
        mcpServers: Record<string, { serverUrl: string; headers: Record<string, string> }>;
      };
      assert.equal(antigravityCfg.mcpServers['inova-flow']?.serverUrl, url);

      const claudeCodeCfg = JSON.parse(readFileSync(join(homeDir, '.claude.json'), 'utf8')) as {
        mcpServers: Record<string, { type: string; url: string }>;
      };
      assert.equal(claudeCodeCfg.mcpServers['inova-flow']?.type, 'http');
      assert.equal(claudeCodeCfg.mcpServers['inova-flow']?.url, url);

      const codexToml = readFileSync(join(homeDir, '.codex', 'config.toml'), 'utf8');
      assert.ok(codexToml.includes('model = "gpt-5"'));
      assert.ok(codexToml.includes(`url = "${url}"`));
      assert.equal(codexToml.includes('https://old.dev/mcp'), false);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  await it('supports project-scoped config and dry-run without writing files', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'inova-mcp-proj-'));
    const homeDir = join(tempRoot, 'home');
    const cwd = join(tempRoot, 'proj');
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(cwd, { recursive: true });

    try {
      const dryRes = applyProviderConfig('vscode', {
        homeDir,
        cwd,
        scope: 'project',
        token: 'inova_ai_DryRun123456',
        dryRun: true,
      });
      assert.equal(dryRes.written, false);
      assert.equal(existsSync(join(cwd, '.vscode', 'mcp.json')), false);

      const writeRes = applyProviderConfig('vscode', {
        homeDir,
        cwd,
        scope: 'project',
        token: 'inova_ai_Project123456',
      });
      assert.equal(writeRes.written, true);
      const vscodeCfg = JSON.parse(readFileSync(join(cwd, '.vscode', 'mcp.json'), 'utf8')) as {
        servers: Record<string, { type: string; url: string }>;
      };
      assert.equal(vscodeCfg.servers['inova-flow']?.type, 'http');
      assert.equal(vscodeCfg.servers['inova-flow']?.url, 'https://flow.inovacode.dev/api/v1/mcp');
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
