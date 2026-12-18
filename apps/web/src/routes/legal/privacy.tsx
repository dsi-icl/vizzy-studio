import { createFileRoute } from '@tanstack/react-router';

import { LegalPage } from '~/components/LegalPage';
import { NewTabAnchor } from '~/components/NewTabLink';

export const Route = createFileRoute('/legal/privacy')({
    head: () => ({
        meta: [{ title: 'Privacy notice · Vizzy Studio' }]
    }),
    component: PrivacyNoticePage
});

function PrivacyNoticePage() {
    return (
        <LegalPage title="Privacy notice" description="Last updated: 17 April 2026">
            <div className="flex flex-col gap-6 text-body">
                <section>
                    <h2 className="text-body font-semibold">What this app collects</h2>
                    <p className="mt-1.5 text-text-2">
                        Vizzy Studio stores account and project information needed to run the
                        service. This may include your account identifier (such as email), project
                        metadata, collaborators, uploaded assets, and editing activity.
                    </p>
                </section>

                <section>
                    <h2 className="text-body font-semibold">Cookies and session use</h2>
                    <p className="mt-1.5 text-text-2">
                        This application uses essential cookies to keep you signed in and to
                        maintain secure user sessions. These cookies are required for authentication
                        and core functionality and are not used for advertising.
                    </p>
                </section>

                <section>
                    <h2 className="text-body font-semibold">Uploaded assets</h2>
                    <p className="mt-1.5 text-text-2">
                        Files you upload (for example images, videos, fonts, and related metadata)
                        are stored so projects can be edited and rendered. If assets are removed in
                        the app, they may be soft-deleted first as part of normal project and
                        administration workflows.
                    </p>
                </section>

                <section>
                    <h2 className="text-body font-semibold">How data is used</h2>
                    <p className="mt-1.5 text-text-2">
                        Collected data is used to provide access control, project collaboration,
                        content management, auditing, and service reliability.
                    </p>
                </section>

                <section>
                    <h2 className="text-body font-semibold">Contact</h2>
                    <p className="mt-1.5 text-text-2">
                        For questions about privacy or data handling, contact{' '}
                        <NewTabAnchor
                            className="text-accent-text underline underline-offset-2"
                            href="mailto:f.guitton@imperial.ac.uk"
                        >
                            f.guitton@imperial.ac.uk
                        </NewTabAnchor>
                        .
                    </p>
                </section>
            </div>
        </LegalPage>
    );
}
