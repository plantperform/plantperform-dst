# NLES5/NUAR — hvordan udvaskningskategorierne vælges

Dette dokument beskriver **hvad de officielle kilder siger**, at reglerne
skal være — ikke hvordan koden gør det i dag. Det er grundlaget for en
efterfølgende gennemgang af koden, kategori for kategori.

## Kilder

Alle henvisninger i dette dokument er til filer i:
`C:\Users\angj\OneDrive - SEGES Innovation PS\Skrivebord\DE VIGTIGE kvælstof rpoorter\Data - SGAV 14-09-26\`

- **PUMR 2027 kravspec** (`PUMR 2027 kravspec_skema_datastruktur_pr_10_09_2026.xlsx`,
  ark "Tabel A Udledningsberegning") — den officielle felt-for-felt
  formelspecifikation for hele udvasknings-/udledningsberegningen.
  Henvist til som "PUMR, felt A<nr>".
- **Parametre og konstanter** (`Parametre og konstanter_pr_11_09_2026.xlsx`)
  — den autoritative tabel over selve tal-værdierne (λ, η, θ, β, τ, μ, κ, ρ
  m.fl.), som PUMR-specen henviser til som "stamdataordningen 'Konstanter
  og parameterværdier'". Hvor arket og BEK 1231's bilag 2 afviger fra
  NLES5-rapporten (βudb/βf0, βf1, βg1, MP4), følger motoren rapporten; SGAV
  bekræftede 2026-12-17, at bekendtgørelsens tal er forkerte (se afsnittet
  2026-12-11).
- **Afgrødetabel 2027** (`Afgrødetabel2027_07092026_Udkast_3_pr_10_9_2026.xlsx`,
  ark "Afgrødetabel 2027") — kilden til selve kategori-koderne (M/W/MP/WP)
  pr. afgrøde, samt "NUAR ekstrakolonne 1-4"-flagene der styrer
  undtagelsesreglerne.
- **Kvælstoffiksering for almindelige afgrøder til implementering**
  (`Kvælstoffiksering for almindelige afgrøder til implementering_pr_11_09_2026.xlsx`)
  — kilde til N-fikserings-tillæggene (F0/F1/F2/FOx).
- **DCA rapport nr. 163** (Børgesen, C.D. m.fl. 2020, *"NLES5 – An empirical
  model for predicting nitrate leaching from the root zone of agricultural
  land in Denmark"*, Aarhus Universitet), fil:
  `DCArapport Nless5.pdf` i `C:\Users\angj\OneDrive - SEGES Innovation PS\Skrivebord\DE VIGTIGE kvælstof rpoorter\`
  — den oprindelige, videnskabelige NLES5-modelbeskrivelse med præcise
  engelske kategori-definitioner (afsnit 2.4) og de kalibrerede
  parameterværdier (Tabel 3.2-3.3), som PUMR-specen implementerer.

## M — Hovedafgrøde-effekt (λma)

**Kilde:** PUMR, felt A59.

1. Slå forfrugtens (sidste års afgrøde) `NUAR ekstrakolonne 1`-flag op i
   Afgrødetabel 2027.
2. **Hvis** flaget er `1` **og** den nuværende hovedafgrøde selv har en
   værdi i sin egen kolonne `Udv.kat. Hovedafg. Undt. (M)` → brug **den**
   værdi.
3. **Ellers** → slå den nuværende hovedafgrøde op i kolonnen `Udv.kat.
   Hovedafg. (M)` og brug den værdi.
4. λma-tallet for den fundne M-kategori slås op i Parametre og konstanter
   (nøgler `M1`-`M13`).

Det er altså **forfrugten**, der afgør *om* der overhovedet skal ske en
undtagelse — men det er **den nuværende afgrødes egen** undtagelsesværdi,
der bruges, hvis den findes.

## W — Vinterplantedække-effekt (λwa)

**Kilde:** PUMR, felt A60. Et 3-trins hierarki, ikke ét opslag:

1. **Hvis** hovedafgrødens `NUAR ekstrakolonne 1 = 1` **og** det valgte
   vinterplantedække (feltet A32) er én af disse 17 faste koder: `9, 10,
   11, 13, 14, 15, 16, 17, 57, 70, 71, 72, 220, 221, 222, 223, 224` →
   kategorien er **altid W7**, uanset andre opslag.
2. **Ellers, hvis** trin 1 ikke gav W7, **og** hovedafgrødens egen
   `Udv.kat. Vint.plant.d. (W)` ≠ 0 → brug den værdi.
3. **Ellers** → slå det valgte vinterplantedækkes `Udv.kat Vint.plant.d.
   Undt. (W)` op, og brug den værdi.
4. λwa-tallet for den fundne W-kategori slås op i Parametre og konstanter
   (nøgler `W1`-`W8`).

### Hvordan vælger koden W i dag (aftalt 2026-10-09)

Landmanden indberetter selv sit vinterplantedække i PUMR. PlantPerform
giver et automatisk bud ud fra sædskiftet og følger PUMR's rækkefølge ovenfor
(aftalt med Anders). `bridge_v2.py`s `_resolve_w` bruger den første regel,
der giver en værdi:

1. Græs, brak eller frøgræs (`_LANGVARIG_FORFRUGT_KODER`) efterfulgt af
   vintersæd → tabel 7's W7-kolonne (`w_efteraar_efter_graes`). PUMR's trin 1.
2. En kode fra tabel 8 (græs, kløvergræs og frøgræs) med 921 "Bar jord"
   (den tidligere "Jordbearbejdning efterår") som sekundær afgrøde → tabel 8's
   W ved ompløjning (`w_omploejning`, W8). Uden 921 antages græsset at stå
   vinteren over (W6 uden ompløjning, trin 3). Tabel 8 er ny i høringen og
   står ikke i PUMR's A60-tekst. Trinnet skal ligge før trin 3, ellers kan
   W8 aldrig gives.
3. Fast W fra tabel 6 (`w`). PUMR's trin 2. Den slår alt vinterplantedække
   efter afgrøden: majs beholder W3 og kartofler og roer W6 før vintersæd og
   med efterafgrøde, og brak beholder W4.
4. Sekundær afgrøde (udlæg eller efterafgrøde) på positionen → dens tabel
   7-W (`w_efteraar`, fx 968 → W5 og 960-966 → W4) eller `_UDL_W_MAPPING`
   for lookupens egne markører (2000 → W4). Mellemafgrøde (9682/9684) og
   tidlig såning (9683) giver ingen W: efter dem er det den efterfølgende
   vintersæd, der er vinterplantedækket. PUMR's trin 3.
5. Næste års afgrøde har en tabel 7-W → den W, fx vintersæd W1, vinterraps
   W6, græs- eller frøgræsudlæg W6. Afgrøder i tabel 7 antages etableret i
   efteråret (aftalt med Anders). Også PUMR's trin 3, med næste års afgrøde
   som det indberettede vinterplantedække.
6. Ellers W5, som for 922 Stub.

En efterafgrøde udskifter ikke længere W med en reference-W i `engine.py`.
W kommer fra efterafgrødekoden selv (trin 4), og efterafgrødens effekt er
den separate faktor `(1 − EEA·Fdato − EMA − ETS)` i Bilag 2, ligning 1-2.

921 kan vælges efter græs i tabel 8 for alle driftsformer (aftalt med Anders).

Efterafgrødens effekt (EEA) følger §§ 43-44 i den endelige bekendtgørelse
(indarbejdet 2026-12-16, beslutninger brugeren; `_efterafgroede_effekt` i
`bridge_v2.py`):

- **Udlæg i majs** (de seks Fmajs-koder 5, 19, 216, 218, 423, 425 med en
  efterafgrøde): 28 % ved høst til og med 15/9, 19 % ved høst 16.-29/9,
  10 % ved høst 30/9-12/10 og 0 % derefter (§ 43, stk. 3), uafhængigt af
  efterafgrødedatoen og dagsbasis. Høstdatoen er en ny scenarieindstilling
  «Høstdato for majs» (`majs_hoestdato`, standard 16.-29. september, typisk
  for majshelsæd), der gælder alle år med majs og efterafgrøde og kun kan
  redigeres, når et valgt sædskifte har majs. Før: fast 10 % ganget med
  efterafgrødedatoens faktor. 0,15 fra «Parametre og konstanter» bruges
  stadig ikke. Historikken 2024-2026 regner med standardintervallet, som den
  regner med standard-efterafgrødedatoen.
- **Efterafgrøde sået som udlæg** (953, 954, 970): efterafgrødedatoen læses
  som hovedafgrødens høstdato med trappesatserne 45/42/40/33 % (§ 43,
  stk. 2) og aldrig med bilag 8's dagskurve (§ 44, stk. 2), heller ikke når
  dagsbasis er slået til i scenariet.
- **968 og renbestand 950-952**: etableringsdato med trappesats eller, med
  præcisionsteknologi, dagskurven som hidtil.

I sædskiftebiblioteket har 148 majspositioner en efterafgrøde (968, 143 på
216 og 5 på 5); deres effekt går fra 10 % til 19 % med standardintervallet.
I registret 2026 har 4.773 majsmarker (36.857 ha) en indberettet 968.

Frøgræs, der fortsætter efter høst (9680), regnes ikke som
NUAR-efterafgrøde. Det er en almindelig NLES5-afgrøde uden EEA, uden egen W
og WP og uden efterafgrødens forfrugtsværdi. Frøgræs som mellemafgrøde (9684,
§ 55) beholder EMA 20 %.

Målt mod reglen før den supplerende høring (begge på det opdaterede
masterark) ændres W for 302 af 3.578 positioner i sædskiftebiblioteket, især:

- græs og frøgræs før vårafgrøde og majs W8 → W6, nu uden antaget
  ompløjning (216)
- majs, roer og kartofler før vintersæd W1 → W3/W6 (57)
- kartofler med efterafgrøde W3 → W6 (8)

I historikken 2025→2026 ændres 38.389 af 589.485 marker, især:

- vårsæd før græs- eller frøgræsudlæg W5 → W6 (ca. 14.000)
- græs før vårafgrøde W8 → W6 (ca. 14.000)
- majs, roer og kartofler før vintersæd W1 → W3/W6 (ca. 5.000)
- brak før vårafgrøde W8 → W4 (ca. 3.100)

Eksempel, spisekartofler på sandjord: uden vinterdække og før vinterhvede
57,6 kg N/ha, med efterafgrøde 31,7 kg N/ha.

Kartoffeltallene i denne opgørelse gælder høringens W6. Kartoflerne var fra
2/11 til 11/12 på SGAV's W3 og er igen W6 (se opdateringerne nedenfor).

### Opdatering 2026-11-02 — Afgrødetabel 14-10 (Prod vers 2)

SGAV's `Afgrødetabel2027_14_10_2026_Prod_vers_2.xlsx` er kilden, hvor den og den
supplerende høring er uenige (afgjort med Anders 2026-11-02). Størst er
forskellen for kartoflerne 149-156, som igen er M2 (M12 efter græs), W3 og WC2
i stedet for høringens M7, W6 og WC1. `engine.py` tvinger ikke længere M7 for
kartofler. Alle ændrede koder og de bevidste undtagelser står i
`SGAV_PROD_VERS_2_OPDATERING.md`, som følger datazippen.

Det betyder for reglerne ovenfor:

- Trin 3 giver kartofler og majs W3. Grønkorn (701-711) har ikke længere en
  fast W og får W ved trin 4-6, og 921 Bar jord har W3.
- Brak (310, 324, 342, 345) og 127 Lucernefrø har tabel 7-W 4, og 988-994 og
  996 har fast W6.
- `_FORFRUGT_M_OVERRIDE` (M efter græs) har fået kartofler 149-152 og 154-156
  samt 225 Vårrug, helsæd med M12.
- `_MP4_BERETTIGET_KODER` har fået 127 Lucernefrø. 328 står stadig i listen, og
  312, 327 og 328 i `_LANGVARIG_FORFRUGT_KODER`, så en markhistorik med de
  udgåede koder regnes som før. De er fjernet fra hovedafgrødelisten
  (`Hovedafgrøde` = 0).

### Opdatering 2026-12-11 — Endelig bekendtgørelse (BEK 1231 af 3/12-2026)

Bekendtgørelse om udledningsbaseret markregulering for 2027 (BEK nr 1231 af
03/12/2026) er kilden fra 11/12-2026, også hvor den afviger fra Prod vers 2
(afgjort 11/12). Ligning 1-4 og alle parameterværdier er uændrede. Kodetabellerne
i bilag 1, 2, 5 og 6 er rettet i masterarket (ny kolonne `bek_2026_12_aendringer`,
131 celler i 73 koder) og i kodelisterne i `bridge_v2.py`. Alle celleændringer
står i `BEK_2027_ENDELIG_OPDATERING.md`, som følger datazippen.

Det betyder for reglerne ovenfor:

- Kartofler 149-156 er igen M7 uden undtagelse efter græs, fast W6 og WC1
  (tabel 4, 7 og bilag 6); 157 beholder M8/M11 og får WC1. Trin 3 giver
  dermed majs W3 og kartofler W6.
- `_FORFRUGT_M_OVERRIDE` har fået 70-72 vårkorn, efterårssået (M10) og mistet
  kartoflerne, 214, 583 og 921. 583 Juletræer er fast M5.
- `_MP4_BERETTIGET_KODER` har mistet 127 Lucernefrø og brak 324, 328 og 342.
  127 er M13, WP4 og N-fikserende (205 kg N/ha i alle normgrupper).
- Frøgræs 101-118 er MP2 som forfrugt (MP3 er kun græs og kløvergræs);
  116/117 hybridrajgræsfrø er M5 og WP5 som det øvrige frøgræs.
- Græs til udegrise 270/287 er almindeligt græs: M4, fast W6, WC1.
- Tabel 6: 970 Øvrige udlæg er W4 (også i `_UDL_W_MAPPING`); 423-425, 440,
  547 og 548 har fået W som vinterplantedække; W8 ved ompløjning er flyttet
  fra 121/125/126 og 943-946 til 482/483/485 og 596-598.
- Udtagning og natur: 316-322, 326, 327, 903, 907 og 920 er WP5; 316, 317,
  326, 327, 361, 903 og 907 er MP2; 311 skovrejsning er WC2. 921 Bar jord
  står under WP5 i tabel 9 og følges (også i `_UDL_WP_MAPPING`), selv om
  tabel 8 definerer WP2 som bar jord.
- Bilag 5: 424/426 ærter og bønner til konsum har N-fiksering som 30 Ærter,
  og 274's normgruppe 2 er 212 som de øvrige grupper.
- Bilag 1: 318 er kvotegivende. Grøntsagerne (400-serien m.fl.) er Nej i
  bilag 1 og ude af tabel 4, 6, 7 og 9, men står stadig i tabel 11 (MP4) og
  bilag 6; masterarket beholder Ja og M11 efter aftale med Anders (ingen
  koder slettes).

Konstanterne (gennemgået 2026-12-16, afgjort 2026-12-17): motoren bruger
NLES5-rapportens tabel 3.2 og 3.3 (DCA rapport 163) hele vejen. Bilag 2 og
SGAV's ark «Parametre og konstanter» afviger fra rapporten fire steder, og
SGAV bekræftede 2026-12-17, at bekendtgørelsens tal er forkerte, og at
rapportens skal bruges; `test_nles5_n_input.py` låser dem:

- βudb og βf0 er byttet om i tabel 12 og arket (0,016314 og 0,038245) i
  forhold til rapporten (βudb 0,038245, βf0 0,016314). Med rapportens
  fordeling udvasker kvælstof fikseret af afgrøden mindre pr. kg end
  mineralsk N, afsætning fra græssende dyr mere. MNudb er altid 0 i appen,
  så kun βf0 har virkning: N-fikserende hovedafgrøder og FOx-tillægget
  udvasker 2–20 kg N/ha mindre end med tabel 12's tal (662 af bibliotekets
  3.578 positioner i 267 sædskifter; median −2,3 kg N/ha på JB1 og −1,0 på
  JB6, størst for hestebønner). Fulgt i motoren fra 2026-12-16.
- βf1 for N-fikseringen fra forfrugt og forforfrugt, (F1+F2)/2, er 0,025499
  i tabel 12 (høring og endelig) og 0,0265 i arket; rapporten har 0,026499
  (samme estimat og SE som βm1). Tabel 12's tal ville give 0,05–0,55 kg N/ha
  lavere udvaskning efter ærter, hestebønner, kløvergræs eller lucerne (950
  positioner, median −0,1); forskellen mellem arket og rapporten er under
  0,001 kg N/ha.
- βg1 for (G1+G2)/2 er 0,0265 i tabel 12 (mærket βm1 dér) og arket;
  rapporten dækker organisk N fra de to foregående år med βm1 = 0,026499.
- MP4 (afgrøde efter græs) er 1,166 i tabel 10, 1,16 i arket og 1,160 i
  rapportens tabel 3.3; forskellen er under 0,02 kg N/ha (vårbyg efter græs
  −0,016 på JB1, −0,009 på JB6).

Alle øvrige konstanter (βt, βCS, βCA, βm1, βg0, θ2, ζ, τ, μ, κ, ρ, δ/ν,
M1–M13, W1–W8, WP1–WP10) er ens i rapport, ark og bilag 2.

Bevidst ikke indarbejdet (besluttet 2026-12-17):

- § 28, stk. 2, hvor den tildelte kvælstofmængde i planperioden ganges med
  0,3 for hestegødning, hjortegødning, strudse-, emu- og chinchillagødning,
  biokul, komposteret husdyrgødning fra fællesanlæg, have- og parkaffald,
  komposteret husholdningsaffald og kompost (2025/2026 er rå summer uden
  faktor, stk. 3). Appen har én organisk gødning pr. simulering uden
  typeliste, og registerhistorikken kender ingen typer; typerne er sjældne på
  planteavl. En simulering, der skal efterligne en af de ti typer, regner
  derfor hele den tildelte N med og viser for høj udvaskning fra den gødning.
  SGAV's mail 21/12-2026 bekræfter, at UGR fra 1/2-2027 regner med faktoren
  («korrektionsfaktor 0,3 for visse gødningstyper med lavt mineralsk
  indhold»); udeladelsen er fastholdt 2026-12-22.
- §§ 16-23, basisudvaskningsgrænsen. Bedriftens udvaskning (ligning 2, før
  retention) fra markerne med en etårig afgrøde uden kvælstofoptagelse om
  efteråret (bilag 4, tabel 1: 99 koder med korn, bælgsæd, raps, majs og
  frilandsgrøntsager; ikke græs, frøgræs, kartofler eller brak) må ikke
  overstige basisudvaskningen reduceret med 4,8 %. Basisudvaskningen er de
  samme marker regnet med vinterplantedække 0, handelsgødning til
  hovedafgrødens norm for jordbundstypen (bilag 3, tabel 1) og uden
  virkemidler, ud fra markplanens markkort og hovedafgrøde. Bedrifter med
  under 10 ha bilag 4-areal er undtaget, og op til 10 % af forskellen kan
  skubbes til næste planperiode, ikke to perioder i træk (§ 17). Appen regner
  hverken en basisudvaskning pr. mark og år eller en bedriftsgrænse, og
  optimeringen kender kun udledningskvoten pr. kystvandopland. Det ville kræve
  en ekstra evaluering pr. mark og år (W = 0, ingen efterafgrøde, MNCS = norm,
  G0 = 0, ingen virkemidler), en bilag 4-markering af afgrøderne
  (masterarkets Grund6Procent dækker 97 koder og afviger i seks: bilag 4 har
  426, 430, 431 og 432 med, men ikke 70 og 661) og en ny begrænsning i
  optimeringen. Bedrifter uden efterafgrøder eller andre virkemidler på
  kornarealet vil typisk overskride grænsen, så en plan kan overholde kvoten i
  appen og alligevel bryde §§ 16-23.

Udestående fra den endelige bekendtgørelse er alene SGAV's svar om
udløserkoderne for græs, kløvergræs, frøgræs og brak i tabel 4, 6, 9 og 11
(spurgt 2026-12-16; se WP9/WP10 og opdateringen 2026-12-22 nedenfor). WP9/WP10
fra tabel 9 og efterafgrødens effekt efter høstdato (§§ 43-44) er indarbejdet
2026-12-16 (se opdateringen under WP og afsnittet om EEA under W).

### Opdatering 2026-12-22 — SGAV's levering 21/12-2026

SGAV sendte 21/12 det grundlag, der også bruges i UGR fra 1/2-2027: ny PUMR
2027 Tabel A, besluttræet «Inddelingstabel for udvaskningskategorier UGR
07dec26» og stamdatatabellen Afgrødetabel 2027 (11/12). Mailen varsler, at
UGR desuden får korrektionsfaktoren 0,3 (§ 28, stk. 2), WP9/WP10 og en
redigerbar JB-type; UGR-kravspecen følger i januar. Sammenholdt med motoren
(spørgsmål og rettelser er sendt til SGAV; beslutninger brugeren 2026-12-22):

- **WP i PUMR 2027** sættes kun fra det nye felt A84 «Vinterplantedække 2026»
  (landmandens valgte kode med WP1-WP8) eller 7,2595, og Tabel A har ingen
  WP9/WP10. Motoren beholder sædskiftereglen med WP9/WP10 (tabel 9), som også
  er UGR's retning; SGAV er spurgt, hvordan UGR udløser dem.
- **W8** kommer hos SGAV fra en ny «Ompløjningsindikator» (A83, tjekboks) på
  koder med «NUAR ekstrakolonne 4» = 1, når vinterplantedækket er samme kode
  som hovedafgrøden; W8 er første trin i A60. Motoren beholder 921 Bar jord
  som signal på tabel 8's koder. SGAV's lister er indbyrdes uens (62 koder i
  ekstrakolonne 4 med 125 Bederoefrø, 72 i arket «W6 W8»); SGAV er spurgt.
  «Bar jord kun for økologer» bortfalder hos SGAV, som motoren altid har
  tilladt det.
- **W7** udløses hos SGAV af «NUAR ekstrakolonne 3» = 1 (25 koder inkl. 35,
  235 og 706-711). Motoren bliver ved tabel 7's W7-kolonne (17 koder); SGAV
  er spurgt.
- **Frøgræs** som forfrugt til WP9 er ekstrakolonne 3 = 3: 101-118, 120
  Kløverfrø, 126 og 127 Lucernefrø. 120 og 127 er føjet til `_FROEGRAES_KODER`
  og er dermed ikke længere «vårsåede» (117 koder); græs før kløver- eller
  lucernefrø er WP3. SGAV's egen «vårsået»-liste (ekstrakolonne 3 = 4) har kun
  43 koder uden bælgsæd, vårraps, kartofler, roer og grøntsager; motorens
  definition beholdes, til SGAV svarer.
- **Stamdata 11/12 er ikke ført ajour efter bekendtgørelsen** for 583 (M2 og
  M12 efter græs), 214 og 921 (M12 efter græs), 127/324/342 (MP4), 970 (W5
  som vinterplantedække), 423/425/440/424/547/548 (ingen W som
  vinterplantedække), 311 (WC1), 920 (WP3) og N-fikseringsarket (424/426/127
  mangler, 274 normgruppe 2 = 121). Motoren følger bekendtgørelsen; listen er
  sendt til SGAV som rettelser.
- **Masterarket rettet:** 25 Sojabønner har ingen fast W (tabel 7 og SGAV er
  enige; W6 stammede fra Prod vers 2), 270/287 er W6 som vinterplantedække
  (var 3), 342 Bestøverbrak er ikke hovedafgrøde (Anders' mail 1/12 til SGAV).
- Parametre og konstanter, Kvælstoffiksering og Fordeling af gødning er
  uændrede siden september.

## MP — Forfrugt-effekt (ηmp)

**Kilde:** PUMR, felt A61.

1. Slå **forforfrugtens** (afgrøden for to år siden) `NUAR ekstrakolonne 1`-
   flag op i Afgrødetabel 2027.
2. **Hvis** flaget er `1` **og** forfrugten selv har en værdi i sin egen
   kolonne `Udv.kat. Forfrugt Undt. (MP)` → brug **den** værdi.
   (Specens egen tekst skriver her ved en tilsyneladende tastefejl "Udv.kat.
   Hovedafg. Undt. (M)" som betingelse — men den efterfølgende handling
   bruger utvetydigt MP-undtagelseskolonnen, så det er den, der er lagt til
   grund her.)
3. **Ellers** → slå forfrugten op i kolonnen `Udv.kat. Forfrugt (MP)` og
   brug den værdi.
4. ηmp-tallet for den fundne MP-kategori slås op i Parametre og konstanter
   (nøgler `MP1`-`MP4`).

**Vigtig forskel fra M:** betingelsen i trin 1 kigger to år tilbage
(forforfrugten), ikke ét år tilbage (forfrugten) som for M.

## WP — Vinterplantedække efter forfrugt (ηwp)

**Kilde:** DCA rapport nr. 163 (Børgesen et al. 2020, *"NLES5 – An empirical
model for predicting nitrate leaching from the root zone of agricultural
land in Denmark"*), afsnit 2.4 og Tabel 3.3 — den oprindelige videnskabelige
NLES5-modelbeskrivelse, som PUMR-specen implementerer. Suppleret af PUMR,
felt A62 (2027-databegrænsningen) og Parametre og konstanter.

### Tidsmæssig placering (rapportens Figur 2.2)

WP er **ikke** forforfrugten. Det er vinterdækket i perioden lige efter
forfrugten og lige før den nuværende hovedafgrøde — altså **ét år
tilbage**, præcis som W, blot forskudt ét trin i sædskiftet:

```
Forrige hovedafgrøde (forfrugt) → Forrige vinterdække (WP)
   → Hovedafgrøde → Vinterdække (W, selve udvaskningsåret)
```

### De 10 kategorier (rapportens egne definitioner, s. 24-25)

- **WP1** Vintersæd — vintersæd der *ikke* følger græs/kløvergræs (se WP9/WP10)
- **WP2** Bar jord — efter en høstet afgrøde i efteråret, ingen vintersæd/raps etableret
- **WP3** Græs, kløvergræs eller lupin — forfrugten selv var græs/kløvergræs/lupin og **fortsætter** ind i det følgende år (endnu ikke pløjet)
- **WP4** Efterafgrøder
- **WP5** Frøgræs og brak
- **WP6** Roer og hamp — sildigt høstede afgrøder, der udelukker efterafgrøder
- **WP7** Bar jord efter majs eller kartofler
- **WP8** Vinterraps — sået i det forrige efterår
- **WP9** Bar jord eller vintersæd, hvor forfrugten (græs/kløvergræs) blev pløjet om **foråret**
- **WP10** Bar jord eller vintersæd, hvor forfrugten (græs/kløvergræs) blev pløjet om **efteråret** (før 1. november)

### Beregningsflow — kun ét år tilbage (N-1), intet N-2-opslag

**Trin 1** — hvad stod der i WP-vinduet (vinteren mellem forfrugt og beregningsår)?
- Vinterraps → **WP8**
- Frøgræs/brak → **WP5**
- Efterafgrøde → **WP4**
- Roer/hamp → **WP6**
- Græs/kløvergræs, der *stadig* står (ikke pløjet endnu) → **WP3**
- Bar jord eller vintersæd → gå til trin 2

**Trin 2** (kun relevant ved bar jord/vintersæd) — hvad **var forfrugten selv** (år N-1)?
- Majs eller kartofler → **WP7**
- Græs/kløvergræs, pløjet om **foråret** → **WP9**
- Græs/kløvergræs, pløjet om **efteråret** (før 1. nov.) → **WP10**
- Andet → direkte aflæsning fra trin 1: bar jord → **WP2**, vintersæd → **WP1**

Bemærk: det er **MP**, der kigger to år tilbage (forforfrugten) — ikke WP.
WP9/WP10's "ompløjning" refererer til forfrugtens egen afslutning, ikke en
tidligere begivenhed.

### ηwp-parameterværdier (Tabel 3.3, s. 41)

| Kategori | ηwp | SE |
| --- | --- | --- |
| WP1 (reference) | 0 | — |
| WP2 | 9,704 | 2,864 |
| WP3 | 10,601 | 3,447 |
| WP4 | 9,354 | 2,902 |
| WP5 | 13,241 | 5,101 |
| WP6 | 5,483 | 3,094 |
| WP7 | -1,572 | 2,963 |
| WP8 | 7,413 | 0,000 |
| WP9 | 7,396 | 7,976 |
| WP10 | 10,975 | 9,318 |

Disse tal stammer fra selve NLES5-kalibreringen — samme kilde som de
allerede bekræftede `M_p`- og `W_p`-tabeller i `engine.py` (og de matcher
dem: fx W7=-1,049 og M11=19,524 er identiske med det, der allerede står i
koden). De er **ikke** det samme som den flade 2027-konstant på 7,2595
(se nedenfor) — modellen har et fuldt kategorisystem, konstanten er en
administrativ nødløsning for netop 2027.

### 2027-databegrænsningen (afløst 2026-10-08, se den supplerende høring nedenfor)

PUMR, felt A62, forklarer at oplysningen "hvilket vinterplantedække lå der
i forfrugtens efterår" ikke findes i nogen dansk indberetning før 2028.
Modellen selv **har** altså et fuldt kategorisystem med rigtige
ηwp-værdier (ovenfor) — det er **data til opslaget**, der mangler for 2027,
ikke en mangel i selve NLES5-definitionen af WP. Derfor bruges i stedet én
fast konstant (7,2595) for alle afgrøder, kun for 2027:

> "Vinterplantedække efter forfrugt er ikke en oplysning der findes i nogen
> indberetninger før i 2028. [...] **Udvikling til næste år:** Der vil blive
> opsat en kolonne i afgrødetabellen til at angive de forskellige
> udvaskningskategorier. Men der vil ikke kunne laves et korrekt opslag, pga.
> den manglende afgrødekode. Der kan også fremstilles en værdiliste i
> stamdatatabellen, men vi kan vælge at vente til næste implementering?"

Planen for 2028 og frem er stadig eksplicit uafklaret i selve PUMR-teksten
(spørgsmålstegnet i "...vi kan vælge at vente til næste implementering?").

> Brugerens forbehold (2026-09-24): 2027-fastværdien "kan muligvis stadig
> blive lavet om" — skal behandles som en årstals-betinget regel, ikke en
> permanent erstatning af det rigtige kategori-opslag ovenfor.

### Opdatering 2026-09-25 — reelle per-afgrødekode WP-værdier (trin 1)

Brugeren har leveret en tabel med WP-kategorier for **133 af de 362
afgrødekoder** — og den stemmer nu fuldstændig overens med trin 1 ovenfor:
den klassificerer, hvilken WP-kategori hver afgrøde repræsenterer, **hvis
den optræder i WP-vinduet** (fx kode 9 Vinterspelt → WP1 vintersæd, kode
101 Rajgræsfrø → WP5 frøgræs, kode 591 Lavskov → WP3, kode 950-954
efterafgrøde-koder → WP4). Det er altså den statiske del af trin 1 — ikke
trin 2's forfrugt-ompløjningslogik, som kræver sædskifte-data i stedet for
en fast tabel.

Værdierne er lagt ind i `nuar_wp`-kolonnen i masterarket
(`Afgroedetabel2027_master.csv`) og genindlæst i databasen (`nuar_kode.wp`)
**i stedet for** WP11-placeholderen, for netop disse 133 koder. De
resterende 229 koder står fortsat på WP11 (uændret placeholder — ingen
kilde har endnu givet en værdi for dem).

### Opdatering 2026-10-08 — supplerende høring (7. okt. 2026)

Den supplerende høring erstatter den faste 2027-værdi: vinterplantedække
til forfrugt følger nu Bilag 2, tabel 9 (kategorierne WP1-WP8 med samme
ηwp som ovenfor) og tabel 10 (inddelingsmodel pr. afgrødekode). 7,2595
bruges kun, når virksomheden ikke indberetter sit vinterplantedække for
2026 (udkast til regnskabsbekendtgørelsen, § 12, stk. 4).

Tabel 10 dækker 260 koder, og `nuar_wp` er udfyldt fra den: 129 koder
ændret, heraf 235 WP3 → WP1 og 328 WP3 → WP5, resten fra WP11. Koder uden
for tabellen beholder WP11 og dermed 7,2595. WP9/WP10 findes ikke i
bekendtgørelsens tabel 9.

### Opdatering 2026-12-16 — WP9/WP10 fra tabel 9's nye kolonner

Den endelige bekendtgørelse (BEK 1231 af 3/12-2026) giver tabel 9 to nye
kolonner og tabel 8 to nye kategorier: WP9 «Vintersæd efter ompløjning af
græs eller frøgræs» (7,396) og WP10 «Græs ompløjet forud for en vårsået
afgrøde» (10,975). Kolonne 4, «når forfrugten er græs eller frøgræs, og
hovedafgrøden er en vintersæd», står med WP9 på de 25 vintersædsrækker
(9-17, 35, 57, 70-72, 220-224, 235, 706-711). Kolonne 5, «når forfrugten er
græs, og hovedafgrøden er en vårsået afgrøde», står med WP10 på 50
græsrækker: de 43 WP3-græskoder (inkl. 270 og 299), udtagning 312, 316,
326-328 (WP5) og 271/361 (WP2). De 50 koder er SGAV's 69-kodeliste (M12/
MP4/W7) uden frøgræs (101-118, 126) og brak (310, 345), plus 270 og 299 -
tabel 9 skelner altså mellem græs, frøgræs og brak, hvor tabel 4, 6 og 11
slår dem sammen. Beslutninger (brugeren, 2026-12-16):

1. **WP9's forfrugter** er de 50 græskoder plus frøgræs 101-118 og 126;
   brak udløser ikke WP9 (brak → vintersæd bliver WP1). Foreløbigt: SGAV er
   spurgt, hvilke koder der udløser kolonnerne i tabel 4, 6, 9 og 11.
   Udvidet 2026-12-22 med 120 Kløverfrø og 127 Lucernefrø efter SGAV's
   stamdata («NUAR ekstrakolonne 3» = 3).
2. **«Vårsået afgrøde»** er enhver hovedafgrøde, der hverken er
   efterårssået (WP9-listen og vinterraps), græs/frøgræs/brak (M4-M6,
   brak-flaget, frøgræslisten) eller permanent (`er_permanent_afgroede`):
   119 koder, fra 2026-12-22 117, da 120 Kløverfrø og 127 Lucernefrø tæller
   som frøgræs. Arkets «Normal såmåned» (`afgroede.saamaaned`) bekræfter 115
   af dem; 162 (måned 0) og 180 Gul sennep (måned 9) er vårsåede efter deres
   M. Græs → græs/brak/frøgræs/permanent kultur bliver WP3, græs → vinterraps
   WP8.
3. **En sekundær 9xx-kode på forfrugten vinder** som i SGAV's skema, hvor
   det indberettede vinterplantedække slås op i tabel 9: græs + 921 Bar jord
   → vårsæd er WP5, græs + efterafgrøde er WP4. Undtagelsen er vintersæd
   efter græs/frøgræs, hvor den såede afgrøde er det dække, landmanden ville
   indberette: græs + 921 → vinterhvede er WP9 (før WP5), som W7 vinder over
   W8 i W-reglen. Biblioteket har ingen sekundær afgrøde på græs, og 921
   bruges kun på korn, raps og lupin før en vårafgrøde, så valget rammer kun
   brugernes egne sædskifter.
4. **Listerne bor i koden** (`_WP9_VINTERSAED_KODER`, `_WP10_GRAES_KODER`,
   `_FROEGRAES_KODER` i `bridge_v2.py`) og spejles af to
   dokumentationskolonner i masterarket (`nuar_wp_undtagelse_vintersaed`,
   `nuar_wp_undtagelse_graes`, ikke indlæst), som en test holder op mod
   listerne.

Virkning (kg N/ha, 120 kg N, JB1 / JB6): græs → vinterhvede 41,1 / 19,8 →
59,3 / 29,4 (WP1 → WP9); frøgræs → vinterhvede 46,2 / 22,5 → 65,1 / 32,5;
græs → vårbyg 64,6 / 36,6 → 65,6 / 37,2 (WP3 → WP10); græs → majshelsæd
147,4 / 101,7 → 148,8 / 102,6. I sædskiftebiblioteket flytter 12 græs- og
120 frøgræspositioner før vintersæd til WP9 og 185 græspositioner før en
vårafgrøde til WP10.

### Hvordan vælger koden WP i dag (uafhængigt af kilderne ovenfor)

Dette er ikke hentet fra en kilde, men en beskrivelse af den faktiske kode,
som en del af den efterfølgende kode-gennemgang — kun for WP, efter aftale.

Aftalt med brugeren 2026-10-02, udvidet med WP9/WP10 2026-12-16.
`bridge_v2.py`s `_resolve_wp` går igennem seks trin og bruger det første,
der giver en kategori:

1. **Vintersæd efter græs eller frøgræs**: hovedafgrøden står i tabel 9's
   WP9-kolonne (`_WP9_VINTERSAED_KODER`), og forfrugten er en af de 50
   græskoder eller frøgræs (`_WP9_FORFRUGT_KODER`) → WP9, uanset forfrugtens
   sekundære afgrøde.
2. **Sekundær afgrøde året før** (`prev_udlaeg_kode`) → dens WP fra
   afgrødetabellen. Har tabellen ingen WP1-10 for koden (lookupens egne
   markører som 2000, og 960-966 der står på WP11), bruges
   `_UDL_WP_MAPPING`. Mellemafgrøde (9682/9684) og tidlig såning (9683) er
   virkemidler og ikke vinterplantedække. De giver ingen WP og går videre,
   så den efterårssåede afgrøde efter dem afgør WP (trin 3), ligesom den
   afgør W (aftalt med Anders 2026-10-09; § 55, stk. 1, nr. 2, og PUMR's
   beslutningstræ: "Mellemafgrøder = W1"). Det flytter 146 positioner i
   sædskiftebiblioteket fra WP4 til WP1 og 4 fra WP4 til WP8 (vinterraps).
3. **Beregningsårets hovedafgrøde er sået om efteråret** (WP1 eller WP8 i
   tabellen) → WP1 hhv. WP8. Tabellens WP1/WP8 beskriver en afgrøde, der
   selv står i vinteren før sit eget høstår, ikke vinteren efter. Har
   afgrøden ingen WP-kategori i tabellen, afgør dens M i stedet: M1 → WP1,
   M9 → WP8. Tabel 10 giver også WP1/WP8 til fire vårsåede koder (23 Rybs,
   35, 180 Gul sennep og 182, alle M13), fordi de kan indberettes som
   vinterplantedække; et M uden for M1/M9 tilsidesætter derfor tabellens
   WP1/WP8.
4. **Græs pløjet før en vårsået afgrøde**: forfrugten står i tabel 9's
   WP10-kolonne (`_WP10_GRAES_KODER`), og hovedafgrøden er vårsået
   (`_er_vaarsaaet`: hverken M4-M6, brak, frøgræs eller permanent) → WP10.
5. **Hovedafgrøden året før står hen over vinteren** (WP3, WP5 eller WP6
   i tabellen) → dens WP.
6. **Ellers har jorden været bar**: forfrugten har WP7 i tabellen (majs,
   kartofler, planteskolekulturer, blomsterløg) eller er majs/kartofler →
   WP7, alt andet → WP2.

Kendes forfrugten slet ikke, gives WP11, og `engine.py`s `C_func` bruger
den faste værdi 7,2595 (`WP_FALLBACK`), som den gør for enhver WP uden for
WP1-10.

## Udlægskode — sekundær afgrøde og pseudo-koder (2026-09-28)

`udlaeg_kode` (sekundær afgrøde på samme position som hovedafgrøden,
`RotationYear.udlaeg_kode`) bruges af både `_resolve_w` (W trin, denne
positions egen udlæg) og `_resolve_wp` (WP trin 2, forrige positions
udlæg). Feltet indeholder i dag en blanding af **rigtige** Afgrødetabel-
koder og **6 syntetiske virkemiddel-markører**, portet fra det gamle
`streamlit_app.py`, som ikke findes i Afgrødetabellen:

| Kode | Betydning | Status |
| --- | --- | --- |
| `3000` | Jordbearbejdning efterår | **Konverteret** til rigtig kode `921` Bar jord i kildefilen (`Ny_sædskifte_lookup_sammenlagt.csv`) — bekræftet 1:1, ingen tvetydighed |
| `9682`/`9684` | Mellemafgrøde (evt. "e. frøgræs") | Bevidst **ikke** konverteret — dækker mange forskellige rigtige hovedafgrøder (`ME - mellemafgroeder`-flaget, 173 koder), ingen enkelt rigtig kode kan substituere uden at opfinde data |
| `9683` | Tidlig såning | Samme begrundelse — `ME - tidlig saaning`, 220 koder |
| `9680` | Efterafgrøde e. frøgræs | Samme begrundelse |
| `2000` | Udlæg til frø | Samme begrundelse (`N_udlaeg`-flaget, 74 koder) |
| `0` | Intet udlæg | Triviel, ingen ændring nødvendig |

De 5 tilbageværende markører er allerede anerkendt af koden selv som deres
egen kategori (`bridge_v2.py`s `_MELLEMAFGROEDE_UDLAEG_KODER`,
`_TIDLIG_SAANING_UDLAEG_KODER`), med scenarie-niveau til/fra-knapper — de
er altså ikke fejlagtige i praksis, blot et andet kode-navnerum end
Afgrødetabellens rigtige afgrødekoder. At tvinge dem om til en rigtig
afgrødekode ville betyde at gætte en afgrøde, der ikke er registreret
nogen steder i kilden (brugerens beslutning, 2026-09-28).

**Kendte, ikke-håndhævede regler (opfølgning, udestår):** PUMR, Tabel A
Udledningsberegning, felt A32 "Vinterplantedække" og A77 "Virkemiddel" —
vores `/udlaeg-koder`-endpoint tilbyder i dag en flad liste uden nogen af
disse betingede indsnævringer:

- **Bar jord (921) kun for økologer**: *"Skemavalidering: Kun økologer må
  have lov til at vælge afgrødekoden for Bar jord kode 921. Feltet er
  obligatorisk at udfylde."* Endpointet tilbyder i dag `921` til alle
  driftsformer.
- **Efterafgrøde-undertypen indsnævres, når A77 "Virkemiddel" = "Efterafgrøder"**
  (0): kun disse 6 rigtige koder må vælges: `950, 951, 952, 968, 953, 954`
  ("Efterafgrøde type"). Yderligere indsnævring inden for de 6:
  - Majs som hovedafgrøde (`5, 19, 216, 218, 423, 425` — samme liste som
    `_FMAJS_HOVEDAFGRODE_KODER`): kun `953`/`954` må vælges.
  - Hovedafgrøde med `Grund6Procent = 1` i Afgrødetabellen: alle 6 koder må
    vælges.
  - Hovedafgrøde med `Grund6Procent = 0`: kun `950, 951, 952, 968` må
    vælges (ikke `953`/`954`).
- **Nulstillingsregel**: *"Hvis der allerede var valgt 954 eller 953 når
  hovedafgrøde ændres til andet end korn/majs skal data i feltet være tomt
  igen"* — skifter brugeren hovedafgrøde væk fra korn/majs, og der tidligere
  var valgt `953`/`954` som efterafgrøde-type, skal feltet ryddes
  automatisk.
- Uden for "Efterafgrøder"-virkemidlet (dvs. Ingen/Mellemafgrøder/Tidlig
  såning) er A32 tilsyneladende ikke underlagt denne indsnævring — det
  forklarer nok, hvorfor bredere koder som 943-946/960-966/970
  (kløvergræs-udlæg) også er gyldige data i kilden uden for
  efterafgrøde-virkemidlet.

(Den automatiske såfrist-udfyldning — "20. august", eller "05. oktober" for
majs, når `953`/`954` vælges — er bevidst **ikke** taget med her endnu;
venter til senere.)

### Hvornår er mellemafgrøde og tidlig såning tilladt (aftalt 2026-10-09)

Mellemafgrøde (9682/9684) og tidlig såning (9683) er virkemidler og ikke
vinterplantedække. `virkemidler.virkemiddel_tilladt` tillader dem kun, når
begge betingelser er opfyldt:

1. Hovedafgrøden har et ikke-nul i afgrødetabellens `ME - mellemafgroeder`
   hhv. `ME - tidlig saaning` (DB-kolonnerne `mellemafgroede_mulig` og
   `tidlig_saaning_mulig`, migration 20261009_0002). Kolonnerne angiver
   afgrøden **før** virkemidlet. `ME - tidlig saaning` har værdien 2 for ti
   kløvergræskoder; den tæller som tilladt.
2. Næste års afgrøde står på listen i PUMR's beslutningstræ (ark W) over den
   vintersæd, der må stå på marken ved virkemidlet: 10, 11, 13-17, 57,
   70-72, 220-224. Vinterraps er ikke med (§ 55, stk. 1, nr. 2).

Et virkemiddel, der ikke er tilladt, fjernes i `candidate_evaluator` før
beregningen, også efter en manuel rettelse. Det giver ingen effekt, ingen
etableringsomkostning og vises ikke. Vælgeren i "Rediger manuelt" tilbyder
kun de tilladte (`/udlaeg-koder` får `naeste_afgrode_kode`).
`ME - fleraarige energiafgroeder` og `ME - braklagte arealer` hører til de
gamle alternativer til målrettede efterafgrøder og bruges ikke.

**Sædskiftelookuppen rettet 2026-10-09** (`Ny_sædskifte_lookup_sammenlagt.csv`,
backup i `Legacy data/…BACKUP-before-virkemiddel-2026-10-09.csv`). 56 rækker
brød reglen:

- 51 rækker havde mellemafgrøde (efter frøgræs) eller tidlig såning før
  vårbyg på en konventionel rotation. Vårbyggen er lavet om til 70 "Vårbyg,
  efterårssået".
- I 4 rækker stod mellemafgrøde før vinterraps, og i 1 økologisk række stod
  tidlig såning før vårbyg. Her er virkemidlet fjernet.

70-72 har ingen egne rækker i budgetkalkulerne og prissættes derfor som
vårbyg, vårhvede og vårhavre (`db_calculator._KALKULE_KODE`). 70 og 72 følger
vårsædens udbytterespons. De har ingen økologiske normer.

**Sædskiftelookuppen rettet 2026-12-17** (backup i
`Legacy data/…BACKUP-before-majs-954-2026-12-17.csv`). Efterafgrøden efter
majs stod som `968`, som skemaet ikke tillader efter majs (kun `953`/`954`, se
ovenfor). De 118 positioner (114 på 216 Majshelsæd, 4 på 5 Majs til modenhed)
er nu `954` "Efterafgr. - Ej kvælstoffikserende som udlæg"; ingen er lagt som
kvælstoffikserende (`953`). Udvaskning, N og dækningsbidrag er uændrede: begge
koder er efterafgrøde (W5, WP4, 21 kg N forfrugtsværdi), majseffekten følger
hovedafgrøden, og `db_calculator._UDL_KOSTKATEGORI` prissætter 950-954 som
`968`. Udgåede numre står ikke i filen og beholder `968`.

Samme felter afklarer også `EEA`/`EMA`/`ETS`-navngivningen i
`bridge_v2.py`: PUMR felt A77 "Virkemiddel" har det officielle 3-vejs-valg
`0 = Efterafgrøder (EEA), 1 = Mellemafgrøder (EMA), 2 = Tidlig såning
(ETS)`.

A82 FOx er krydstjekket mod samme kilde og **bekræftet korrekt** som den
allerede er: *"Hvis afgrødekode i felt A32 (Vinterplantedække) er lig med
afgrødekode 952 eller 953, så indsættes værdien 35."* — matcher
`bridge_v2.py`s `fox = 35.0 if udlaeg_kode in (952, 953) else 0.0` præcist,
ingen ændring nødvendig.

**Rettet fejl (2026-09-29):** `Parametre og konstanter_pr_11_09_2026.xlsx`
(`EffektUdlaegKorn = 0,45`, `EffektUdlaegMajs = 0,15`) bekræfter, at EEA
(efterafgrøde-effekten) er lavere efter majs — men koden havde `0,10` i
stedet for de korrekte `0,15`. Samtidig gjaldt reglen kun for afgrødekode
`216` (Majshelsæd) i koden, mens PUMR (Tabel A, felt A32) selv definerer
"Majs" for netop denne regel som `Praec.goedsk.eff. = 3` i Afgrødetabellen
— bekræftet at være nøjagtig samme 6 koder som `_FMAJS_HOVEDAFGRODE_KODER`
(5, 19, 216, 218, 423, 425), ikke kun 216. Begge dele rettet i
`bridge_v2.py`.

### Historiske efterafgrøder (aftalt 2026-10-12)

Registret ved fra GeoPackage’ens `SekAfg2024`–`SekAfg2026` kun, at marken
havde en pligtig eller målrettet efterafgrøde (968, når efterafgrødemarker
dækker mindst 90 % af marken). `historical_secondary_crop` afgør, hvad den
står for i beregningen:

1. Hovedafgrøden skal have afgrødetabellens `Grund6Procent` (afgrøder, en
   efterafgrøde kan følge). Ellers har marken ingen sekundær afgrøde det år;
   fx pil, poppel, brak og frøgræs, hvor kravet er opfyldt på anden vis.
2. Er næste års afgrøde græs, kløvergræs eller frøgræs (afgrødetabellens
   tabel 8, `W_omploejning`), er græsset etableret efter høst selve
   vinterdækket og har opfyldt kravet, som græsudlægget gør i sædskifterne.
   Marken har ingen sekundær afgrøde og dermed heller ingen
   efterafgrøde-effekt; græsset giver W.
3. Er næste års afgrøde efterårssået (`Normal såmåned` august–november,
   DB-kolonnen `saamaaned`), kan efterafgrøden ikke have stået vinteren over.
   Så er den mellemafgrøde (9682) eller tidlig såning (9683), den første som
   `virkemiddel_tilladt` tillader, eller ingen (fx før vinterraps). Kilden
   siger ikke, hvilken af de to det var, og de giver samme reduktion. Året får
   derfor `mellemafgroede_eller_tidlig_saaning` i udvaskningsdetaljen, og
   historikken viser det som "Mellemafgrøde/tidlig såning", delt på midten i
   begges farver.
4. Ellers står efterafgrøden (968). Er næste års afgrøde ukendt, som 2026 i
   "Aktuel", tæller den også som efterafgrøde.

Historikberegningen (`field_history_evaluator`) sender årets og forrige års
sekundære afgrøde til NLES5 og dækningsbidraget og lægger efterafgrødens
forfrugtsværdi til. Simuleringerne tolker 2026's efterafgrøde mod kandidatens
2027-afgrøde og bruger den som 2027's sekundære afgrøde året før
(`prev_udlaeg_kode`: forfrugtens vinterplantedække og forfrugtsværdi).

## WC — Responsfaktor (θ)

**Kilde:** PUMR, felt A42 (henviser til afgrødetabellens WC-kolonne).

Direkte opslag af hovedafgrødens `Resp.fakt. Hovedafg. (Theta)(WC1/WC2)`.
Ingen undtagelses- eller forfrugt-afhængig mekanik fundet i kilderne.
θ-værdien for WC1 er 1 (ingen effekt); for WC2 slås `theta_2` op i
Parametre og konstanter.

## Øvrige, beslægtede korrektioner (ikke selv udvaskningskategorier)

### FOx — kvælstoffiksering fra efterafgrøde

**Kilde:** PUMR, felt A82.

Hvis vinterplantedækket (felt A32) er afgrødekode **952 eller 953**
("Efterafgr. - Kvælstoffikserende" / "...som udlæg"), tillægges **35 kg
N/ha**. Indgår i N-beregningen (felt A57) som `βf0 · (F0 + FOx)` — dvs.
lagt til F0 før selve β-vægtningen, ikke et selvstændigt led.

### Fmajs — majs-efter-kløvergræs-korrektion

**Kilde:** PUMR, felt A66 + Bilag 2, tabel 1 ("Korrektionsfaktor for majs
efter kløvergræs").

Gælder **kun**, når:
- Hovedafgrøden er én af disse 6 koder: `5, 19, 216, 218, 423, 425`, **og**
- Forfrugten er én af disse 14 koder: `173, 174, 236, 237, 256, 261, 277,
  279, 285, 286, 943, 944, 945, 946`.

Når begge betingelser er opfyldt, ganges det endelige NUAR-resultat
(`NLES5_Beregnet - Virkemiddeleffekt`) med en korrektionsfaktor, slået op i
denne tabel efter **summen** af tilført mineralsk N om foråret, efteråret
og fra udegående dyr (felterne A25+A26+A31 — ikke forårsdelen alene):

| Mineralsk N i alt (kg N/ha) | Korrektionsfaktor |
| --- | --- |
| 0-9 | 0,56 |
| 10-19 | 0,59 |
| 20-29 | 0,61 |
| 30-39 | 0,64 |
| 40-49 | 0,67 |
| 50-59 | 0,69 |
| 60-69 | 0,72 |
| 70-79 | 0,76 |
| 80-89 | 0,78 |
| 90-99 | 0,82 |
| 100-109 | 0,86 |
| 110-119 | 0,91 |
| 120-129 | 0,94 |
| 130-139 | 0,98 |
| 140-149 | 1,02 |
| 150-159 | 1,05 |
| 160-169 | 1,09 |
| 170-179 | 1,13 |
| 180-189 | 1,16 |
| 190-199 | 1,19 |
| 200+ | 1,23 |

### P — afstrømningskategori ved vinterplantedække (aftalt 2026-10-09)

**Kilde:** PUMR, felt A64; Bilag 7, tabel 1.

Hovedafgrøden afgør, hvilken af markens otte P-værdier der bruges
(`nuar_afstromningskategori`). Undtagelsen er de 43 afgrøder med 1 i
"NUAR ekstrakolonne 2" (vårsæd, bælgsæd, helsæd, grønkorn m.fl.). De får
kategori 1 "Vårbyg med udlæg" (`p_afstromningskategori_med_w`), når
vinterplantedækket (felt A32) ikke er 921 Bar jord eller 922 Stub.

`bridge_v2._har_vinterplantedaekke` udleder vinterplantedækket som i W-reglens
trin 4 og 5. Der er vinterplantedække, når positionen har en sekundær afgrøde
(undtagen 921/922), eller når næste års afgrøde står i tabel 7 og dermed
antages etableret i efteråret, fx vintersæd, vinterraps eller græs.
Tidligere skiftede kategorien kun ved en efterafgrøde. Ændringen flytter 553
af 1.196 positioner i sædskiftebiblioteket og ca. 49.600 marker i
historikken (2025 → 2026) fra kategori 3 til 1. Kategori 1's P er i median
ca. 3 % lavere end kategori 3's.

### EPJ — præcisionsgødskning (aftalt 2026-10-09)

**Kilde:** § 57, stk. 1, nr. 1 og stk. 2; PUMR, felt A37 og A81.

Når simuleringen har præcisionsjordbrug slået til, får en position en effekt
på 4 % (`(1 − EPJ)` i virkemiddelleddet) og præcisionsjordbrugets
omkostning, men kun hvis hovedafgrøden er korn eller raps i renbestand.
`virkemidler.praecisionsgoedskning_tilladt` læser det fra afgrødetabellens
`Praec.goedsk.eff.` (DB-kolonnen `praecisionsgoedskning_mulig`, migration
20261009_0003). Det er samme opslag som PUMR's A37: 1 = korn (26 koder,
inkl. helsæd og efterårssået vårsæd), 2 = raps (21, 22). 3 = majs er ikke
med. Tidligere stod der en fast liste med 8 koder. Den nye regel giver 20
koder mere og flytter 152 positioner i sædskiftebiblioteket ind under
virkemidlet.

## Status

Alle fem kategorier (M, W, MP, WP, WC) samt de to beslægtede korrektioner
(FOx, Fmajs) er dokumenteret her og gennemgået og bekræftet sammen med
brugeren (2026-09-25). WP blev undervejs rettet væsentligt efter fund af
DCA rapport nr. 163 (den oprindelige NLES5-videnskabelige kilde), som gav
de præcise kategori-definitioner og de kalibrerede ηwp-værdier. W og WC er
bevidst holdt rent PUMR-baserede uden DCA-rapportens tilføjelser, efter
aftale med brugeren. Kilde-gennemgangen er dermed færdig — næste skridt er
at holde koden op imod dette dokument, kategori for kategori.
