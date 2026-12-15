import { useState } from 'react'

import { useOptimizationRunActions, type OptimizationRun } from '@/api/optimization-runs'
import { useFarmReadOnly } from '@/components/farm/farm-access-context'
import { Button } from '@/components/ui/button'

type RunningRun = Extract<OptimizationRun, { status: 'running' }>

export const StopOptimizationButton = ({ run }: { run: RunningRun }) => {
  const { stopRun } = useOptimizationRunActions()
  const readOnly = useFarmReadOnly()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  if (readOnly || run.phase === 'submitting') return null
  const stop = async () => {
    setSending(true)
    setError('')
    try {
      await stopRun(run)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kunne ikke stoppe optimeringen.')
    } finally {
      setSending(false)
    }
  }
  return (
    <div>
      <Button size="xs" variant="outline" disabled={sending || run.stopRequested} onClick={stop}>
        {sending || run.stopRequested ? 'Stopper optimeringen…' : 'Stop optimering'}
      </Button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
