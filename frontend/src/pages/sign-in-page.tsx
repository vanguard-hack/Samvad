import { ArrowLeft, MailCheck } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react"
import { useTranslation } from "react-i18next"
import { useLocation, useNavigate } from "react-router"

import { LogoMark } from "@/components/brand/logo"
import { PasswordStrengthInput } from "@/components/reui/password-strength-input"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldGroup } from "@/components/ui/field"
import { CodeSlots, type CodeSlotsProps } from "@/components/ui/code-slots"
import { errorKey, MIN_PASSWORD, RECOVERY_FLAG, type AuthError } from "@/auth/auth-errors"
import { passwordMeetsAll } from "@/auth/password-rules"
import { supabase } from "@/lib/supabase"
import { Spinner } from "@/components/ui/spinner"
import { FloatingLabelInput } from "@/components/ui/floating-label-input"

/** Supabase rate-limits OTP emails to one per 60 s per address by default. */
const RESEND_SECONDS = 60
/** Supabase email OTP length (Auth → Providers → Email → "Email OTP Length"). */
const CODE_LENGTH = 8

/**
 * signIn   email + password (default)      signUp  create an account with a password
 * otpEmail email → send a 6-digit code     otpCode enter that code
 * forgot   email → password reset link     sent    "check your email" after sign-up / reset
 */
type Mode = "signIn" | "signUp" | "otpEmail" | "otpCode" | "forgot" | "sent"

const isEmail = (v: string) => /^\S+@\S+\.\S+$/.test(v.trim())

/** Google's "G" mark, as its sign-in branding guidelines require on the button. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.56-5.17 3.56-8.81z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.11A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.29 14.28A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.56.38-2.28V6.61H1.28a12 12 0 0 0 0 10.78l4.01-3.11z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4.01 3.11C6.23 6.88 8.88 4.77 12 4.77z" />
    </svg>
  )
}

/** Doctor sign-in: Google, email + password, or a one-time email code. */
export function SignInPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? "/"

  const [mode, setMode] = useState<Mode>(location.pathname === "/sign-up" ? "signUp" : "signIn")
  const [sentKey, setSentKey] = useState("auth.confirmSent")
  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Supabase's own error text, shown small under the friendly message for support.
  const [errorDetail, setErrorDetail] = useState<string | null>(null)
  const [cooldown, setCooldown] = useState(0)
  const formRef = useRef<HTMLFormElement>(null)

  // Submit as soon as the last digit is in (after React has the full code).
  useEffect(() => {
    if (code.length === CODE_LENGTH) formRef.current?.requestSubmit()
  }, [code])

  useEffect(() => {
    if (cooldown <= 0) return
    const id = setTimeout(() => setCooldown((s) => s - 1), 1000)
    return () => clearTimeout(id)
  }, [cooldown])

  const go = (next: Mode) => {
    setMode(next)
    setError(null)
    setErrorDetail(null)
    setPassword("")
    setConfirm("")
  }

  /** Runs one Supabase call with the busy/error handling every form shares. */
  const run = async (call: () => Promise<{ error: AuthError | null }>, onOk: () => void) => {
    if (!supabase) return
    setBusy(true)
    setError(null)
    setErrorDetail(null)
    const { error } = await call()
    setBusy(false)
    if (error) {
      setError(t(errorKey(error)))
      setErrorDetail([error.code, error.message].filter(Boolean).join(": ") || null)
      return
    }
    onOk()
  }

  const google = () =>
    void run(
      // Leaves the page for Google; the session is picked up on return.
      () => supabase!.auth.signInWithOAuth({ provider: "google", options: { redirectTo: window.location.origin + from } }),
      () => {},
    )

  const sendCode = () =>
    run(
      () =>
        supabase!.auth.signInWithOtp({
          email: email.trim(),
          options: { shouldCreateUser: true, emailRedirectTo: window.location.origin },
        }),
      () => {
        setMode("otpCode")
        setCode("")
        setCooldown(RESEND_SECONDS)
      },
    )

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const addr = email.trim()
    if (mode === "signIn")
      void run(() => supabase!.auth.signInWithPassword({ email: addr, password }), () => navigate(from, { replace: true }))
    else if (mode === "signUp") {
      let signedIn = false
      void run(
        async () => {
          // One "Full name" box; first/last are derived so the Profile page can show them.
          const full = fullName.trim().replace(/\s+/g, " ")
          const [first = "", ...rest] = full.split(" ")
          const last = rest.join(" ")
          const res = await supabase!.auth.signUp({
            email: addr,
            password,
            options: {
              emailRedirectTo: window.location.origin,
              data: { first_name: first, last_name: last, full_name: full },
            },
          })
          signedIn = Boolean(res.data.session) // no session = "Confirm email" is on
          // Supabase hides existing accounts: it "succeeds" with no identities and sends no email.
          if (!res.error && res.data.user && res.data.user.identities?.length === 0)
            return { error: { code: "user_already_exists" } }
          return res
        },
        () => {
          if (signedIn) return navigate(from, { replace: true })
          setSentKey("auth.confirmSent")
          setMode("sent")
        },
      )
    } else if (mode === "forgot")
      void run(
        () => supabase!.auth.resetPasswordForEmail(addr, { redirectTo: `${window.location.origin}/reset-password` }),
        () => {
          setSentKey("auth.resetSent")
          setMode("sent")
        },
      )
    else if (mode === "otpEmail") void sendCode()
    else if (mode === "otpCode")
      void run(() => supabase!.auth.verifyOtp({ email: addr, token: code.trim(), type: "email" }), () => navigate(from, { replace: true }))
    else if (mode === "sent") {
      // The emailed code works like the link: signup confirms the account, recovery leads to a new password.
      const recovery = sentKey === "auth.resetSent"
      if (recovery) sessionStorage.setItem(RECOVERY_FLAG, "1") // RedirectIfSignedIn sends us to /reset-password
      void run(
        async () => {
          const res = await supabase!.auth.verifyOtp({ email: addr, token: code.trim(), type: recovery ? "recovery" : "signup" })
          if (res.error) sessionStorage.removeItem(RECOVERY_FLAG)
          return res
        },
        () => navigate(recovery ? "/reset-password" : from, { replace: true }),
      )
    }
  }

  const passwordMode = mode === "signIn" || mode === "signUp"
  const codeMode = mode === "otpCode" || mode === "sent"
  const canSubmit =
    !busy &&
    (codeMode
      ? code.length === CODE_LENGTH
      : isEmail(email) &&
        (!passwordMode || (mode === "signUp" ? passwordMeetsAll(password, MIN_PASSWORD) : password.length > 0)) &&
        (mode !== "signUp" || (fullName.trim() !== "" && confirm === password)))

  const hint = {
    signIn: t("auth.signInHint"),
    signUp: t("auth.signUpHint"),
    otpEmail: t("auth.emailHint"),
    otpCode: t("auth.codeHint", { email: email.trim() }),
    forgot: t("auth.forgotHint"),
    sent: t(sentKey, { email: email.trim() }),
  }[mode]

  const back = (
    <Button type="button" variant="ghost" size="sm" className="self-center" onClick={() => go("signIn")}>
      <ArrowLeft className="rtl:rotate-180" />
      {t("auth.backToSignIn")}
    </Button>
  )

  // ── Create account: after shadcn's signup-01 block (Card + Field) ──────────
  if (mode === "signUp") {
    const mismatch = confirm.length > 0 && confirm !== password
    return (
      // Sized to fit a laptop screen without scrolling: keep it that way when adding fields.
      <main data-auth-page className="flex min-h-dvh w-full items-center justify-center bg-background p-4">
        <div className="flex w-full max-w-sm flex-col">
          <Card>
            <CardHeader className="text-center">
              <LogoMark className="mx-auto mb-1 size-7 [@media(max-height:560px)]:hidden" />
              <CardTitle className="text-lg">{t("auth.signUpTitle")}</CardTitle>
              <CardDescription>{t("auth.signUpHint")}</CardDescription>
            </CardHeader>
            <CardContent>
              <form ref={formRef} onSubmit={onSubmit} noValidate>
                <FieldGroup className="gap-3">
                  <Field>
                    <FloatingLabelInput label={t("auth.fullName")}
                      id="full-name"
                      autoComplete="name"
                      required
                      autoFocus
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </Field>
                  <Field>
                    <FloatingLabelInput label={t("auth.email")}
                      id="email"
                      type="email"
                      autoComplete="username"
                      inputMode="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </Field>
                  <Field>
                    <PasswordStrengthInput
                      id="password"
                      label={t("auth.password")}
                      autoComplete="new-password"
                      minLength={MIN_PASSWORD}
                      required
                      value={password}
                      onValueChange={setPassword}
                    />
                  </Field>
                  <Field data-invalid={mismatch || undefined}>
                    <FloatingLabelInput label={t("auth.confirmPassword")}
                      id="confirm-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      aria-invalid={mismatch || undefined}
                    />
                    {mismatch && <FieldDescription>{t("auth.errors.mismatch")}</FieldDescription>}
                  </Field>

                  {error && (
                    <div id="auth-error" role="alert" className="flex flex-col gap-1">
                      <p className="text-sm text-destructive">{error}</p>
                      {errorDetail && <p className="font-mono text-xs break-words text-muted-foreground">{errorDetail}</p>}
                    </div>
                  )}

                  <Field className="gap-2">
                    <Button type="submit" disabled={!canSubmit}>
                      {busy && <Spinner size={null} className="text-current" />}
                      {t("auth.createAccount")}
                    </Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={google}>
                      <GoogleMark />
                      {t("auth.googleSignUp")}
                    </Button>
                    <FieldDescription className="px-6 text-center">
                      {t("auth.haveAccount")}{" "}
                      <button
                        type="button"
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        onClick={() => go("signIn")}
                      >
                        {t("auth.verify")}
                      </button>
                    </FieldDescription>
                  </Field>
                </FieldGroup>
              </form>
            </CardContent>
          </Card>
        </div>
      </main>
    )
  }

  return (
    <main data-auth-page className="grid min-h-dvh place-items-center bg-background p-4">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-none sm:px-8">
        <div className="mb-5 flex flex-col items-center gap-2 text-center">
          {mode === "sent" ? <MailCheck className="size-7 text-primary" /> : <LogoMark className="size-7 [@media(max-height:560px)]:hidden" />}
          <div className="flex flex-col gap-1">
            <h1 className="text-lg font-semibold">
              {mode === "sent" ? t("auth.checkEmail") : t("auth.title")}
            </h1>
            <p className="text-sm text-muted-foreground">{hint}</p>
          </div>
        </div>

        <>
            {passwordMode && (
              <>
                <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={google}>
                  <GoogleMark />
                  {t("auth.google")}
                </Button>
                <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="h-px flex-1 bg-border" />
                  {t("auth.or")}
                  <span className="h-px flex-1 bg-border" />
                </div>
              </>
            )}

            <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
              {!codeMode ? (
                <>
                  <FloatingLabelInput label={t("auth.email")}
                    id="email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    required
                    autoFocus={!passwordMode}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </>
              ) : (
                <>
                  <label htmlFor="code" className="text-sm font-medium">
                    {t("auth.code")}
                  </label>
                  {/* React Bits CodeSlots: one slot per digit (Supabase sends 8); typing, paste and email
                      autofill. A wrong code drains the slots under the danger tint; typing again clears the error. */}
                  <FittedCodeSlots
                    id="code"
                    length={CODE_LENGTH}
                    autoFocus
                    value={code}
                    onChange={(next) => {
                      setCode(next)
                      if (next) {
                        setError(null)
                        setErrorDetail(null)
                      }
                    }}
                    status={error ? "error" : "idle"}
                    ariaLabel={t("auth.code")}
                    countLabel={(n, total) => t("auth.codeCount", { n, total })}
                  />
                </>
              )}

              {passwordMode && (
                <>
                  <FloatingLabelInput
                    id="password"
                    label={t("auth.password")}
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  {mode === "signIn" && (
                    <button type="button" className="-mt-1 self-end text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => go("forgot")}>
                      {t("auth.forgot")}
                    </button>
                  )}
                </>
              )}

              {error && (
                <div id="auth-error" role="alert" className="flex flex-col gap-1">
                  <p className="text-sm text-destructive">{error}</p>
                  {errorDetail && <p className="font-mono text-xs break-words text-muted-foreground">{errorDetail}</p>}
                </div>
              )}

              <Button type="submit" disabled={!canSubmit}>
                {busy && <Spinner size={null} className="text-current" />}
                {
                  {
                    signIn: t("auth.verify"),
                    signUp: t("auth.createAccount"),
                    otpEmail: t("auth.sendCode"),
                    otpCode: t("auth.verify"),
                    forgot: t("auth.sendReset"),
                    sent: t("auth.continue"),
                  }[mode]
                }
              </Button>

              {mode === "otpCode" && (
                <div className="flex items-center justify-between gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => go("otpEmail")}>
                    <ArrowLeft className="rtl:rotate-180" />
                    {t("auth.changeEmail")}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" disabled={busy || cooldown > 0} onClick={() => void sendCode()}>
                    {cooldown > 0 ? t("auth.resendIn", { seconds: cooldown }) : t("auth.resend")}
                  </Button>
                </div>
              )}
              {(mode === "otpEmail" || mode === "forgot" || mode === "sent") && back}
            </form>

            {passwordMode && (
              <div className="mt-4 flex flex-col items-center gap-1 text-sm">
                <button type="button" className="text-muted-foreground hover:text-foreground hover:underline" onClick={() => go("otpEmail")}>
                  {t("auth.useCode")}
                </button>
                <p className="text-muted-foreground">
                  {mode === "signIn" ? t("auth.noAccount") : t("auth.haveAccount")}{" "}
                  <button type="button" className="font-medium text-primary hover:underline" onClick={() => go(mode === "signIn" ? "signUp" : "signIn")}>
                    {mode === "signIn" ? t("auth.createAccount") : t("auth.verify")}
                  </button>
                </p>
              </div>
            )}
          </>
      </div>
    </main>
  )
}

const SLOT_GAP = 6

/**
 * CodeSlots in the app's colours, with the slots sized to fill the card's width: eight of
 * them have to fit a phone as well as a laptop, and the component takes a size in pixels.
 */
function FittedCodeSlots(props: Omit<CodeSlotsProps, "slotSize" | "gap">) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const n = props.length ?? 6
  const slotSize = Math.max(24, Math.min(40, Math.floor((width - SLOT_GAP * (n - 1)) / n)))
  return (
    <div ref={box} className="flex justify-center">
      {width > 0 && (
        <CodeSlots
          {...props}
          slotSize={slotSize}
          gap={SLOT_GAP}
          radius={8}
          accentColor="var(--primary)"
          inkColor="var(--foreground)"
          slotColor="var(--muted)"
          digitColor="var(--primary-foreground)"
          dangerColor="var(--destructive)"
        />
      )}
    </div>
  )
}
