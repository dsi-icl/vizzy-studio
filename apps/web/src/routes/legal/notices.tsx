import { createFileRoute } from '@tanstack/react-router';

import { ThirdPartyNotices } from '~/components/legal/ThirdPartyNotices';
import { LegalPage } from '~/components/LegalPage';

export const Route = createFileRoute('/legal/notices')({
    head: () => ({
        meta: [{ title: 'Third-party notices · Vizzy Studio' }]
    }),
    component: () => (
        <LegalPage title="Third-party notices">
            <ThirdPartyNotices />
        </LegalPage>
    )
});
