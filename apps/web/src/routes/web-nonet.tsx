import { WifiSlashIcon } from '@phosphor-icons/react';
import { createFileRoute } from '@tanstack/react-router';

import { WallNotice } from '~/components/wall/WallNotice';

export const Route = createFileRoute('/web-nonet')({
    head: () => ({
        meta: [{ title: 'Couldn’t load this page · Vizzy Studio' }]
    }),
    component: WebFetchError
});

/** Shown inside a web layer whose page could not be fetched. */
function WebFetchError() {
    return <WallNotice icon={<WifiSlashIcon weight="thin" />} message="Couldn’t load this page" />;
}
