import { asc, eq } from 'drizzle-orm';
import type { AppDb } from './index.ts';
import { appFeatures, userAppAccess } from './schema.ts';

export interface FeatureCatalogEntry {
  key: string;
  name: string;
  description: string;
  enabledGlobally: boolean;
  updatedAt: Date;
}

export interface FeatureAccessOverride {
  featureKey: string;
  enabled: boolean;
  updatedAt?: Date;
}

export interface EffectiveFeature {
  key: string;
  name: string;
  description: string;
  enabledGlobally: boolean;
  userOverride: boolean | null;
  enabled: boolean;
  updatedAt: Date;
}

export function mergeFeatureAccess(
  features: readonly FeatureCatalogEntry[],
  overrides: readonly FeatureAccessOverride[],
): EffectiveFeature[] {
  const overrideMap = new Map<string, FeatureAccessOverride>(
    overrides.map((item) => [item.featureKey, item]),
  );

  return features.map((feature) => {
    const override = overrideMap.get(feature.key);
    const userOverride = override ? override.enabled : null;
    const enabled = userOverride ?? feature.enabledGlobally;
    const updatedAt =
      override?.updatedAt && override.updatedAt > feature.updatedAt
        ? override.updatedAt
        : feature.updatedAt;

    return {
      key: feature.key,
      name: feature.name,
      description: feature.description,
      enabledGlobally: feature.enabledGlobally,
      userOverride,
      enabled,
      updatedAt,
    };
  });
}

export async function listEffectiveFeaturesForUser(
  db: AppDb,
  userId: string,
): Promise<EffectiveFeature[]> {
  const [features, overrides] = await Promise.all([
    db.select().from(appFeatures).orderBy(asc(appFeatures.key)).all(),
    db.select().from(userAppAccess).where(eq(userAppAccess.userId, userId)).all(),
  ]);

  return mergeFeatureAccess(features, overrides);
}
