import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { fromBase64Url, toBase64Url } from './crypto.ts';

export type { AuthenticationResponseJSON, RegistrationResponseJSON };

export interface ExistingPasskeyDescriptor {
  id: string;
  transports: string[];
}

export interface StoredPasskeyRecord {
  id: string;
  publicKey: string;
  counter: number;
  transports: string[];
}

export function resolvePasskeyRpId(hostname: string, allowedDomain: string): string {
  const lowerHost = hostname.toLowerCase();
  const lowerDomain = allowedDomain.toLowerCase();
  if (lowerHost === lowerDomain || lowerHost.endsWith(`.${lowerDomain}`)) {
    return lowerDomain;
  }
  return lowerHost;
}

export async function createPasskeyRegistrationOptions(input: {
  rpId: string;
  rpName: string;
  userId: string;
  userEmail: string;
  userDisplayName: string;
  existingCredentials: ExistingPasskeyDescriptor[];
  promotion?: boolean;
}) {
  return generateRegistrationOptions({
    rpID: input.rpId,
    rpName: input.rpName,
    userID: new TextEncoder().encode(input.userId),
    userName: input.userEmail,
    userDisplayName: input.userDisplayName,
    attestationType: 'none',
    excludeCredentials: input.existingCredentials.map((cred) => ({
      id: cred.id,
      transports: cred.transports as AuthenticatorTransport[],
    })),
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'preferred',
      ...(input.promotion ? { authenticatorAttachment: 'platform' } : {}),
    },
  });
}

export async function verifyPasskeyRegistration(input: {
  response: RegistrationResponseJSON;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
}) {
  const result = await verifyRegistrationResponse({
    response: input.response,
    expectedChallenge: input.expectedChallenge,
    expectedOrigin: input.expectedOrigin,
    expectedRPID: input.expectedRpId,
    requireUserPresence: true,
    requireUserVerification: false,
  });
  if (!result.verified) {
    return { verified: false as const };
  }

  return {
    verified: true as const,
    credentialId: result.registrationInfo.credential.id,
    publicKeyBase64Url: toBase64Url(result.registrationInfo.credential.publicKey),
    counter: result.registrationInfo.credential.counter,
    transports: result.registrationInfo.credential.transports ?? [],
    deviceType: result.registrationInfo.credentialDeviceType,
    backedUp: result.registrationInfo.credentialBackedUp,
    aaguid: result.registrationInfo.aaguid,
  };
}

export async function createPasskeyAuthOptions(input: {
  rpId: string;
  userVerification?: 'preferred' | 'required';
}) {
  return generateAuthenticationOptions({
    rpID: input.rpId,
    allowCredentials: [],
    userVerification: input.userVerification ?? 'preferred',
  });
}

export async function verifyPasskeyAuth(input: {
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
  expectedUv: 'preferred' | 'required';
  storedCredential: StoredPasskeyRecord;
}) {
  return verifyAuthenticationResponse({
    response: input.response,
    expectedChallenge: input.expectedChallenge,
    expectedOrigin: input.expectedOrigin,
    expectedRPID: input.expectedRpId,
    requireUserVerification: input.expectedUv === 'required',
    credential: {
      id: input.storedCredential.id,
      publicKey: fromBase64Url(input.storedCredential.publicKey),
      counter: input.storedCredential.counter,
      transports: input.storedCredential.transports,
    },
  });
}
