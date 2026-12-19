/// <reference types="vite/client" />
import { Map, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

// MapLibre resolves the worker next to its unbundled module by default.
// Let Vite bundle the worker and its shared imports under the deployment base.
if (typeof window !== 'undefined') setWorkerUrl(workerUrl);
export { Map as MapLibreMap };
