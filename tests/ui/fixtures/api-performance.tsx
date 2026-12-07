import { ApiEditorProvider } from '../../../src/app/ApiEditorProvider';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import { RouteEditor } from '../../../src/features/api/mock/RouteEditor';
import { newRoute } from '../../../src/features/api/mock/model';
import '../../../src/app/styles.css';

function RouteFixture() {
  const [routes, setRoutes] = useState([newRoute()]);
  const [invalid, setInvalid] = useState(false);
  return (
    <>
      <RouteEditor routes={routes} change={setRoutes} invalid={setInvalid} disabled={false} />
      <output data-testid="routes">{invalid ? 'invalid' : JSON.stringify(routes)}</output>
    </>
  );
}
applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(
  <ApiEditorProvider>
    <RouteFixture />
  </ApiEditorProvider>,
);
