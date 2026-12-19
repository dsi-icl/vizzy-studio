import { LngLat, type Map as MapLibreMap } from 'maplibre-gl';

// Exercise MapLibre's camera math without creating a DOM or a WebGL context.
const source = (name: string) =>
    import(new URL('./src/' + name + '.ts', import.meta.resolve('maplibre-gl/package.json')).href);
const { Camera } = await source('ui/camera');
const { createCameraContext } = await source('camera/camera_context');
const { createCameraViewState } = await source('store/camera_view_state');
export function testCamera(
    width: number,
    height: number,
    pitch: number,
    bearing: number,
    zoom = 4,
    center = new LngLat(10, 50)
): MapLibreMap['_camera'] {
    return Object.create(Camera.prototype, {
        context: { value: createCameraContext() },
        terrain: { value: undefined },
        renderedState: {
            value: {
                ...createCameraViewState(),
                width,
                height,
                zoom,
                center,
                pitchInRadians: (pitch * Math.PI) / 180,
                bearingInRadians: (bearing * Math.PI) / 180,
                fovInRadians: Math.PI / 18
            }
        }
    });
}
