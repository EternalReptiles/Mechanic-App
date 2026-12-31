import { ClipboardList, UserRound } from 'lucide-react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { SpannrSymbol } from '../components/Logo';
import Compose from '../walkaround/Compose';
import TechAccount from './TechAccount';
import TechJob from './TechJob';
import TechMyJobs from './TechMyJobs';
import Timesheets from '../time/Timesheets';
import Help from '../pages/Help';
import PushSetup from '../PushSetup';
import { exitTechPreview, isTechPreview } from './preview';

/** The technician's app: their jobs and what they need to do them – no prices, invoices or takings. */
export default function TechApp() {
  return (
    <Routes>
      <Route path="/jobs/:id/video" element={<Compose />} />
      <Route
        path="*"
        element={
          <div className="shell tech-mode">
            {isTechPreview() && (
              <div className="preview-bar">
                Tech view <button className="link" onClick={() => exitTechPreview('/')}>Back to admin view</button>
              </div>
            )}
            <main className="content">
              <Routes>
                <Route path="/" element={<TechMyJobs />} />
                <Route path="/jobs/:id" element={<TechJob />} />
                <Route path="/account" element={<TechAccount />} />
                <Route path="/timesheets" element={<Timesheets />} />
                <Route path="/settings/help" element={<Help />} />
                <Route path="*" element={<TechMyJobs />} />
              </Routes>
            </main>
            <PushSetup />
            <nav className="bottom-nav">
              <div className="side-brand"><SpannrSymbol size={22} color="#38bdf8" /> <span>Spannr</span> <span className="tech-tag">Technician</span></div>
              <NavLink to="/" end><span className="nav-icon"><ClipboardList size={22} /></span><span>My jobs</span></NavLink>
              <NavLink to="/account"><span className="nav-icon"><UserRound size={22} /></span><span>Account</span></NavLink>
            </nav>
          </div>
        }
      />
    </Routes>
  );
}
