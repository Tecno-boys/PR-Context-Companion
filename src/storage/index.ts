/**
 * Forge-native storage boundary.
 *
 * No data is persisted in the foundation. Results should be fetched on demand
 * until the team measures a need for caching. If a cache is approved, this
 * boundary will use Forge storage with a documented TTL and retention policy.
 */

export const storageStatus = 'not-configured' as const;
