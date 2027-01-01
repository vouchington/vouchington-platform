export type {
  CatalogMessage,
  CatalogCopy,
  ConsumerAlias,
  ExactSelector,
  LocalizationBatch,
  LocalizationBounds,
  LocalizationConsumer,
  LocalizationLeaf,
  LocalizationRequest,
  LocalizationSelector,
  LocalizationWireContract,
  MessageDescriptor,
  NormalizedLocalizationRequest,
  PluralCategory,
  PluralDescriptor,
  PluralForms,
  PrefixSelector,
  PublicLocalizationConsumer,
  SelectPluralCases,
  SelectPluralDescriptor,
  TranslationValue,
  TranslationRow,
  RouteSelectorMembership,
  RouteSelectorPatternMembership,
  RouteSelector,
  LocalizationCatalog,
} from './types.mts'
export {
  catalogFromMessages,
  catalogCopyFromRecord,
  consumerAliasFromRecord,
  translationRowFromRecord,
  routeSelectorMembershipFromRecord,
  routeSelectorPatternMembershipFromRecord,
  routeSelectorFromRecord,
  serializeCatalogTable,
} from './tables.mts'
export {
  CANONICAL_SOURCE_LOCALE,
  ENGLISH_LOCALE_ALIAS,
  LOCALIZATION_CONSUMERS,
  LOCALIZATION_WIRE_CONTRACT,
  PLURAL_CATEGORIES,
  PUBLIC_LOCALIZATION_CONSUMERS,
} from './types.mts'
export { DEFAULT_LOCALIZATION_BOUNDS, LocalizationBoundError } from './bounds.mts'
export {
  assertLocalizationConsumer,
  assertPublicLocalizationConsumer,
  isLocalizationConsumer,
  isPublicLocalizationConsumer,
  uniqueConsumers,
} from './consumers.mts'
export {
  aliasEnglishLocale,
  canonicalizeLocale,
  normalizeLocale,
  normalizeLocaleList,
} from './locales.mts'
export {
  dedupeSelectors,
  isMessageId,
  CHROME_SELECTOR_ID,
  parseSelector,
  prefixRange,
  selectorMatches,
  routeSelectorId,
} from './selectors.mts'
export { assertMessageCount, assertPayloadBytes, normalizeLocalizationRequest } from './request.mts'
export { firstAvailableTranslation, leafForTranslation, selectedIds } from './selection.mts'
export { assertSamePlaceholders, placeholdersIn, uniquePlaceholders } from './placeholders.mts'
export {
  descriptorSignature,
  isPluralForms,
  isSelectPluralCases,
  isTranslationValue,
  parseDescriptor,
  translationMatchesDescriptor,
} from './descriptors.mts'
export { canonicalJson } from './serialize.mts'
export { compareCodePoints } from './compare.mts'
export {
  catalogLineId,
  catalogMessageFromRecord,
  serializeCatalogLine,
  serializeCatalogMessages,
  serializeCatalogShard,
  serializeCatalogShardFromLines,
} from './catalog.mts'
export { catalogShardLines, parseCatalogShardText } from './shard-text.mts'
export { removeCatalogLine, upsertCatalogLine } from './shard-edit.mts'
export { CatalogMergeConflict, mergeCatalogShards } from './shard-merge.mts'
export {
  createUnresolvedMessageReporter,
  seedFromBootstrap,
  type MessagesBootstrap,
  type UnresolvedMessageCapture,
} from './reporter.mts'
export {
  createLocalizationBatch,
  etagMatches,
  localizationEtag,
  serializeLocalizationBatch,
} from './wire.mts'
