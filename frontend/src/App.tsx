import { Navigate, Route, Routes, useLocation } from 'react-router'
import { useAuth } from '@/auth/auth-provider'
import { RedirectIfSignedIn, RequireAuth } from '@/auth/require-auth'
import { FullPageLoader } from '@/components/full-page-loader'
import { AppLayout } from '@/components/layout/app-layout'
import { Toaster } from '@/components/toaster'
import { ALL_NAV_ITEMS } from '@/components/layout/nav'
import { ConversationsPage } from '@/pages/conversations-page'
import { ConsultationsPage } from '@/pages/consultations-page'
import { InterpreterPage } from '@/pages/interpreter-page'
import { LandingPage } from '@/pages/landing-page'
import { PatientDetailPage } from '@/pages/patient-detail-page'
import { PatientsPage } from '@/pages/patients-page'
import { PhoneCallsPage } from '@/pages/phone-calls-page'
import { ProfilePage } from '@/pages/profile-page'
import { SectionPlaceholderPage } from '@/pages/section-placeholder-page'
import { SettingsPage } from '@/pages/settings-page'
import { ResetPasswordPage } from '@/pages/reset-password-page'
import { SamvadAssistantPage } from '@/pages/samvad-assistant-page'
import { SignInPage } from '@/pages/sign-in-page'
import { StepPlaceholderPage } from '@/pages/step-placeholder-page'

/** Sidebar sections that are still placeholders (they carry a delivery phase). */
const PLACEHOLDER_SECTIONS = ALL_NAV_ITEMS.filter((i) => i.phase !== undefined)

/**
 * "/" is the landing page for signed-out visitors and the patient queue for doctors.
 * Every other app route still sends a signed-out visitor to /sign-in.
 */
function LandingOrApp() {
  const { isLoaded, user } = useAuth()
  const { pathname } = useLocation()
  if (pathname === '/') {
    if (!isLoaded) return <FullPageLoader />
    if (!user) return <LandingPage />
  }
  return (
    <RequireAuth>
      <AppLayout />
    </RequireAuth>
  )
}

export default function App() {
  return (
    <>
    <Routes>
      <Route
        path="/sign-in"
        element={
          <RedirectIfSignedIn>
            <SignInPage />
          </RedirectIfSignedIn>
        }
      />
      <Route
        path="/sign-up"
        element={
          <RedirectIfSignedIn>
            <SignInPage />
          </RedirectIfSignedIn>
        }
      />
      {/* Signed in by the reset link itself, or from the account menu. */}
      <Route path="/reset-password" element={<ResetPasswordPage />} />

      <Route element={<LandingOrApp />}>
        {/* Patients is the home screen; /patients kept as an alias. */}
        <Route index element={<PatientsPage />} />
        <Route path="patients" element={<Navigate to="/" replace />} />
        <Route path="interpreter" element={<InterpreterPage />} />
        <Route path="conversations" element={<ConversationsPage />} />
        <Route path="consultations" element={<ConsultationsPage />} />
        <Route path="samvad-assistant" element={<SamvadAssistantPage />} />
        <Route path="phone-calls" element={<PhoneCallsPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="patients/:patientId" element={<PatientDetailPage />} />
        {PLACEHOLDER_SECTIONS.map((item) => (
          <Route key={item.key} path={item.to.slice(1)} element={<SectionPlaceholderPage item={item} />} />
        ))}
        <Route path="consult/:stepId" element={<StepPlaceholderPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    <Toaster />
    </>
  )
}
