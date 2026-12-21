# Glossary

Danish domain terms and the English names used for them in the frontend code.
UI text stays Danish. Identifiers, types, props, file names and comments are
English. The backend still sends and expects the Danish field names, so
`frontend/src/api/wire.ts` renames the keys on the way in and out. The "API
field" column is the name on the wire.

## Farm and fields

| Danish term | English name in code | API field | Note |
| --- | --- | --- | --- |
| bedrift | `Farm`, farm | | |
| mark | `FieldRecord`, `FieldPanel`, field | | |
| markblok | `fieldBlock` | `markblok` | |
| journalnummer | `journalNumber` | `journalnr` | |
| marknr | `fieldNumber` | `marknr` | The registry's number, e.g. "1-0" |
| IMK | `imkId` | `imkId` | Internet Markkort, kept as an acronym |
| areal | `areaHa` | `areaHa` | |
| driftsform | `farmingSystem`, `FarmingSystemSwitch` | `driftsform`, `farmingSystem` | Values stay Konventionel and Økologisk |
| dyrkningssystem | `croppingSystem` | `dyrkningssystem` | |
| landmand, konsulent | `farmer`, `advisor` | | `OnboardingRole`; old stored Danish values are still read |
| Din konto | account, `AccountButton` | | The signed-in user's details in a panel opened from the bar |
| fornavn, efternavn | `firstName`, `lastName` | | `UserName`; kept in the browser until the backend stores a name on the user |
| Om bedriften | `FarmAboutPage`, about | | The farm's details, who has access to it, and deleting it |
| Bedriften (gruppe i sidepanelet) | farm group, `farmGroupOpen` | | Økonomi, Egne sædskifter and Om bedriften in the sidebar, which can be minimised |
| adgang (til en bedrift, profil eller et sædskifte) | access, `FarmMember`, `MemberList`, `useMemberAccess`, `MemberShareButton`, `useMembers` | `memberships` | The users a farm, a profile or an eget sædskifte is shared with, each with a rolle |
| rolle: læser, redaktør | `MembershipRole`, viewer, editor, `MEMBERSHIP_ROLE_LABELS`, `MEMBERSHIP_ROLE_DESCRIPTIONS`, `MEMBERSHIP_ROLE_TINTS`, `RoleIcon`, `DEFAULT_SHARE_ROLE`, `ownRole`, `changeMemberRole` | `role`, `viewer`, `editor` | A læser can see, copy and leave. A redaktør can also change and share, and delete a profile or sædskifte; a farm only its opretter can delete. Sharing starts on Læser |
| forlade (en bedrift, profil eller et sædskifte) | leave, `canLeave` | | Removes one's own access. The last redaktør cannot leave |
| opretter (af en bedrift) | creator, `farmCreator` | `creator`, `created_by` | The member who created the farm or copy. While still a redaktør, other redaktører cannot remove or demote them, and only they can delete the farm |
| kun se en bedrift | read-only farm, `useFarmReadOnly`, `FarmReadOnlyContext`, `useOwnFarmRole`, `FarmReadOnlyNotice` | | A læser of a farm sees no buttons that change it. A line at the top says "Du kan kun se denne bedrift" and offers Lav en kopi |
| kopi af en bedrift | `duplicateFarm` | `/duplicate` | A copy named "Kopi af <navn>" with the user as its only redaktør and its opretter |
| læser af en profil eller et sædskifte | `isViewerProfile`, `isViewerRotation`, `copyProfile`, `duplicateEconomicsModule` | `effectiveRole` | Shown as "Delt med dig som læser". It can be used and copied, not changed, shared or deleted |
| kvittering | toast, `useToast` | | The short message at the bottom after an action |

## Catchments and quota

| Danish term | English name in code | API field | Note |
| --- | --- | --- | --- |
| kystvandopland | catchment | | |
| kystvand-id | `catchmentId` | `kystvandId` | `/api/v0/kystvandoplande/names` gives the national name for each ID. |
| kystvandoplande (lag på kortet) | catchment overlay, `showCatchments`, `hoveredCatchment` | | Boundaries of every kystvandopland, on by default under Lag; served as tiles from the `kystvandopland` table |
| vandopland (farvelæg) | `catchment` colour attribute | | |
| udledning | `nLoad` | | N reaching the coastal water, kg N |
| udledningskvote, mark | `nLoadQuotaKgN` | `udledningskvoteMarkKgn` | The udledningsgrænse times the area minus the fradragsareal (wells, GLM lakes and monuments, 3 m strips, markkrat), so the quota per `areaHa` can be below `nLoadLimitKgNHa`. The fradragsareal is not sent |
| udledningskvote, opland | `totalNLoadQuotaKgN` | `udledningskvoteKgN` | |
| beregnet udledning | `calculatedNLoadKgN` | `beregnetUdledningKgN` | |
| overholder | `withinQuota` | `overholder` | |
| kvoten under pres | quota pressure | | How close a farm's catchments are to their quota; orders the farm list |
| udledningsgrænse | `nLoadLimitKgNHa` | `udledningsgraenseKgnHa` | |
| udledningsloft | `maxNLoadByCatchment` | `maxNLoadByKystvandopland` | |
| gennemsnit for perioden, loft hvert år | `OptimizationKind` (`'optimize'`, `'yearly'`), `PERIOD_AVERAGE_OFFERED` | `kind` | How the udledningskvote holds in a simulation: for the average of its years, or as a ceiling in each year. Gennemsnit for perioden is hidden while `PERIOD_AVERAGE_OFFERED` is false, so every simulation is saved and run with loft hvert år |
| lang simulering, simuleringsperiode | `longSimulation`, `calendarYears` | `longSimulation`, `calendarYears` | The setting controls the next run. A saved result supplies its own calendar years. |
| efterfølgende afgrøde | `followingCrop` | `followingCrop` | The crop following the last harvest shown in a rotation preview or calculation. |
| kvotegivende | `quotaEligible` | `kvotegivende` | |
| kvotehandel (fast pris) | `QuotaTrade`, `quotaTrades`, `QuotaTradeDraft`, `SimulationQuotaTradeOptions`, `RulesQuotaTrades` | `quotaTrades` | The Kvotehandel step in Ny simulering, shown read-only under Regler › Grænser. Års-optimering may buy or sell kvote in the chosen kystvandoplande at a fixed price, an amount for each year. Needs a cap in every year and kvotegivende marker |
| samme mængde i alle år | `sameEachYear` | `sameEachYear` | A kvotehandel that trades one amount in every year instead of an amount per year. Off for a new kvotehandel; on for trades saved before the choice existed |
| købspris, salgspris (kvote) | `buyPriceDkkPerKg`, `sellPriceDkkPerKg`, `QuotaTradePrices` | `buyPriceKrPerKg`, `sellPriceKrPerKg` | Kr per kg N per year for bought and for sold kvote. The salgspris may not be above the købspris; between them an opland keeps its own kvote. An empty salgspris in the wizard sells at the købspris |
| handlet kvote, kvotebetaling | `SimulationQuotaTrade`, `tradeKgByYear`, `paymentDkkPerYear` | `quotaTrades`, `tradeKgByYear`, `paymentKrPerYear` | What a run chose, per calendar year: > 0 buys and < 0 sells; the payment is the average per year and negative when selling more than buying |
| Dækningsbidrag inkl. kvotehandel | `QuotaTradeFigures`, `quotaTradeAmounts` | | The crops' DB2 per year less the payments: on the simulation card, and on Sammenlign, where it ranks bedste balance and ends the regnskab after its Kvotehandel group (Købt kvote, Solgt kvote) |
| kvotehandel | quota trade, `QuotaTradePanel` | | Buying or selling udledningskvote in one kystvandopland |
| kvoteværdi | quota value, `QuotaValueResult`, `useQuotaValues` | `quota-value` | V(t): best yearly DB2 when one kystvandopland may let out its kvote plus t kg N, the rest of the farm on its latest plan; one curve per opland |
| oplandets kvote (kvoteværdi) | `quotaKgN` | `kvoteKg` | The kystvandopland's kvote a curve trades from |
| kvotepris | `priceKrPerKg` | `priceKrPerKg` | Price of 1 kg N kvote per year |
| handel (køb/salg af kvote) | `tradeKg` | `tradeKg` | kg N per year; positive buys, negative sells |
| interval for handel | trade range, `QuotaTradeRange` | `tradeRange` | Trades to solve instead of the default window: multiples of a step from no trade, plus both ends |
| prisgrænse for køb/salg | price threshold, `priceThresholds`, `buyBelow`, `sellAbove` | | Highest price where a buying trade is best; lowest price where a selling trade is best |
| opslag i markregistret | registry lookup, `summarizeLookup` | | The marker found for a CVR before the farm is created, summed per kystvandopland |
| retention | `retention` | `retention` | Share held back, 0 to 1 |
| udvaskning | `leaching` | | Nitrate leaving the root zone |

## Crops and rotations

| Danish term | English name in code | API field | Note |
| --- | --- | --- | --- |
| afgrøde | crop | | |
| afgrødevalg, valgte afgrøder | `CropChoice`, `chosenCrops`, `CropChoicePicker` | | The Afgrøder step in Ny simulering. A crop without a check mark is opted out, so Sædskifter shows the rotations where every crop is chosen. Not saved on the simulation, and unlike `excludedCropCodes` under Grænser it does not reach the optimization |
| afgrødekode, -navn | `cropCode`, `cropName`, `CropCodeOption` | `afgrodeKode`, `afgrodeNavn` | |
| afgrøde med kode | `cropLabel`, `rotationYearLabel`, `shownUndersownCropLabel`, `cropLabels` | | The full name with its afgrødekode in front, "210 - Vårbyg, helsæd". Used wherever the full name is shown; the short names (`shortCropName`) stay without the code, and the field list has the code in a column of its own |
| normal såmåned | sowing month | | The crop table's month the crop is normally sown, stored as `afgroede.saamaaned` |
| efterårssået | autumn-sown, `is_autumn_sown`, `AUTUMN_SOWING_MONTHS` | | Normal såmåned August to November |
| afgrødegruppe | `CropGroup`, `classifyCrop`, `cropGroupFor`, `groupCrops`, `CropGroupChecklist` | | The groups the map, the year strip and the crop distribution colour by. The Afgrøder step and Grænser list their crops under them, with a checkbox for the whole group |
| helsæd | `wholeCropSilage` | | Crop group for cereals and peas harvested whole for silage, and all grønkorn, blends and single species alike (afgrødekode 701–711, whatever the cereal). Majshelsæd counts as Majs |
| afgrødefordeling | `CropShare`, `CropShareLevel`, `summarizeCropDistribution` | | Area and N load per crop group or per crop for a year, or the average per year |
| afgrødearealkrav | `CropAreaLimit`, `cropAreaLimits`, `minAreaHa`, `maxAreaHa`, `CropAreaViolation`, `CropAreaRange` | `cropAreaLimits`, `minAreaHa`, `maxAreaHa`, `cropAreaViolations`, `crop-area-ranges` | Min. and/or max. hectares of one afgrødekode under Regler; percent is of the simulation's total area |
| arealgrænse for et virkemiddel | `MeasureType`, `measureType`, `MeasureAreaLimit`, `measureAreaLimits`, `minAreaHa`, `maxAreaHa` | `virkemiddelType`, `virkemiddelAreaLimits` | Min. and/or max. hectares with efterafgrøde, mellemafgrøde or tidlig såning, counted by udlægskode. The type values are the backend's `efterafgrode`, `mellemafgrode` and `tidlig_saaning`. The limit of a type switched off under Dyrkningspraksis does not apply |
| afgrøderegel, afgrøder der ikke må dyrkes på en mark | `FieldCropRule`, `fieldCropRules`, `FieldCropRules`, `useFieldCropRules`, `ForbiddenCropsDialog`, `forbiddenCropCodes`, `withForbiddenCrops`, `fieldsRotationCount` | `fieldCropRules`, `mode`, `afgrodeKoder` | Set under Regler > Marker with Udeluk afgrøder… on a free field, or for several fields at once under Markbegrænsninger: a crop without a check mark must not be grown there, so the optimization only gives the field sædskifter without it in their active years. Keyed by field id. The frontend saves a blacklist; the backend also accepts a whitelist |
| markbegrænsninger | `fieldRestrictions`, `FieldRestrictionsStep`, `FieldRestrictionsMap`, `restrictionsError` | | The step after Grænser in the simulation dialog. Holds the afgrøderegler of the simulation's fields, chosen for several fields at once on a map or in a list. Locked fields and fields with a permanent crop cannot be chosen |
| tilladte sædskifter på en mark | `allowedRotationVariants` on `FieldCropRule`, `withAllowedRotations`, `allowsRotationVariant`, `AllowedRotationsDialog` | `saedskiftevarianter` in `fieldCropRules` | Part of a field's afgrøderegel: the field may only get these of the simulation's sædskifter, and the optimization picks among them. Null or missing means every sædskifte. Not the same as a låst sædskifte, which is one exact rotation |
| regel for små marker | `SmallFieldRule`, `smallFieldRule`, `areaBelowHa`, `SmallFieldRulePanel`, `smallFields`, `combinedRule`, `effectiveRules`, `withSmallFieldRule`, `smallFieldRuleNote`, `coveringSmallFieldRule`, `describeSmallFieldRule`, `updateSmallFieldRule` | `smallFieldRule`, `areaBelowHa` in `optimizationSettings` | One afgrøderegel for every free field of the simulation below `areaBelowHa`, also fields added later, set under Markbegrænsninger and Regler > Marker. Locked fields and fields with a permanent crop are left out. A field below the limit gets both its own rule and this one: a crop either rule forbids may not be grown, and a sædskifte must be allowed by both. `effectiveRules` and the backend's `OptimizationSettings.crop_rule_for` join them. Always a blacklist |
| mark, hvor reglen for små marker er undladt | `exemptFromSmallFieldRule` on `FieldCropRule`, `withSmallFieldExemption`, `exemptFieldIds`, `saveSmallFieldExemption` | `exemptFromSmallFieldRule` in `fieldCropRules` | A field below the limit that the regel for små marker skips, set with Undlad and undone with Medtag in Markbegrænsninger and Regler > Marker. The field keeps its own rule. The flag stays when the rule is removed or the limit changes |
| udlæg | `undersownCropCode`, `undersownCropName`, `undersownCropSet` | `udlaegKode`, `udlaegNavn`, `udlaegSet` | |
| efterafgrøde | catch crop, `catchCrop` | `efterafgrode` | EEA in formula names. `catchCrop` is also a simulation's choice under Dyrkningspraksis: switched off, the udlægskoder 950–954, 968 and 970 are removed from the rotations. 9680, efterafgrøde e. frøgræs, stays |
| pligtig, målrettet efterafgrøde | mandatory, targeted catch crop | | |
| sekundær afgrøde | secondary crop | | The GeoPackage's `SekAfg<year>` columns |
| mellemafgrøde | `intermediateCrop` | `mellemafgrode` | |
| mellemafgrøde eller tidlig såning | `intermediateOrEarlySowing`, `INTERMEDIATE_OR_EARLY_SOWING`, `isIntermediateOrEarlySowingYear` | `mellemafgroede_eller_tidlig_saaning` | A history year whose reported catch crop came before an autumn-sown crop: one of the two, which the source does not say; drawn split down the middle in the colours of both |
| vinterdække | `WinterCoverKind`, `YearCover`, `rotationCovers`, `WinterCoverBand`, `measureCover` | | What covers the soil after harvest: `winterCereal`, `grassRapeBeets`, `undersownOrFallow`, `stubble` or `bareSoil`, shown per year together with `catchCrop`, `intermediateCrop` and `earlySowing`. The band under the crops and the inner ring of the crop donut use the same colours and definitions, from `winter-cover.ts`. `measureCover` gives the vinterdække a chosen virkemiddel stands for, also Stub and Bar jord, for the line under each year in the list of egne sædskifter |
| vintersæd | `winterCereal` | | W=1 and W=7 (after grass) in NLES5: winter cereal covers the soil |
| græs, raps og roer | `grassRapeBeets` | | W=6 and W=8 in NLES5: grass, clover grass, winter rape or beets stand long into the autumn, or grass is ploughed late |
| undersået græs og brak | `undersownOrFallow` | | W=4 in NLES5 without a catch crop, and a grass reported as udlæg |
| stub | `stubble` | | W=5 in NLES5: stubble left with weeds and volunteer grain. Only the area without efterafgrøde, since a catch crop sown in the stubble takes its place |
| fast vinterdækkekategori | `fixedWinterCoverCategory`, `FixedWinterCover`, `fixedWinterCoverCategories`, `fixedWinterCoverOf`, `fixedWinterCoverNote` | `fastW` | The W of bilag 2, tabel 7 that an afgrøde keeps whatever udlæg, efterafgrøde or next year's afgrøde follows (SGAV 2026-10-21): majs and kartofler W3, helsæd W4, roer W6. Null for afgrøder whose W follows the vinterdække, and for græs, brak and frøgræs, which go to W7 before vintersæd and W8 when ploughed. An efterafgrøde or mellemafgrøde on such an afgrøde still counts, through EEA or EMA; the sædskiftebygger, the band's tooltip and the year detail say so |
| standard-vinterdække | DefaultWinterCover, useDefaultWinterCover, defaultWinterCoverCategory, yearWinterCover | vinterdaekke, vinterdaekkeW | The W a position gets without an udlæg: the afgrøde's fixed W, else the W next year's afgrøde leaves after the harvest (vintersæd W1), else stub W5. The sædskiftebygger shows it on every row as soon as the afgrøde is chosen |
| virkning af udlæg | UndersownCropOption, effectPct, effectScaledBy, undersownOptionMark, measureEffectSentence | UdlaegOption, effektPct, effektDato | What an udlæg or virkemiddel does on a position: the W it gives, and the full reduction of the udvaskning in percent (45 for an efterafgrøde, scaled by the F-dato; 28 as udlæg in majs, scaled by the majs høstdato; 20 for a mellemafgrøde or tidlig såning) |
| advarsel om udlæg | UndersownWarning, undersownWarningSentence | advarsel, UdlaegAdvarsel | Why an udlæg cannot be chosen on a position, from the afgrødetabel: nothing can be established in græs, frøgræs, brak or a permanent afgrøde (M, brak, permanent), and no udlæg in a række- or specialafgrøde (M7/M8 except majs: kartofler, roer, grøntsager); an efterafgrøde cannot be sown by 20 August after an afgrøde harvested in September or later (høstmåned), or after kartofler whatever the høstmåned, unless as udlæg in it; plantedækkebekendtgørelsen requires an efterafgrøde to be followed by a forårssået afgrøde (it may be destroyed from 20 October, an udlæg in majs from 1 March), so nothing sown in autumn (såmåned 8-11) and no frøgræs, which is undersown the year before, can follow one, and an udlæg of græs is ploughed before vintersæd and vinterraps; 9680 and 9684 only exist after frøgræs. The sædskiftebygger warns but keeps the choice |
| høstmåned | (backend only) | hoestmaaned | The afgrødetabel's "Høstmåned": the month the afgrøde is normally harvested, 0 when it is not; loaded like såmåned (migration 20261218_0001) |
| uændret vinterdække før vintersæd | nextAutumnSownWinterCoverCategory | efteraarssaaetNaesteW | The W next year's afgrøde would leave when it is sown in autumn (vintersæd W1, vinterraps W6). The sædskiftebygger says the vinterdække does not change to it when the afgrøde has a fixed W |
| bar jord | `bareSoil` | | W=2 and W=3 in NLES5 |
| vinterdækfordeling | `WinterCoverShare`, `summarizeWinterCover` | | Area and share per vinterdække, the inner ring of the crop donut in Grupper and Afgrøder. Each mark-year counts once, and years with an unknown cover count for nothing |
| forfrugtsværdi | `precedingCropValueKgNHa` | `forfrugtsvaerdiKgnHa` | |
| regn forfrugtsværdien med | `includePrecedingCropValue` | `medregnForfrugtsvaerdi` | Proposed field; the backend does not read it yet |
| indregn forfrugtsværdi (indregn_ffv) | `deducts_preceding_crop_value` | | Backend. Ja or Nej per crop in the master table. Nej for grass, seed grass, clover, lucerne and other perennial crops, which get no forfrugtsværdi deducted |
| sædskifte | rotation, `cropRotation`, `rotations` | `saedskifter` | |
| sædskiftevariant | `rotationVariant`, `rotationVariants`, `allowedRotationVariants` | `saedskiftevariant`, `rotationSaedskiftevarianter`, `saedskiftevarianter` | |
| egne sædskifter | own rotations, `OwnRotationsOverview`, `OwnRotationPage`, `useOwnRotationDefinitions` | `standard=false` | The sædskifter a user builds from the crops of the library's sædskifter, under Bedriften in the sidebar. Everyone they are shared with can choose them in simulations on their own farms |
| sædskiftedefinition | `RotationDefinition`, `RotationDefinitionVariant`, `useLibraryRotationDefinitions` | `/saedskifte-rotations` | A sædskifte as the backend stores it: name, driftsform and one or more variants of 1 to 8 years. The library's sædskifter (`isStandard`, `standard=true`) can only be copied and are fetched apart from the own ones |
| virkemiddel i et år (eget sædskifte) | `allowedUndersownCropCodes`, `undersownCropCodes`, `setYearUndersownCrop`, `keepAllowedUndersownCrops`, `yearsToRecheck` | `allowedUdlaegKoder` | The one udlæg or virkemiddel a year of an eget sædskifte has, or none. The optimization always uses it. When a crop, the order or the driftsform changes, a virkemiddel that no longer fits is removed, and the year says so |
| standardvirkemiddel | `libraryUndersownDefaults`, `defaultUndersownCrop` | | The virkemiddel a crop gets when it is chosen in an eget sædskifte: the one the library's sædskifter use most for that crop in the same driftsform. A crop where no virkemiddel is used as often gets none |
| år for år (eget sædskifte) | `OwnRotationYearRow`, `moveYear`, `insertYearAfter` | | A line per year with the crop, its virkemiddel as a tag and a menu to move, insert and remove years. A year can also be dragged by its handle |
| ændringer, der ikke er gemt | `draftChangeCount`, `yearStatus`, `describeLostChanges`, `OwnRotationSaveBar` | | A saved eget sædskifte marks each year that is new (Nyt) or differs from the saved one (Ændret), counts the changes in the save line and says which are lost when someone else changed it in the meantime |
| brug i en ny simulering | `InitialRotations`, `initialRotations`, `onUseInSimulation`, `newSimulationRotations` | | Opens Ny simulering on top of the eget sædskifte, in its driftsform and with it chosen |
| udgave (af et eget sædskifte) | variant | `variants` | A crop sequence of an eget sædskifte with its virkemidler. A copy from the library keeps the library's variants |
| kopi af et sædskifte | `duplicateRotationDefinition`, `LibraryRotationCopyDialog` | `/duplicate` | A new eget sædskifte with the same years and virkemidler. A library sædskifte can only be copied when it is chosen in a simulation on one of the user's farms (`canCopy`) |
| dele et sædskifte | `OwnRotationShareButton`, `rotationDefinitionMembersPath` | `memberships` | Shares the eget sædskifte as a læser or a redaktør |
| egne sædskifter i Ny simulering | `ownRotationVariantsOf`, `selectRotationsWithinLimit`, `fitsFarmingSystem`, `MAX_OWN_ROTATIONS_IN_SIMULATION` | `dyrkningssystem` `""` | The category Egne sædskifter has no driftsform (`croppingSystem: null`), so it fits every simulation and never counts as the other driftsform. At most 50 can be chosen in a simulation |
| navn på et eget sædskifte | `rotationNamesOf`, `RotationShare.name` | `name` | Shown instead of "Sædskifte" and the id in the Sædskifter tab, on the map and in the column Sædskifte nr. |
| rediger manuelt med et eget sædskifte | `ownVariantToken`, `ownVariantOf`, `allowedUndersownAt` | `rotationGroups` | A field on an eget sædskifte starts on the variant with its virkemidler, and each year offers only the virkemiddel the sædskifte has in that year, also when the start year is shifted. The definitions come from the simulation or the last run |
| fejl i et eget sædskifte | `ownRotationProblem`, `rotationErrorMessage`, `describeRotationOptionsError`, `OwnRotationOptionsWarning` | `rotationOptionsError` | The Danish text for the backend's errors about egne sædskifter, e.g. too many combinations. A saved simulation whose egne sædskifter were changed so it cannot be optimized again keeps the figures from its last run and shows a warning |
| antal sædskifter | `rotationCount` | `antalSaedskifter` | |
| maks. antal forskellige sædskifter | `maxDistinctRotations` | `maxDistinctRotations` | Optional limit across the simulation, including locked fields. Each base rotation counts once when used with multiple main crops. A sequence with the same main crop every year is exempt. |
| udgået sædskifte | retired rotation, `retired`, `withoutUnusedRetiredRotations` | `retired` | A library sædskifte whose number has left the lookup file. The loader keeps its years and takes away its category, so simulations that use it still work. It is listed under Udgåede konventionelle or Udgåede økologiske, and the simulation wizard offers it only to a simulation that already uses it, so Ny simulering never shows it |
| kategori | `category` | `kategori` | |
| N-norm | `nNormPct`, `nNormPercentages`, `allowedNNormPercentages` | `nNormPct`, `rotationNNormProcenter`, `nNormProcenter` | |
| N-norm% i feltlisten | `NNormLevel`, `nNormLevelOf`, `nNormLevelByFieldId` | | What the level means for a mark in the selected year (or over its sædskifte): `noNorm` (brak or a norm of 0 kg N, shown "-"), `fullNorm` (no udbytterespons, "100 %"), `level`, or `partial` (only some years have a curve, "75 %" with "3 af 5 år") |
| afgrødenorm | `cropNormKgNHa` | `afgrodeNormKgnHa` | |
| reduceret norm | `reducedNorm` | | |
| låst sædskifte | locked rotation | `allowedRotationIds` | |
| sædskiftefordeling | `RotationShare`, `summarizeRotationDistribution`, `rotationVariantOf`, `rotationKey`, `rotationLabel` | | Area and share of the farm per sædskifte, shown in the Sædskifter tab of the overview. A mark's `rotationId` is `<rotationVariant>:<variant>:<nNormPct>` ("315:4:80"), and only the first part is the sædskifte, so candidates of the same one are merged. Marks without a rotationId are a last row, "Uden sædskifte". `farm.rotationLibrary` ids do not match `rotationId` |
| sædskifte nr. | `rotationVariant` (list column and sort key), `fieldRotationVariant` | `rotationId` | The number of a mark's sædskifte, the first part of its `rotationId`, as a sortable column in a simulation's list. Permanente sædskifter show "Permanent", marks without a sædskifte "-" and sort last |
| uden sædskifte | `rotationVariant: null` in `RotationShare` | `rotationId: null` | The last row of the Sædskifter tab: marks that have no sædskifte selected yet |
| permanente sædskifter | `PERMANENT_ROTATION` (`lib/rotation-overview.ts`) | `saedskiftevariant` `"permanent"` | The row of the Sædskifter tab for permanent afgrøder, whose rotation number is the text "permanent" instead of a number |
| afgrødefølge | crop sequence, `cropSequence`, `cropSequenceText`, `cropSequenceOf` | | The afgrøder of a sædskifte in the order of the years, written "1. Vinterhvede → 2. Vårbyg". It comes from `/rotation-candidates/kategorier` and is shown in the Sædskifter tab and in the hover of the map colouring. A sædskifte that is not among the options has none |
| sædskiftefarve | `rotationColorsOf`, `NO_ROTATION_COLOR` | | The colour of a sædskifte, handed out in the order of the whole farm's shares, so an opland scope does not change it. The Sædskifter tab and the map colouring use the same colours. Marks without a sædskifte are grey, and with more than 10 sædskifter the colours start over |
| farvelæg sædskifte | `'rotation'` in `ColorAttribute`, `buildRotationSpec`, `NO_ROTATION_KEY` | | "Farvelæg → Sædskifte" on the simulation map. The map property `rotationVariant` is the sædskifte number, `permanent`, or `none` for marks without a sædskifte |

## Measures

| Danish term | English name in code | API field | Note |
| --- | --- | --- | --- |
| virkemiddel | measure | `virkemiddel` | MARS tile property |
| tilskudsordning | `subsidyScheme` | `tilskudsordning` | MARS tile property |
| præcisionsjordbrug | `precisionFarming` | `praecisionsjordbrug` | |
| tidlig såning | `earlySowing` | `tidligSaaning` | |
| vanding, vandingsmark | irrigation, `Irrigation`, `irrigatedImkIds`, `irrigatedCropCodes`, `irrigableFields` | `vanding`, `imkIds`, `afgrodeKoder` | A simulation's vandingsmarker (by IMK id, only JB 1-4) and the afgrøder watered on all of them. Such a crop year uses the irrigated norm, N-fixation and economics |
| tilvalgt og fravalgt afgrøde på en vandingsmark | `IrrigationException`, `irrigationExceptions`, `addedCropCodes`, `removedCropCodes` | `undtagelser`, `tilvalgteAfgrodeKoder`, `fravalgteAfgrodeKoder` | What one vandingsmark waters on top of, or leaves out of, the shared afgrøder. The field still follows later changes to the shared list |
| F-dato for efterafgrøde | `catchCropSowingDate`, `sowingDate` | `eeaFdato` | |
| dagsbasis | `catchCropDailyBasis` | `eeaPrecisionDagsbasis` | |
| høstdato for majs | `maizeHarvestDate`, `MAIZE_HARVEST_INTERVALS`, `maizeHarvestLabel`, `maizeHarvestEffectPercent`, `rotationsIncludeMaize` | `majsHoestdato` | The harvest-date interval of the majs, which gives an efterafgrøde sown as udlæg in it its effect (§ 43, stk. 3): 28 % to 15/9, 19 % to 29/9, 10 % to 12/10, none later. One setting for every year with majs and efterafgrøde, independent of the F-dato and dagsbasis; editable only when a chosen rotation grows majs |

## Fertiliser

| Danish term | English name in code | API field | Note |
| --- | --- | --- | --- |
| gødning | `fertiliser`, `FertiliserSettings` | `godning` | |
| gødningstyper | `fertiliserPresets`, `useFertiliserPresets` | | |
| brugerdefineret | `'custom'` fertiliser choice | | |
| ingen organisk gødning | `'none'` fertiliser choice (`NO_FERTILISER`), `offersNoFertiliser` | | Ren handelsgødning; not offered for økologisk, which never uses handelsgødning |
| organisk gødning, økologisk standardvalg | `organicFertiliserChoice` | | The first gødningstype, chosen when an økologisk simulation has none |
| maks tilladt mineralsk N fra organisk gødning | `orgMineralN`, `capsOrganicFertiliserN`, `organicFertiliserNLabel` | `orgMineralN` | Konventionel only; økologisk organisk gødning covers the whole N-norm ("Hele N-normen") and sends 0 |
| økologisk N-loft | `organicNCeiling`, `OrganicNCeiling`, `OrganicNCeilingChoice`, `organicNCeilingLabel`, `ORGANIC_N_CEILING_SUPPORT`, `DEFAULT_ORGANIC_N_CEILING` | `oekoNLoft` | Økologisk only: the most udnyttet N the farm may average per ha harmoniareal under the arealstøtte. 107 kg N gives the basisstøtte; 65 kg N also gives the tillæg for reduceret N-tilførsel. The optimization holds the farm to it; konventionel ignores it |
| mineralsk andel | `mineralSharePct` | `mineralskAndelPct` | |
| N-indhold pr. ton | `nContentKgPerTon`, `nContentPerTon` glossary term | `nIndholdKgPerTon` | |
| tildelt husdyrgødning, udnyttet | `appliedManureUtilisedKgNHa`, `manureUtilisedKgNHa` | `tildeltHusdyrgodningUdnyttetKgnHa` | Shown as "Org. gødning" in the Gødning columns |
| tildelt handelsgødning | `appliedMineralFertiliserKgNHa`, `mineralFertiliserKgNHa` | `tildeltHandelsgodningKgnHa` | |
| tilgængeligt N | `availableNKgNHa`, `availableNShareOfNorm` | | Forfrugtsværdi plus the tildelt N that counts toward the norm |
| gødningsoverblik | `FertiliserFigures`, `fieldFertiliser`, `fertiliserByFieldId` | | The Gødning column group in the mark list, per year or the average per year |
| total org. N | `manureTotalNKgNHa` | | Org. NH₄-N (the utilised part) plus the organically bound part of the manure |
| organisk bundet | `manureOrganicBoundKgNHa` | `husdyrgodningOrganiskBundetKgnHa` | |
| efterårstildeling | `autumnAllocations`, `AutumnAllocation`, `AutumnAllocationDraft`, `autumnAllocationEnabled`, `autumnAllocation` glossary term | `autumnAllocations` | Part of a crop's norm spread after 1 August before its harvest. It counts in the crop's norm and costs, but in the leaching of the year before (MNCA) |
| heraf efterårstildeling | `autumnAllocatedKgNHa`, `usesAutumnAllocation`, `autumnAllocated` column | `autumnAllocatedKgNHa` | The crop's own N that was spread the autumn before |
| afgrøder til efterårstildeling | `AutumnCropOption`, `useAutumnCrops`, `listedAutumnCrops`, `autumnCropGroups` | | Raps, frøgræs, græs and vinterkorn in the chosen rotations |
| gødning om efteråret | `fertiliserType`, `AutumnFertiliser`, `forcedAutumnFertiliser` | `fertiliser` | `'mineral'` is handelsgødning, `'manure'` husdyrgødning |
| ton husdyrgødning pr. ha | `manureTonsPerHa` | `husdyrgodningTonPrHa` | |
| grænse for ton gylle på bedriften | `minManureTons`, `maxManureTons`, `ManureTonLimits`, `usesManure`, `manureN` | `minHusdyrgodningTon`, `maxHusdyrgodningTon` | Min. and/or max. tonnes of husdyrgødning on the whole farm, locked marks included, in each year ("Min./Maks. ton gylle"). Husdyrgødning per mark is calculated as without the limit, so only the choice of sædskifte and N-niveau moves the tonnage. Shown with the utilised N and total-N the tonnes hold. Does not apply without husdyrgødning |
| udbringning af husdyrgødning, pr. ton | `manureSpreading`, `manureSpreadingPriceId` | `manureSpreadingPriceId` | The price per tonne of spreading husdyrgødning, set in the Gødning step on both driftsformer |
| købspris for husdyrgødning, pr. ton | `manurePurchase`, `manurePurchasePriceId` | `manurePurchasePriceId` | What a tonne of husdyrgødning costs to buy, standard 0 kr/ton |
| priser på tværs af afgrøder | `CrossCropPrice`, `CrossCropPriceGroup`, `CROSS_CROP_PRICES_LABEL`, `CROSS_CROP_PRICE_GROUPS`, `crossCropPriceRows`, `CrossCropPrices` | `crossCropPrices`, `CrossCropPrice` | The prices of the price list that belong to no single crop: the posts for efterafgrøde, mellemafgrøde and tidlig såning, præcisionsjordbrug, spreading of handelsgødning and husdyrgødning, and buying husdyrgødning. Frøgræs and udlæg are not among them: they are grass, which has crop codes of its own. The calculator adds the frøgræs posts, but none for a grass udlæg, as the budget of the crop it establishes has the seed. Neither is the økologisk N-tillæg among them. A profile prices them like any other price. The budgets payload lists them in `crossCropPrices` even when no crop budget has a row for them. The profile page shows them under "Priser på tværs af afgrøder", the guide in step 5 (the fertiliser ones in step 2, Gødning) |
| pris der kan være negativ | `canBeNegative`, `parseNetPriceInput` | `SIGNED_PRICE_IDS`, `can_be_negative` | Tidlig såning, udsæd is −150 kr/ha: a saving against normal sowing. Only these two prices may be a negative net price in a profile; every other price is 0 or more |
| pris uden for afgrødernes budgetter | `priceChangesOutsideCrops`, `uncountedPriceLabels` | | A changed cross-crop price that no crop budget has a row for. It does not move the dækningsbidrag in the guide, on the profile page or in the estimate on a simulation, but counts in the simulation's own results, where it is used |
| standard svinegylle | `StandardManure`, `standardManure` | `standardManure` | What an økologisk Standard budget without a simulation is fertilised with: svinegylle covering the whole N-norm, at 6 kg udnyttet N pr. ton |

## Economics

| Danish term | English name in code | API field | Note |
| --- | --- | --- | --- |
| dækningsbidrag | `db2`, `dbDkkHa`, `avgDbDkkHa` | `db2`, `dbKrHa`, `avgDbKrHa` | DB2 kept as an acronym |
| bedste netto-DB2 hidtil | `OptimizationProgress`, `netDb2DkkPerYear`, `optimalityGapPct` | `progress` | Best feasible annual DB2 including quota trades during the current optimization attempt. The gap is relative to the solver's upper bound |
| omkostningsbudget | cost budget, `har_omkostningsbudget` (backend) | | The afgrøde's arbejdsmængder or dyrkningsomkostninger in the økonomital for the driftsform. An afgrøde without one has no real economics, unless a sædskifte grows it |
| ingen økonomi | `economicsMissing`, `NO_ECONOMICS` | `economicsMissing`, `economics_missing` in the calculation detail | An afgrøde without a cost budget that no sædskifte grows, such as bestøverbrak. Its DB2 of 0 means no figure, so the mark shows "Ingen økonomi" and is left out of the DB2 averages |
| kr | `Dkk` suffix, `formatCompactDkk` | | |
| udbytte | `yieldAmount` | `udbytte` | |
| udbytteenhed | `yieldUnit` | `udbytteenhed` | |
| manglende udbyttenorm | `yieldNormMissing` | `udbyttenorm_mangler` | |
| udbytterespons | `hasYieldResponse` | `udbytterespons` | Whether the crop has a yield-response curve for N below the norm, for the simulation's driftsform. Also sent for every year of `fieldYears` (null in read models prepared before it existed) |
| udbyttefaktor | `yieldFactor` | `udbytte_faktor` | Share of the normudbytte reached with the available N |
| foderenheder (FEN) | `feedUnits`, `minFeedUnits`, `maxFeedUnits`, `totalFeedUnits`, `avgFeedUnits`, `isFodderCrop` | `fen`, `minFen`, `maxFen`, `totalFen`, `avgFen` | |
| salgspris | `salePrice` | `salgspris` | |
| indtægt | `revenue` | `indtaegt` | |
| tilskud | `subsidy` | `tilskud` | |
| gødning, omkostning | `fertiliserCost` | `goedning` | |
| udsæd | `seed` | `udsaed` | |
| planteværn | `cropProtection` | `plantevaern` | |
| markarbejde | `fieldWork` | `markarbejde` | |
| tørring | `drying` | `toerring` | |
| andre gødningsstoffer, omkostning | `otherFertilisers` | `andre_goedningsstoffer`, `andreGoedningsstoffer` | |
| andet, omkostning | `other` | `andet` | The costs listed as Andet, such as Hegn/vedligehold on græs |
| omkostninger i alt | `totalCosts` | `omkostninger_total`, `omkostningerTotal` | |
| regnskab for en simulering | `EconomicsStatement`, `StatementFigures`, `economicsStatement`, `STATEMENT_GROUPS`, `STATEMENT_RESULT`, `formatStatementLine` | `economicsStatement` | A saved result's dækningsbidrag line by line on Sammenlign: each calculated mark's average year times its area, summed, grouped as indtægter and omkostninger. It also holds each calendar year, each crop and each regnskabspost behind the average |
| kr/ha eller kr i alt | `StatementUnit`, `STATEMENT_UNIT_LABELS` | | The unit the regnskab on Sammenlign is shown in |
| enkelt år eller gennemsnit | `StatementPeriod`, `statementPeriods`, `statementPeriodLabel`, `statementFigures` | `years` | The period the regnskab on Sammenlign is shown for: the average year or one of the saved calendar years. A result saved before the breakdown has the average only |
| afgrøde i regnskabet | `StatementCrop`, `statementCropRows`, `byCrop` | `crops`, `afgrodeKode`, `afgrodeNavn` | A crop under an unfolded line when Afgrøder is chosen: its average year and each calendar year, left out when it earns or costs nothing on the line |
| regnskabspost | `StatementPost`, `statementPostRows`, `postsKey` | `posts`, `navn` | An item of an indtægt, tilskud or cost line, such as Udbytte, Halm or Pløjning, shown under the line when Poster is chosen |
| omkostningslinjer | `lines`, `CostLine`, `treatment`, `costDkkHa` | `linjer`, `behandling`, `udgift_kr_ha` | |
| økonomiforudsætninger | `EconomicsAssumptions`, `CropEconomics`, `EconomicsLine` | | The standard prices and quantities behind dækningsbidraget, per crop |
| bedriftens afgrødebudgetter | `useFarmBudgets`, `BudgetScope`, `useEconomicsAssumptions` | | The standard budget of each crop on the farm, row by row, from the backend |
| gødning, andre gødningsstoffer, udsæd, planteværn, markarbejde, tørring/lagring, andet | `fertiliser`, `otherFertilisers`, `seed`, `cropProtection`, `fieldWork`, `drying`, `other` (`CostCategory`) | `category` | The cost groups of a crop |
| stykpris | `UnitPrice`, `priceId` | `priceId` | Price per unit, e.g. kr/gang or kr/kg |
| kilde | `source`, `cropSources` | `source` | Where a price comes from, e.g. SEGES Budgetkalkuler 2026 |
| mængde | `quantity`, `quantityUnit`, `quantityId` | `quantityId` | Per hectare, e.g. 3 sprøjtninger |
| følger udbyttet | `followsYield` | `followsYield` | Revenue and the costs that depend on the amount, such as drying, pressing and freight, which the yield percentage scales |
| salgspris | `saleLine` | | The first revenue line of a crop |
| halmindtægt | `strawRevenue` | `halm_indtaegt` | The straw sold, part of the indtægt in a field's calculation detail |
| frasorterede kartofler | `culledShare`, `culledPrice`, `yieldLines`, `standardYield` | `frasorteret_andel`, `frasorteret_pris` | The culls of a potato yield, sold at their own, much lower price. The yield is the sorted potatoes (the sale line) plus the culls |
| fælles pris | shared price, `priceCrops` | | A price used by several crops, e.g. Pløjning med pakning |
| pris eller mængde, der afhænger af jordtypen | `soilVariants` | `soilVariants` | A work rate or work quantity with a value per soil group; a change sets them all |
| økonomiprofil | `EconomicsProfile`, `economicsProfileId`, `EconomicsModule` | `economicsModuleId` | A user's named set of changes on top of Standard, stored as an economics module that its members can use on all their farms |
| dele en profil | `EconomicsProfileShareButton`, `addEconomicsModuleMember` | `members` | Shares the profile as an editor through the current sharing screen |
| forlade en profil | `describeLeaveProfile`, `onLeave` | | Removes yourself from a profile shared with you; the others keep it |
| har også økonomiprofilen | `memberProfileNames`, `memberProfilesLabel` | | Under Adgang: the farm's profiles that another member also has |
| profilen tallene er regnet med | `appliedProfile`, `EconomicsSnapshot` | `economicsSnapshot` | The profile a simulation's figures use until it is recalculated |
| genberegn økonomi | `recalculate`, `isEconomicsCurrent`, `canRecalculateEconomics` | | Prices a simulation with its chosen profile without optimizing again. It runs by itself when a profile is switched or edited, unless the simulation is calculating or optimizing |
| skift profil på chippen | `ProfileSwitch`, `isProfileApplied` | | The arrow on the "Regner med" chip on Sammenlign: chooses another economics profile for the simulation and recalculates it. It spins until the figures are the chosen profile's |
| genberegningen fejlede | `economicsRecalculationFailed` | `economicsRecalculationFailed` | A failed recalculation that can be retried |
| Standard (SEGES 2026) | `STANDARD_PROFILE`, `STANDARD_SOURCE` | | The profile without changes |
| tilpasset | customised, `EconomicsOverrides` | | The profile's own value instead of the standard |
| udbytte i forhold til normen | `yieldPct` | | Percent on top of each field's own yield for a crop |
| afgrødekorrektion | `cropCorrection`, `withCropCorrection`, `CROP_CORRECTION_LABEL` | `cropCorrections` | kr/ha added to the dækningsbidrag of one crop alone; minus lowers it. Booked as the cost line "Afgrødekorrektion" under Andet, so no shared price changes |
| ændring i forhold til Standard | `ProfileChange` | | One changed yield, price, quantity or afgrødekorrektion in a profile |
| profilens virkning i en simulering | `SimulationEconomicsEffect`, `simulationEconomicsEffect` | | A profile's change in dækningsbidrag for the crops a simulation grows, weighted by each crop's average area per year |
| Tilpas økonomien til bedriften | the guide, `EconomicsGuidePage` | | Seven steps; step 5, Priser på tværs, holds the cross-crop prices, and step 6, Dækningsbidrag, lists the dækningsbidrag of every crop (`CropsOverview`) and opens a crop for editing |
| sådan er tallene beregnet | breakdown, `BreakdownRow` | | The calculation under a field |

## Soil and calculation

| Danish term | English name in code | API field | Note |
| --- | --- | --- | --- |
| JB-nummer | `soilTypeNumber` | `jbnr`, `jbNr` | JB kept in names like `JB_COLORS` |
| lerprocent | clay percentage, `CLAY_PCT_BY_JB` | | Bilag 2, table 14; gives S in NLES5 |
| perkolationsværdi | percolation value | | P in NLES5, one per runoff category |
| organisk kvælstof i overjorden | organic N in the topsoil | | NT in NLES5 |
| afstrømningskategori | `runoffCategory`, `runoffCategoryUnknown`, `runoffWinterCover` | `afstromningskategori`, `afstromningskategori_ukendt`, `afstromning_vinterdaekke` | |
| efterafgrødens N-fiksering | `catchCropNFixation`, `catchCropNFixationBonus` | `efterafgroede_nfiks`, `efterafgroede_nfiks_bonus` | |
| Fmajs-korrektion | `fmajsApplied`, `fmajsCorrectionFactor`, `fmajsMineralN` | `Fmajs_anvendt`, `Fmajs_korrektionsfaktor`, `Fmajs_mineralsk_n` | Maize after clover grass |
| simulering | `Simulation`, simulation | | |
| scenarie | scenario | | |
| regler | rules, `SimulationRulesPanel`, `FieldRulesCard` | | Limits and locked fields a simulation's optimization must keep |
| simuleringens grundlag | basis, `SimulationBasisCard` | | Editable saved settings used to calculate candidates during optimization |
| beregning | calculation | | |
| årsgennemgang | `YearWalkthrough` | | |

## Kept as they are

- Acronyms: IMK, JB, CVR, DB2, NLES5, NUAR, MARS, EEA.
- NLES5 formula symbols in the calculation detail, such as M, W, MP, WP, NT,
  `L_nuar`, `Fdato_factor`, EEA, EMA, ETS and EPJ. They mirror the model.
- UI text, and the Danish values the backend expects, such as Konventionel,
  Økologisk and crop names.
- Backend URL paths, and registry and MARS tile properties such as
  `kystvand_id`, `jbnr`, `marknr`, `udledningsgraense_kgn_ha`, `kvotegivende`,
  `virkemiddel`, `tilskudsordning` and `areal_ha`. They are read as data.
- localStorage and sessionStorage keys, so stored preferences survive.

## Naming rules

- Units go at the end: `KgN`, `KgNHa`, `Ha`, `Pct`, `PerHa`, `Dkk`.
- Percent values end in `Pct`. Ratios from 0 to 1 have no suffix.
- Routes, DOM ids and anchors are English, for example `/farms/:farmId/about` and `about-access`.
- A new backend field with a Danish name gets an entry in `api/wire.ts` and in
  this glossary in the same commit.
