# Indlæsning af register- og referencedata

Denne README beskriver kommandoerne i `pixi run load-registry-data`, som er
defineret i [backend/pixi.toml](../../pixi.toml), og hvilke kildefiler de bruger.

Kør alle kommandoer fra `backend/` med en tilgængelig PostgreSQL/PostGIS-database
og `DATABASE_URL` konfigureret i miljøet eller `backend/.env`.
Kildefilerne ligger under `backend/database/data/raw/` og er git-ignorerede.
Backend’en bruger de indlæste databasetabeller under API-kald.

## Komplet genindlæsning

```bash
pixi run load-registry-data
```

Kommandoen kører migrationer og derefter de elleve loaders i rækkefølgen nedenfor.
Den stopper ved første fejl; hele indlæsningen er ikke én fælles transaktion.

Hvis tunnelen afbrydes, skal den åbnes igen, og samme kommando køres igen.
Gennemførte loaders springes over, og GeoPackage-loaderen fortsætter fra senest
committede batch (standard: 10.000 kildeobjekter). Efter en fuldført indlæsning
starter næste kørsel en ny, komplet genindlæsning.

Brug `--restart` for at starte forfra, fx efter ændringer i kildefilerne, og
`--batch-size 5000` for at ændre batchstørrelsen. Genoptagelse og begge flag
understøttes også af `pixi run load-registry-from-merged-gpkg`. En afbrudt
indlæsning skal genoptages med den kommando, der startede den.

**Genindlæsningen erstatter hele `registry_field` og referencedataene**
(undtagen udgåede sædskifter, se trin 7).
Registeret bruger GeoPackage-filens egne `IMK_ID`, så gemte bedrifter og
scenarier med gamle id’er kan blive forældreløse. Stop backend’en før
indlæsningen, og start den igen, når alle trin er gennemført.

## Aktuelle kommandoer, scripts og kildefiler

Rådatafilernes stier i tabellen er relative til `backend/database/data/raw/`.
Migrationernes stier er relative til `backend/`.

| Trin | Kommando | Script | Kildefiler | Skriver eller genberegner |
| --- | --- | --- | --- | --- |
| 1 | `pixi run db-migrate` | Alembic | `database/alembic.ini` og `database/migrations/versions/*.py` | Anvender alle migrationer, inkl. tabellerne til de efterfølgende loaders. |
| 2 | `pixi run load-registry-from-merged-gpkg` | [load_registry_from_merged_gpkg.py](load_registry_from_merged_gpkg.py) | `V1_1_IMK2026_n604144_gpkg_merged.gpkg`, lag `PlantPerform` | Erstatter `registry_field` med geometri, mark-id’er, afgrødehistorik og de øvrige markdata fra den sammenlagte kilde. Indlæser de historiske efterafgrøder fra `SekAfg<år>`-kolonnerne som `secondary_crop_history`, hvis GeoPackage’en har dem. Sætter `udledningskvote_mark_kgn` til `UdledgrKgNPerHa` × (areal − `Fradragsareal`), afrundet til 2 decimaler (PUMR-kravspec felt A24); fradraget gemmes som `fradragsareal_ha` og er 0, hvis GeoPackage’en ikke har kolonnen. Tilføjer historiske afgrødekoder til `afgroede`. |
| 3 | `pixi run load-kystvandoplande` | [load_kystvandoplande.py](load_kystvandoplande.py) | `ANGJ-data/Marker 24-25-25/Kystvandoplande/Kystvandoplande_VP3_II_2025.shp` samt `.shx`, `.dbf`, `.prj` og `.cpg` med samme filnavn | Opdaterer `registry_field.kystvand_id` efter størst arealoverlap. Navne og kortgrænser kommer fra trin 5a. |
| 4 | `pixi run load-goedningsregioner` | [load_goedningsregioner.py](load_goedningsregioner.py) | Ingen. Kystvandoplandene i hver egn står i scriptet (`KYSTVAND_IDS_BY_EGN_NR`) | Opdaterer `registry_field.goedningsregion` ud fra markens kystvandopland: egn 1 Sjælland, 2 Fyn, 3 Øst og Nordjylland, 4 Vestjylland, 5 Bornholm og 6 Lolland/Falster, som i Bilag 3. Marker uden kystvandopland (fx på småøer uden for oplandskortet), eller i et opland som tabellen ikke nævner, får regionen fra den nærmeste mark, hvis opland står i tabellen. Deres `kystvand_id` ændres ikke. Skal køre efter trin 3. |
| 5 | `pixi run load-mars-projekter` | [load_mars_projekter.py](load_mars_projekter.py) | `ANGJ-data/Marker 24-25-25/Mars_data.gpkg`, lag `marsprojekter_samlet` | Erstatter `mars_projekt` og opdaterer markernes `omlaegningsplan_virkemiddel`, `omlaegningsplan_status` og `in_takeout_plan` efter overlap. |
| 5a | `pixi run load-kystvandopland-graenser` | [load_kystvandopland_graenser.py](load_kystvandopland_graenser.py) | `ANGJ-data/Overlay-kort/Kystvandoplande_VP3_II_2026.shp` samt `.shx`, `.dbf`, `.prj` og `.cpg` med samme filnavn | Erstatter `kystvandopland` med én multipolygon pr. kystvandopland (id, navn og farveklasse `farve_nr`, hvor naboer aldrig deler klasse), som kortet viser som grænser under Lag. Farveklasserne er kopieret ind i `frontend/src/lib/map-coloring.ts` til farvelægningen Vandopland; kopier dem igen efter en ny kildefil. Rører ikke markernes `kystvand_id`. |
| 6 | `pixi run load-historisk-goedningsfordeling` | [load_historisk_goedningsfordeling.py](load_historisk_goedningsfordeling.py) | `ANGJ-data/Historisk_goedningsfordeling_2025_og_2026_bilag3_lookup.csv` | Erstatter `historisk_goedningsfordeling`: mineralsk og organisk N-input pr. region, driftsform, afgrøde og JB-nr. |
| 7 | `pixi run load-saedskifte-lookup` | [load_saedskifte_lookup.py](load_saedskifte_lookup.py) | `ANGJ-data/Ny_sædskifte_lookup_sammenlagt.csv` | Erstatter `saedskifte_category` og sædskifterne i `saedskifte_rotation` for numrene i filen. Numre, der ikke længere står i filen, er udgåede: deres sædskifter bliver liggende uden kategori, så gamle simuleringer stadig virker, og kun de tilbyder dem. Slet rækkerne i `saedskifte_rotation` i hånden for at fjerne et nummer helt. Genstart backend’en og optimeringsworkeren bagefter, da de husker listen. |
| 8 | `pixi run load-afgroeder` | [load_afgroeder.py](load_afgroeder.py) | `ANGJ-data/Afgroedetabel2027_master.csv`; `V1_1_IMK2026_n604144_gpkg_merged.gpkg` bruges også, hvis den findes, til historiske afgrødenavne | Erstatter `afgroede`, `afgroede_norm_lookup` og `afgroede_nfix_lookup`, inkl. NUAR, afstrømningskategorier og permanente afgrødekoder. Læser også historiske koder fra `registry_field.crop_history`. |
| 9 | `pixi run load-oekonomital-afgroedebundet` | [load_oekonomital_afgroedebundet.py](load_oekonomital_afgroedebundet.py) | `ANGJ-data/Oekonomital_afgroedebundet.csv` | Erstatter `salgspris`, `halmudbytte`, `arbejdsmaengde` og `dyrkningsomkostning`. |
| 10 | `pixi run load-oekonomital-generelle-satser` | [load_oekonomital_generelle_satser.py](load_oekonomital_generelle_satser.py) | `ANGJ-data/Oekonomital_generelle_satser.csv` | Erstatter `arbejdssats` og `prisliste`. |
| 11 | `pixi run load-kvotegivende-areal` | [load_kvotegivende_areal.py](load_kvotegivende_areal.py) | `ANGJ-data/Afgroedetabel2027_master.csv` | Opdaterer `registry_field.kvotegivende` ud fra markens 2026-afgrøde og masterens `kvotegivende_areal`, og nulstiller `udledningskvote_mark_kgn` for ikke-kvotegivende arealer (skov, natur, miljøtilsagn). GeoPackage-filens eget flag er tomt for ca. 17.500 marker og mangler nyere afgrødekoder, så trinnet skal køre efter trin 2. |

## Kortdata i GeoPackage’en

Udledningsgrænse, fradragsareal, retention, organisk kvælstof i overjorden
(NT), perkolation (P) og jordbundseffekt (S) i den sammenlagte GeoPackage
beregnes fra de officielle kort efter bekendtgørelsen om udledningsbaseret
markregulering for 2027, og historiske efterafgrøder lægges ind som sekundær
afgrøde. Kør scripts, hver gang GeoPackage’en eller en af kilderne udskiftes,
og før `pixi run load-registry-data`:

```bash
pixi run load-udledningsgraenser
pixi run load-fradragsarealer
pixi run load-retentionskort
pixi run load-nles5-soil-inputs
pixi run load-catch-crop-history
```

Alle scripts overskriver kolonnerne for alle marker direkte i GeoPackage-filen.
Tag en kopi af filen først, hvis de gamle værdier skal kunne genskabes.
Grænsekortet ligger i `ANGJ-data/Udeledningsdata/UMR_2027/` samt `.shx`, `.dbf`,
`.prj` og `.cpg` med samme filnavn. Fradragslagene ligger i
`ANGJ-data/Fradragsarealer/` og retentionslaget i
`ANGJ-data/Udeledningsdata/MiljoeGIS_kvaelstofretention/`.

| Script | Kilde | Skriver |
| --- | --- | --- |
| [load_udledningsgraenser.py](load_udledningsgraenser.py) | `Udledningsgraenser_til_Udledningsbaseret_Markregulering_2027.shp` (ikke det foreløbige `Foreloebige_udledningsgraenser_…`) | `UdledgrKgNPerHa`: arealvægtet gennemsnit af cellernes `Udledgr` over markens overlap, afrundet til 2 decimaler (PUMR-kravspec felt A78). Marker uden overlap får en tom værdi, som indlæses som 0 og giver ingen kvote. Styrelsen udskifter laget uden at skifte filnavn, så noter hentedatoen i scriptets docstring. |
| [load_fradragsarealer.py](load_fradragsarealer.py) | De fem A4-lag i `ANGJ-data/Fradragsarealer/`: `Vandboringer_i_IMK_2026`, `GLM_Soer_2027`, `GLM_Fortidsminder_2027`, `Braemmer_3-metersbraemme_2026` og `Markkrat_2027` (shapefiler fra landbrugsgeodata.fvm.dk) | `Fradragsareal`: det areal i ha af marken, der ligger på lagene, rundet ned til hele hundrededele hektar (100 m²), som SGAV viser det (PUMR-kravspec felt A4); 196 m² giver 0,01 ha. Areal på flere lag tælles én gang, og en mark uden overlap får 0. A6 (øvrige fradrag) og `Fradrag_grundbetaling_2027` indgår ikke. `load-registry-from-merged-gpkg` trækker det fra arealet, når kvoten beregnes. |
| [load_retentionskort.py](load_retentionskort.py) | MiljøGIS-laget `vandprojekter:kvaelstofretention` (WFS `https://wfs2-miljoegis.mim.dk/vandprojekter/ows`, ca. 4,2 mio. polygoner), gemt som GeoPackage med rumligt indeks i `ANGJ-data/Udeledningsdata/MiljoeGIS_kvaelstofretention/kvaelstofretention.gpkg` | `RetTot` i procent: arealvægtet gennemsnit af lagets `ret_tot` (en brøk, ganges med 100) over markens overlap, afrundet til 2 decimaler (§ 13, stk. 3; PUMR-kravspec felt A22). Marker uden overlap får en tom værdi. Laget læses pr. gruppe af marker med bbox, så alle polygoner ikke skal i hukommelsen på én gang. SGAV's retention passer med dette lag, ikke med `Kvaelstofretention_UMR_2027.shp` fra landbrugsgeodata (grove værdier som 60 og 72,9). |
| [load_nles5_soil_inputs.py](load_nles5_soil_inputs.py) | `Organisk kvaelstof i overjorden 2027.shp`, `Afstroemningsvaerdier 2027.shp` | `orgNtopsoil2024` og de otte `P_*`-kolonner: den værdi, der dækker den største del af marken (§ 29, stk. 6 og § 32, stk. 3). Kortenes 0 betyder ingen data og tæller ikke med; en mark helt uden data får en tom værdi og markeres som `banned` ved indlæsning. `S_soil2024`: exp(−0,001849 · lerprocent) for `JB_Kode` efter bilag 2, tabel 14. |
| [load_catch_crop_history.py](load_catch_crop_history.py) | `ANGJ-data/Marker 24-25-25/Efterafgrøde_historik/Efterafgrøder 2024-2026.zip` (markkort med pligtige og målrettede efterafgrøder pr. år) | Tilføjer `SekAfg2024`–`SekAfg2026`: afgrødekode 968, når efterafgrødemarker dækker mindst 90 % af marken, ellers en tom værdi. `load-registry-from-merged-gpkg` indlæser dem som `registry_field.secondary_crop_history`. |
