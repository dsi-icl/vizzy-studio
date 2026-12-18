import { Logo } from '@repo/ui/components/logo';
import { FC } from 'react';

interface CardProps {
    width: number;
    height: number;
}

// Satori draws outside the page, so it cannot read the theme variables: these are the dark
// theme's page colour (decision 51), the logotype's ink on dark (decision 79) and the landing
// room's warm lamp.
const PAGE = '#0a0a0a';
const INK = '#f6f7fa';
const LAMP = '228, 138, 88';

/** The social preview card (`/og`): the Vizzy Studio logotype in the landing's lit room. */
export const OGCard: FC<CardProps> = ({ width, height }) => {
    const logoHeight = Math.round(height / 5);
    return (
        <div
            style={{
                display: 'flex',
                height,
                width,
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'column',
                gap: height / 16,
                backgroundColor: PAGE,
                backgroundImage: `radial-gradient(ellipse 70% 60% at 50% 62%, rgba(${LAMP}, 0.32), rgba(${LAMP}, 0.08) 55%, rgba(${LAMP}, 0) 100%)`,
                color: INK
            }}
        >
            <Logo
                label={null}
                width={(logoHeight * 182) / 36}
                height={logoHeight}
                style={{ color: INK }}
            />
            <div
                style={{
                    fontSize: height / 16,
                    color: 'rgba(246, 247, 250, 0.7)',
                    letterSpacing: -0.2
                }}
            >
                Data Observatory
            </div>
        </div>
    );
};

export default OGCard;
