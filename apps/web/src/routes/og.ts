import { createFileRoute } from '@tanstack/react-router';
import satori from 'satori';

import fontDataURI from '~/assets/NotoSans-Regular.ttf?raw-hex';
import { OGCard } from '~/components/OGCard';

export const Route = createFileRoute('/og')({
    server: {
        handlers: {
            GET: async () => {
                const width = 1760 / 2;
                const height = 800 / 2;
                const fontData = Buffer.from(fontDataURI, 'hex');
                const svg = await satori(await OGCard({ width, height }), {
                    width,
                    height,
                    fonts: [
                        {
                            name: 'Noto Sans',
                            data: fontData
                        }
                    ]
                });

                return new Response(svg, {
                    headers: {
                        'Content-Type': 'image/svg+xml',
                        'Content-Disposition': 'filename="og.svg"'
                    }
                });
            }
        }
    }
});
