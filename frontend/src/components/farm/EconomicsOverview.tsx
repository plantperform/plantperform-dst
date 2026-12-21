import { ArrowRight, Plus, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'

import type { Simulation } from '@/api/types'
import { CropGroupTile } from '@/components/farm/CropGroupTile'
import { useStartGuide } from '@/components/farm/economics-navigation'
import {
  useEconomicsAssumptions,
  useEconomicsProfiles,
} from '@/components/farm/economics-profiles-state'
import {
  BudgetsGate,
  DbDelta,
  DbDeltaBar,
  FarmingSystemSwitch,
  IrrigationSwitch,
  ProfilesStatus,
} from '@/components/farm/economics-ui'
import { EconomicsBanner } from '@/components/farm/EconomicsBanner'
import { EconomicsProfileShareButton } from '@/components/farm/EconomicsProfileShareButton'
import { KeyFigure, OverviewCard } from '@/components/farm/OverviewCard'
import { TruncatedTooltip } from '@/components/ui/app-tooltip'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cropGroupFor } from '@/lib/crop-groups'
import { cropLabel } from '@/lib/crop-label'
import {
  dbDeltaScale,
  describeProfileChanges,
  describeBudgetSoil,
  formatCropCount,
  formatDbDkk,
  profileChanges,
  profileDbEffect,
  type CropDbEffect,
  type DbDeltaScale,
  type EconomicsAssumptions,
} from '@/lib/economics'
import {
  describeOwnProfileCount,
  describeProfileUsers,
  describeStandard,
  ECONOMICS_INVITATION,
  isViewerProfile,
  STANDARD_PROFILE,
  STANDARD_PROFILE_ID,
  type EconomicsProfile,
} from '@/lib/economics-profiles'

const SHOWN_EFFECTS = 8

type DbEffectListProps = {
  effects: CropDbEffect[]
  scale: DbDeltaScale
}

const DbEffectList = ({ effects, scale }: DbEffectListProps) => {
  const moved = effects
    .filter((effect) => effect.deltaDkkHa !== 0)
    .sort(
      (left, right) => Math.abs(right.deltaDkkHa) - Math.abs(left.deltaDkkHa),
    )
  const hidden = moved.length - SHOWN_EFFECTS

  if (moved.length === 0) return null

  return (
    <div>
      <p className="flex justify-between gap-3 text-xs text-muted-foreground">
        <span>Dækningsbidrag, kr/ha</span>
        <span>I forhold til Standard</span>
      </p>
      <ul
        aria-label="Dækningsbidrag pr. ha for de afgrøder, profilen ændrer"
        className="mt-1.5 grid grid-cols-[minmax(0,10rem)_minmax(2rem,1fr)_auto_3.5rem] gap-x-3 text-[13px] tabular-nums"
      >
        {moved.slice(0, SHOWN_EFFECTS).map((effect) => (
          <li
            key={effect.cropCode}
            className="col-span-4 grid h-7 grid-cols-subgrid items-center"
          >
            <span className="flex min-w-0 items-center gap-2">
              <CropGroupTile
                group={cropGroupFor(effect.cropCode, effect.cropName)}
              />
              <TruncatedTooltip
                content={cropLabel(effect.cropCode, effect.cropName)}
                className="truncate"
              >
                {cropLabel(effect.cropCode, effect.cropName)}
              </TruncatedTooltip>
            </span>
            <DbDeltaBar delta={effect.deltaDkkHa} scale={scale} />
            <span className="text-right font-semibold">
              {formatDbDkk(effect.dbDkkHa)}
            </span>
            <span className="text-right">
              <DbDelta change={effect.deltaDkkHa} />
              <span className="sr-only"> i forhold til Standard</span>
            </span>
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Og {formatCropCount(hidden)} mere.
        </p>
      ) : null}
    </div>
  )
}

type ProfileCardProps = {
  assumptions: EconomicsAssumptions
  profile: EconomicsProfile
  effects: CropDbEffect[]
  scale: DbDeltaScale
  simulations: Simulation[]
  onDelete: () => void
}

const ProfileCard = ({
  assumptions,
  profile,
  effects,
  scale,
  simulations,
  onDelete,
}: ProfileCardProps) => {
  const economics = useEconomicsProfiles()
  const startGuide = useStartGuide()
  const changes = profileChanges(assumptions, profile.overrides)
  const movedCrops = effects.filter((effect) => effect.deltaDkkHa !== 0).length
  const viewer = isViewerProfile(profile)
  const users = describeProfileUsers(
    economics
      .simulationsUsingProfile(simulations, profile.id)
      .map((simulation) => simulation.name),
  )

  return (
    <OverviewCard
      title={profile.name}
      subtitle={viewer ? `Delt med dig som læser. ${users}` : users}
      actions={
        <>
          <Button size="xs" asChild>
            <Link
              to={economics.profilePath(profile.id)}
              aria-label={`Åbn ${profile.name}`}
            >
              Åbn
            </Link>
          </Button>
          {viewer ? null : (
            <Button
              size="xs"
              variant="outline"
              aria-label={`Tilpas i guiden: ${profile.name}`}
              onClick={() => startGuide({ fromProfileId: profile.id })}
            >
              Tilpas i guiden
            </Button>
          )}
          <EconomicsProfileShareButton profile={profile} size="xs" />
          {viewer ? null : (
            <Button
              size="xs"
              variant="outline"
              className="text-destructive hover:text-destructive"
              aria-label={`Slet ${profile.name}`}
              onClick={onDelete}
            >
              <Trash2 aria-hidden="true" />
              Slet
            </Button>
          )}
        </>
      }
    >
      <div className="grid min-h-20 grid-cols-2 gap-4">
        <KeyFigure
          label="Ændringer"
          figure={{
            value: String(changes.length),
            total: describeProfileChanges(changes),
          }}
        />
        <KeyFigure
          label="Afgrøder"
          figure={{
            value: `${movedCrops} af ${effects.length}`,
            total: 'med ændret dækningsbidrag',
          }}
        />
      </div>
      <DbEffectList effects={effects} scale={scale} />
    </OverviewCard>
  )
}

type EconomicsOverviewProps = {
  farmName: string
  simulations: Simulation[]
  onDeleteProfile: (profile: EconomicsProfile) => void
}

type ProfileCardsProps = EconomicsOverviewProps & {
  assumptions: EconomicsAssumptions
}

const ProfileCards = ({
  assumptions,
  simulations,
  onDeleteProfile,
}: ProfileCardsProps) => {
  const economics = useEconomicsProfiles()
  const startGuide = useStartGuide()
  const cards = (economics.ownProfiles ?? []).map((profile) => ({
    profile,
    effects: profileDbEffect(assumptions, profile.overrides),
  }))
  const scale = dbDeltaScale(
    cards.flatMap((card) => card.effects.map((effect) => effect.deltaDkkHa)),
  )

  return (
    <>
      <EconomicsBanner
        label="Standard"
        title={STANDARD_PROFILE.name}
        text={describeStandard(
          assumptions.crops.length,
          economics
            .simulationsUsingProfile(simulations, STANDARD_PROFILE_ID)
            .map((simulation) => simulation.name),
        )}
      >
        <Button variant="outline" size="sm" asChild>
          <Link to={economics.profilePath(STANDARD_PROFILE_ID)}>
            Se Standard
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </EconomicsBanner>
      <div className="grid auto-rows-fr gap-4 @3xl:grid-cols-2 @7xl:grid-cols-3">
        {cards.map(({ profile, effects }) => (
          <ProfileCard
            key={profile.id}
            assumptions={assumptions}
            profile={profile}
            effects={effects}
            scale={scale}
            simulations={simulations}
            onDelete={() => onDeleteProfile(profile)}
          />
        ))}
        {cards.length === 0 ? (
          <Card className="col-span-full flex flex-col items-center gap-3 border-dashed px-6 py-11 text-center">
            <h2 className="text-[17px] font-semibold">
              Ingen egne profiler endnu
            </h2>
            <p className="max-w-[460px] text-sm text-muted-foreground">
              {ECONOMICS_INVITATION}
            </p>
            <Button
              onClick={() => startGuide({ fromProfileId: STANDARD_PROFILE_ID })}
            >
              Tilpas økonomien til bedriften
            </Button>
          </Card>
        ) : null}
      </div>
    </>
  )
}

export const EconomicsOverview = (props: EconomicsOverviewProps) => {
  const economics = useEconomicsProfiles()
  const budgets = useEconomicsAssumptions()
  const startGuide = useStartGuide()
  const profileCount = economics.ownProfiles?.length

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="@container mx-auto flex max-w-[96rem] flex-col gap-5 px-6 pt-9 pb-15 sm:px-10">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="font-display text-4xl tracking-tight">Økonomi</h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              <b className="font-semibold text-foreground">{props.farmName}</b>.{' '}
              {profileCount === undefined
                ? null
                : `${describeOwnProfileCount(profileCount)} `}
              Priser, mængder og udbytter, som beregningen bygger på.
              {budgets.data ? ` ${describeBudgetSoil(budgets.data)}` : null}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FarmingSystemSwitch />
            <IrrigationSwitch soilTypeNumber={budgets.data?.soilTypeNumber} />
            {profileCount ? (
              <Button
                onClick={() =>
                  startGuide({ fromProfileId: STANDARD_PROFILE_ID })
                }
              >
                <Plus aria-hidden="true" />
                Ny økonomiprofil
              </Button>
            ) : null}
          </div>
        </header>
        {economics.ready ? (
          <BudgetsGate budgets={budgets}>
            {(assumptions) => (
              <ProfileCards {...props} assumptions={assumptions} />
            )}
          </BudgetsGate>
        ) : (
          <ProfilesStatus />
        )}
      </div>
    </div>
  )
}
