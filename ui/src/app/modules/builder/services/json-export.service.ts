import { Injectable } from '@angular/core';
import { castArray, isEmpty } from 'lodash-es';
import {
  JsonAttributeNode,
  JsonRootNode,
  ModelAttribute,
  ModelType,
} from '../models/builder.model';
import { isListBasedBasicType, isMultiCardinality } from '../utils/node.util';
import {
  ChoiceOptionKind,
  RUNE_DATA_KEY,
  RUNE_MODEL_KEY,
  RUNE_TYPE_KEY,
  RUNE_VERSION_KEY,
  choiceOptionKind,
  choiceOptionRuneType,
  holdsChoiceUnderData,
  isUnpicked,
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

    this.exportChildren(jsonRootNode.children, jsonObject, jsonRootNode.type);
    return jsonObject;
  }

  /**
   * The children of a choice are its options, which are recognised by their
   * parent rather than by `attributeOfChoice`: the model generator does not set
   * that on a basic-type option.
   */
  private exportChildren(
    jsonAttributeNodes: JsonAttributeNode[],
    jsonObject: any,
    parentType: ModelType
  ) {
    jsonAttributeNodes.forEach((jsonAttributeNode) => {
      if (isChoiceType(parentType)) {
        this.buildChoiceOptionNode(jsonObject, jsonAttributeNode);
        return;
      }

      const definitionName = jsonAttributeNode.definition.name;
      const isMeta = jsonAttributeNode.definition.metaField || false;
      let isArray = false;

      if (isMultiCardinality(jsonAttributeNode.definition)) {
        if (!jsonObject[definitionName]) {
          jsonObject[definitionName] = [];
        }
        isArray = true;
      }

      if (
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

      jsonObject[definitionName] = isMultiCardinality(
        jsonAttributeNode.definition
      )
        ? newValues
        : this.singleValue(newValues);
    } else {
      const newValue = isMeta
        ? { [RUNE_DATA_KEY]: jsonAttributeNode.value }
        : jsonAttributeNode.value;

      jsonObject[definitionName] = newValue;
    }
  }

  /** Writes the selected option of a choice as {@link ChoiceOptionKind} describes. */
  private buildChoiceOptionNode(
    jsonObject: any,
    jsonAttributeNode: JsonAttributeNode
  ) {
    const { definition } = jsonAttributeNode;
    const children = jsonAttributeNode.children ?? [];

    switch (choiceOptionKind(definition)) {
      case ChoiceOptionKind.Value:
        // The enum dropdown holds even a single value as a list.
        this.writeTypedData(
          jsonObject,
          definition,
          this.singleValue(castArray(jsonAttributeNode.value))
        );
        return;
      case ChoiceOptionKind.FlattenedChoice:
        this.exportChildren(children, jsonObject, definition.type);
        return;
      case ChoiceOptionKind.MetaChoice:
        this.writeTypedData(
          jsonObject,
          definition,
          this.exportStructured(children, definition.type)
        );
        return;
      case ChoiceOptionKind.DataType:
        jsonObject[RUNE_TYPE_KEY] = choiceOptionRuneType(definition);
        this.exportChildren(children, jsonObject, definition.type);
        return;
    }
  }

  /** Writes `{ "@type": ..., "@data": data }`, unless `data` is not picked yet. */
  private writeTypedData(jsonObject: any, option: ModelAttribute, data: any) {
    if (!isUnpicked(data)) {
      jsonObject[RUNE_TYPE_KEY] = choiceOptionRuneType(option);
      jsonObject[RUNE_DATA_KEY] = data;
    }
  }

  /**
   * The JSON of a structured value, or undefined for a choice with nothing
   * chosen, which Rune JSON cannot write.
   */
  private exportStructured(
    children: JsonAttributeNode[],
    type: ModelType
  ): object | undefined {
    const value = {};
    this.exportChildren(children, value, type);
    return isChoiceType(type) && isEmpty(value) ? undefined : value;
  }

  private singleValue(values: any[]): any {
    if (values.length > 1) {
      throw Error('Single cardinality field has multiple values');
    }
    return values[0];
  }

  /**
   * Structured attributes carry no wrapper in the Rune serialisation, whether or
   * not they are annotated with metadata — any `@key`/`@ref` sits alongside the
   * attribute's own fields rather than around them. The exception is a choice
   * with metadata, which sits under `@data`. A choice with nothing chosen cannot
   * be written at all, so it is left out.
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
    const { definition } = jsonAttributeNode;
    const child = this.exportStructured(
      jsonAttributeNode.children,
      definition.type
    );
    if (!child) {
      return;
    }
    const value = holdsChoiceUnderData(definition)
      ? { [RUNE_DATA_KEY]: child }
      : child;

    if (isArray) {
      jsonObject[definitionName].push(value);
    } else {
      jsonObject[definitionName] = value;
    }
  }
}
