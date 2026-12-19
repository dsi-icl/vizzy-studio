import { describe, expect, test } from 'bun:test';

import { LngLat, Point, type Map as MapLibreMap } from 'maplibre-gl';

import {
    clampMapView,
    classifyMapTouchGesture,
    mapPinchZoomDelta,
    mapPitchDelta,
    mapScrollPitchDelta,
    mapZoomCenterAtLocalPoint
} from '../../src/lib/mapViewGestures';
import { testCamera } from './mapCamera';

describe('selected map gestures', () => {
    test('parallel two-finger movement changes pitch despite slight pinch jitter', () => {
        expect(classifyMapTouchGesture(100, 102, 250, 230)).toBe('pitch');
        expect(mapPitchDelta(250, 230)).toBeGreaterThan(0);
        expect(mapPitchDelta(230, 250)).toBeLessThan(0);
        expect(mapScrollPitchDelta(-20)).toBeLessThan(0);
        expect(mapScrollPitchDelta(20)).toBeGreaterThan(0);
    });

    test('pinching changes zoom despite slight center drift', () => {
        expect(classifyMapTouchGesture(100, 130, 250, 253)).toBe('zoom');
        expect(mapPinchZoomDelta(100, 130)).toBeGreaterThan(0);
        expect(mapPinchZoomDelta(130, 100)).toBeLessThan(0);
    });

    test('small movement stays undecided and camera limits match the parameter fields', () => {
        expect(classifyMapTouchGesture(100, 101, 250, 253)).toBeNull();
        expect(clampMapView(-1, 95)).toEqual({ zoom: 0, pitch: 80 });
        expect(clampMapView(21, -2)).toEqual({ zoom: 20, pitch: 0 });
    });

    test.each([
        { pitch: 0, bearing: 0 },
        { pitch: 50, bearing: 30 }
    ])(
        'keeps the cursor location fixed with pitch $pitch and bearing $bearing',
        ({ pitch, bearing }) => {
            const camera = testCamera(160, 60, pitch, bearing);
            const map = {
                getContainer: () => ({ clientWidth: 160, clientHeight: 60 }),
                _camera: camera
            } as Pick<MapLibreMap, 'getContainer' | '_camera'>;
            const cursor = new Point(120, 30);
            const originalLocation = camera.unproject(cursor);

            const center = mapZoomCenterAtLocalPoint(
                map,
                { longitude: 10, latitude: 50, zoom: 4, pitch, bearing },
                5,
                { x: 600, y: 150 },
                { width: 800, height: 300 }
            );
            expect(center).not.toBeNull();
            if (!center) throw new Error('Expected a zoom center');
            expect(center.longitude).not.toBeCloseTo(originalLocation.lng);
            expect(camera.renderedState.center.lng).toBe(10);
            expect(camera.renderedState.zoom).toBe(4);

            const afterLocation = testCamera(
                160,
                60,
                pitch,
                bearing,
                5,
                new LngLat(center.longitude, center.latitude)
            ).unproject(cursor);
            expect(afterLocation.lng).toBeCloseTo(originalLocation.lng, 6);
            expect(afterLocation.lat).toBeCloseTo(originalLocation.lat, 6);

            // The controlled preview can lag the editor store by a frame. A second
            // wheel event must use the latest authored view, not the stale preview.
            const nextCenter = mapZoomCenterAtLocalPoint(
                map,
                { ...center, zoom: 5, pitch, bearing },
                5.5,
                { x: 600, y: 150 },
                { width: 800, height: 300 }
            );
            expect(nextCenter).not.toBeNull();
            if (!nextCenter) throw new Error('Expected a second zoom center');
            const secondLocation = testCamera(
                160,
                60,
                pitch,
                bearing,
                5.5,
                new LngLat(nextCenter.longitude, nextCenter.latitude)
            ).unproject(cursor);
            expect(secondLocation.lng).toBeCloseTo(originalLocation.lng, 6);
            expect(secondLocation.lat).toBeCloseTo(originalLocation.lat, 6);
        }
    );
});
