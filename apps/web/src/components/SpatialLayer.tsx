import { useLayoutEffect, useState, type ReactNode } from 'react';

import { LayerWindow, type Sample } from '~/lib/layerWindow';

// Keep a registered shell in the wall engine even when its content is absent.
export function SpatialLayer({
    id,
    registry,
    skip,
    children
}: {
    id: number;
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
                mount(next);
            }
        });
        return () => {
            registry.delete(id);
        };
    }, [id, registry, visibility, skip]);
    return mounted ? children(visibility) : null;
}
