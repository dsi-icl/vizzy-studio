import { LockSimpleIcon } from '@phosphor-icons/react';
import { createFileRoute } from '@tanstack/react-router';

import { WallNotice } from '~/components/wall/WallNotice';

export const Route = createFileRoute('/web-corsissue')({
    head: () => ({
        meta: [{ title: 'Site refuses to be shown · Vizzy Studio' }]
    }),
    component: WebRefused
});

/** Shown inside a web layer whose site refuses to be framed. */
function WebRefused() {
    return (
        <WallNotice
            icon={<LockSimpleIcon weight="thin" />}
            message="This site refuses to be shown here"
        />
    );
}
