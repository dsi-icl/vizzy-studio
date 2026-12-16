import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import {
    activate,
    configure,
    discover,
    home,
    install,
    probe,
    read,
    release,
    required,
    storageKeys,
    parse,
    run,
    serviceNames,
    systemctl
} from './deployment';
import { resolveStorage, syncStorage } from './storage';
import { supervise } from './supervisor';

const help = `vizzy setup [--interface NAME | --address IPv4] [--stdin]
vizzy storage-import | storage-sync | activate | rollback | status | start | stop | restart | logs | doctor
vizzy supervisor IMAGE@sha256:DIGEST (systemd)`;

async function main() {
    const args = process.argv.slice(2);
    const [command, ...rest] = args;
    if (!command || command === '--help' || command === 'help') {
        console.log(help);
        return;
    }
    if (
        ![
            'setup',
            'storage-import',
            'storage-sync',
            'activate',
            'rollback',
            'status',
            'start',
            'stop',
            'restart',
            'logs',
            'doctor',
            'supervisor',
            'uninstall-units'
        ].includes(command)
    )
        throw Error(help);
    process.umask(0o077);
    process.env.PATH = '/usr/bin:/usr/sbin';
    const uid = Number(execFileSync('/usr/bin/id', ['-u', 'vizzy'], { encoding: 'utf8' }));
    if (!uid) throw Error('Invalid service account');
    if (process.getuid?.() === 0) {
        if (command === 'supervisor')
            throw Error('Use sudo vizzy start to run the supervisor under systemd');
        if (command === 'setup') {
            run('loginctl', 'enable-linger', 'vizzy');
        }
        if (command === 'setup' || command === 'uninstall-units') {
            run('systemctl', 'start', 'user@' + uid + '.service');
        }
        process.chdir('/');
        const lock = ['logs', 'status', 'doctor'].includes(command)
            ? []
            : ['flock', home + '/.activation.lock'];
        run(
            '/usr/sbin/runuser',
            '-u',
            'vizzy',
            '--',
            '/usr/bin/env',
            '-i',
            'HOME=' + home,
            'USER=vizzy',
            'PATH=/usr/bin:/usr/sbin',
            'XDG_RUNTIME_DIR=/run/user/' + uid,
            'DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/' + uid + '/bus',
            ...lock,
            '/usr/bin/vizzy',
            ...args
        );
        return;
    }
    if (process.getuid?.() !== uid) throw Error('Run with sudo');
    if (command === 'supervisor') {
        if (rest.length !== 1) throw Error(help);
        return supervise(home, rest[0], 8, 2);
    }
    if (command !== 'setup' && rest.length) throw Error(help);
    if (command === 'storage-sync') {
        await syncStorage(home, false, true);
        console.log('Resolved storage.s3. Restart the local services to apply the credentials.');
        return;
    }
    if (command === 'storage-import') {
        await syncStorage(home, true);
        console.log('Imported encrypted storage.s3');
        return;
    }
    if (command === 'setup') {
        const { values } = parseArgs({
            args: rest,
            options: {
                interface: { type: 'string' },
                address: { type: 'string' },
                stdin: { type: 'boolean' }
            }
        });
        if (values.interface && values.address) throw Error(help);
        const address =
            values.address ??
            discover(
                JSON.parse(
                    execFileSync('ip', ['-j', '-4', 'addr', 'show', 'up'], { encoding: 'utf8' })
                ),
                values.interface
            );
        console.log('Selected host address', address);
        const ask = (keys: string[]) =>
            keys
                .map(
                    (key) =>
                        key +
                        '=' +
                        execFileSync('systemd-ask-password', [key], {
                            encoding: 'utf8',
                            stdio: ['inherit', 'pipe', 'inherit']
                        }).trimEnd()
                )
                .join('\n');
        let text = await resolveStorage(
            values.stdin ? readFileSync(0, 'utf8') : ask([...required, 'IMAGE_DEEP_ZOOM_NODE_ID'])
        );
        if (!values.stdin && !parse(text).VIZZY_S3_ENDPOINT)
            text += '\n' + ask([...storageKeys, 'VIZZY_S3_REGION']);
        configure(home, address, text);
    }
    if (['setup', 'activate', 'rollback'].includes(command)) {
        if (!existsSync(home + '/studio.env')) throw Error('Run vizzy setup first');
        const text = read(command === 'rollback' ? home + '/previous' : release);
        if (command === 'activate') await syncStorage(home);
        await activate(home, text);
        console.log('Active release', text.split('\n')[0]);
        return;
    }
    const services = serviceNames(home);
    if (command === 'logs')
        return run('journalctl', '--user', ...services.flatMap((name) => ['-u', name]), '-f');
    if (command === 'uninstall-units') {
        for (const unit of services) {
            const state = execFileSync(
                'systemctl',
                ['--user', 'show', '--property=LoadState', '--value', unit],
                { encoding: 'utf8' }
            );
            if (state.trim() !== 'not-found') systemctl('stop', unit);
        }
        return install(home);
    }
    if (command === 'status' || command === 'doctor') {
        for (const file of [release, home + '/active', home + '/previous'])
            console.log(file, existsSync(file) ? read(file).split('\n')[0] : 'none');
        if (command === 'doctor') run('podman', 'info');
        if (services.length === 3) {
            console.log('Pool', await probe(home + '/ipc/agent.sock', true));
            if (command === 'doctor') await probe(home + '/ipc/agent.sock');
        }
        systemctl('status', ...services);
        return;
    }
    systemctl(command, ...services);
}
main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
