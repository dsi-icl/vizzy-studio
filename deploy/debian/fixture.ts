import { configure, units, read } from '../../apps/agent/src/deployment';
const dir = process.cwd();
configure(
    dir,
    '192.0.2.5',
    'SERVER_DATABASE_URL=test\nSERVER_AUTH_SECRET=auth\nSERVER_CONFIG_ENCRYPTION_KEY=config\nVIZZY_CLUSTER_SECRET=secret\nVITE_BASE_URL=https://example.org\nIMAGE_MARTIN_URL=http://martin:3000'
);
units(dir, read('unpacked/usr/share/vizzy/release'));
