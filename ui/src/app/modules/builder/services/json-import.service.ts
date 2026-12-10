import { Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  JsonAttributeNode,
  JsonNode,
  JsonRootNode,
  ModelAttribute,
  StructuredType,
} from '../models/builder.model';
import { isListBasedBasicType } from '../utils/node.util';
import {
  ChoiceOptionKind,
  LEGACY_VALUE_KEY,
  RUNE_DATA_KEY,
  RUNE_TYPE_KEY,
  choiceOptionKind,
  choiceOptionRuneType,
  enumValueFromJson,
  isRuneMetaKey,
  isUnpicked,
  unwrapRuneValue,
} from '../utils/rune-serialisation.util';
import {
  isChoiceType,
  isEnumType,
  isJsonAttribute,
  isJsonRootNode,
  isStructuredType,
} from '../utils/type-guards.util';
import { BuilderApiService } from './builder-api.service';
import { IdentityService } from './identity.service';

/**
 * Metadata keys of the pre-CDM-7 serialisation. Rune metadata is now `@`-prefixed
 * and handled by {@link isRuneMetaKey}, but these are still skipped so that
 * previously exported documents remain importable. `address` is also a genuine
 * CDM attribute, which is why these only apply to metadata-annotated nodes.
 */
const LEGACY_EXCLUDED_FIELDS = [
  'meta',
  'externalReference',
  'globalReference',
  'address',
];

@Injectable({
  providedIn: 'root',
})
export class JsonImportService {
  constructor(
    private builderApiService: BuilderApiService,
    private identityService: IdentityService
  ) {}

  async import(sourceJson: any, nodeType: StructuredType): Promise<JsonNode> {
    const importedJson: JsonNode = {
      type: nodeType,
      children: [],
    };

    await this.generateChildrenForNode(importedJson, sourceJson);

    return importedJson;
  }

  private async generateChildrenForNode(parentNode: JsonNode, sourceJson: any) {
    const sourceJsonAttributes = this.getJsonAttributesFromSource(
      sourceJson,
      parentNode
    );

    const parentNodeType = isJsonRootNode(parentNode)
      ? parentNode.type
      : parentNode.definition.type;

    if (!isStructuredType(parentNodeType)) {
      throw Error(
        'Parent node is not a structured type, you can only recurse down structured types'
      );
    }

    const attributesForTypes = await firstValueFrom(
      this.builderApiService.getAttributesForType(parentNodeType)
    );

    // Without `@type` the document is using the pre-CDM-7 form, where the option
    // is a key named after it and so resolves through the normal attribute lookup.
    if (isChoiceType(parentNodeType)) {
      const choiceJson = this.unwrapMetaChoiceValue(parentNode, sourceJson);
      if (choiceJson?.[RUNE_TYPE_KEY]) {
        await this.generateChildForChoiceOption(
          parentNode,
          parentNodeType,
          attributesForTypes,
          choiceJson
        );
        return;
      }
    }

    for (const [attributeName, attributeValue] of sourceJsonAttributes) {
      const modelAttribute = attributesForTypes.find(
        attr => attr.name === attributeName
      );

      if (!modelAttribute) {
        throw Error(
          `Could not find attribute ${JSON.stringify(
            attributeName
          )} in type ${JSON.stringify(parentNodeType)}`
        );
      }

      if (isStructuredType(modelAttribute.type)) {
        await this.generateChildForStructuredNode(
          modelAttribute,
          attributeValue,
          parentNode
        );
      } else {
        this.generateChildForUnstructuredNode(
          modelAttribute,
          attributeValue,
          parentNode
        );
      }
    }
  }

  /**
   * A choice value names its selected option with `@type`. The builder models
   * each option as a named attribute of the choice, so the option, and the
   * options of any choice it is nested in, are the nodes inserted here.
   */
  private async generateChildForChoiceOption(
    parentNode: JsonNode,
    parentNodeType: StructuredType,
    choiceOptions: ModelAttribute[],
    sourceJson: any
  ) {
    const runeType = sourceJson[RUNE_TYPE_KEY];
    const optionPath = await this.findChoiceOptionPath(choiceOptions, runeType);

    if (!optionPath) {
      throw Error(
        `Could not find option ${JSON.stringify(
          runeType
        )} in choice type ${parentNodeType.namespace}.${parentNodeType.name}`
      );
    }

    let enclosingNode = parentNode;
    for (const enclosingOption of optionPath.slice(0, -1)) {
      const enclosingOptionNode: JsonAttributeNode = {
        definition: enclosingOption,
        id: this.identityService.getId(),
      };
      this.addChildToParent(enclosingNode, enclosingOptionNode);
      enclosingNode = enclosingOptionNode;
    }

    const selectedOption = optionPath[optionPath.length - 1];
    if (choiceOptionKind(selectedOption) === ChoiceOptionKind.Value) {
      if (sourceJson[RUNE_DATA_KEY] === undefined) {
        throw Error(
          `Choice option ${JSON.stringify(runeType)} has no ${RUNE_DATA_KEY}`
        );
      }
      this.generateChildForUnstructuredNode(
        selectedOption,
        sourceJson[RUNE_DATA_KEY],
        enclosingNode
      );
      return;
    }

    const optionNode: JsonAttributeNode = {
      definition: selectedOption,
      id: this.identityService.getId(),
    };
    const { [RUNE_TYPE_KEY]: _, ...optionJson } = sourceJson;
    await this.generateChildrenForNode(optionNode, optionJson);
    this.addChildToParent(enclosingNode, optionNode);
  }

  /**
   * The options from `options` down to the one Rune writes with `runeType`
   * (see {@link choiceOptionRuneType}), or undefined when there is none. A
   * flattened choice has no `@type` of its own, so its options are searched.
   */
  private async findChoiceOptionPath(
    options: ModelAttribute[],
    runeType: string
  ): Promise<ModelAttribute[] | undefined> {
    for (const option of options) {
      if (choiceOptionKind(option) === ChoiceOptionKind.FlattenedChoice) {
        const nestedOptions = await firstValueFrom(
          this.builderApiService.getAttributesForType(
            option.type as StructuredType
          )
        );
        const nestedPath = await this.findChoiceOptionPath(
          nestedOptions,
          runeType
        );
        if (nestedPath) {
          return [option, ...nestedPath];
        }
      } else if (choiceOptionRuneType(option) === runeType) {
        return [option];
      }
    }
    return undefined;
  }

  /**
   * The content of a metadata node, under the same key {@link expandValueNode}
   * unwraps for the attribute loop. A choice with metadata sits there, beside
   * any `@key` or `@ref`.
   */
  private unwrapMetaChoiceValue(node: JsonNode, sourceJson: any): any {
    const valueKey = Object.keys(sourceJson ?? {}).find(key =>
      this.expandValueNode(key, node)
    );
    return valueKey === undefined ? sourceJson : sourceJson[valueKey];
  }

  private generateChildForUnstructuredNode(
    modelAttribute: ModelAttribute,
    attributeValue: any,
    parentNode: JsonNode
  ) {
    const newJsonAttributes: JsonAttributeNode[] = [];
    const attributeValues = [];

    if (
      this.isCardinalityUpperBoundMultiple(
        modelAttribute.cardinality.upperBound
      )
    ) {
      attributeValues.push(...attributeValue);
    } else {
      if (Array.isArray(attributeValue)) {
        if (attributeValue.length !== 1) {
          throw Error(
            `Attribute [${modelAttribute.name}] has multiple values when only one is expected.`
          );
        }
        attributeValues.push(...attributeValue);
      } else {
        attributeValues.push(attributeValue);
      }
    }

    const toBuilderValue = (val: any) => {
      const value = modelAttribute.metaField ? unwrapRuneValue(val) : val;
      return isEnumType(modelAttribute.type) && !isUnpicked(value)
        ? enumValueFromJson(modelAttribute.type, value)
        : value;
    };

    if (isListBasedBasicType(modelAttribute)) {
      const newValues = attributeValues.map(toBuilderValue);

      const newJsonAttribute: JsonAttributeNode = {
        definition: modelAttribute,
        value: newValues.length === 1 ? newValues[0] : newValues,
        id: this.identityService.getId(),
      };
      newJsonAttributes.push(newJsonAttribute);
    } else {
      for (const val of attributeValues) {
        const newJsonAttribute: JsonAttributeNode = {
          definition: modelAttribute,
          value: toBuilderValue(val),
          id: this.identityService.getId(),
        };
        newJsonAttributes.push(newJsonAttribute);
      }
    }
    this.addChildToParent(parentNode, newJsonAttributes);
  }

  private async generateChildForStructuredNode(
    modelAttribute: ModelAttribute,
    attributeValue: any,
    parentNode: JsonNode
  ) {
    const attributeValueArray = this.isCardinalityUpperBoundMultiple(
      modelAttribute.cardinality.upperBound
    )
      ? attributeValue
      : [attributeValue];
    for (const attributeArrayElement of attributeValueArray) {
      const newJsonAttribute: JsonAttributeNode = {
        definition: modelAttribute,
        id: this.identityService.getId(),
      };

      await this.generateChildrenForNode(
        newJsonAttribute,
        attributeArrayElement
      );

      this.addChildToParent(parentNode, newJsonAttribute);
    }
  }

  private addChildToParent(
    parentNode: JsonRootNode | JsonAttributeNode,
    newJsonAttribute: JsonAttributeNode | JsonAttributeNode[]
  ) {
    if (!parentNode.children) {
      parentNode.children = [];
    }

    const newJsonAttributeNodes = Array.isArray(newJsonAttribute)
      ? newJsonAttribute
      : [newJsonAttribute];

    parentNode.children.push(...newJsonAttributeNodes);
  }

  private isCardinalityUpperBoundMultiple(upperBound: string): boolean {
    if (upperBound === '*') {
      return true;
    }

    return parseInt(upperBound) > 1;
  }

  private getJsonAttributesFromSource(
    json: any,
    jsonNode: JsonNode
  ): [string, any][] {
    return Object.keys(json)
      .filter(key => this.preserveJsonField(key, jsonNode))
      .flatMap(key =>
        this.expandValueNode(key, jsonNode)
          ? this.getJsonAttributesFromSource(json[key], jsonNode)
          : [[key, json[key]]]
      );
  }

  private preserveJsonField(currentKey: string, jsonNode: JsonNode): boolean {
    // `@data` carries the value and is unwrapped by expandValueNode; every other
    // Rune metadata key (`@scheme`, `@key`, `@ref`, and the envelope keys
    // `@model`/`@type`/`@version`) describes the document rather than the model.
    if (isRuneMetaKey(currentKey)) {
      return currentKey === RUNE_DATA_KEY;
    }
    if (currentKey === 'meta') {
      return false;
    }
    const isMetaField = isJsonAttribute(jsonNode)
      ? !!jsonNode.definition.metaField
      : false;
    const isReservedName = LEGACY_EXCLUDED_FIELDS.includes(currentKey);

    return !isReservedName || !isMetaField;
  }

  private expandValueNode(currentKey: string, jsonNode: JsonNode): boolean {
    if (!isJsonAttribute(jsonNode)) {
      return false;
    }
    const isMetaField = !!jsonNode.definition.metaField;
    return (
      (currentKey === RUNE_DATA_KEY || currentKey === LEGACY_VALUE_KEY) &&
      isMetaField
    );
  }
}
