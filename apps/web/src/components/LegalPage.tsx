import { ArrowLeftIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { PageHead } from '@repo/ui/components/page-head';

/** Layout of the privacy and third-party notice pages: Back, a page head and a reading column. */
export function LegalPage({
    title,
    description,
    children
}: {
    title: React.ReactNode;
    description?: React.ReactNode;
    children: React.ReactNode;
}) {
    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8 select-text max-md:px-4">
            <Button
                variant="ghost"
                size="sm"
                className="-ml-2 self-start"
                onClick={() => {
                    if (window.history.length > 1) {
                        window.history.back();
                        return;
                    }
                    window.location.href = '/';
                }}
            >
                <ArrowLeftIcon />
                Back
            </Button>
            <PageHead title={title} description={description} />
            {children}
        </div>
    );
}
