import { lookup } from 'node:dns/promises';
import { mkdirSync } from 'node:fs';
import net from 'node:net';

import { db } from '@repo/db';
import { env, bootHealth } from '@repo/env';
import handler, { createServerEntry } from '@tanstack/react-start/server-entry';
import { MongoClient } from 'mongodb';

import { objectStore } from '~/lib/assetStorage';
import { startMediaWorker } from '~/lib/jobs/mediaWorker';
import { UPLOAD_DIR, TMP_DIR, ASSET_DIR } from '~/lib/serverVariables';
import { getBootstrapStatus } from '~/server/bootstrap';
import { loadWallBindings } from '~/server/bus/bus.binding';
import { getCluster, startGatewayCluster } from '~/server/cluster';
import { startSignageRunner } from '~/server/signageRunner';
import { flushLastSeen } from '~/server/user-last-seen';
import { startWorkspaceRuntime } from '~/server/workspace/runtime';

import { verifyDestination } from '../../../packages/db/src/storageDestination';
import { drainGateway } from './server/drain';

const bootIssues: string[] = [...bootHealth.issues];
try {
    objectStore();
} catch {
    bootIssues.push('Invalid shared storage configuration. Check VIZZY_S3 settings.');
}
let startupChecksPromise: Promise<void> | null = null;

try {
    mkdirSync(UPLOAD_DIR, { recursive: true });
    mkdirSync(TMP_DIR, { recursive: true });
    mkdirSync(ASSET_DIR, { recursive: true });
} catch (err) {
    console.error('Asset management directory creation failed:', err);
    bootIssues.push('Unable to initialize storage directories (UPLOAD_DIR/TMP_DIR/ASSET_DIR).');
}

function renderBootErrorPage(issues: string[]): string {
    const items = issues.map((issue) => `<li>${issue}</li>`).join('');
    return `<!doctype html>
    <html lang="en">
        <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>Vizzy Studio Unavailable</title>
        <style>
            :root { color-scheme: dark; }
            body {
                margin: 0;
                min-height: 100vh;
                display: grid;
                place-items: center;
                background: #0a0a0a;
                color: #a3a3a3;
                font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif;
            }
            .card {
                width: min(860px, calc(100vw - 32px));
                border: 1px solid #27272a;
                border-radius: 16px;
                padding: 24px;
                background: linear-gradient(180deg, #111113, #0d0d0f);
                box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
            }
            h1 { margin: 0 0 8px; color: #fafafa; font-size: 22px; }
            p { margin: 0 0 16px; color: #a1a1aa; }
            ul { margin: 0; padding-left: 18px; color: #d4d4d8; }
            li { margin: 4px 0; }
            .hint { margin-top: 18px; color: #71717a; font-size: 13px; }
        </style>
        </head>
            <body>
                <main class="card">
                    <h1>Service temporarily unavailable</h1>
                    <p>Vizzy Studio started in degraded mode due to missing or invalid startup configuration.</p>
                    <ul>${items}</ul>
                    <p class="hint">Update environment configuration and restart the service.</p>
                </main>
            </body>
    </html>`;
}

async function verifyMongoReplicaSet(): Promise<void> {
    if (!env.SERVER_DATABASE_URL) return;

    let client: MongoClient | null = null;
    try {
        client = new MongoClient(env.SERVER_DATABASE_URL, {
            serverSelectionTimeoutMS: 5000,
            connectTimeoutMS: 5000
        });
        await client.connect();

        const adminDb = client.db('admin');
        let hello: Record<string, unknown>;
        try {
            hello = (await adminDb.command({ hello: 1 })) as Record<string, unknown>;
        } catch {
            // Backward compatibility with older Mongo deployments that do not support hello.
            hello = (await adminDb.command({ isMaster: 1 })) as Record<string, unknown>;
        }

        const setName = typeof hello?.setName === 'string' ? hello.setName : null;
        const serverMsg = typeof hello?.msg === 'string' ? hello.msg : null;
        const isMongos = serverMsg === 'isdbgrid';
        const hasReplicaSet = typeof setName === 'string' && setName.length > 0;

        // Accept either:
        // 1) direct replica-set mongod topology (`setName` present), or
        // 2) mongos router topology (`msg: isdbgrid`) in front of a sharded cluster.
        if (hasReplicaSet || isMongos) {
            try {
                await verifyDestination(
                    client.db(),
                    objectStore()?.namespace,
                    true,
                    env.SERVER_CONFIG_ENCRYPTION_KEY
                );
            } catch {
                bootIssues.push(
                    'Unable to confirm storage destination. Check the database, S3 endpoint and bucket.'
                );
            }
        }
        if (!hasReplicaSet && !isMongos) {
            bootIssues.push(
                'MongoDB is reachable but did not report replica-set or mongos topology. Change streams require replica-set-backed deployments (direct RS or mongos).'
            );
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        bootIssues.push(`MongoDB connectivity check failed: ${message}`);
    } finally {
        if (client) {
            await client.close().catch(() => {});
        }
    }
}

function isNetworkCheckEnabled(): boolean {
    return !['0', 'false', 'off', 'no'].includes(env.BOOT_NETWORK_CHECK_ENABLED.toLowerCase());
}

async function verifyOutboundConnectivity(): Promise<void> {
    if (!isNetworkCheckEnabled()) return;

    const host = env.BOOT_NETWORK_CHECK_HOST;
    const port = env.BOOT_NETWORK_CHECK_PORT;
    const timeoutMs = env.BOOT_NETWORK_CHECK_TIMEOUT_MS;

    try {
        await lookup(host);
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(
            `[Boot] Network bootstrap check warning: DNS resolution failed for "${host}" (${message}). Outbound connectivity may be degraded.`
        );
        return;
    }

    await new Promise<void>((resolve) => {
        const socket = new net.Socket();
        let done = false;

        const finish = (issue?: string) => {
            if (done) return;
            done = true;
            socket.destroy();
            if (issue) {
                console.warn(`[Boot] ${issue}`);
            }
            resolve();
        };

        socket.setTimeout(timeoutMs);
        socket.once('connect', () => finish());
        socket.once('timeout', () =>
            finish(
                `Network bootstrap check warning: connection timeout to "${host}:${port}" after ${timeoutMs}ms. Outbound connectivity may be degraded.`
            )
        );
        socket.once('error', (err) => {
            const message = err instanceof Error ? err.message : String(err);
            finish(
                `Network bootstrap check warning: could not connect to "${host}:${port}" (${message}). Outbound connectivity may be degraded.`
            );
        });

        socket.connect(port, host);
    });
}

type Stop = () => Promise<void>;
let stopCluster: Stop | undefined;
const stops: Stop[] = [];
let shuttingDown = false;
let requests = 0;
async function shutdownGateway() {
    if (shuttingDown) return;
    shuttingDown = true;
    await startupChecksPromise?.catch(() => {});
    getCluster()?.drain();
    await drainGateway({
        workers: stops,
        requests: async () => {
            while (requests) await new Promise((resolve) => setTimeout(resolve, 25));
        },
        flush: [
            () => (process as typeof process & { __stopVizzyBus?: Stop }).__stopVizzyBus?.(),
            flushLastSeen
        ],
        leave: () => stopCluster?.(),
        disconnect: () => db.client?.close()
    });
    console.log('[Gateway] Shutdown complete');
}
function shutdown() {
    void shutdownGateway().catch((error) => {
        process.exitCode = 1;
        console.error('[Gateway] Shutdown failed', error);
    });
}
async function runStartupChecksOnce(): Promise<void> {
    if (!startupChecksPromise) {
        if (env.NODE_ENV === 'production') {
            process.on('SIGTERM', shutdown);
            process.on('SIGINT', shutdown);
        }
        startupChecksPromise = (async () => {
            if (bootIssues.length > 0) return;
            await verifyMongoReplicaSet();
            if (bootIssues.length > 0) return;
            await verifyOutboundConnectivity();
            if (bootIssues.length > 0) return;
            await getBootstrapStatus();
            stopCluster = startGatewayCluster();
            // Bindings outlive the process; their revisions and release timers come from MongoDB.
            void loadWallBindings().catch((error) =>
                console.error('[Boot] Could not load wall bindings', error)
            );
            const media = await startMediaWorker();
            if (media) stops.push(media);
            const signage = startSignageRunner();
            if (signage) stops.push(signage);
            stops.push(startWorkspaceRuntime());
        })();
    }
    await startupChecksPromise;
}

export default createServerEntry({
    async fetch(request) {
        if (shuttingDown) return new Response('Draining', { status: 503 });
        requests++;
        try {
            await runStartupChecksOnce();
            if (new URL(request.url).pathname === '/api/ready') {
                const status = bootIssues.length
                    ? 'startup'
                    : (getCluster()?.readiness() ?? 'discovery');
                return Response.json(
                    { status },
                    {
                        status: status === 'ready' ? 200 : 503,
                        headers: { 'Cache-Control': 'no-store' }
                    }
                );
            }
            if (bootIssues.length > 0) {
                console.error('[Boot] Startup checks encountered issues:', bootIssues);
                const publicIssues =
                    env.NODE_ENV === 'production'
                        ? [
                              'Startup configuration or upstream connectivity issue detected. Please check server logs.'
                          ]
                        : bootIssues;
                const url = new URL(request.url);
                if (url.pathname.startsWith('/api/')) {
                    return new Response(
                        JSON.stringify({
                            error: 'service_unavailable',
                            message:
                                'Service started in degraded mode due to startup configuration issues.',
                            issues: publicIssues
                        }),
                        { status: 503, headers: { 'Content-Type': 'application/json' } }
                    );
                }
                return new Response(renderBootErrorPage(publicIssues), {
                    status: 503,
                    headers: { 'Content-Type': 'text/html; charset=utf-8' }
                });
            }
            return await handler.fetch(request);
        } finally {
            requests--;
        }
    }
});
