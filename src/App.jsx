import { lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import KeptPlace from './components/KeptPlace.jsx'
import RequireRunner from './components/RequireRunner.jsx'
import Shell from './components/Shell.jsx'
import { landing } from './lib/landing.js'

const Connect = lazy(() => import('./pages/Connect.jsx'))
const Welcome = lazy(() => import('./pages/Welcome.jsx'))
const Today = lazy(() => import('./pages/Today.jsx'))
const Runs = lazy(() => import('./pages/Runs.jsx'))
const Run = lazy(() => import('./pages/Run.jsx'))
const CheckIn = lazy(() => import('./pages/CheckIn.jsx'))
const Race = lazy(() => import('./pages/Race.jsx'))
const Records = lazy(() => import('./pages/Records.jsx'))
const Plan = lazy(() => import('./pages/Plan.jsx'))
const More = lazy(() => import('./pages/More.jsx'))
const Settings = lazy(() => import('./pages/Settings.jsx'))
const Accuracy = lazy(() => import('./pages/Accuracy.jsx'))
const PlanCheck = lazy(() => import('./pages/PlanCheck.jsx'))
const MyRuns = lazy(() => import('./pages/MyRuns.jsx'))
const Privacy = lazy(() => import('./pages/Privacy.jsx'))
const Terms = lazy(() => import('./pages/Terms.jsx'))
const NotFound = lazy(() => import('./pages/NotFound.jsx'))

const App = () => (
  <Routes>
    <Route element={<Shell />}>
      <Route index element={<landing.Page Kept={KeptPlace} />} />
      <Route path="connect" element={<Connect />} />
      <Route path="accuracy" element={<Accuracy />} />
      <Route path="plan-check" element={<PlanCheck />} />
      <Route path="my-runs" element={<MyRuns />} />
      <Route path="privacy" element={<Privacy />} />
      <Route path="terms" element={<Terms />} />
      <Route element={<RequireRunner />}>
        <Route path="welcome" element={<Welcome />} />
        <Route path="today" element={<Today />} />
        <Route path="runs" element={<Runs />} />
        <Route path="runs/:id" element={<Run />} />
        <Route path="check-in" element={<CheckIn />} />
        <Route path="race" element={<Race />} />
        <Route path="records" element={<Records />} />
        <Route path="plan" element={<Plan />} />
        <Route path="more" element={<More />} />
        <Route path="settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Route>
  </Routes>
)

export default App
