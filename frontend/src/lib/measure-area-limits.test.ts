import { describe, expect, it } from 'vitest'

import { fromWire, toWire } from '@/api/wire'
import type { FieldRecord, MeasureAreaLimit } from '@/api/types'
import {
  activeMeasureAreaLimits,
  currentMeasureAreaHa,
  inputsFromMeasureAreaLimits,
  measureAreaLimitsError,
  measureAreaLimitsFromInputs,
  sameMeasureAreaLimits,
  storableMeasureAreaLimits,
  withMeasureBound,
} from '@/lib/measure-area-limits'

const allOn = { catchCrop: true, intermediateCrop: true, earlySowing: true }

const catchCrop: MeasureAreaLimit = {
  measureType: 'efterafgrode',
  minAreaHa: 10,
  maxAreaHa: null,
}
const earlySowing: MeasureAreaLimit = {
  measureType: 'tidlig_saaning',
  minAreaHa: null,
  maxAreaHa: 5,
}

describe('area limits on efterafgrøde, mellemafgrøde and tidlig såning', () => {
  it('uses the backend names on the wire', () => {
    const sent = toWire({ measureAreaLimits: [catchCrop], catchCrop: false })
    expect(sent).toEqual({
      virkemiddelAreaLimits: [
        { virkemiddelType: 'efterafgrode', minAreaHa: 10, maxAreaHa: null },
      ],
      efterafgrode: false,
    })
    expect(fromWire(sent)).toEqual({
      measureAreaLimits: [catchCrop],
      catchCrop: false,
    })
  })

  it('keeps the rows in a fixed order and drops a row with no bounds', () => {
    const withBoth = withMeasureBound(
      [earlySowing],
      'efterafgrode',
      'minAreaHa',
      10,
    )
    expect(withBoth).toEqual([catchCrop, earlySowing])
    expect(
      withMeasureBound(withBoth, 'efterafgrode', 'minAreaHa', null),
    ).toEqual([earlySowing])
  })

  it('leaves out the limit of a switched-off type', () => {
    expect(
      activeMeasureAreaLimits([catchCrop, earlySowing], {
        ...allOn,
        catchCrop: false,
      }),
    ).toEqual([earlySowing])
  })

  it('names the type whose bounds are wrong, unless it is switched off', () => {
    const reversed = { ...catchCrop, maxAreaHa: 2 }
    expect(measureAreaLimitsError([reversed], allOn)).toBe(
      'Arealgrænse for efterafgrøde: Min. er større end maks.',
    )
    expect(
      measureAreaLimitsError([reversed], { ...allOn, catchCrop: false }),
    ).toBeNull()
    // It cannot be edited while switched off, so it is not saved either.
    expect(storableMeasureAreaLimits([reversed, earlySowing])).toEqual([
      earlySowing,
    ])
  })

  it('reads the typed rows back into the limits', () => {
    const inputs = inputsFromMeasureAreaLimits([catchCrop, earlySowing])
    expect(inputs.mellemafgrode).toEqual({ min: '', max: '' })
    expect(measureAreaLimitsFromInputs(inputs)).toEqual([
      catchCrop,
      earlySowing,
    ])
    expect(
      measureAreaLimitsFromInputs({
        ...inputs,
        efterafgrode: { min: '12,5', max: '' },
      })[0].minAreaHa,
    ).toBe(12.5)
  })

  it('compares limits type by type', () => {
    expect(
      sameMeasureAreaLimits([catchCrop, earlySowing], [earlySowing, catchCrop]),
    ).toBe(true)
    expect(sameMeasureAreaLimits([catchCrop], [])).toBe(false)
  })

  it("averages the area of a type's udlægskoder over the years", () => {
    const field = (areaHa: number, codes: (number | null)[]) =>
      ({
        areaHa,
        cropRotation: codes.map((undersownCropCode) => ({
          cropCode: 1,
          cropName: 'Vårbyg',
          undersownCropCode,
          undersownCropName: null,
        })),
      }) as FieldRecord
    // 9680, efterafgrøde e. frøgræs, is not counted as an efterafgrøde.
    const fields = [field(10, [968, null]), field(4, [9680, 952])]
    expect(currentMeasureAreaHa(fields, 'efterafgrode')).toBe(7)
    expect(currentMeasureAreaHa(fields, 'mellemafgrode')).toBe(0)
  })
})
