# Economics modules and simulation recalculation

All endpoints are authenticated and live under `/api/v0`. JSON property names
are camelCase. Modules are independent of farms and can be reused across farms.

## Modules

| Method | Path | Request / response |
| --- | --- | --- |
| GET | `/economics-modules` | Standard plus all modules visible to the caller |
| POST | `/economics-modules` | `{name, overrides?}`; returns module, HTTP 201 |
| GET | `/economics-modules/{id}` | Returns module |
| PATCH | `/economics-modules/{id}` | `{expectedRevision, name?, overrides?}`; returns module |
| DELETE | `/economics-modules/{id}` | HTTP 204; selections move to standard, snapshots survive |
| POST | `/economics-modules/{id}/duplicate` | Optional `{name}`; returns independent copy, HTTP 201 |
| GET | `/economics-modules/{id}/memberships` | List explicit memberships as `[{email, role}]` |
| POST | `/economics-modules/{id}/memberships` | Add `{email, role}`; verified existing user required, HTTP 201 |
| PATCH | `/economics-modules/{id}/memberships/{email}` | Change `{role}`; returns updated membership |
| DELETE | `/economics-modules/{id}/memberships/{email}` | HTTP 204 |

A module has `id`, `name`, `revision`, `createdAt`, `updatedAt`, `overrides`, and the caller’s `effectiveRole`.
The overrides column stores only this structure, never a copy of reference data:

```json
{
  "prices": {"sale:[11,\"Konventionel\",\"\"]": 165},
  "quantities": {},
  "yieldPct": {"11": 10},
  "cropCorrections": {"11": 300}
}
```

Module edits replace the supplied overrides document. Omitted `name` or
`overrides` retain their current values; explicit nulls are rejected. Delete a
key to restore the reference default. Prices and quantities must be finite,
nonnegative numbers; yield percentages must be finite and greater than -100.
Unknown identifiers are rejected when saving overrides. Names are trimmed,
nonempty, and need not be unique.

Editors can edit, share, duplicate, and delete a module. Viewers can read it,
use it on farms they edit, duplicate it, and remove their own membership.
Selecting a module in a visible simulation grants viewer access to the live
module, including its latest revision and explicit member list. The caller's
explicit role takes precedence. The role expires when its last source of access
disappears. Applied snapshots and past results retain their captured values.
A duplicate has the requester as its sole editor. At least one editor must
remain on the original. For role-aware endpoints, see the
[sharing API](../docs/memberships.md).

Deleting a module removes it for every member. Every simulation that selects
it, on any farm, moves back to `standard` and its results are marked outdated.
The applied snapshot and its figures stay until the economics are recalculated.
While such a simulation is being created, recalculated or optimized, deletion
returns 409.

`standard` is a virtual immutable module with empty overrides, named
`Standard (SEGES 2026)`. It can be read and duplicated but cannot be changed,
deleted, or shared. An omitted/null module selection means `standard`.

Viewer attempts to edit, share, or delete a custom module return 403. Inaccessible modules return 404. Stale revisions, duplicate members, and
last-editor removal or demotion return 409. Invalid input and attempts to mutate standard
return 422.

## Reference assumptions and identifiers

`GET /economics/assumptions` returns the real imported reference data as
`prices`, `quantities`, `yields`, `strawYields`, and `crops` arrays. Price and
quantity entries include their `id`, default `value`, `unit`, and applicability
`context`; quantity entries also include `lineId`. Yield entries identify crop,
JB number, farming system, irrigation, expected yield, unit, and nitrogen norm.
Dynamic fertilizer quantities have `value: null` and `dynamic: true`, since
actual nitrogen allocations depend on the simulation and rotation position.

Use emitted IDs as opaque keys. They are stable natural identities, independent
of source-row ordering. They deliberately distinguish soil/farming-system/quality
variants; the frontend's example IDs are not API identifiers.

| Override key | Identity |
| --- | --- |
| `sale:[cropCode,farmingSystem,quality]` | Crop sale price |
| `straw:[cropCode,farmingSystem,quality]` | Straw price |
| `rate:[treatment,soilGroup,cropCodeOrNull,farmingSystem]` | Work/material rate |
| `cost:[cropCode,farmingSystem,category,treatment]` | Legacy flat cost per ha |
| `list:[post]` | General price-list item, including subsidies |
| `cropCode/work:[farmingSystem,soilGroup,quality,category,treatment]` | Work/material quantity |
| `cropCode/cost:[farmingSystem,category,treatment]` | Multiplier for legacy flat cost; default 1 |
| `cropCode/list:[post]` | Quantity/multiplier for a general price-list item; default 1 |
| `cropCode/fertiliser:[purpose]` | Economic fertilizer quantity; purpose is `mineralN`, `mineralSpreading`, `manureSpreading` (tonnes of husdyrgødning spread) or `manurePurchase` (tonnes bought) |

The text after `:` is a compact JSON array with Unicode preserved. A quantity
entry's ID equals `cropCode + '/' + lineId`, matching the existing frontend's
quantity-key convention. `yieldPct` keys are decimal crop-code strings, and
values are percentage changes, not absolute yields. `cropCorrections` keys are
crop-code strings too; the value is kr/ha added to that crop's dækningsbidrag
(negative lowers it, between −100000 and 100000). It is booked as a negative
cost line "Afgrødekorrektion" under Andet. It changes no shared price.

Existing lookup and fallback rules select a reference variant first; an override
then replaces that selected value. A shared work rate affects every line that
uses that rate. Crop aliases retain their existing budget-code mapping. Legacy
flat costs apply only for a farming system the crop has no work quantities for,
whatever the other farming system has.
General price-list entries affect calculations only when their scheme or cost is
already included; setting a price does not enable an optional subsidy scheme.

Prices carry the unit and `source` from the økonomi CSVs. A work quantity's
unit follows the rate that prices it, which depends on the soil group, so the
catalogue keeps `enheder/ha` for quantities; crop budgets carry the resolved
unit. Husdyrgødning is priced per tonne: its spreading at the price list's
`Gylleudbringning, slæbeslanger` and its purchase at `Husdyrgødning, køb`, a
standard of 0 kr/ton. Both lines use the tonnes the simulation spreads per ha,
so a profile sets the two prices for konventionel and økologisk drift alike.
Recalculation does not introduce a transport model.

## Crop budgets

`GET /farms/{farmId}/economics/budgets?farmingSystem=Konventionel` returns the
standard budget of each crop in the farm's field history, largest area first,
and then each crop the simulations' sædskifter can choose. A crop without a
cost budget for the farming system, such as bestøverbrak, a skovrejsning or a
permanent græs, has no real economics and is left out unless a sædskifte grows
it; its marks show `economicsMissing: true` and no dækningsbidrag. Every
budget is for the soil type covering most of the farm's area, unirrigated, at the N-norm with
handelsgødning, row by row as the calculator prices it. When `farmingSystem` is
`Økologisk` there is no handelsgødning: the whole N-norm comes from a standard
svinegylle at the default 6 kg utilized N per tonne, which `standardManure`
names. Its tonnes are spread and bought at the two prices below. Økologisk
husdyrgødning has no cap, in a simulation either. With `simulationId`, the
simulation's farming system and gødning apply instead, so konventionel
husdyrgødning covers up to its `orgMineralN` of the norm, and `standardManure`
is null. `jbNr` is null and `crops` empty when no field has a soil type. A farm
the user is not a member of and an unknown `simulationId` return 404.

`prices` always holds the two husdyrgødning prices per tonne, on either farming
system and whether or not a row uses them, and `manureSpreadingPriceId` and
`manurePurchasePriceId` name them (null when an older price list lacks the
post). A budget has husdyrgødning rows only when it spreads it: an økologisk
standard budget or a simulation's.

```json
{
  "jbNr": 5,
  "farmingSystem": "Konventionel",
  "prices": [{"id": "rate:[...]", "label": "Pløjning", "unit": "kr/gang pr. ha", "value": 825, "source": "SEGES"}],
  "crops": [{
    "cropCode": 1,
    "cropName": "Vårbyg",
    "precedingCropValueKgNHa": 0,
    "revenue": [{"label": "Udbytte", "category": "Indtægt", "quantity": 66,
                 "quantityUnit": "hkg/ha", "quantityId": null, "priceId": "sale:[...]",
                 "followsYield": true}],
    "subsidies": [],
    "costs": []
  }],
  "soilVariants": {"rate:[...JB5-6...]": [{"id": "rate:[...JB1-3...]", "value": 248},
                                          {"id": "rate:[...JB5-6...]", "value": 275}]}
}
```

A row's amount is `quantity × price`. With a module, replace the price by
`prices[priceId]` and the quantity by `quantities[quantityId]`, and scale rows
with `followsYield` by `1 + yieldPct[cropCode] / 100`; those are the yield and
straw revenue, the drying, storage, cleaning, sorting and freight priced per kg
(the kg harvested) and the straw pressing (priced per kg of the straw sold).
Potatoes (spise-, lægge- and økologiske læggekartofler) have two yield rows,
"Sorterede kartofler" and "Frasorterede kartofler", that split the yield by the
share SEGES culls (about 15 %) and sell it at two prices; the yield is their
sum. Revenue, subsidies minus
costs then give the dækningsbidrag `calculate_db` returns for the same inputs.
Cost rows keep their Danish category: Gødning, Andre gødningsstoffer, Udsæd,
Planteværn, Markarbejde, Tørring/lagring and Andet, all of which `calculate_db`
counts in `omkostninger_total` (the last as `andet`). A gødning row is only
there when the standard budget uses it, so a module's `fertiliser` quantity for
a missing row, such as handelsgødning on an organic budget, has no row to
replace. A row with `priceId: null` has no rate in the reference data and costs
0.

Work rates and work quantities differ by soil group, and a row carries the
identifier of the variant for the budget's soil type. `soilVariants` maps each
such identifier in the response to the same rate or quantity on the other soil
groups where it exists, itself included, each with its standard `value`. A
client sets one value for all of them by overriding the variants whose standard
differs from it. A crop's own rate and the shared rate are different
identities, so the calculator's fallback from one to the other on another soil
group is not a variant. Identifiers without variants are absent.

## Simulation selection and applied snapshots

Creation accepts `economicsModuleId` alongside the existing simulation inputs.
The server checks effective access to the module and captures a snapshot before submitting
the existing creation job. Initial generation and creation retries use that
captured snapshot, even if the module subsequently changes or disappears.

Simulation responses add:

```json
{
  "economicsModuleId": "module-uuid",
  "economicsSnapshot": {
    "sourceId": "module-uuid",
    "name": "Mine forudsætninger",
    "revision": 2,
    "overrides": {"prices": {}, "quantities": {}, "yieldPct": {}}
  }
}
```

The selected ID expresses the user's requested module. The snapshot describes
**the overrides actually applied to the displayed calculations**. These can
intentionally differ until the user recalculates. Snapshots belong to their
simulation: every farm member can inspect and use them without original-module
membership. Renaming, editing, deleting, or revoking access to a module does not
change snapshots or dispatch any simulation jobs.

`PATCH /farms/{farmId}/simulations/{simulationId}/economics` accepts:

```json
{"expectedRevision": 5, "economicsModuleId": "module-uuid"}
```

This checks effective access, changes the selected ID, advances the simulation revision,
and marks optimization results outdated. It retains the last calculated values
and display data. It submits no job, including on subsequent view reads. Saving
an unchanged selection is a no-op.

## Explicit manual recalculation

`POST /farms/{farmId}/simulations/{simulationId}/economics/recalculate` accepts:

```json
{
  "expectedRevision": 6,
  "requestId": "5dc671fe-71da-4473-b910-71d2e2b3768a",
  "refreshFromModule": true
}
```

The response is HTTP 200 with the completed simulation. Calculation runs in
the backend during the request, with a cooperative 45-second budget and one
attempt. Keep the same `requestId` and body when retrying an ambiguous HTTP
response: the reservation remains idempotent. Concurrent active calculations
return 409. Reusing an ID with a
different body returns 409. A genuinely new request needs a new UUID and the
current simulation revision.

`refreshFromModule` defaults to true. It captures the latest selected module's
overrides at submission, using the caller’s effective access to that module. False instead
uses the already-applied snapshot, including after source deletion or access
loss, and does not change the selected ID. Underlying reference defaults are
not frozen and are reloaded when calculation starts.

Recalculation preserves field IDs, rotations, locks, manual edits, constraints,
and agronomic outputs. It updates chosen economic evaluations, the optimizer's picks, field values and display projections. Expected-yield edits
scale crop and straw income, yield-dependent drying costs, and FEN. Cost-quantity
edits change expenses without changing physical fertilizer allocations, nitrogen
norms, or leaching. Missing historical crop positions remain empty.

The existing `creationStatus` lifecycle (`queued`, `running`, `done`, `failed`)
also represents explicit economics recalculation. The POST returns after
publication; concurrent reads can still observe these intermediate states.
Calculated view data is hidden during queued/running/failed work; the applied
snapshot and refreshed view are published together. While recalculation is not
done, field edits and optimization are rejected with 409. Failed economics work
can be replaced by a fresh explicit recalculation, optionally after selecting a
different module; partial data stays hidden until successful publication.
Active optimization also
prevents submission of a new recalculation.

`POST .../economics/recalculate/retry`, with no body, retries failed work using
its captured snapshot. It does not reread the original module. Ordinary creation
retry cannot restart failed economics work. Retry also completes synchronously
with HTTP 200. Calculation failures return 500 with `code: CALCULATION_FAILED`;
budget expiry returns 504 with `code: CALCULATION_TIMEOUT`. Failed state is
persisted for explicit retry, without automatic retry sleeps or SQS dispatch.
Simulations report `economicsRecalculationFailed: true` while failed economics
work waits for this retry, so clients can tell it apart from a failed creation.

Recalculation does not optimize or pick new rotations. Existing optimizer output
remains a historical result marked `outdated`; result responses include the
`economicsSnapshot` the optimizer ran with. A saved-result view stays what the
optimizer returned, whatever is edited afterwards, except for what its picks are
worth: its `economicsSnapshot` is the applied snapshot, and the `db2` of its
fields, their figures per year and its `economicsStatement` value the
optimizer's picks, in the optimizer's areas, as the recalculation priced them. A
field that has been changed since the run has its pick priced too, in a copy of
its own, so every field of the saved result follows the profile. Current field
values and candidate details use the newly applied snapshot. Run either
existing optimization endpoint explicitly to calculate a new optimum. Farm
history uses standard economics.

## Frontend integration and rollout

The frontend keeps profiles as modules and reads the assumptions from the crop
budgets. It passes `economicsModuleId` during creation, saves a selection
separately and recalculates a simulation once its selection or profile is
changed. It labels the pending selection against the applied snapshot, and a
comparison's regnskab with the applied snapshot of each simulation.

Economics modules require schema migration `20261013_0001`, introduced with
the original economics release. Existing simulations read as standard without
bulk recalculation or migration of browser-only profiles.

Units and sources require migration `20261015_0001`. After it, run
`pixi run load-oekonomital-afgroedebundet` and
`pixi run load-oekonomital-generelle-satser`, then restart the API, which
caches the reference lookups per process. Until then the new columns are
empty: every `source` is null and work rates fall back to `kr/enhed`.

The Fargate compute change adds no schema migration: economics executes in the
backend, while the queue carries only optimization jobs. See
[Fargate deployment](../optimizer/README.md).
