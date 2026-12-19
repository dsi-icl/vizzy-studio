import { createFileRoute } from '@tanstack/react-router';

import { PRIVACY_NOTICE_UPDATED, PrivacyNotice } from '~/components/legal/PrivacyNotice';
import { LegalPage } from '~/components/LegalPage';

export const Route = createFileRoute('/legal/privacy')({
    head: () => ({
        meta: [{ title: 'Privacy notice · Vizzy Studio' }]
    }),
    component: () => (
        <LegalPage title="Privacy notice" description={PRIVACY_NOTICE_UPDATED}>
            <PrivacyNotice />
        </LegalPage>
    )
});
