import * as maplibre from 'maplibre-gl';
import { type Map as MapLibreMap } from 'maplibre-gl';

export const MAP_ZOOM_MIN = 0;
export const MAP_ZOOM_MAX = 20;

export type MapTouchGestureKind = 'zoom' | 'pitch';

export function clampMapView(zoom: number, pitch: number) {
    return {
        zoom: Math.max(MAP_ZOOM_MIN, Math.min(MAP_ZOOM_MAX, zoom)),
        pitch: Math.max(0, Math.min(80, pitch))
    };
}

export function classifyMapTouchGesture(
    startDistance: number,
    distance: number,
    startCenterY: number,
    centerY: number
): MapTouchGestureKind | null {
    if (startDistance <= 0 || distance <= 0) return null;
    const zoomMotion = Math.abs(Math.log2(distance / startDistance)) * 120;
    const pitchMotion = Math.abs(centerY - startCenterY);
    if (zoomMotion < 6 && pitchMotion < 8) return null;
    return zoomMotion > pitchMotion ? 'zoom' : 'pitch';
}

export function mapPinchZoomDelta(previousDistance: number, distance: number) {
    return previousDistance > 0 && distance > 0 ? Math.log2(distance / previousDistance) * 1.5 : 0;
}

export function mapPitchDelta(previousCenterY: number, centerY: number) {
    return (previousCenterY - centerY) * 0.15;
}

export function mapScrollPitchDelta(pixels: number) {
    return pixels * 0.12;
}

type MapCameraView = {
    longitude: number;
    latitude: number;
    zoom: number;
    pitch: number;
    bearing: number;
};

/** Calculate the center that leaves the cursor's geographic point in place. */
export function mapZoomCenterAtLocalPoint(
    map: Pick<MapLibreMap, 'getContainer' | '_camera'>,
    view: MapCameraView,
    nextZoom: number,
    point: { x: number; y: number },
    displaySize: { width: number; height: number }
): { longitude: number; latitude: number } | null {
    const container = map.getContainer();
    if (
        displaySize.width <= 0 ||
        displaySize.height <= 0 ||
        container.clientWidth <= 0 ||
        container.clientHeight <= 0
    )
        return null;

    // The editor stretches a smaller MapLibre viewport to the layer's bounds.
    // Its camera transform uses that smaller viewport's CSS pixel space.
    const mapPoint = new maplibre.Point(
        (point.x / displaySize.width) * container.clientWidth,
        (point.y / displaySize.height) * container.clientHeight
    );
    // A controlled preview can lag successive wheel events. Project the latest
    // authored view without mutating the live camera or its cached state.
    const center = new maplibre.LngLat(view.longitude, view.latitude);
    const camera: MapLibreMap['_camera'] = Object.create(map._camera, {
        renderedState: {
            value: {
                ...map._camera.renderedState,
                center,
                zoom: view.zoom,
                pitchInRadians: (clampMapView(view.zoom, view.pitch).pitch * Math.PI) / 180,
                bearingInRadians: (view.bearing * Math.PI) / 180
            }
        }
    });
    const location = camera.unproject(mapPoint);
    // On the ground plane the cursor offset scales inversely with zoom.
    const origin = maplibre.MercatorCoordinate.fromLngLat(center);
    const target = maplibre.MercatorCoordinate.fromLngLat(location);
    const scale = 1 - 2 ** (view.zoom - nextZoom);
    const x = origin.x + (target.x - origin.x) * scale;
    const y = origin.y + (target.y - origin.y) * scale;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const result = new maplibre.MercatorCoordinate(x, y).toLngLat();
    return { longitude: result.lng, latitude: result.lat };
}
