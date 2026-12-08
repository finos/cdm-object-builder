import { Injectable } from '@angular/core';
import { JsonAttributeNode, JsonRootNode } from '../models/builder.model';
import { isListBasedBasicType, isMultiCardinality } from '../utils/node.util';
import {
  RUNE_DATA_KEY,
  RUNE_MODEL_KEY,
  RUNE_TYPE_KEY,
  RUNE_VERSION_KEY,
  runeModelName,
  runeQualifiedTypeName,
} from '../utils/rune-serialisation.util';
import { isChoiceType, isStructuredType } from '../utils/type-guards.util';

@Injectable({
  providedIn: 'root',
})
export class JsonExportService {
  constructor() {}

  /**
   * `modelVersion` is optional so that the export stays usable before the lazily
   * loaded model has resolved; when it is absent the `@version` key is left off
   * rather than emitted empty.
   */
  export(jsonRootNode: JsonRootNode, modelVersion?: string): any {
    const jsonObject: any = {
      [RUNE_MODEL_KEY]: runeModelName(jsonRootNode.type),
      [RUNE_TYPE_KEY]: runeQualifiedTypeName(jsonRootNode.type),
    };

    if (modelVersion) {
      jsonObject[RUNE_VERSION_KEY] = modelVersion;
    }

    this.exportChildren(jsonRootNode.children, jsonObject);
    return jsonObject;
  }

  private exportChildren(
    jsonAttributeNodes: JsonAttributeNode[],
    jsonObject: any
  ) {
    jsonAttributeNodes.forEach((jsonAttributeNode) => {
      const definitionName = jsonAttributeNode.definition.name;
      const isMeta = jsonAttributeNode.definition.metaField || false;
      let isArray = false;

      if (isMultiCardinality(jsonAttributeNode.definition)) {
        if (!jsonObject[definitionName]) {
          jsonObject[definitionName] = [];
        }
        isArray = true;
      }

      if (jsonAttributeNode.definition.attributeOfChoice) {
        this.buildChoiceOptionNode(jsonObject, jsonAttributeNode);
      } else if (
        isStructuredType(jsonAttributeNode.definition.type) &&
        jsonAttributeNode.children
      ) {
        this.buildIntermediateNode(
          isArray,
          jsonObject,
          definitionName,
          jsonAttributeNode
        );
      } else {
        this.buildLeafNode(
          isMeta,
          jsonAttributeNode,
          jsonObject,
          definitionName
        );
      }
    });
  }

  private buildLeafNode(
    isMeta: boolean,
    jsonAttributeNode: JsonAttributeNode,
    jsonObject: any,
    definitionName: string
  ) {
    if (
      isListBasedBasicType(jsonAttributeNode) &&
      Array.isArray(jsonAttributeNode.value)
    ) {
      const newValues = jsonAttributeNode.value.map((val) => {
        return isMeta ? { [RUNE_DATA_KEY]: val } : val;
      });

      const fieldIsMultiCardinality = isMultiCardinality(
        jsonAttributeNode.definition
      );

      if (!fieldIsMultiCardinality && newValues.length > 1) {
        throw Error('Single cardinality field has multiple values');
      }

      jsonObject[definitionName] = fieldIsMultiCardinality
        ? newValues
        : newValues[0];
    } else {
      const newValue = isMeta
        ? { [RUNE_DATA_KEY]: jsonAttributeNode.value }
        : jsonAttributeNode.value;

      jsonObject[definitionName] = newValue;
    }
  }

  /**
   * The builder models each option of a choice as a named attribute of it
   * (CollateralCriteria has AllCriteria, AssetType, CurrencyCodeEnum, ...).
   * Rune instead writes the choice as one object whose `@type` names the
   * selected option:
   *
   *   data type:              { "@type": "cdm...AssetType", "assetType": "Security" }
   *   enum or basic type:     { "@type": "CurrencyCodeEnum", "@data": "CHF" }
   *   choice:                 its own selected option, flattened into this object
   *   choice with metadata:   { "@type": "cdm...Observable", "@data": { "@type": ... } }
   */
  private buildChoiceOptionNode(
    jsonObject: any,
    jsonAttributeNode: JsonAttributeNode
  ) {
    const { definition } = jsonAttributeNode;
    const optionType = definition.type;

    if (!isStructuredType(optionType)) {
      // The enum dropdown holds even a single value as a list.
      const values = Array.isArray(jsonAttributeNode.value)
        ? jsonAttributeNode.value
        : [jsonAttributeNode.value];
      if (values.length > 1) {
        throw Error(
          `Choice option ${definition.name} has multiple values when only one is expected`
        );
      }
      jsonObject[RUNE_TYPE_KEY] = definition.name;
      jsonObject[RUNE_DATA_KEY] = values[0];
      return;
    }

    const children = jsonAttributeNode.children ?? [];
    if (isChoiceType(optionType) && !definition.metaField) {
      this.exportChildren(children, jsonObject);
      return;
    }

    jsonObject[RUNE_TYPE_KEY] = runeQualifiedTypeName(optionType);
    if (isChoiceType(optionType)) {
      jsonObject[RUNE_DATA_KEY] = {};
      this.exportChildren(children, jsonObject[RUNE_DATA_KEY]);
    } else {
      this.exportChildren(children, jsonObject);
    }
  }

  /**
   * Structured attributes carry no wrapper in the Rune serialisation, whether or
   * not they are annotated with metadata — any `@key`/`@ref` sits alongside the
   * attribute's own fields rather than around them.
   */
  private buildIntermediateNode(
    isArray: boolean,
    jsonObject: any,
    definitionName: string,
    jsonAttributeNode: JsonAttributeNode
  ) {
    if (!jsonAttributeNode.children) {
      throw Error('Intermediate nodes must have children');
    }
    const child = {};
    // A metadata attribute of a choice type carries the choice under `@data`.
    const value =
      jsonAttributeNode.definition.metaField &&
      isChoiceType(jsonAttributeNode.definition.type)
        ? { [RUNE_DATA_KEY]: child }
        : child;

    if (isArray) {
      jsonObject[definitionName].push(value);
    } else {
      jsonObject[definitionName] = value;
    }

    this.exportChildren(jsonAttributeNode.children, child);
  }
}
