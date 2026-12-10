import { RefreshCw } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router"

import { SkeletonList } from "@/components/loading-skeletons"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { patientCode } from "@/features/patients/patients-api"
import { BookingRequests } from "@/features/voice/booking-requests"
import { ReadbackCallButton } from "@/features/voice/readback-call-dialog"
import { FollowUpList } from "@/features/voice/follow-up-list"
import {
  getVoiceStatus,
  listCalls,
  switchAgent,
  type CallStatus,
  type VoiceAgent,
  type VoiceCall,
  type VoiceStatus,
} from "@/features/voice/voice-api"
import { getLanguage } from "@/i18n/languages"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

const STATUS_STYLE: Record<CallStatus, string> = {
  planned: "text-muted-foreground",
  blocked: "border-caution/40 bg-caution-soft text-caution",
  dry_run: "text-muted-foreground",
  dialing: "border-primary/40 text-primary",
  registered: "border-primary/40 text-primary",
  ongoing: "border-primary/40 text-primary",
  completed: "border-success/40 text-success",
  no_answer: "text-muted-foreground",
  voicemail: "text-muted-foreground",
  failed: "border-danger/30 bg-danger-soft text-danger",
}

/** Every phone call Samvad planned, dry-ran, blocked or placed, newest first, with the switches above. */
export function PhoneCallsPage() {
  const { t, i18n } = useTranslation()
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  const [calls, setCalls] = useState<VoiceCall[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [s, c] = await Promise.all([getVoiceStatus(signal), listCalls({ limit: 100 }, signal)])
      setStatus(s)
      setCalls(c)
      setError(null)
    } catch (err) {
      if (!signal?.aborted) setError((err as Error).message)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const when = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
  const mode = !status ? null : !status.enabled ? "off" : status.dryRun ? "dryRun" : "live"
  const missing = status ? Object.entries(status.configured).filter(([, ok]) => !ok).map(([k]) => k) : []

  return (
    <section className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">{t("voice.calls.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("voice.calls.subtitle")}</p>
        </div>
        <Button variant="outline" size="sm" disabled={loading} onClick={() => {
            setLoading(true)
            setRefreshKey((k) => k + 1)
            void load()
          }}>
          <RefreshCw className={cn(loading && "animate-spin")} />
          {t("voice.calls.refresh")}
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-sm border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">
          {t("voice.calls.loadError", { message: error })}
        </p>
      )}

      {status && mode && (
        <div
          className={cn(
            "flex flex-col gap-1 rounded-md border px-3 py-2 text-sm",
            mode === "live" ? "border-primary/40 bg-primary/5" : "bg-muted/40",
          )}
        >
          <p className="font-medium">{t(`voice.calls.mode.${mode}`)}</p>
          <p className="text-xs text-muted-foreground">
            {t("voice.calls.today", {
              live: status.todayLiveCalls,
              cap: status.dailyCallCap,
              credits: status.todayCreditsEstimate,
              creditCap: status.dailyCreditCap,
              dryRuns: status.todayDryRuns,
              blocked: status.todayBlocked,
            })}{" "}
            · {t("voice.calls.window", { window: status.window })}
            {status.allowlistCount > 0 && <> · {t("voice.calls.allowlist", { count: status.allowlistCount })}</>}
          </p>
          {missing.length > 0 && <p className="text-xs text-caution">{t("voice.calls.missing", { names: missing.join(", ") })}</p>}
        </div>
      )}

      {status && <AgentSwitches agents={status.agents} onChange={(a) => setStatus((s) => s && { ...s, agents: s.agents.map((x) => (x.id === a.id ? a : x)) })} />}

      <BookingRequests refreshKey={refreshKey} />

      <FollowUpList refreshKey={refreshKey} />

      <h2 className="text-sm font-semibold">{t("voice.calls.allCalls")}</h2>
      {!calls ? (
        !error && <SkeletonList rows={6} />
      ) : calls.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("voice.calls.empty")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("voice.calls.col.when")}</TableHead>
              <TableHead>{t("voice.calls.col.patient")}</TableHead>
              <TableHead>{t("voice.calls.col.purpose")}</TableHead>
              <TableHead>{t("voice.calls.col.status")}</TableHead>
              <TableHead>{t("voice.calls.col.result")}</TableHead>
              <TableHead className="text-end">{t("voice.calls.col.length")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {calls.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="whitespace-nowrap tabular-nums">{when(c.createdAt)}</TableCell>
                <TableCell>
                  {c.patientId ? (
                    <Link to={`/patients/${c.patientId}`} className="hover:underline">
                      {c.patientName ?? "—"}
                      {c.patientNumber != null && (
                        <span className="ms-1.5 font-mono text-xs text-muted-foreground">{patientCode(c.patientNumber)}</span>
                      )}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">{t("voice.calls.testNumber", { last4: c.toPhoneLast4 ?? "????" })}</span>
                  )}
                </TableCell>
                <TableCell>
                  {t(`voice.purpose.${c.purpose}`)}
                  <span className="block text-xs text-muted-foreground">{getLanguage(c.language).englishName}</span>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Badge variant="outline" className={STATUS_STYLE[c.status]}>
                      {t(`voice.status.${c.status}`)}
                    </Badge>
                    {c.needsReview && (
                      <Badge variant="outline" className="border-caution/40 bg-caution-soft text-caution">
                        {t("voice.calls.needsReview")}
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="max-w-sm text-xs break-words whitespace-normal">
                  {c.blockedReason ?? c.error ?? (c.outcome ? t(`voice.outcome.${c.outcome}`) : "—")}
                  {c.offScriptQuote && (
                    <span role="alert" className="mt-1 block rounded-sm border border-danger/40 px-2 py-1 text-danger">
                      {t("voice.calls.offScript")}: <q lang={c.language}>{c.offScriptQuote}</q>
                    </span>
                  )}
                  {c.purpose === "medicine_reminder" && c.outcome === "question_for_doctor" && c.patientId && (
                    <span className="mt-1 block">
                      <ReadbackCallButton target={{ sourceCallId: c.id }} size="xs" />
                    </span>
                  )}
                  {c.message && (
                    <details className="mt-1 text-muted-foreground">
                      <summary className="cursor-pointer">{t("voice.calls.whatItSaid")}</summary>
                      <p lang={c.language} className="mt-1">
                        {c.message}
                      </p>
                    </details>
                  )}
                </TableCell>
                <TableCell className="text-end text-xs whitespace-nowrap tabular-nums">
                  {c.durationSeconds != null ? `${Math.floor(c.durationSeconds / 60)}:${String(c.durationSeconds % 60).padStart(2, "0")}` : "—"}
                  {c.billedCreditsEstimate ? (
                    <span className="block text-muted-foreground">{t("voice.calls.credits", { count: c.billedCreditsEstimate })}</span>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">{t("voice.calls.unverified")}</p>
    </section>
  )
}

/** One switch per language agent: off means no calls in that language at all. */
function AgentSwitches({ agents, onChange }: { agents: VoiceAgent[]; onChange: (agent: VoiceAgent) => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)

  const flip = async (agent: VoiceAgent, active: boolean) => {
    setBusy(agent.id)
    try {
      onChange(await switchAgent(agent.id, active))
    } catch (err) {
      toast.error(t("voice.agents.saveError", { message: (err as Error).message }))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <h2 className="text-sm font-semibold">{t("voice.agents.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("voice.agents.hint")}</p>
      </div>
      {agents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("voice.agents.none")}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {agents.map((a) => {
            const name = getLanguage(a.language).englishName
            const id = `agent-${a.id}`
            return (
              <li key={a.id} className="flex items-center gap-3 rounded-md border px-3 py-2">
                <Switch id={id} checked={a.active} disabled={busy === a.id} onCheckedChange={(on) => void flip(a, on)} />
                <Label htmlFor={id} className="flex flex-col items-start gap-0 font-normal">
                  <span className="text-sm font-medium">
                    {name}
                    {a.role === "staging" && <span className="ms-1.5 text-xs text-muted-foreground">{t("voice.agents.staging")}</span>}
                  </span>
                  <span className={cn("text-xs", a.wordingReviewed ? "text-muted-foreground" : "text-caution")}>
                    {a.wordingReviewed ? t("voice.agents.reviewed") : t("voice.agents.notReviewed")}
                  </span>
                </Label>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
