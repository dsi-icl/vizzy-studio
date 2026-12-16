import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const baseUrl =
    process.env.TEST_BASE_URL || `http://localhost:${process.env.WEB_HOST_PORT ?? '3870'}`;
const healthUrl = `${baseUrl}/`;
const maxAttempts = Number(process.env.TEST_PREPARE_MAX_ATTEMPTS ?? '30');
const delayMs = Number(process.env.TEST_PREPARE_DELAY_MS ?? '1000');
const ffmpegMaxAttempts = 120; // The boot-time verified download runs in the background.
const ffmpegVersion = '7.0.2'; // Keep in sync with docker-compose.test.yml.

async function waitForWeb() {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const response = await fetch(healthUrl, { method: 'GET' });
            if (response.ok) {
                console.log(`[test-harness] Web is ready at ${baseUrl}`);
                return;
            }
        } catch {
            // Ignore until retries exhausted.
        }
        await sleep(delayMs);
    }
    throw new Error(`[test-harness] Web did not become ready at ${baseUrl}`);
}

async function waitForFfmpeg() {
    for (let attempt = 1; attempt <= ffmpegMaxAttempts; attempt++) {
        const result = spawnSync(
            'docker',
            [
                'compose',
                '-f',
                'docker-compose.test.yml',
                'exec',
                '-T',
                'web',
                '/app/data/bin/ffmpeg',
                '-version'
            ],
            { encoding: 'utf8', timeout: 10_000 }
        );
        if (
            result.status === 0 &&
            typeof result.stdout === 'string' &&
            result.stdout.startsWith(`ffmpeg version ${ffmpegVersion}`)
        ) {
            console.log('[test-harness] Pinned FFmpeg is ready in /app/data/bin/ffmpeg');
            return;
        }
        await sleep(delayMs);
    }
    throw new Error(
        `[test-harness] FFmpeg ${ffmpegVersion} did not become available at /app/data/bin/ffmpeg; check the web installer logs and test volume`
    );
}

await waitForWeb();
await waitForFfmpeg();
await import('./seed.mjs');
process.exit(0);
