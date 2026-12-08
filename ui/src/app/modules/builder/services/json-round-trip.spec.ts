import { TestBed } from '@angular/core/testing';
import { IdentityServiceMock } from '../mocks/identity.service.mock';
import {
  JsonAttributeNode,
  JsonRootNode,
  RosettaTypeCategory,
  StructuredType,
} from '../models/builder.model';
import { isEnumType } from '../utils/type-guards.util';
import { BuilderApiService } from './builder-api.service';
import { modelVersion } from './builder-api.model';
import { IdentityService } from './identity.service';
import { JsonExportService } from './json-export.service';
import { JsonImportService } from './json-import.service';
import eligibleCollateralScheduleExample3 from './test-fixtures/eligible-collateral-schedule-example-3.json';

/**
 * Each document here is what CDM 7.0.0's own RuneJsonObjectMapper writes, and
 * reads back unchanged, for the object it describes. Importing one and exporting
 * it again has to give the same document, or the builder writes JSON that Rune
 * either rejects or reads as something else.
 */
describe('Rune JSON round trip', () => {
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

  async function roundTrip(document: any): Promise<any> {
    const imported = (await importService.import(
      document,
      structuredType(document['@type'])
    )) as JsonRootNode;
    return exportService.export(imported, modelVersion);
  }

  it('keeps an enum option of a choice as @type and @data (CDM eligible collateral schedule example 3)', async () => {
    expect(await roundTrip(eligibleCollateralScheduleExample3)).toEqual(
      eligibleCollateralScheduleExample3
    );
  });

  it('names a choice nested in a choice by the innermost option', async () => {
    // Underlier -> Product -> NonTransferableProduct
    const document = {
      '@model': 'cdm',
      '@type': 'cdm.product.template.SettlementPayout',
      '@version': '7.0.0',
      underlier: {
        '@type': 'cdm.product.template.NonTransferableProduct',
        identifier: [
          { identifier: { '@data': 'XS0000000001' }, source: 'ISIN' },
        ],
      },
    };

    expect(await roundTrip(document)).toEqual(document);
  });

  it('puts the value of a metadata choice option under @data', async () => {
    // Underlier -> Observable [metadata address], then Observable -> Asset -> Instrument -> Security
    const document = {
      '@model': 'cdm',
      '@type': 'cdm.product.template.SettlementPayout',
      '@version': '7.0.0',
      underlier: {
        '@type': 'cdm.observable.asset.Observable',
        '@data': {
          '@type': 'cdm.base.staticdata.asset.common.Security',
          securityType: 'Debt',
        },
      },
    };

    expect(await roundTrip(document)).toEqual(document);
  });

  it('puts the value of a metadata attribute of a choice type under @data', async () => {
    // observable is Observable [metadata location]; Observable -> Index -> InterestRateIndex [metadata location]
    const document = {
      '@model': 'cdm',
      '@type': 'cdm.observable.asset.PriceQuantity',
      '@version': '7.0.0',
      observable: {
        '@data': {
          '@type': 'cdm.observable.asset.InterestRateIndex',
          '@data': {
            '@type': 'cdm.observable.asset.FloatingRateIndex',
            floatingRateIndex: { '@data': 'EUR-EURIBOR' },
          },
        },
      },
    };

    expect(await roundTrip(document)).toEqual(document);
  });

  it('imports enum values as the names the enum dropdown offers', async () => {
    const imported = (await importService.import(
      eligibleCollateralScheduleExample3,
      structuredType(eligibleCollateralScheduleExample3['@type'])
    )) as JsonRootNode;

    const enumValuesNotOffered: string[] = [];
    const visit = (nodes: JsonAttributeNode[] = []) => {
      for (const node of nodes) {
        const type = node.definition.type;
        if (isEnumType(type)) {
          const offered = type.values.map(v => v.displayName);
          const values = Array.isArray(node.value) ? node.value : [node.value];
          for (const value of values) {
            if (!offered.includes(value as string)) {
              enumValuesNotOffered.push(`${type.name}: ${value}`);
            }
          }
        }
        visit(node.children);
      }
    };
    visit(imported.children);

    expect(enumValuesNotOffered).toEqual([]);
  });

  it('reads an enum value written as its Java constant and writes its Rune name', async () => {
    const document = {
      '@model': 'cdm',
      '@type': 'cdm.base.staticdata.asset.common.AssetType',
      '@version': '7.0.0',
      assetType: 'SECURITY',
    };

    expect(await roundTrip(document)).toEqual({
      ...document,
      assetType: 'Security',
    });
  });

  it('reads an enum value by its Rune name before its Java constant', async () => {
    // CollateralEquityIndexEnum: OBX25 is written "OBX", and OBX is written "OSLO BORS ALL-SHARE"
    const document = {
      '@model': 'cdm',
      '@type': 'cdm.product.collateral.IndexType',
      '@version': '7.0.0',
      equityIndex: 'OBX',
    };

    expect(await roundTrip(document)).toEqual(document);
  });

  it('rejects an enum value the enum does not have', async () => {
    const document = {
      '@type': 'cdm.base.staticdata.asset.common.AssetType',
      assetType: 'NotAnAssetType',
    };

    await expectAsync(roundTrip(document)).toBeRejectedWithError(
      /NotAnAssetType/
    );
  });

  it('exports enum values the enum dropdown has turned into lists', async () => {
    const imported = (await importService.import(
      eligibleCollateralScheduleExample3,
      structuredType(eligibleCollateralScheduleExample3['@type'])
    )) as JsonRootNode;

    // EnumNodeComponent holds every enum value as a list once it is rendered.
    const listEnumValues = (nodes: JsonAttributeNode[] = []) => {
      for (const node of nodes) {
        if (isEnumType(node.definition.type) && !Array.isArray(node.value)) {
          node.value = [node.value as string];
        }
        listEnumValues(node.children);
      }
    };
    listEnumValues(imported.children);

    expect(exportService.export(imported, modelVersion)).toEqual(
      eligibleCollateralScheduleExample3
    );
  });
});
