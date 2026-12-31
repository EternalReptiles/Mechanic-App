import { useCloud } from '../cloud/CloudProvider';
import { exitTechPreview, isTechPreview, startTechPreview } from './preview';

/** Owners and admins: one tap between the full app and what a technician sees (this phone only). */
export default function ViewSwitch() {
  const { isAdmin } = useCloud();
  const tech = isTechPreview();
  if (!isAdmin) return null;
  return (
    <div className="seg two view-switch" role="group" aria-label="App view">
      <button className={!tech ? 'on solid' : ''} onClick={() => tech && exitTechPreview('/')}>Admin view</button>
      <button className={tech ? 'on solid tech' : ''} onClick={() => !tech && startTechPreview()}>Tech view</button>
    </div>
  );
}
