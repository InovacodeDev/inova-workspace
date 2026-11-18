import 'webauthn-polyfills';

interface ClientCapabilitiesMap {
  conditionalGet?: boolean;
  passkeyPlatformAuthenticator?: boolean;
}

type PublicKeyCredentialWithModernApis = typeof PublicKeyCredential & {
  getClientCapabilities?: () => Promise<ClientCapabilitiesMap>;
  parseCreationOptionsFromJSON?: (options: unknown) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (options: unknown) => PublicKeyCredentialRequestOptions;
  signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>;
};

type CredentialWithToJson = Credential & {
  toJSON?: () => Record<string, unknown>;
};

export interface PasskeySupportStatus {
  supported: boolean;
  platformAvailable: boolean;
  conditionalGet: boolean;
}

export async function getPasskeySupportStatus(): Promise<PasskeySupportStatus> {
  if (typeof window === 'undefined' || !('PublicKeyCredential' in window)) {
    return { supported: false, platformAvailable: false, conditionalGet: false };
  }

  const modernApi = PublicKeyCredential as PublicKeyCredentialWithModernApis;
  if (typeof modernApi.getClientCapabilities === 'function') {
    const caps = await modernApi.getClientCapabilities();
    return {
      supported: true,
      platformAvailable: Boolean(caps.passkeyPlatformAuthenticator),
      conditionalGet: Boolean(caps.conditionalGet),
    };
  }

  const platform = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(
    () => false,
  );
  return {
    supported: true,
    platformAvailable: platform,
    conditionalGet: false,
  };
}

export async function registerUserPasskey(input: {
  optionsUrl: string;
  verifyUrl: string;
  promotion: boolean;
  name?: string;
}): Promise<
  { ok: true; passkeyName: string } | { ok: false; cancelled?: boolean; error?: string }
> {
  const modernApi = PublicKeyCredential as PublicKeyCredentialWithModernApis;
  const optRes = await fetch(input.optionsUrl, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ promotion: input.promotion }),
  });
  if (!optRes.ok) {
    const payload = (await optRes.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: payload?.error ?? 'Erro ao iniciar cadastro da chave de acesso.' };
  }

  const optionsJson: unknown = await optRes.json();
  if (typeof modernApi.parseCreationOptionsFromJSON !== 'function') {
    return { ok: false, error: 'Navegador sem suporte para parseCreationOptionsFromJSON.' };
  }
  const publicKey = modernApi.parseCreationOptionsFromJSON(optionsJson);

  let credential: Credential | null = null;
  try {
    credential = await navigator.credentials.create({ publicKey });
  } catch (error: unknown) {
    const errName = error instanceof Error ? error.name : '';
    if (errName === 'InvalidStateError') {
      return { ok: false, error: 'Esta chave de acesso já está cadastrada nesta conta.' };
    }
    if (errName === 'SecurityError') {
      return { ok: false, error: 'Erro de domínio RP ID ou contexto HTTPS inválido.' };
    }
    if (errName === 'NotAllowedError' || errName === 'AbortError') {
      return { ok: false, cancelled: true };
    }
    return { ok: false, error: 'Falha ao criar chave de acesso no dispositivo.' };
  }

  if (!credential) {
    return { ok: false, cancelled: true };
  }

  const jsonCred = (credential as CredentialWithToJson).toJSON?.();
  if (!jsonCred) {
    return { ok: false, error: 'Navegador não retornou resposta JSON da credencial.' };
  }
  const encodedId = typeof jsonCred.id === 'string' ? jsonCred.id : '';

  try {
    const verifyRes = await fetch(input.verifyUrl, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: input.name, credential: jsonCred }),
    });
    if (!verifyRes.ok) {
      if (modernApi.signalUnknownCredential && encodedId) {
        await modernApi.signalUnknownCredential({
          rpId: publicKey.rp.id ?? '',
          credentialId: encodedId,
        });
      }
      const errData = (await verifyRes.json().catch(() => null)) as { error?: string } | null;
      return { ok: false, error: errData?.error ?? 'Falha ao validar chave de acesso.' };
    }
    return { ok: true, passkeyName: input.name?.trim() || 'Chave de acesso' };
  } catch {
    if (modernApi.signalUnknownCredential && encodedId) {
      await modernApi.signalUnknownCredential({
        rpId: publicKey.rp.id ?? '',
        credentialId: encodedId,
      });
    }
    return { ok: false, error: 'Falha de rede ao verificar chave de acesso.' };
  }
}

export async function authenticateWithPasskey(input: {
  signal: AbortSignal;
  conditional: boolean;
}): Promise<{ ok: true } | { ok: false; cancelled?: boolean; error?: string }> {
  const modernApi = PublicKeyCredential as PublicKeyCredentialWithModernApis;
  const optRes = await fetch('/api/v1/public/webauthn/options', {
    method: 'POST',
    credentials: 'same-origin',
  });
  if (!optRes.ok) {
    return { ok: false, error: 'Erro ao iniciar autenticação com chave de acesso.' };
  }
  const optionsJson: unknown = await optRes.json();
  if (typeof modernApi.parseRequestOptionsFromJSON !== 'function') {
    return { ok: false, error: 'Navegador sem suporte WebAuthn moderno.' };
  }
  const publicKey = modernApi.parseRequestOptionsFromJSON(optionsJson);

  let credential: Credential | null = null;
  try {
    credential = await navigator.credentials.get({
      publicKey,
      signal: input.signal,
      ...(input.conditional ? { mediation: 'conditional' as CredentialMediationRequirement } : {}),
    });
  } catch (error: unknown) {
    const errName = error instanceof Error ? error.name : '';
    if (errName === 'NotAllowedError' || errName === 'AbortError') {
      return { ok: false, cancelled: true };
    }
    return { ok: false, error: 'Erro ao ler chave de acesso.' };
  }

  if (!credential) {
    return { ok: false, cancelled: true };
  }

  const jsonCred = (credential as CredentialWithToJson).toJSON?.();
  if (!jsonCred) {
    return { ok: false, error: 'Credencial WebAuthn inválida.' };
  }
  const encodedId = typeof jsonCred.id === 'string' ? jsonCred.id : '';

  try {
    const verifyRes = await fetch('/api/v1/public/webauthn/verify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: jsonCred }),
    });
    if (!verifyRes.ok) {
      if (verifyRes.status === 404 && modernApi.signalUnknownCredential && encodedId) {
        await modernApi.signalUnknownCredential({
          rpId: publicKey.rpId ?? '',
          credentialId: encodedId,
        });
      }
      const errData = (await verifyRes.json().catch(() => null)) as { error?: string } | null;
      return { ok: false, error: errData?.error ?? 'Chave de acesso não reconhecida.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Erro de conexão ao autenticar chave de acesso.' };
  }
}
