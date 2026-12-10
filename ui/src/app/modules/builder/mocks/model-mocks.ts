import {
  JsonAttributeNode,
  RosettaBasicType,
  RosettaTypeCategory,
  StructuredType,
} from '../models/builder.model';

/** A structured type named by its qualified name, as a document's `@type` gives it. */
export function mockStructuredType(qualifiedName: string): StructuredType {
  const lastDot = qualifiedName.lastIndexOf('.');
  return {
    namespace: qualifiedName.slice(0, lastDot),
    name: qualifiedName.slice(lastDot + 1),
    typeCategory: RosettaTypeCategory.StructuredType,
  };
}

export function mockJsonAttributeNode(id = 1): JsonAttributeNode {
  return {
    id,
    definition: {
      name: 'name',
      type: RosettaBasicType.STRING,
      description: 'description',
      cardinality: { lowerBound: '1', upperBound: '*' },
    },
  };
}

export function mockStructuredJsonAttributeNode(
  id: number = 2,
  upperBound: string = '*',
  attributeOfChoice: string | undefined = undefined
): JsonAttributeNode {
  return {
    id,
    definition: {
      name: 'name',
      type: {
        typeCategory: RosettaTypeCategory.StructuredType,
        name: 'typeName',
        namespace: 'type namespace',
        description: 'type description',
      },
      description: 'description',
      cardinality: { lowerBound: '1', upperBound },
      attributeOfChoice,
    },
  };
}
