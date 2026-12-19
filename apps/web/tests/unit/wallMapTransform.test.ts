import { expect, test } from 'bun:test';

import { Map as MapLibreMap, LngLat, Point } from 'maplibre-gl';

import { configureWallMapTransform } from '../../src/lib/wallMapTransform';
import { testCamera } from './mapCamera';

for (const [width, height] of [
    [900, 600],
    [30720, 4320]
]) {
    test('off-axis projection and label placement at ' + width + 'px', () => {
        const camera = testCamera(470, 400, 60, 25, 14);
        const full = testCamera(width, height, 60, 25, 14);
        const reference = Object.create(MapLibreMap.prototype, { _camera: { value: full } });
        let placement: typeof camera.projectedCamera | undefined;
        const map: MapLibreMap = Object.create(MapLibreMap.prototype, {
            _camera: { value: camera },
            style: {
                value: {
                    _updatePlacement(view: typeof camera.projectedCamera) {
                        placement = view;
                        return false;
                    }
                }
            }
        });
        const controller = configureWallMapTransform(map);
        for (const [x, y] of [
            [0, 0],
            [width - 470, height - 400],
            [width / 2 - 235, height / 2 - 200]
        ]) {
            const crop = { x, y, width: 470, height: 400 };
            controller.update({ fullWidth: width, fullHeight: height, crop });
            const view = camera.projectedCamera;
            map.style._updatePlacement(view, camera.context.worldCoordinateHelper, false, 0, false);
            expect(placement?.width).toBe(width === 900 ? width : 470);
            expect(view.nearZ).toBe(full.projectedCamera.nearZ);
            expect(view.farZ).toBe(full.projectedCamera.farZ);
            for (const point of [
                new LngLat(10, 50),
                new LngLat(10.012, 50.001),
                new LngLat(9.993, 49.996)
            ]) {
                const expected = reference.project(point);
                const actual = map.project(point);
                expect(actual.x + x).toBeCloseTo(expected.x, 5);
                expect(actual.y + y).toBeCloseTo(expected.y, 5);
                const restored = camera.unproject(new Point(actual.x, actual.y));
                expect(restored.lng).toBeCloseTo(point.lng, 6);
                expect(restored.lat).toBeCloseTo(point.lat, 6);
            }
        }
        controller.restore();
        expect(Object.hasOwn(camera, 'projectedCamera')).toBe(false);
    });
}
