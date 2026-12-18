import { GlobeSimpleIcon } from '@phosphor-icons/react';
import { createFileRoute } from '@tanstack/react-router';

import { WallNotice } from '~/components/wall/WallNotice';

export const Route = createFileRoute('/web-placeholder')({
    head: () => ({
        meta: [{ title: 'No address set · Vizzy Studio' }]
    }),
    component: WebPlaceholder
});

/** Shown inside a web layer that has no address. */
function WebPlaceholder() {
    return <WallNotice icon={<GlobeSimpleIcon weight="thin" />} message="No address set" />;
}
