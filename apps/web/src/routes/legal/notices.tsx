import { DateDisplay } from '@repo/ui/components/date-display';
import { EmptyState, ErrorNotice, LoadingNotice } from '@repo/ui/components/feedback';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';

import { LegalPage } from '~/components/LegalPage';
import { buildInfo } from '~/lib/buildInfo';

type ThirdPartyPackage = {
    name: string;
    version: string;
    license: string;
    repository: string | null;
    homepage: string | null;
    author: string | null;
    licenseFiles: string[];
    licenseText: string | null;
};

type ThirdPartyNoticePayload = {
    generatedAt: string;
    packageCount: number;
    packages: ThirdPartyPackage[];
};

export const Route = createFileRoute('/legal/notices')({
    head: () => ({
        meta: [{ title: 'Third-party notices · Vizzy Studio' }]
    }),
    component: LegalNoticesPage
});

function LegalNoticesPage() {
    const [data, setData] = useState<ThirdPartyNoticePayload | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const noticesJsonUrl = `${import.meta.env.BASE_URL}third-party-notices.json`;
    const noticesTxtUrl = `${import.meta.env.BASE_URL}THIRD_PARTY_NOTICES.txt`;

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const response = await fetch(noticesJsonUrl);
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }
                const payload = (await response.json()) as ThirdPartyNoticePayload;
                if (!cancelled) setData(payload);
            } catch (err) {
                if (!cancelled) {
                    const reason = err instanceof Error ? err.message : String(err);
                    setError(reason);
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [noticesJsonUrl, attempt]);

    const grouped = useMemo(() => {
        if (!data) return [];
        const byLicense = new Map<string, ThirdPartyPackage[]>();
        for (const pkg of data.packages) {
            const key = pkg.license || 'UNKNOWN';
            const arr = byLicense.get(key) ?? [];
            arr.push(pkg);
            byLicense.set(key, arr);
        }
        return Array.from(byLicense.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([license, pkgs]) => ({
                license,
                packages: pkgs.sort((a, b) => a.name.localeCompare(b.name))
            }));
    }, [data]);

    return (
        <LegalPage
            title="Third-party notices"
            description="Generated from the dependencies in the production build."
        >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-text-2">
                <a
                    className="text-accent-text underline underline-offset-2"
                    href={noticesTxtUrl}
                    download
                >
                    Download full notice file
                </a>
                <span>
                    Build <code className="font-mono">{buildInfo.commitSha}</code>
                </span>
                <span>
                    Built <DateDisplay value={buildInfo.builtAt} fallback={buildInfo.builtAt} />
                </span>
                <a
                    className="text-accent-text underline underline-offset-2"
                    href="/api/version"
                    target="_blank"
                    rel="noreferrer"
                >
                    API version
                </a>
            </div>

            {error ? (
                <ErrorNotice
                    title="The notices could not be loaded"
                    body={
                        <>
                            Build the web app once to generate{' '}
                            <code className="font-mono">{noticesJsonUrl}</code>.
                        </>
                    }
                    detail={error}
                    onRetry={() => {
                        setError(null);
                        setAttempt((n) => n + 1);
                    }}
                />
            ) : null}

            {!data && !error ? <LoadingNotice>Loading notices</LoadingNotice> : null}

            {data ? (
                <>
                    <p className="text-text-2">
                        Generated{' '}
                        <DateDisplay value={data.generatedAt} fallback="not generated yet" /> ·{' '}
                        {data.packageCount} packages
                    </p>

                    {data.packageCount === 0 ? (
                        <EmptyState
                            title="No package data yet"
                            body="Run a production build to generate the full notice set."
                        />
                    ) : null}

                    <div className="flex flex-col gap-8">
                        {grouped.map((group) => (
                            <section key={group.license} className="flex flex-col gap-2">
                                <h2 className="text-body font-semibold">
                                    {group.license}{' '}
                                    <span className="font-normal text-text-2">
                                        {group.packages.length}
                                    </span>
                                </h2>
                                <div className="flex flex-col overflow-hidden rounded-box border border-line">
                                    {group.packages.map((pkg) => (
                                        <details
                                            key={`${pkg.name}@${pkg.version}`}
                                            className="group border-b border-line last:border-b-0"
                                        >
                                            <summary className="flex min-h-10 cursor-pointer items-center px-3 font-mono hover:bg-hover">
                                                {pkg.name}@{pkg.version}
                                            </summary>
                                            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 px-3 pt-1 pb-3">
                                                <dt className="text-text-2">Author</dt>
                                                <dd className="min-w-0 break-words">
                                                    {pkg.author ?? 'N/A'}
                                                </dd>
                                                <dt className="text-text-2">Repository</dt>
                                                <dd className="min-w-0 break-all">
                                                    <OptionalLink href={pkg.repository} />
                                                </dd>
                                                <dt className="text-text-2">Homepage</dt>
                                                <dd className="min-w-0 break-all">
                                                    <OptionalLink href={pkg.homepage} />
                                                </dd>
                                                <dt className="text-text-2">Licence files</dt>
                                                <dd className="min-w-0 break-words">
                                                    {pkg.licenseFiles.length > 0
                                                        ? pkg.licenseFiles.join(', ')
                                                        : 'N/A'}
                                                </dd>
                                                <pre className="col-span-2 mt-2 max-h-96 overflow-auto rounded-ctl bg-raised p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap select-text">
                                                    {pkg.licenseText ??
                                                        'Licence text not found in package files.'}
                                                </pre>
                                            </dl>
                                        </details>
                                    ))}
                                </div>
                            </section>
                        ))}
                    </div>
                </>
            ) : null}
        </LegalPage>
    );
}

function OptionalLink({ href }: { href: string | null }) {
    if (!href) return <>N/A</>;
    return (
        <a
            className="text-accent-text underline underline-offset-2"
            href={href}
            target="_blank"
            rel="noreferrer"
        >
            {href}
        </a>
    );
}
