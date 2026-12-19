import { Button } from '@repo/ui/components/button';
import { Link } from '@tanstack/react-router';

/**
 * A project that does not exist and one the person may not open get the same refusal, so the page
 * never tells who can see what. The server answers 404.
 */
export function ProjectUnavailable() {
    return (
        <div className="flex flex-col items-start gap-3 px-gutter py-10">
            <h1 className="text-title font-semibold">You don’t have access to this project</h1>
            <p className="text-text-2">
                It may not exist, or it has not been shared with you. Ask its owner to add you.
            </p>
            <Button nativeButton={false} render={<Link to="/quarry" />}>
                Back to projects
            </Button>
        </div>
    );
}
