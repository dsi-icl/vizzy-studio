import type { Map as MapLibreMap } from 'maplibre-gl';

type Camera = MapLibreMap['_camera'];
type Projection = Camera['projectedCamera'];
type Matrix = Projection['projectionMatrix'];
type Crop = { x: number; y: number; width: number; height: number };
type Frame = { fullWidth: number; fullHeight: number; crop: Crop };

// Left multiply by an affine clip-space remap. Preserve depth and homogeneous w.
function forward(m: Matrix, sx: number, sy: number, tx: number, ty: number) {
    const out = new Float64Array(m);
    for (let i = 0; i < 16; i += 4) {
        out[i] = sx * m[i] + tx * m[i + 3];
        out[i + 1] = sy * m[i + 1] + ty * m[i + 3];
    }
    return out;
}
// Right multiply the inverse camera matrix by the inverse remap.
function inverse(m: Matrix, sx: number, sy: number, tx: number, ty: number) {
    const out = new Float64Array(m);
    for (let i = 0; i < 4; i++) {
        out[i] = m[i] / sx;
        out[i + 4] = m[i + 4] / sy;
        out[i + 12] = m[i + 12] - tx * out[i] - ty * out[i + 4];
    }
    return out;
}

export function cropProjection(full: Projection, local: Projection, crop: Crop): Projection {
    if (full.projection !== 'mercator' || local.projection !== 'mercator') return local;
    const { x, y, width, height } = crop;
    const sx = full.width / width,
        sy = full.height / height;
    const tx = sx - 1 - (2 * x) / width,
        ty = 1 - sy + (2 * y) / height;
    const clip = (m: Matrix) => forward(m, sx, sy, tx, ty);
    const fovInRadians = 2 * Math.atan(height / (2 * full.cameraToCenterDistance));
    const centerPoint = full.centerPoint.clone();
    centerPoint.x -= x;
    centerPoint.y -= y;
    return {
        ...full,
        width,
        height,
        centerPoint,
        fovInRadians,
        fov: (fovInRadians * 180) / Math.PI,
        pixelsToGLUnits: local.pixelsToGLUnits,
        pixelsToClipSpaceMatrix: local.pixelsToClipSpaceMatrix,
        clipSpaceToPixelsMatrix: local.clipSpaceToPixelsMatrix,
        projectionMatrix: clip(full.projectionMatrix),
        modelViewProjectionMatrix: clip(full.modelViewProjectionMatrix),
        inverseProjectionMatrix: inverse(full.inverseProjectionMatrix, sx, sy, tx, ty),
        inverseModelViewProjectionMatrix: inverse(
            full.inverseModelViewProjectionMatrix,
            sx,
            sy,
            tx,
            ty
        ),
        alignedModelViewProjectionMatrix: clip(full.alignedModelViewProjectionMatrix),
        mercatorMatrix: clip(full.mercatorMatrix),
        fogMatrix: clip(full.fogMatrix),
        pixelMatrix: forward(full.pixelMatrix, 1, 1, -x, -y),
        pixelMatrix3D: forward(full.pixelMatrix3D, 1, 1, -x, -y),
        pixelMatrixInverse: inverse(full.pixelMatrixInverse, 1, 1, -x, -y)
    };
}

// MapLibre 6 derives immutable projections from camera state. Isolate the two
// private integration points here. Never resize the GL canvas to the full wall.
export function configureWallMapTransform(map: MapLibreMap) {
    const camera = map._camera;
    const prototype: Camera = Object.getPrototypeOf(camera);
    const project = (state: Camera['renderedState']): Projection =>
        Reflect.get(prototype, 'projectedCamera', {
            renderedState: state,
            context: camera.context
        });
    let frame: Frame | undefined;
    let cached: { state: Camera['renderedState']; full: Projection; local: Projection } | undefined;
    let unhook = () => {};
    let style: MapLibreMap['style'] | undefined;
    Object.defineProperty(camera, 'projectedCamera', {
        configurable: true,
        get() {
            const state = camera.renderedState;
            if (!frame || !state.width || !state.height) return project(state);
            if (cached?.state === state) return cached.local;
            const full = project({
                ...state,
                width: frame.fullWidth,
                height: frame.fullHeight,
                fovInRadians: Math.PI / 18
            });
            const local = cropProjection(full, project(state), frame.crop);
            cached = { state, full, local };
            return local;
        }
    });
    return {
        update(next: Frame) {
            frame = next;
            cached = undefined;
            const current = map.style;
            if (current === style) return;
            unhook();
            style = current;
            if (!current) return;
            // Share the collision grid across crops unless it would be too large.
            const placement = current._updatePlacement;
            current._updatePlacement = function (view, ...args) {
                const full = cached?.full;
                const shared =
                    full &&
                    cached?.local === view &&
                    full.width <= 8192 &&
                    full.height <= 8192 &&
                    full.width * full.height <= 16_000_000;
                return placement.call(this, shared ? full : view, ...args);
            };
            unhook = () => {
                current._updatePlacement = placement;
            };
        },
        restore() {
            unhook();
            Reflect.deleteProperty(camera, 'projectedCamera');
        }
    };
}
