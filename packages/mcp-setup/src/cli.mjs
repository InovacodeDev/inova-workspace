import { homedir } from 'node:os';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import {
  applyProviderConfig,
  DEFAULT_MCP_URL,
  DEFAULT_SERVER_NAME,
  isProviderDetected,
  LOCAL_MCP_URL,
  maskToken,
  PROVIDER_LABELS,
  SUPPORTED_PROVIDERS,
  verifyMcpConnection,
} from './configurators.mjs';

function printHelp(stdout) {
  stdout.write(
    [
      'InovaFlow MCP Setup (npx @inovacode/inova-flow-mcp)',
      '',
      'Uso:',
      '  npx ./packages/mcp-setup [opcoes]',
      '',
      'Opcoes:',
      '  --token, -t <token>      Chave do conector IA (inova_ai_...) ou env INOVA_AI_TOKEN',
      '  --url, -u <url>          URL do servidor MCP (padrao: https://flow.inovacode.dev/api/v1/mcp)',
      '  --local                  Usa http://localhost:8791/api/v1/mcp',
      '  --providers, -p <lista>  all | detected | lista separada por virgula:',
      `                           ${SUPPORTED_PROVIDERS.join(', ')}`,
      '  --scope <user|project>   Escopo para Claude Code, Cursor e VS Code (padrao: user)',
      '  --name <nome>            Nome da entrada MCP (padrao: inova-flow)',
      '  --verify                 Testa handshake JSON-RPC (tools/list) no servidor MCP',
      '  --dry-run                Simula sem gravar arquivos',
      '  --help, -h               Exibe esta ajuda',
      '',
    ].join('\n'),
  );
}

function parseArgs(argv) {
  const options = {
    token: process.env.INOVA_AI_TOKEN ?? '',
    url: '',
    local: false,
    providersArg: '',
    scope: 'user',
    serverName: DEFAULT_SERVER_NAME,
    verify: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--local') {
      options.local = true;
    } else if (arg === '--verify') {
      options.verify = true;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if ((arg === '--token' || arg === '-t') && argv[i + 1]) {
      options.token = argv[i + 1] ?? '';
      i += 1;
    } else if ((arg === '--url' || arg === '-u') && argv[i + 1]) {
      options.url = argv[i + 1] ?? '';
      i += 1;
    } else if ((arg === '--providers' || arg === '-p') && argv[i + 1]) {
      options.providersArg = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--scope' && argv[i + 1]) {
      const nextScope = argv[i + 1];
      if (nextScope !== 'user' && nextScope !== 'project') {
        throw new Error(`Escopo invalido: ${nextScope}. Use "user" ou "project".`);
      }
      options.scope = nextScope;
      i += 1;
    } else if (arg === '--name' && argv[i + 1]) {
      options.serverName = argv[i + 1] ?? DEFAULT_SERVER_NAME;
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Opcao desconhecida ou sem valor: ${arg}`);
    }
  }

  return options;
}

function resolveProvidersList(rawValue, context) {
  const normalized = rawValue.trim().toLowerCase();
  if (!normalized || normalized === 'all') {
    return [...SUPPORTED_PROVIDERS];
  }
  if (normalized === 'detected') {
    const detected = SUPPORTED_PROVIDERS.filter((provider) =>
      isProviderDetected(provider, context),
    );
    return detected.length > 0 ? detected : [...SUPPORTED_PROVIDERS];
  }

  const chosen = normalized
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  for (const item of chosen) {
    if (!SUPPORTED_PROVIDERS.includes(item)) {
      throw new Error(
        `Provedor invalido: "${item}". Valores validos: ${SUPPORTED_PROVIDERS.join(', ')}`,
      );
    }
  }
  return Array.from(new Set(chosen));
}

export async function runCli(
  argv,
  {
    homeDir = homedir(),
    cwd = process.cwd(),
    stdin = process.stdin,
    stdout = process.stdout,
    stderr = process.stderr,
    isTty = Boolean(process.stdin.isTTY && process.stdout.isTTY),
    fetchImpl = globalThis.fetch,
  } = {},
) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    stderr.write(`Erro: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  if (parsed.help) {
    printHelp(stdout);
    return 0;
  }

  let token = parsed.token.trim();
  let url = parsed.url.trim() || (parsed.local ? LOCAL_MCP_URL : DEFAULT_MCP_URL);
  let providersArg = parsed.providersArg;
  let shouldVerify = parsed.verify;

  const context = { homeDir, cwd, scope: parsed.scope };

  if (isTty && (!token || !providersArg)) {
    const rl = createInterface({ input: stdin, output: stdout });
    try {
      stdout.write('\nInovaFlow MCP Setup\n\n');

      if (!token) {
        token = (await rl.question('Token do conector IA (inova_ai_...): ')).trim();
      }

      if (!parsed.url && !parsed.local) {
        const answerUrl = (await rl.question(`URL do servidor MCP [${DEFAULT_MCP_URL}]: `)).trim();
        if (answerUrl) {
          url = answerUrl;
        }
      }

      if (!providersArg) {
        stdout.write('\nProvedores disponiveis:\n');
        for (const provider of SUPPORTED_PROVIDERS) {
          const detectedTag = isProviderDetected(provider, context) ? ' (detectado)' : '';
          stdout.write(`  - ${provider}: ${PROVIDER_LABELS[provider]}${detectedTag}\n`);
        }
        const answerProviders = (
          await rl.question('\nQuais provedores configurar? [all / detected / lista]: ')
        ).trim();
        providersArg = answerProviders || 'all';
      }

      if (!parsed.verify) {
        const answerVerify = (
          await rl.question('Testar conexao no servidor MCP agora? [S/n]: ')
        ).trim();
        shouldVerify = answerVerify === '' || answerVerify.toLowerCase().startsWith('s');
      }
    } finally {
      rl.close();
    }
  }

  if (!token) {
    stderr.write('Erro: informe o token via --token <inova_ai_...> ou variavel INOVA_AI_TOKEN.\n');
    return 1;
  }
  if (!token.startsWith('inova_ai_')) {
    stderr.write('Erro: o token deve comecar com "inova_ai_".\n');
    return 1;
  }

  let selectedProviders;
  try {
    selectedProviders = resolveProvidersList(providersArg || 'all', context);
  } catch (err) {
    stderr.write(`Erro: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  stdout.write(`\nConfigurando "${parsed.serverName}" (${url}) com chave ${maskToken(token)}:\n`);

  for (const provider of selectedProviders) {
    try {
      const res = applyProviderConfig(provider, {
        homeDir,
        cwd,
        scope: parsed.scope,
        serverName: parsed.serverName,
        url,
        token,
        dryRun: parsed.dryRun,
      });
      const modeLabel = parsed.dryRun ? '[dry-run]' : res.existed ? '[atualizado]' : '[criado]';
      stdout.write(`  OK ${modeLabel} ${res.label} -> ${res.filePath}\n`);
    } catch (err) {
      stderr.write(
        `  ERRO ${PROVIDER_LABELS[provider] ?? provider}: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  stdout.write(
    [
      '',
      'Claude.ai Web (Conector personalizado na nuvem):',
      `  URL: ${url}`,
      '  Autenticacao: Sem login',
      `  Cabecalho "authorization": Bearer ${maskToken(token)}`,
      '',
    ].join('\n'),
  );

  if (shouldVerify) {
    try {
      const check = await verifyMcpConnection({ url, token, fetchImpl });
      stdout.write(`Validacao MCP OK: ${check.toolCount} ferramentas disponiveis.\n`);
    } catch (err) {
      stderr.write(
        `Aviso: falha ao validar servidor MCP: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }
  }

  return 0;
}
