import {
  EnumType,
  ModelAttribute,
  StructuredType,
} from '../models/builder.model';
import { isChoiceType, isStructuredType } from './type-guards.util';

/**
 * Key conventions of the Rune JSON serialisation that CDM 7 emits.
 *
 * Metadata used to be carried in a wrapper object alongside a `meta` sibling:
 *
 *   "name": { "value": "Acme Corp" }
 *   "personId": [ { "value": { "identifier": { "value": "jdoe" } } } ]
 *
 * It is now carried on `@`-prefixed keys sitting next to the data itself, and
 * structured attributes are no longer wrapped, except a value of a choice type
 * with metadata, which sits under `@data` (see {@link holdsChoiceUnderData}):
 *
 *   "name": { "@data": "Acme Corp", "@scheme": "http://..." }
 *   "personId": [ { "identifier": { "@data": "jdoe" } } ]
 *
 * References and keys follow the same shape — `@key`, `@key:external`,
 * `@key:scoped`, `@ref`, `@ref:external`, `@ref:scoped` — which is why anything
 * `@`-prefixed is treated uniformly as metadata rather than as a model attribute.
 */
export const RUNE_DATA_KEY = '@data';
export const RUNE_MODEL_KEY = '@model';
export const RUNE_TYPE_KEY = '@type';
export const RUNE_VERSION_KEY = '@version';

/** Wrapper key of the pre-CDM-7 serialisation. Still accepted on import. */
export const LEGACY_VALUE_KEY = 'value';

export function isRuneMetaKey(key: string): boolean {
  return key.startsWith('@');
}

/**
 * The Rune model a type belongs to, i.e. the first segment of its namespace
 * (`cdm.base.staticdata.party` -> `cdm`). This is the `@model` of the envelope,
 * which is not the same as the Maven artifact name reported in the UI header
 * (`cdm-java`).
 */
export function runeModelName(type: StructuredType): string {
  return type.namespace.split('.')[0];
}

export function runeQualifiedTypeName(type: StructuredType): string {
  return `${type.namespace}.${type.name}`;
}

/**
 * Reads the value out of a metadata-annotated basic attribute, accepting the
 * CDM 7 `@data` wrapper, the pre-CDM-7 `value` wrapper, and a bare scalar (which
 * is how Rune writes a metadata attribute that carries no metadata at all).
 */
export function unwrapRuneValue(value: any): any {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  if (RUNE_DATA_KEY in value) {
    return value[RUNE_DATA_KEY];
  }
  if (LEGACY_VALUE_KEY in value) {
    return value[LEGACY_VALUE_KEY];
  }
  return value;
}

/**
 * The builder holds an enum value as the name Rune writes for it: its
 * `displayName` (`EUR-EURIBOR`), or its Rune name when it has none (`Security`).
 * Rune also reads the Java constant (`SECURITY`), so this does too, checking
 * display names first: one enum value's constant can be another's display name
 * (CollateralEquityIndexEnum `OBX`).
 */
export function enumValueFromJson(type: EnumType, jsonValue: any): string {
  const value =
    type.values.find(v => v.displayName === jsonValue) ??
    type.values.find(v => v.name === jsonValue);
  if (!value) {
    throw Error(
      `${JSON.stringify(jsonValue)} is not a value of enum ${type.name}`
    );
  }
  return value.displayName;
}

/**
 * How Rune writes the selected option of a choice. The builder models each
 * option as a named attribute of the choice; Rune writes the choice as one
 * object whose `@type` names the option:
 *
 *   DataType:         { "@type": "cdm...AssetType", "assetType": "Security" }
 *   Value:            { "@type": "CurrencyCodeEnum", "@data": "CHF" }  (enum or basic type)
 *   FlattenedChoice:  no `@type` of its own; its selected option is written in its place
 *   MetaChoice:       { "@type": "cdm...Observable", "@data": { "@type": ... } }
 */
export enum ChoiceOptionKind {
  DataType = 'DataType',
  Value = 'Value',
  FlattenedChoice = 'FlattenedChoice',
  MetaChoice = 'MetaChoice',
}

export function choiceOptionKind(option: ModelAttribute): ChoiceOptionKind {
  if (!isStructuredType(option.type)) {
    return ChoiceOptionKind.Value;
  }
  if (isChoiceType(option.type)) {
    return option.metaField
      ? ChoiceOptionKind.MetaChoice
      : ChoiceOptionKind.FlattenedChoice;
  }
  return ChoiceOptionKind.DataType;
}

/**
 * The `@type` Rune writes for a selected choice option: the option's name for
 * an enum or basic type, its qualified type name otherwise, and none for a
 * flattened choice.
 */
export function choiceOptionRuneType(
  option: ModelAttribute
): string | undefined {
  switch (choiceOptionKind(option)) {
    case ChoiceOptionKind.Value:
      return option.name;
    case ChoiceOptionKind.FlattenedChoice:
      return undefined;
    default:
      return runeQualifiedTypeName(option.type as StructuredType);
  }
}

/**
 * True for an attribute or choice option whose value Rune writes under `@data`
 * because it is a choice with metadata: `"observable": { "@data": { "@type": ... } }`.
 */
export function holdsChoiceUnderData(attribute: ModelAttribute): boolean {
  return !!attribute.metaField && isChoiceType(attribute.type);
}

/**
 * True for a value the user has not picked yet: what an untouched enum
 * dropdown (`[undefined]`) or the + button (`''`) leaves behind. Rune JSON
 * cannot say "not picked yet", so such a value is not written.
 */
export function isUnpicked(value: any): boolean {
  if (Array.isArray(value)) {
    return value.every(isUnpicked);
  }
  return value === undefined || value === null || value === '';
}

/** True for JSON Rune writes for a selected enum or basic-type choice option. */
export function isValueOptionJson(json: any): boolean {
  return (
    json instanceof Object &&
    typeof json[RUNE_TYPE_KEY] === 'string' &&
    RUNE_DATA_KEY in json &&
    !(json[RUNE_DATA_KEY] instanceof Object)
  );
}
