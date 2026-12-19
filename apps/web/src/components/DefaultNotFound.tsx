import { CompassIcon } from '@phosphor-icons/react';

import { BackButton, HomeButton, StatusPage } from './StatusPage';

export function DefaultNotFound() {
    return (
        <StatusPage
            icon={CompassIcon}
            code="404"
            title="Page not found"
            body="This address does not lead to a page in Vizzy. It may have moved, or the link may be mistyped."
        >
            <BackButton variant="default" />
            <HomeButton />
        </StatusPage>
    );
}
