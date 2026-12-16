import { useLayoutEffect, useState, type ReactNode } from 'react';

import { LayerWindow, type Sample } from '~/lib/layerWindow';
import type { WallEngine } from '~/lib/wallEngine';

// Keep a registered shell in the wall engine even when its content is absent.
export function SpatialLayer({
    id,
    registry,
    engine,
    skip,
    children
}: {
    id: number;
    engine: WallEngine | null;
    registry: Map<number, Sample>;
    skip: () => void;
    children: (visibility: LayerWindow) => ReactNode;
}) {
    const [visibility] = useState(() => new LayerWindow());
    const [mounted, mount] = useState(false);
    useLayoutEffect(() => {
        let present = visibility.current !== undefined && visibility.current.phase !== 'detached';
        let first = true;
        registry.set(id, (pose, target, tile, visible, now) => {
            const next = visibility.sample(pose, target, tile, visible, now) !== 'detached';
            if (first && !visible) skip();
            first = false;
            if (present !== next) {
                present = next;
                const probe = next && engine?.spatialShadow;
                visibility.measure(probe ? (ms, late) => probe.loaded(ms, late) : undefined);
                mount(next);
            }
            if (visible && visibility.awaitingReady) {
                const active = engine?.spatialShadow;
                if (active) active.stats.unreadyFrames++;
            }
            return visibility.needsFrame || (visible && visibility.awaitingReady);
        });
        return () => {
            registry.delete(id);
        };
    }, [id, registry, visibility, skip, engine]);
    return mounted ? children(visibility) : null;
}
