import { Logo } from '@repo/ui/components/logo';
import { cn } from '@repo/ui/lib/utils';
import type { ReactNode } from 'react';

/**
 * A message that Vizzy draws on a wall screen or inside a web layer when it cannot show the slide
 * (D08). Always on the dark stage, whatever the theme, with the Vizzy Studio logo quietly at the
 * foot (decision 79). Sizes follow the smaller side of the screen or layer it fills, so the same
 * notice reads on a 1920 × 1080 panel and in a small web layer.
 */
export function WallNotice({
    icon,
    message,
    detail,
    className
}: {
    icon: ReactNode;
    message: ReactNode;
    detail?: ReactNode;
    className?: string;
}) {
    return (
        <div
            className={cn(
                // The stage is dark in both themes, so every token read on it is the dark one.
                'dark relative flex h-screen w-screen cursor-none flex-col items-center justify-center overflow-hidden bg-stage text-on-stage-2',
                className
            )}
        >
            <div className="flex flex-col items-center gap-[2.6vmin] px-[4vmin] text-center">
                <div className="text-on-stage-2 [&>svg]:size-[6.7vmin]">{icon}</div>
                <p className="text-[4.1vmin] leading-tight font-medium text-on-stage">{message}</p>
                {detail ? <div className="text-[2.8vmin] leading-snug">{detail}</div> : null}
            </div>
            <Logo
                label={null}
                className="absolute bottom-[5.2vmin] left-1/2 h-[4.1vmin] -translate-x-1/2 text-on-stage opacity-70"
            />
        </div>
    );
}
