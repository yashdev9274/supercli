import prisma from "@super/db"
import { getCredential, putCredential } from "@super/secrets"

import { configuredProviderVault } from "../provider-credentials/vault"

/**
 * Connector (Slack/Linear) bot credentials live outside PostgreSQL: preferred
 * store is Infisical via @super/secrets (credentialRef = infisical://…);
 * when Infisical is not configured the token JSON is AES-GCM sealed with the
 * provider vault and the ciphertext is kept in credentialRef behind a
 * "sealed." prefix. Raw tokens are never stored in the database.
 */

const SEALED_PREFIX = "sealed."
const CREDENTIAL_BINDING_PURPOSE = "connector-credential"

function credentialBinding(organizationId: string, provider: string, installationId: string): string {
  return JSON.stringify([organizationId, provider, installationId, CREDENTIAL_BINDING_PURPOSE])
}

export async function storeConnectorCredential(input: {
  organizationId: string
  installationId: string
  provider: string
  credential: Record<string, string | number | null | undefined>
}): Promise<void> {
  try {
    const credentialRef = await putCredential({
      namespace: "nova-connector",
      id: `${input.provider}:${input.installationId}`,
      credential: input.credential,
    })
    await prisma.externalInstallation.update({
      where: { id: input.installationId },
      data: { credentialRef },
    })
    return
  } catch (error) {
    console.warn("[nova/connectors] secret store unavailable, sealing credential with provider vault", error)
  }

  const vault = configuredProviderVault()
  const sealed = vault.seal(
    JSON.stringify(input.credential),
    credentialBinding(input.organizationId, input.provider, input.installationId),
  )
  await prisma.externalInstallation.update({
    where: { id: input.installationId },
    data: { credentialRef: `${SEALED_PREFIX}${sealed}` },
  })
}

export async function readConnectorCredential<T extends Record<string, unknown>>(input: {
  organizationId: string
  provider: string
  installationId: string
  credentialRef: string | null
}): Promise<T | null> {
  if (!input.credentialRef) return null
  if (input.credentialRef.startsWith(SEALED_PREFIX)) {
    const vault = configuredProviderVault()
    const plain = vault.open(
      input.credentialRef.slice(SEALED_PREFIX.length),
      credentialBinding(input.organizationId, input.provider, input.installationId),
    )
    return JSON.parse(plain) as T
  }
  return (await getCredential(input.credentialRef)) as T
}
