import { TestBed } from '@angular/core/testing';
import { IdentityServiceMock } from '../mocks/identity.service.mock';
import {
  JsonAttributeNode,
  JsonRootNode,
  RosettaBasicType,
  RosettaTypeCategory,
  StructuredType,
} from '../models/builder.model';
import { BuilderApiService } from './builder-api.service';
import { modelVersion } from './builder-api.model';
import { IdentityService } from './identity.service';
import { JsonExportService } from './json-export.service';
import { JsonImportService } from './json-import.service';

/**
 * The builder holds values the user has not picked yet: an enum dropdown left
 * untouched holds `[undefined]`, the + button adds `''`, and an option can be
 * added to a choice before anything is chosen inside it. Rune JSON has no way
 * to say "not picked yet", so export leaves such a value out, and the builder
 * can always import what it exported.
 */
describe('Values not picked yet', () => {
  let importService: JsonImportService;
  let exportService: JsonExportService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        JsonImportService,
        JsonExportService,
        BuilderApiService,
        { provide: IdentityService, useClass: IdentityServiceMock },
      ],
    });
    importService = TestBed.inject(JsonImportService);
    exportService = TestBed.inject(JsonExportService);
  });

  function structuredType(qualifiedName: string): StructuredType {
    const lastDot = qualifiedName.lastIndexOf('.');
    return {
      namespace: qualifiedName.slice(0, lastDot),
      name: qualifiedName.slice(lastDot + 1),
      typeCategory: RosettaTypeCategory.StructuredType,
    };
  }

  async function importDocument(document: any): Promise<JsonRootNode> {
    return (await importService.import(
      document,
      structuredType(document['@type'])
    )) as JsonRootNode;
  }

  /** Exports the tree, then imports the export again, as a user reloading it would. */
  async function exportAndReimport(root: JsonRootNode): Promise<any> {
    const exported = JSON.parse(
      JSON.stringify(exportService.export(root, modelVersion))
    );
    await importDocument(exported);
    return exported;
  }

  it('leaves out an enum choice option with no value picked', async () => {
    const root = await importDocument({
      '@type': 'cdm.product.collateral.AnyCriteria',
      anyCriteria: [
        { '@type': 'CurrencyCodeEnum', '@data': 'CHF' },
        { '@type': 'CurrencyCodeEnum', '@data': 'EUR' },
      ],
    });
    root.children[1].children![0].value = [undefined as any];

    const exported = await exportAndReimport(root);

    expect(exported.anyCriteria).toEqual([
      { '@type': 'CurrencyCodeEnum', '@data': 'CHF' },
    ]);
  });

  it('imports an enum list slot added with the + button and not picked', async () => {
    // What the builder exports for an AgreementEvent intent list with an unpicked slot
    const reimported = await importDocument({
      '@type': 'cdm.event.common.AgreementEvent',
      intent: ['Novation', ''],
    });
    const intent = reimported.children.find(
      c => c.definition.name === 'intent'
    ) as JsonAttributeNode;
    expect(intent.value).toEqual(['Novation', '']);
  });

  it('leaves out a metadata choice option that holds only a reference', async () => {
    const root = await importDocument({
      '@type': 'cdm.product.template.SettlementPayout',
      underlier: {
        '@type': 'cdm.observable.asset.Observable',
        '@ref:scoped': 'observable-1',
      },
    });

    const exported = await exportAndReimport(root);

    expect(exported.underlier).toBeUndefined();
  });

  it('leaves out a choice option that is a choice with nothing chosen inside it', async () => {
    const root = await importDocument({
      '@type': 'cdm.product.template.SettlementPayout',
      underlier: {
        '@type': 'cdm.product.template.NonTransferableProduct',
        identifier: [{ identifier: { '@data': 'XS0000000001' }, source: 'ISIN' }],
      },
    });
    // underlier -> Product -> NonTransferableProduct; drop the NonTransferableProduct
    root.children[0].children![0].children = [];

    const exported = await exportAndReimport(root);

    expect(exported.underlier).toBeUndefined();
  });

  it('leaves out a metadata attribute of a choice type with no option chosen', async () => {
    const root = await importDocument({
      '@type': 'cdm.observable.asset.PriceQuantity',
      observable: {
        '@data': {
          '@type': 'cdm.base.staticdata.asset.common.Security',
          securityType: 'Debt',
        },
      },
    });
    root.children[0].children = [];

    const exported = await exportAndReimport(root);

    expect(exported.observable).toBeUndefined();
  });

  it('writes a basic-type choice option as @type and @data', () => {
    // CDM 7 has no basic-type choice option, and the model generator does not
    // set attributeOfChoice on one, so the option is found by its parent.
    const choiceType: StructuredType = {
      namespace: 'test',
      name: 'ChoiceBasic',
      typeCategory: RosettaTypeCategory.ChoiceType,
    };
    const root: JsonRootNode = {
      type: structuredType('test.Root'),
      children: [
        {
          id: 1,
          definition: {
            name: 'choiceBasic',
            type: choiceType,
            cardinality: { lowerBound: '0', upperBound: '1' },
          },
          children: [
            {
              id: 2,
              definition: {
                name: 'string',
                type: RosettaBasicType.STRING,
                cardinality: { lowerBound: '0', upperBound: '1' },
              },
              value: 'foo',
            },
          ],
        },
      ],
    };

    expect(exportService.export(root).choiceBasic).toEqual({
      '@type': 'string',
      '@data': 'foo',
    });
  });
});
